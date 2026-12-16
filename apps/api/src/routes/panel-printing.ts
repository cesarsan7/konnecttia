import { canAccessBranch, PERMISSION } from "@konnecttia/access";
import {
  isPrintDestination,
  OPERATION_MODE,
  PRINT_DESTINATIONS,
  parseOperationMode,
} from "@konnecttia/domain";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { AppDeps, AppEnv } from "../context";
import { UNIQUE_VIOLATION } from "../lib/db";
import { API_ERROR, fail } from "../lib/http";
import { SUNMI_ERROR, SunmiError } from "../lib/sunmi";
import { requirePermission } from "../middleware/auth";
import { audit } from "../repositories/access";
import { loadBranches } from "../repositories/branches";
import {
  AUTO_PRINT_MOMENT,
  autoPrintMoment,
  claimJobs,
  dbNow,
  finishJob,
  hashCloudPrntToken,
  heartbeat,
  loadPrinters,
  newCloudPrntToken,
  normalizeSn,
  relaySeconds,
  releasePrinters,
  takePrinter,
} from "../repositories/comandas";
import { parseFlag } from "../repositories/operation";
import { CONFIG_KEY, loadConfig } from "../repositories/restaurants";
import { setConfig } from "./panel-settings";

/**
 * Impresión de comandas en el servidor (antes vivía en el navegador, `localStorage`).
 *
 *  · Ajustes (settings.view / settings.update): modo de operación, cuándo se imprime sola y las
 *    impresoras por local y destino.
 *  · Equipos (orders.view): un navegador se designa titular de una impresora, da señal de vida y
 *    reclama trabajos. Solo imprime el titular vigente; si deja de dar señal, otro toma el relevo.
 *
 * La API no habla con las impresoras: las del TPV del cliente nunca reciben trabajos de aquí.
 */

type Ctx = Context<AppEnv>;
const positiveInt = z.number().int().positive();
const DEVICE_ID = z.string().trim().min(8).max(100);

const configSchema = z
  .object({
    modo_operacion: z.enum([OPERATION_MODE.Independent, OPERATION_MODE.WithPos]).optional(),
    impresion_automatica_momento: z
      .enum([AUTO_PRINT_MOMENT.Arrival, AUTO_PRINT_MOMENT.Accept])
      .nullable()
      .optional(),
    /** Con `convive_tpv`: tomar pedidos de mesa (y rondas) con EasyOrder; la cuenta se cobra en el TPV. */
    mesa_en_convive_tpv: z.boolean().optional(),
  })
  .strict();

/** Una impresora CloudPRNT se considera conectada si llamó en este margen (suele sondear cada pocos segundos). */
const CLOUDPRNT_ALIVE_SECONDS = 120;

/** Una Sunmi se considera conectada si avisó de su conexión o llamó en este margen. */
const SUNMI_ALIVE_SECONDS = 600;

const SUNMI_SN = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{6,40}$/);

const printerSchema = z.object({
  tipo: z.enum(["navegador", "cloudprnt", "sunmi_cloud"]).default("navegador"),
  /** Solo al crear una impresora Sunmi: el número de serie de la etiqueta o de la hoja de red. */
  sunmi_sn: SUNMI_SN.optional(),
  nombre: z.string().trim().min(1).max(80),
  sucursal_id: positiveInt,
  destinos: z.array(z.string().refine(isPrintDestination)).min(1).max(PRINT_DESTINATIONS.length),
  papel_mm: z.union([z.literal(58), z.literal(80)]).default(80),
  copia: z.enum(["cocina", "cliente"]).default("cocina"),
  activa: z.boolean().default(true),
});

const takeSchema = z.object({
  equipo_id: DEVICE_ID,
  equipo_nombre: z.string().trim().min(1).max(80),
  forzar: z.boolean().default(false),
});

export function registerPrintingRoutes(app: Hono<AppEnv>, deps: AppDeps) {
  const { sql } = deps;

  const idParam = (c: Ctx) => {
    const id = Number(c.req.param("id"));
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  };

  const record = (c: Ctx, accion: string, recursoId: number | null, detalle = {}) =>
    audit(sql, {
      restauranteId: c.get("restaurant").id,
      actorTipo: "usuario",
      actorId: c.get("user").userId,
      accion,
      recursoTipo: "impresora",
      recursoId: recursoId === null ? null : String(recursoId),
      resultado: "ok",
      detalle,
      requestId: c.get("requestId"),
    });

  // Configuración y lista de impresoras (con quién imprime en cada una).
  app.get("/:slug/impresion", requirePermission(deps, PERMISSION.OrdersView), async (c) => {
    const restaurant = c.get("restaurant");
    const access = c.get("access");
    const config = await loadConfig(sql, restaurant.id);
    const relay = relaySeconds(config);
    const now = await dbNow(sql);
    const printers = (await loadPrinters(sql, restaurant.id)).filter((printer) =>
      canAccessBranch(access, printer.sucursalId),
    );
    const branches = (await loadBranches(sql, restaurant.id)).filter((branch) =>
      canAccessBranch(access, branch.id),
    );
    return c.json({
      sunmi_disponible: Boolean(deps.sunmi),
      modo_operacion: parseOperationMode(config.get(CONFIG_KEY.OperationMode)),
      mesa_en_convive_tpv: parseFlag(config.get(CONFIG_KEY.TableOrdersWithPos)),
      impresion_automatica_momento: autoPrintMoment(config),
      relevo_segundos: relay,
      locales: branches.map((branch) => ({ id: branch.id, nombre: branch.name })),
      impresoras: printers.map((printer) => {
        const alive =
          printer.equipoLatidoAt !== null &&
          now.getTime() - printer.equipoLatidoAt.getTime() <= relay * 1000;
        return {
          id: printer.id,
          nombre: printer.nombre,
          sucursal_id: printer.sucursalId,
          tipo: printer.tipo,
          destinos: printer.destinos,
          papel_mm: printer.papelMm,
          copia: printer.copia,
          activa: printer.activa,
          equipo:
            printer.equipoId && alive
              ? { id: printer.equipoId, nombre: printer.equipoNombre }
              : null,
          cloudprnt_mac: printer.cloudprntMac,
          cloudprnt_visto_at: printer.cloudprntVistoAt?.toISOString() ?? null,
          cloudprnt_estado: printer.cloudprntEstado,
          sunmi_sn: printer.sunmiSn,
          sunmi_visto_at: printer.sunmiVistoAt?.toISOString() ?? null,
          sunmi_estado: printer.sunmiEstado,
          sunmi_conectada:
            printer.tipo === "sunmi_cloud" &&
            printer.sunmiConectada !== false &&
            printer.sunmiVistoAt !== null &&
            now.getTime() - printer.sunmiVistoAt.getTime() <= SUNMI_ALIVE_SECONDS * 1000,
          cloudprnt_conectada:
            printer.tipo === "cloudprnt" &&
            printer.cloudprntVistoAt !== null &&
            now.getTime() - printer.cloudprntVistoAt.getTime() <= CLOUDPRNT_ALIVE_SECONDS * 1000,
        };
      }),
    });
  });

  app.patch("/:slug/impresion", requirePermission(deps, PERMISSION.SettingsUpdate), async (c) => {
    const restaurant = c.get("restaurant");
    const parsed = configSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
    const body = parsed.data;
    await sql.begin(async (tx) => {
      if (body.modo_operacion !== undefined) {
        await setConfig(
          tx,
          restaurant.id,
          CONFIG_KEY.OperationMode,
          body.modo_operacion,
          "Modo de operación: independiente o convive_tpv",
        );
      }
      if (body.mesa_en_convive_tpv !== undefined) {
        await setConfig(
          tx,
          restaurant.id,
          CONFIG_KEY.TableOrdersWithPos,
          String(body.mesa_en_convive_tpv),
          "Con convive_tpv: pedidos de mesa y rondas con EasyOrder (true/false)",
        );
      }
      if (body.impresion_automatica_momento !== undefined) {
        await setConfig(
          tx,
          restaurant.id,
          CONFIG_KEY.AutoPrintMoment,
          body.impresion_automatica_momento,
          "Cuándo se imprime sola la comanda: llegar o aceptar",
        );
      }
    });
    await record(c, "impresion.config", null, body);
    return c.json({ ok: true });
  });

  const saveable = async (c: Ctx, branchId: number) => {
    const branches = await loadBranches(sql, c.get("restaurant").id);
    return (
      branches.some((branch) => branch.id === branchId) &&
      canAccessBranch(c.get("access"), branchId)
    );
  };

  app.post("/:slug/impresoras", requirePermission(deps, PERMISSION.SettingsUpdate), async (c) => {
    const restaurant = c.get("restaurant");
    const parsed = printerSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
    if (!(await saveable(c, parsed.data.sucursal_id))) {
      return fail(c, 404, API_ERROR.BranchNotAvailable);
    }
    const isSunmi = parsed.data.tipo === "sunmi_cloud";
    if (isSunmi !== Boolean(parsed.data.sunmi_sn)) return fail(c, 400, API_ERROR.InvalidBody);
    const sn = parsed.data.sunmi_sn ? normalizeSn(parsed.data.sunmi_sn) : null;
    if (isSunmi && sn) {
      if (!deps.sunmi) {
        return fail(c, 503, API_ERROR.ServiceUnavailable, { reason: "sunmi_not_configured" });
      }
      const [taken] = await sql<{ id: number }[]>`
        SELECT id FROM public.impresora WHERE upper(sunmi_sn) = ${sn}
      `;
      if (taken) return fail(c, 409, API_ERROR.Conflict, { reason: "sunmi_sn_in_use" });
      // Vincula la impresora a nuestra cuenta de Sunmi (el «local» de Sunmi es la sucursal).
      try {
        await deps.sunmi.client.bindShop(sn, parsed.data.sucursal_id);
      } catch (error) {
        const code = error instanceof SunmiError ? error.code : null;
        if (code === SUNMI_ERROR.AlreadyBound) {
          // Ya estaba vinculada a nuestra cuenta: se puede seguir.
        } else if (code === SUNMI_ERROR.NotOurChannel) {
          return fail(c, 422, API_ERROR.Unprocessable, { reason: "sunmi_not_our_channel" });
        } else if (code === SUNMI_ERROR.UnknownDevice) {
          return fail(c, 422, API_ERROR.Unprocessable, { reason: "sunmi_unknown_device" });
        } else {
          return fail(c, 502, API_ERROR.ServiceUnavailable, { reason: "sunmi_unreachable" });
        }
      }
    }
    // CloudPRNT: el secreto de la URL se genera aquí, se guarda solo su hash y se muestra una vez.
    const token = parsed.data.tipo === "cloudprnt" ? newCloudPrntToken() : null;
    let row: { id: number } | undefined;
    try {
      [row] = await sql<{ id: number }[]>`
        INSERT INTO public.impresora
          (restaurante_id, sucursal_id, nombre, tipo, destinos, papel_mm, copia, activa,
           cloudprnt_token_hash, sunmi_sn)
        VALUES (${restaurant.id}, ${parsed.data.sucursal_id}, ${parsed.data.nombre},
                ${parsed.data.tipo}, ${parsed.data.destinos}, ${parsed.data.papel_mm},
                ${parsed.data.copia}, ${parsed.data.activa},
                ${token ? hashCloudPrntToken(token) : null}, ${sn})
        RETURNING id
      `;
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
        return fail(c, 409, API_ERROR.Conflict, { reason: "sunmi_sn_in_use" });
      }
      throw error;
    }
    await record(c, "impresora.crear", row?.id ?? null, {
      nombre: parsed.data.nombre,
      tipo: parsed.data.tipo,
    });
    return c.json({ id: row?.id, ...(token ? { cloudprnt_token: token } : {}) }, 201);
  });

  app.patch(
    "/:slug/impresoras/:id",
    requirePermission(deps, PERMISSION.SettingsUpdate),
    async (c) => {
      const restaurant = c.get("restaurant");
      const id = idParam(c);
      const parsed = printerSchema.partial().safeParse(await c.req.json().catch(() => null));
      if (id === null || !parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
      const [current] = await sql<{ sucursal_id: number }[]>`
      SELECT sucursal_id FROM public.impresora WHERE id = ${id} AND restaurante_id = ${restaurant.id}
    `;
      if (!current || !canAccessBranch(c.get("access"), current.sucursal_id)) {
        return fail(c, 404, API_ERROR.NotFound);
      }
      const body = parsed.data;
      await sql`
      UPDATE public.impresora
      SET    nombre   = COALESCE(${body.nombre ?? null}, nombre),
             destinos = COALESCE(${body.destinos ?? null}::text[], destinos),
             papel_mm = COALESCE(${body.papel_mm ?? null}, papel_mm),
             copia    = COALESCE(${body.copia ?? null}, copia),
             activa   = COALESCE(${body.activa ?? null}, activa)
      WHERE  id = ${id} AND restaurante_id = ${restaurant.id}
    `;
      await record(c, "impresora.editar", id, body);
      return c.json({ ok: true });
    },
  );

  // Una impresora con trabajos no se borra (queda el rastro): se desactiva.
  app.delete(
    "/:slug/impresoras/:id",
    requirePermission(deps, PERMISSION.SettingsUpdate),
    async (c) => {
      const restaurant = c.get("restaurant");
      const id = idParam(c);
      if (id === null) return fail(c, 404, API_ERROR.NotFound);
      const [current] = await sql<{ sucursal_id: number; jobs: number; sunmi_sn: string | null }[]>`
      SELECT i.sucursal_id, i.sunmi_sn, (SELECT count(*)::int FROM public.print_job j WHERE j.impresora_id = i.id) AS jobs
      FROM   public.impresora i WHERE i.id = ${id} AND i.restaurante_id = ${restaurant.id}
    `;
      if (!current || !canAccessBranch(c.get("access"), current.sucursal_id)) {
        return fail(c, 404, API_ERROR.NotFound);
      }
      if (current.sunmi_sn && deps.sunmi) {
        // Libera la impresora en Sunmi (de mejor esfuerzo): así se puede dar de alta en otro local.
        await deps.sunmi.client.unbindShop(current.sunmi_sn, current.sucursal_id).catch(() => {});
      }
      if (current.jobs > 0) {
        // Una Sunmi con historial libera su número de serie (puede darse de alta en otro local).
        await sql`
          UPDATE public.impresora
          SET    activa = false, equipo_id = NULL,
                 tipo = CASE WHEN tipo = 'sunmi_cloud' THEN 'navegador' ELSE tipo END,
                 sunmi_sn = NULL
          WHERE  id = ${id}
        `;
      } else {
        await sql`DELETE FROM public.impresora WHERE id = ${id} AND restaurante_id = ${restaurant.id}`;
      }
      await record(c, "impresora.borrar", id, { desactivada: current.jobs > 0 });
      return c.json({ ok: true, desactivada: current.jobs > 0 });
    },
  );

  // Nuevo secreto para la URL de una impresora CloudPRNT: la anterior deja de valer y la impresora
  // vuelve a «detectarse» con su MAC. Se muestra una sola vez.
  app.post(
    "/:slug/impresoras/:id/cloudprnt/token",
    requirePermission(deps, PERMISSION.SettingsUpdate),
    async (c) => {
      const restaurant = c.get("restaurant");
      const id = idParam(c);
      if (id === null) return fail(c, 404, API_ERROR.NotFound);
      const [current] = await sql<{ sucursal_id: number }[]>`
        SELECT sucursal_id FROM public.impresora
        WHERE id = ${id} AND restaurante_id = ${restaurant.id} AND tipo = 'cloudprnt'
      `;
      if (!current || !canAccessBranch(c.get("access"), current.sucursal_id)) {
        return fail(c, 404, API_ERROR.NotFound);
      }
      const token = newCloudPrntToken();
      await sql`
        UPDATE public.impresora
        SET    cloudprnt_token_hash = ${hashCloudPrntToken(token)}, cloudprnt_mac = NULL,
               cloudprnt_visto_at = NULL, cloudprnt_estado = NULL
        WHERE  id = ${id} AND restaurante_id = ${restaurant.id}
      `;
      await record(c, "impresora.cloudprnt_token", id);
      return c.json({ cloudprnt_token: token });
    },
  );

  // Comprueba en Sunmi si la impresora está conectada y lo guarda (botón «Comprobar»).
  app.post(
    "/:slug/impresoras/:id/sunmi/comprobar",
    requirePermission(deps, PERMISSION.SettingsUpdate),
    async (c) => {
      const restaurant = c.get("restaurant");
      const id = idParam(c);
      if (id === null) return fail(c, 404, API_ERROR.NotFound);
      if (!deps.sunmi) {
        return fail(c, 503, API_ERROR.ServiceUnavailable, { reason: "sunmi_not_configured" });
      }
      const [current] = await sql<{ sucursal_id: number; sunmi_sn: string }[]>`
        SELECT sucursal_id, sunmi_sn FROM public.impresora
        WHERE id = ${id} AND restaurante_id = ${restaurant.id} AND tipo = 'sunmi_cloud'
      `;
      if (!current || !canAccessBranch(c.get("access"), current.sucursal_id)) {
        return fail(c, 404, API_ERROR.NotFound);
      }
      try {
        const status = await deps.sunmi.client.onlineStatus(current.sunmi_sn);
        await sql`
          UPDATE public.impresora
          SET    sunmi_conectada = ${status.online}, sunmi_visto_at = now()
          WHERE  id = ${id} AND restaurante_id = ${restaurant.id}
        `;
        return c.json({ conectada: status.online });
      } catch {
        return fail(c, 502, API_ERROR.ServiceUnavailable, { reason: "sunmi_unreachable" });
      }
    },
  );

  // Este equipo pide ser el titular de una impresora.
  app.post(
    "/:slug/impresoras/:id/equipo",
    requirePermission(deps, PERMISSION.OrdersView),
    async (c) => {
      const restaurant = c.get("restaurant");
      const id = idParam(c);
      const parsed = takeSchema.safeParse(await c.req.json().catch(() => null));
      if (id === null || !parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
      const [current] = await sql<{ sucursal_id: number }[]>`
      SELECT sucursal_id FROM public.impresora
      WHERE id = ${id} AND restaurante_id = ${restaurant.id} AND tipo = 'navegador'
    `;
      if (!current || !canAccessBranch(c.get("access"), current.sucursal_id)) {
        return fail(c, 404, API_ERROR.NotFound);
      }
      const config = await loadConfig(sql, restaurant.id);
      const result = await takePrinter(
        sql,
        restaurant.id,
        id,
        parsed.data.equipo_id,
        parsed.data.equipo_nombre,
        await dbNow(sql),
        relaySeconds(config),
        parsed.data.forzar,
      );
      if (!result.ok) return c.json({ error: "printer_in_use", equipo: result.holder }, 409);
      await record(c, "impresora.equipo", id, { equipo: parsed.data.equipo_nombre });
      return c.json({ ok: true });
    },
  );

  // Este equipo deja de imprimir en una impresora (o en todas).
  app.delete(
    "/:slug/impresoras/:id/equipo",
    requirePermission(deps, PERMISSION.OrdersView),
    async (c) => {
      const id = idParam(c);
      const device = c.req.query("equipo") ?? "";
      if (id === null || !DEVICE_ID.safeParse(device).success)
        return fail(c, 400, API_ERROR.InvalidBody);
      await releasePrinters(sql, c.get("restaurant").id, device, id);
      return c.json({ ok: true });
    },
  );

  // Señal de vida + trabajos para el equipo. Un solo viaje: renueva y reclama.
  app.get(
    "/:slug/impresion/trabajos",
    requirePermission(deps, PERMISSION.OrdersView),
    async (c) => {
      const restaurant = c.get("restaurant");
      const access = c.get("access");
      const device = c.req.query("equipo") ?? "";
      if (!DEVICE_ID.safeParse(device).success) return fail(c, 400, API_ERROR.InvalidBody);
      await heartbeat(sql, restaurant.id, device);
      const tickets = await claimJobs(sql, restaurant, device, await dbNow(sql), (branchId) =>
        canAccessBranch(access, branchId),
      );
      return c.json({ trabajos: tickets });
    },
  );

  app.post(
    "/:slug/impresion/trabajos/:id/resultado",
    requirePermission(deps, PERMISSION.OrdersView),
    async (c) => {
      const id = idParam(c);
      const parsed = z
        .object({ equipo_id: DEVICE_ID, ok: z.boolean(), error: z.string().max(300).optional() })
        .safeParse(await c.req.json().catch(() => null));
      if (id === null || !parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
      const done = await finishJob(
        sql,
        c.get("restaurant").id,
        id,
        parsed.data.equipo_id,
        parsed.data.ok,
        parsed.data.error ?? null,
      );
      return done ? c.json({ ok: true }) : fail(c, 404, API_ERROR.NotFound);
    },
  );
}
