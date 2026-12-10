import { branchFilter, canAccessBranch, PERMISSION } from "@konnecttia/access";
import {
  CASH_CLOSE_LEGEND,
  CLOSE_ERROR,
  CLOSE_TYPE,
  type CloseType,
  closeLabel,
  csvRow,
  DIGITAL_CLOSE_TITLE,
  operationRules,
  validDeclared,
} from "@konnecttia/domain";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { AppDeps, AppEnv } from "../context";
import { API_ERROR, fail } from "../lib/http";
import { requirePermission } from "../middleware/auth";
import { audit } from "../repositories/access";
import { loadBranches } from "../repositories/branches";
import {
  addMovement,
  CASH_ERROR,
  type CashSummary,
  type CloseRecord,
  closeDay,
  closeDigital,
  closeShift,
  digitalSummary,
  findClose,
  findShift,
  listCloses,
  openShift,
  openShiftOf,
  shiftSummary,
  taxConfig,
} from "../repositories/caja";
import { dbNow, loadOperationMode } from "../repositories/comandas";
import { CONFIG_KEY, loadConfig } from "../repositories/restaurants";
import { setConfig } from "./panel-settings";

/**
 * Cierre de caja operativo (SIN valor fiscal). Turnos con apertura (fondo y fianza), entradas y
 * salidas con motivo, cierre con efectivo declarado a ciegas, cierre del día y, con TPV propio,
 * «Cierre de pedidos digitales». Los cierres son numerados e inmutables; no se emiten facturas.
 */

type Ctx = Context<AppEnv>;

const PAGE_SIZE = 20;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const positiveInt = z.number().int().positive();
const cents = z.number().int().min(0).max(100_000_000);

const openSchema = z.object({
  sucursal_id: positiveInt,
  fondo_centimos: cents.default(0),
  fianza_centimos: cents.default(0),
});
const movementSchema = z.object({
  tipo: z.enum(["entrada", "salida"]),
  importe_centimos: cents.refine((value) => value > 0),
  motivo: z.string().trim().min(3).max(200),
});
const closeShiftSchema = z.object({ efectivo_declarado_centimos: z.unknown() });
const closeDaySchema = z.object({ sucursal_id: positiveInt, fecha: z.string().regex(DATE) });
const digitalSchema = z.object({
  sucursal_id: positiveInt,
  desde: z.string().datetime({ offset: true }),
  hasta: z.string().datetime({ offset: true }),
});
const taxSchema = z.object({
  nombre: z.string().trim().min(1).max(20),
  porcentaje: z.number().min(0).max(100),
});

const money = (value: number | null) =>
  value === null ? "" : (value / 100).toFixed(2).replace(".", ",");

function closeJson(close: CloseRecord) {
  return {
    id: close.id,
    tipo: close.tipo,
    numero: close.numero,
    etiqueta: closeLabel(close.tipo, close.numero),
    sucursal_id: close.sucursalId,
    turno_id: close.turnoId,
    fecha: close.fecha,
    desde: close.periodoDesde.toISOString(),
    hasta: close.periodoHasta.toISOString(),
    efectivo_esperado_centimos: close.efectivoEsperado,
    efectivo_declarado_centimos: close.efectivoDeclarado,
    descuadre_centimos: close.descuadre,
    cerrado_por: close.cerradoPor,
    cerrado_at: close.cerradoAt.toISOString(),
    resumen: close.resumen,
  };
}

/** CSV de un cierre (separador «;», números con coma: se abre bien en Excel en español). */
function closeCsv(close: CloseRecord): string {
  const rows: (string | number | null)[][] = [];
  const label = closeLabel(close.tipo, close.numero);
  if (close.tipo === CLOSE_TYPE.Digital) {
    const summary = close.resumen as {
      pedidos: {
        id: number;
        codigo: string | null;
        canal: string | null;
        estado: string;
        metodo: string;
        total_centimos: number;
        hora: string;
        pasado_tpv: { referencia: string | null; por: string; at: string } | null;
      }[];
    };
    rows.push([DIGITAL_CLOSE_TITLE, label, close.fecha, CASH_CLOSE_LEGEND]);
    rows.push([
      "Pedido",
      "Código",
      "Origen",
      "Estado",
      "Método",
      "Total",
      "Hora",
      "Pasado al TPV",
      "Referencia TPV",
    ]);
    for (const order of summary.pedidos) {
      rows.push([
        order.id,
        order.codigo,
        order.canal,
        order.estado,
        order.metodo,
        money(order.total_centimos),
        order.hora,
        order.pasado_tpv ? "sí" : "no",
        order.pasado_tpv?.referencia ?? "",
      ]);
    }
    return rows.map(csvRow).join("\r\n");
  }
  const summary = close.resumen as CashSummary;
  rows.push([CASH_CLOSE_LEGEND, label, close.fecha]);
  rows.push(["Total ventas", money(summary.ventas.total_centimos)]);
  rows.push(["Método", "Importe", "Operaciones"]);
  for (const item of summary.ventas.por_metodo) {
    rows.push([item.metodo, money(item.centimos), item.operaciones]);
  }
  if (summary.impuesto) {
    rows.push([
      summary.impuesto.nombre,
      `${summary.impuesto.porcentaje}%`,
      "Base",
      money(summary.impuesto.base_centimos),
      "Cuota",
      money(summary.impuesto.cuota_centimos),
    ]);
  }
  rows.push(["Efectivo esperado", money(close.efectivoEsperado)]);
  rows.push(["Efectivo declarado", money(close.efectivoDeclarado)]);
  rows.push(["Descuadre", money(close.descuadre)]);
  return rows.map(csvRow).join("\r\n");
}

export function registerCashRoutes(app: Hono<AppEnv>, deps: AppDeps) {
  const { sql } = deps;

  const idParam = (c: Ctx) => {
    const id = Number(c.req.param("id"));
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  };

  const record = (c: Ctx, accion: string, recursoTipo: string, recursoId: number, detalle = {}) =>
    audit(sql, {
      restauranteId: c.get("restaurant").id,
      actorTipo: "usuario",
      actorId: c.get("user").userId,
      accion,
      recursoTipo,
      recursoId: String(recursoId),
      resultado: "ok",
      detalle,
      requestId: c.get("requestId"),
    });

  /** Modo del restaurante: con TPV propio no hay caja completa, solo pedidos digitales. */
  const fullCash = async (c: Ctx) =>
    operationRules(await loadOperationMode(sql, c.get("restaurant").id)).fullCashClose;

  const branchInScope = async (c: Ctx, branchId: number) => {
    if (!canAccessBranch(c.get("access"), branchId)) return false;
    const branches = await loadBranches(sql, c.get("restaurant").id);
    return branches.some((branch) => branch.id === branchId);
  };

  // Estado de la caja: modo, locales con su turno abierto e impuesto configurado.
  app.get("/:slug/caja", requirePermission(deps, PERMISSION.CashView), async (c) => {
    const restaurant = c.get("restaurant");
    const access = c.get("access");
    const config = await loadConfig(sql, restaurant.id);
    const tax = taxConfig(config);
    const mode = await loadOperationMode(sql, restaurant.id);
    const rules = operationRules(mode);
    const branches = (await loadBranches(sql, restaurant.id)).filter((branch) =>
      canAccessBranch(access, branch.id),
    );
    const locales = [];
    for (const branch of branches) {
      const shift = rules.fullCashClose ? await openShiftOf(sql, restaurant.id, branch.id) : null;
      locales.push({
        id: branch.id,
        nombre: branch.name,
        turno: shift
          ? {
              id: shift.id,
              abierto_por: shift.abiertoPor,
              abierto_at: shift.abiertoAt.toISOString(),
              fondo_centimos: shift.fondoCents,
              fianza_centimos: shift.fianzaCents,
              // A ciegas: no se adelanta el efectivo esperado ni el descuadre.
              resumen: await shiftSummary(sql, restaurant, shift, { blind: true }),
            }
          : null,
      });
    }
    return c.json({
      modo_operacion: mode,
      caja_completa: rules.fullCashClose,
      leyenda: CASH_CLOSE_LEGEND,
      impuesto: tax ? { nombre: tax.name, porcentaje: tax.rate } : null,
      locales,
    });
  });

  // Impuesto que se desglosa en el cierre (informativo).
  app.put("/:slug/caja/impuesto", requirePermission(deps, PERMISSION.SettingsUpdate), async (c) => {
    const restaurant = c.get("restaurant");
    const parsed = taxSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
    await sql.begin(async (tx) => {
      await setConfig(
        tx,
        restaurant.id,
        CONFIG_KEY.CloseTaxName,
        parsed.data.nombre,
        "Nombre del impuesto que se desglosa en el cierre de caja",
      );
      await setConfig(
        tx,
        restaurant.id,
        CONFIG_KEY.CloseTaxRate,
        String(parsed.data.porcentaje),
        "Porcentaje del impuesto que se desglosa en el cierre de caja",
      );
    });
    await record(c, "settings.update.cierre_impuesto", "restaurante", restaurant.id, parsed.data);
    return c.json({ ok: true });
  });

  app.post("/:slug/caja/turnos", requirePermission(deps, PERMISSION.CashOperate), async (c) => {
    const restaurant = c.get("restaurant");
    const parsed = openSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
    if (!(await branchInScope(c, parsed.data.sucursal_id))) {
      return fail(c, 404, API_ERROR.NotFound, { reason: CASH_ERROR.BranchNotFound });
    }
    if (!(await fullCash(c))) return c.json({ error: "cash_disabled" }, 409);
    const result = await openShift(sql, {
      restaurantId: restaurant.id,
      branchId: parsed.data.sucursal_id,
      fundCents: parsed.data.fondo_centimos,
      depositCents: parsed.data.fianza_centimos,
      actor: c.get("user").userId,
    });
    if (!result.ok) return c.json({ error: result.error }, 409);
    await record(c, "cash.open", "caja_turno", result.shift.id, {
      sucursal: parsed.data.sucursal_id,
      fondo_centimos: parsed.data.fondo_centimos,
      fianza_centimos: parsed.data.fianza_centimos,
    });
    return c.json({ id: result.shift.id }, 201);
  });

  app.post(
    "/:slug/caja/turnos/:id/movimientos",
    requirePermission(deps, PERMISSION.CashOperate),
    async (c) => {
      const restaurant = c.get("restaurant");
      const id = idParam(c);
      const parsed = movementSchema.safeParse(await c.req.json().catch(() => null));
      if (id === null || !parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
      const shift = await findShift(sql, restaurant.id, id);
      if (!shift || !canAccessBranch(c.get("access"), shift.sucursalId)) {
        return fail(c, 404, API_ERROR.NotFound);
      }
      const result = await addMovement(sql, {
        restaurantId: restaurant.id,
        shiftId: id,
        type: parsed.data.tipo,
        cents: parsed.data.importe_centimos,
        reason: parsed.data.motivo,
        actor: c.get("user").userId,
      });
      if (!result.ok) return c.json({ error: result.error }, 409);
      await record(c, "cash.movement", "caja_movimiento", result.id, {
        turno: id,
        tipo: parsed.data.tipo,
        importe_centimos: parsed.data.importe_centimos,
      });
      return c.json({ id: result.id }, 201);
    },
  );

  // Cierre del turno: el cajero declara el efectivo contado y solo entonces se ve el descuadre.
  app.post(
    "/:slug/caja/turnos/:id/cierre",
    requirePermission(deps, PERMISSION.CashClose),
    async (c) => {
      const restaurant = c.get("restaurant");
      const id = idParam(c);
      const parsed = closeShiftSchema.safeParse(await c.req.json().catch(() => null));
      if (id === null || !parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
      const declared = parsed.data.efectivo_declarado_centimos;
      if (!validDeclared(declared)) {
        return c.json({ error: CLOSE_ERROR.DeclaredInvalid }, 400);
      }
      const shift = await findShift(sql, restaurant.id, id);
      if (!shift || !canAccessBranch(c.get("access"), shift.sucursalId)) {
        return fail(c, 404, API_ERROR.NotFound);
      }
      const result = await closeShift(sql, {
        restaurant,
        shiftId: id,
        declaredCents: declared,
        actor: c.get("user").userId,
        now: await dbNow(sql),
      });
      if (!result.ok) return c.json({ error: result.error }, 409);
      await record(c, "cash.close", "cierre_caja", result.close.id, {
        turno: id,
        numero: result.close.numero,
        descuadre_centimos: result.close.descuadre,
      });
      return c.json(closeJson(result.close), 201);
    },
  );

  // Cierre del día de un local: suma los cierres de turno de esa fecha.
  app.post("/:slug/caja/dia", requirePermission(deps, PERMISSION.CashClose), async (c) => {
    const restaurant = c.get("restaurant");
    const parsed = closeDaySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
    if (!(await branchInScope(c, parsed.data.sucursal_id))) {
      return fail(c, 404, API_ERROR.NotFound, { reason: CASH_ERROR.BranchNotFound });
    }
    if (!(await fullCash(c))) return c.json({ error: "cash_disabled" }, 409);
    const result = await closeDay(sql, {
      restaurant,
      branchId: parsed.data.sucursal_id,
      date: parsed.data.fecha,
      actor: c.get("user").userId,
      now: await dbNow(sql),
    });
    if (!result.ok) return c.json({ error: result.error }, 409);
    await record(c, "cash.close_day", "cierre_caja", result.close.id, {
      sucursal: parsed.data.sucursal_id,
      fecha: parsed.data.fecha,
      numero: result.close.numero,
    });
    return c.json(closeJson(result.close), 201);
  });

  // Cierres anteriores (más recientes primero).
  app.get("/:slug/caja/cierres", requirePermission(deps, PERMISSION.CashView), async (c) => {
    const restaurant = c.get("restaurant");
    const requested = c.req.query("local") === undefined ? null : Number(c.req.query("local"));
    if (requested !== null && (!Number.isSafeInteger(requested) || requested <= 0)) {
      return fail(c, 400, API_ERROR.InvalidBody, { field: "local" });
    }
    const branches = branchFilter(c.get("access"), requested);
    if (branches !== null && branches.length === 0) {
      return fail(c, 403, API_ERROR.Forbidden, { reason: "branch_out_of_scope" });
    }
    const type = c.req.query("tipo");
    if (type !== undefined && !Object.values(CLOSE_TYPE).includes(type as CloseType)) {
      return fail(c, 400, API_ERROR.InvalidBody, { field: "tipo" });
    }
    const page = Math.max(1, Number(c.req.query("pagina") ?? 1) || 1);
    const rows = await listCloses(
      sql,
      restaurant.id,
      { branchIds: branches, type: (type as CloseType | undefined) ?? null },
      page,
      PAGE_SIZE,
    );
    return c.json({
      cierres: rows.map((row) => {
        const { resumen: _omit, ...rest } = closeJson(row);
        const sales =
          (row.resumen as { ventas?: { total_centimos?: number }; total_centimos?: number }) ?? {};
        return {
          ...rest,
          total_centimos: sales.ventas?.total_centimos ?? sales.total_centimos ?? 0,
        };
      }),
      pagina: page,
      hay_mas: rows.length === PAGE_SIZE,
    });
  });

  app.get("/:slug/caja/cierres/:id", requirePermission(deps, PERMISSION.CashView), async (c) => {
    const id = idParam(c);
    if (id === null) return fail(c, 404, API_ERROR.NotFound);
    const close = await findClose(sql, c.get("restaurant").id, id);
    if (!close || !canAccessBranch(c.get("access"), close.sucursalId)) {
      return fail(c, 404, API_ERROR.NotFound);
    }
    if (c.req.query("formato") === "csv") {
      return new Response(`﻿${closeCsv(close)}`, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="cierre-${closeLabel(close.tipo, close.numero)}.csv"`,
        },
      });
    }
    return c.json(closeJson(close));
  });

  // Pedidos digitales con TPV propio: conciliación en vivo y cierre numerado.
  const parseDigital = (c: Ctx) => {
    const branchId = Number(c.req.query("local"));
    const from = new Date(c.req.query("desde") ?? "");
    const to = new Date(c.req.query("hasta") ?? "");
    if (
      !Number.isSafeInteger(branchId) ||
      branchId <= 0 ||
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      to <= from
    ) {
      return null;
    }
    return { branchId, from, to };
  };

  app.get("/:slug/caja/digital", requirePermission(deps, PERMISSION.CashView), async (c) => {
    const restaurant = c.get("restaurant");
    const range = parseDigital(c);
    if (!range) return fail(c, 400, API_ERROR.InvalidBody);
    if (!(await branchInScope(c, range.branchId))) return fail(c, 404, API_ERROR.NotFound);
    const summary = await digitalSummary(sql, restaurant, range);
    if (c.req.query("formato") === "csv") {
      const rows = [
        [DIGITAL_CLOSE_TITLE, "", "", CASH_CLOSE_LEGEND],
        [
          "Pedido",
          "Código",
          "Origen",
          "Estado",
          "Método",
          "Total",
          "Hora",
          "Pasado al TPV",
          "Referencia TPV",
        ],
        ...summary.pedidos.map((order) => [
          order.id,
          order.codigo,
          order.canal,
          order.estado,
          order.metodo,
          money(order.total_centimos),
          order.hora,
          order.pasado_tpv ? "sí" : "no",
          order.pasado_tpv?.referencia ?? "",
        ]),
      ];
      return new Response(`﻿${rows.map(csvRow).join("\r\n")}`, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="pedidos-digitales.csv"',
        },
      });
    }
    return c.json(summary);
  });

  app.post("/:slug/caja/digital", requirePermission(deps, PERMISSION.CashClose), async (c) => {
    const restaurant = c.get("restaurant");
    const parsed = digitalSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
    if (!(await branchInScope(c, parsed.data.sucursal_id))) return fail(c, 404, API_ERROR.NotFound);
    if (await fullCash(c)) return c.json({ error: "digital_close_not_applicable" }, 409);
    const from = new Date(parsed.data.desde);
    const to = new Date(parsed.data.hasta);
    if (to <= from) return fail(c, 400, API_ERROR.InvalidBody);
    const close = await closeDigital(sql, {
      restaurant,
      branchId: parsed.data.sucursal_id,
      from,
      to,
      actor: c.get("user").userId,
      now: await dbNow(sql),
    });
    await record(c, "cash.close_digital", "cierre_caja", close.id, {
      sucursal: parsed.data.sucursal_id,
      numero: close.numero,
    });
    return c.json(closeJson(close), 201);
  });
}
