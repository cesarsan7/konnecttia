import { can, canAccessBranch, PERMISSION } from "@konnecttia/access";
import { isPrintDestination, ORDER_STATUS } from "@konnecttia/domain";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { AppDeps, AppEnv } from "../context";
import { API_ERROR, fail } from "../lib/http";
import { requirePermission } from "../middleware/auth";
import { audit } from "../repositories/access";
import { ROUND_ERROR, reprintComanda, sendRound, voidLine } from "../repositories/comandas";
import { operationRulesOf } from "../repositories/operation";
import { CONFIG_KEY, loadConfig } from "../repositories/restaurants";
import { occupyTable } from "./panel-tables";
import { resolveWaiter } from "./panel-waiters";

/**
 * Pedido con varias comandas (rondas). Cada mesa tiene una cuenta (un pedido) con N comandas:
 * «Enviar» agrupa lo pendiente en una comanda nueva y genera un ticket por destino. Una línea
 * anulada tras enviarse nunca se borra: genera un ticket de ANULACIÓN. La reimpresión no crea
 * otra comanda. Solo en modo `independiente`: con `convive_tpv` el TPV toma los pedidos.
 */

type Ctx = Context<AppEnv>;

const IDEMPOTENCY_HEADER = "Idempotency-Key";
const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;
const positiveInt = z.number().int().positive();

const roundSchema = z.object({
  mesero_id: positiveInt.nullable().optional(),
  /** Opcional: la cuenta de mesa suele cobrarse al final. */
  metodo_pago: z.string().trim().min(1).max(40).optional(),
  lineas: z
    .array(
      z.object({
        menu_item_id: positiveInt,
        menu_variant_id: positiveInt,
        quantity: positiveInt.max(99),
        extras: z
          .array(z.object({ extra_id: positiveInt, quantity: positiveInt }))
          .max(30)
          .optional(),
        nota: z.string().trim().max(200).optional(),
        tiempo: z.number().int().min(1).max(9).nullable().optional(),
      }),
    )
    .min(1)
    .max(50),
});

const voidSchema = z.object({ motivo: z.string().trim().min(1).max(200) });
const reprintSchema = z.object({ destino: z.string().optional() });
const passToPosSchema = z.object({ referencia: z.string().trim().max(80).optional() });

export function registerComandaRoutes(app: Hono<AppEnv>, deps: AppDeps) {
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

  // Enviar una ronda de la cuenta de la mesa.
  app.post(
    "/:slug/mesas/:id/comandas",
    requirePermission(deps, PERMISSION.OrdersCreate),
    async (c) => {
      const restaurant = c.get("restaurant");
      const access = c.get("access");
      const user = c.get("user");
      const mesaId = idParam(c);
      if (mesaId === null) return fail(c, 404, API_ERROR.NotFound);
      if (!can(access, PERMISSION.TablesView)) {
        return fail(c, 403, API_ERROR.Forbidden, { permission: PERMISSION.TablesView });
      }
      const key = c.req.header(IDEMPOTENCY_HEADER) ?? "";
      if (!IDEMPOTENCY_PATTERN.test(key)) {
        return fail(c, 400, API_ERROR.IdempotencyKeyRequired, { header: IDEMPOTENCY_HEADER });
      }
      const parsed = roundSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
      const [table] = await sql<{ id: number; nombre: string; sucursal_id: number | null }[]>`
      SELECT id, nombre, sucursal_id FROM public.mesa
      WHERE  id = ${mesaId} AND restaurante_id = ${restaurant.id} AND activa
    `;
      if (!table || table.sucursal_id === null || !canAccessBranch(access, table.sucursal_id)) {
        return fail(c, 404, API_ERROR.NotFound, { reason: ROUND_ERROR.TableNotFound });
      }
      const waiter = await resolveWaiter(sql, {
        restauranteId: restaurant.id,
        branchId: table.sucursal_id,
        tableId: table.id,
        requested: parsed.data.mesero_id,
        userId: user.userId,
      });
      if (!waiter.ok) return fail(c, 404, API_ERROR.NotFound, { reason: "waiter_not_found" });
      const result = await sendRound(deps, restaurant, {
        mesaId: table.id,
        sucursalId: table.sucursal_id,
        lines: parsed.data.lineas.map((line) => ({
          itemId: line.menu_item_id,
          variantId: line.menu_variant_id,
          quantity: line.quantity,
          ...(line.extras
            ? {
                modifiers: line.extras.map((extra) => ({
                  optionId: extra.extra_id,
                  quantity: extra.quantity,
                })),
              }
            : {}),
          ...(line.nota ? { note: line.nota } : {}),
          tiempo: line.tiempo ?? null,
        })),
        waiterId: waiter.id,
        actor: user.userId,
        idempotencyKey: key,
        metodoPago: parsed.data.metodo_pago ?? null,
        nombre: table.nombre,
        nombreMesa: table.nombre,
        branchAllowed: (branchId) => canAccessBranch(access, branchId),
      });
      if (!result.ok) {
        return c.json({ error: result.error, ...(result.extra ?? {}) }, result.status);
      }
      if (result.created) {
        // La mesa queda ocupada desde su primera ronda hasta que el equipo la libere.
        await occupyTable(sql, restaurant.id, table.id, result.pedidoId);
        if (waiter.id !== null) {
          await sql`
          UPDATE public.mesa SET mesero_id = COALESCE(mesero_id, ${waiter.id})
          WHERE  id = ${table.id} AND restaurante_id = ${restaurant.id}
        `;
        }
        await record(c, `${PERMISSION.OrdersCreate}.ronda`, "pedido_comanda", result.comandaId, {
          pedido: result.pedidoId,
          ronda: result.ronda,
          mesa: table.id,
        });
      }
      return c.json(
        {
          pedido_id: result.pedidoId,
          pedido_codigo: result.pedidoCodigo,
          comanda_id: result.comandaId,
          ronda: result.ronda,
          total: result.totalCents / 100,
          // Destinos sin impresora configurada: el panel avisa de que no sale ticket.
          sin_impresora: result.sinImpresora,
        },
        result.created ? 201 : 200,
      );
    },
  );

  // Historial de rondas de la mesa: hora, quién envió, líneas y estado de impresión.
  app.get(
    "/:slug/mesas/:id/comandas",
    requirePermission(deps, PERMISSION.TablesView),
    async (c) => {
      const restaurant = c.get("restaurant");
      const mesaId = idParam(c);
      if (mesaId === null) return fail(c, 404, API_ERROR.NotFound);
      const [table] = await sql<{ sucursal_id: number | null; ocupada_desde: Date | null }[]>`
      SELECT sucursal_id, ocupada_desde FROM public.mesa
      WHERE  id = ${mesaId} AND restaurante_id = ${restaurant.id}
    `;
      if (
        !table ||
        table.sucursal_id === null ||
        !canAccessBranch(c.get("access"), table.sucursal_id)
      ) {
        return fail(c, 404, API_ERROR.NotFound);
      }
      const rounds = await sql<
        {
          id: number;
          pedido_id: number;
          ronda: number;
          estado: string;
          enviado_por: string;
          mesero: string | null;
          created_at: Date;
          pedido_codigo: string | null;
        }[]
      >`
      SELECT c.id, c.pedido_id, c.ronda, c.estado, c.enviado_por, w.nombre AS mesero,
             c.created_at, p.pedido_codigo
      FROM   public.pedido_comanda c
      JOIN   public.pedidos p ON p.id = c.pedido_id
      LEFT   JOIN public.meseros w ON w.id = c.mesero_id
      WHERE  p.mesa_id = ${mesaId} AND p.restaurante_id = ${restaurant.id}
        AND  (${table.ocupada_desde}::timestamp IS NULL OR p.created_at >= ${table.ocupada_desde})
      ORDER  BY c.created_at, c.id
    `;
      const ids = rounds.map((round) => round.id);
      const lines = ids.length
        ? await sql<
            {
              id: number;
              comanda_id: number;
              destino: string;
              estado: string;
              linea: Record<string, unknown>;
              total_centimos: number;
              anulada_motivo: string | null;
            }[]
          >`
          SELECT id, comanda_id, destino, estado, linea, total_centimos, anulada_motivo
          FROM   public.pedido_linea WHERE comanda_id IN ${sql(ids)} ORDER BY id
        `
        : [];
      const jobs = ids.length
        ? await sql<{ comanda_id: number; destino: string; estado: string; n: number }[]>`
          SELECT comanda_id, destino, estado, count(*)::int AS n
          FROM   public.print_job WHERE comanda_id IN ${sql(ids)} AND tipo = 'comanda'
          GROUP  BY comanda_id, destino, estado
        `
        : [];
      return c.json({
        comandas: rounds.map((round) => ({
          id: round.id,
          pedido_id: round.pedido_id,
          pedido_codigo: round.pedido_codigo,
          ronda: round.ronda,
          estado: round.estado,
          enviado_por: round.enviado_por,
          mesero: round.mesero,
          hora: round.created_at.toISOString(),
          lineas: lines
            .filter((line) => line.comanda_id === round.id)
            .map((line) => ({
              id: line.id,
              destino: line.destino,
              estado: line.estado,
              cantidad: Number(line.linea.quantity ?? 1),
              nombre: String(line.linea.item_name ?? "Producto"),
              variante: line.linea.variant_name ? String(line.linea.variant_name) : null,
              total: line.total_centimos / 100,
              anulada_motivo: line.anulada_motivo,
            })),
          impresion: jobs
            .filter((job) => job.comanda_id === round.id)
            .map((job) => ({ destino: job.destino, estado: job.estado, trabajos: job.n })),
        })),
      });
    },
  );

  // Anular una línea ya enviada (ticket de ANULACIÓN al destino; nunca se borra).
  app.post(
    "/:slug/lineas/:id/anular",
    requirePermission(deps, PERMISSION.OrdersCancel),
    async (c) => {
      const restaurant = c.get("restaurant");
      const access = c.get("access");
      const id = idParam(c);
      const parsed = voidSchema.safeParse(await c.req.json().catch(() => null));
      if (id === null || !parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
      const result = await voidLine(
        sql,
        restaurant.id,
        id,
        parsed.data.motivo,
        c.get("user").userId,
        (branchId) => canAccessBranch(access, branchId),
      );
      if (!result.ok) return c.json({ error: result.error }, result.status);
      await record(c, `${PERMISSION.OrdersCancel}.linea`, "pedido_linea", id, {
        motivo: parsed.data.motivo,
      });
      return c.json({ id: result.lineaId, trabajos: result.trabajos });
    },
  );

  // Reimprimir una comanda (sale marcada COPIA; no crea otra comanda).
  app.post(
    "/:slug/comandas/:id/reimprimir",
    requirePermission(deps, PERMISSION.OrdersView),
    async (c) => {
      const restaurant = c.get("restaurant");
      const access = c.get("access");
      const id = idParam(c);
      const parsed = reprintSchema.safeParse(await c.req.json().catch(() => ({})));
      if (id === null || !parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
      const destino = parsed.data.destino ?? null;
      if (destino !== null && !isPrintDestination(destino))
        return fail(c, 400, API_ERROR.InvalidBody);
      const result = await reprintComanda(
        sql,
        restaurant.id,
        id,
        destino,
        c.get("user").userId,
        (branchId) => canAccessBranch(access, branchId),
      );
      if (!result.ok) return c.json({ error: result.error }, result.status);
      await record(c, "comanda.reimprimir", "pedido_comanda", id, { copia: result.copiaN });
      return c.json({ trabajos: result.trabajos, copia: result.copiaN });
    },
  );

  // Marcar una ronda como servida (cada ronda tiene su propio estado, la cuenta sigue abierta).
  app.post(
    "/:slug/comandas/:id/servida",
    requirePermission(deps, PERMISSION.OrdersChangeStatus),
    async (c) => {
      const restaurant = c.get("restaurant");
      const id = idParam(c);
      if (id === null) return fail(c, 404, API_ERROR.NotFound);
      const [row] = await sql<{ sucursal_id: number | null }[]>`
      SELECT p.sucursal_id FROM public.pedido_comanda k
      JOIN   public.pedidos p ON p.id = k.pedido_id
      WHERE  k.id = ${id} AND k.restaurante_id = ${restaurant.id}
    `;
      if (!row || row.sucursal_id === null || !canAccessBranch(c.get("access"), row.sucursal_id)) {
        return fail(c, 404, API_ERROR.NotFound);
      }
      await sql`
      UPDATE public.pedido_comanda SET estado = 'servida', servida_at = COALESCE(servida_at, now())
      WHERE  id = ${id} AND restaurante_id = ${restaurant.id}
    `;
      return c.json({ id, estado: "servida" });
    },
  );

  // «Pasado al TPV» (modo convive_tpv): el pedido digital ya está en el TPV del local.
  app.post(
    "/:slug/orders/:id/pasado-tpv",
    requirePermission(deps, PERMISSION.OrdersChangeStatus),
    async (c) => {
      const restaurant = c.get("restaurant");
      const id = idParam(c);
      const parsed = passToPosSchema.safeParse(await c.req.json().catch(() => ({})));
      if (id === null || !parsed.success) return fail(c, 400, API_ERROR.InvalidBody);
      const config = await loadConfig(sql, restaurant.id);
      if (!operationRulesOf(config).passToPos) {
        return c.json({ error: "pos_mode_disabled" }, 409);
      }
      const [order] = await sql<{ sucursal_id: number | null; estado: string }[]>`
      SELECT sucursal_id, estado FROM public.pedidos
      WHERE  id = ${id} AND restaurante_id = ${restaurant.id}
    `;
      if (
        !order ||
        order.sucursal_id === null ||
        !canAccessBranch(c.get("access"), order.sucursal_id)
      ) {
        return fail(c, 404, API_ERROR.NotFound);
      }
      if (order.estado === ORDER_STATUS.Cancelled || order.estado === ORDER_STATUS.Expired) {
        return c.json({ error: "order_not_active" }, 409);
      }
      const inserted = await sql<{ pedido_id: number }[]>`
      INSERT INTO public.pedido_pasado_tpv (pedido_id, restaurante_id, referencia, marcado_por)
      VALUES (${id}, ${restaurant.id}, ${parsed.data.referencia ?? null}, ${c.get("user").userId})
      ON CONFLICT (pedido_id) DO NOTHING
      RETURNING pedido_id
    `;
      if (inserted.length > 0) await record(c, "pedido.pasado_tpv", "pedido", id, {});
      return c.json({ pedido_id: id, marcado: true }, inserted.length > 0 ? 201 : 200);
    },
  );

  // Lista de pendientes de pasar al TPV (pedidos digitales aún sin marcar).
  app.get("/:slug/tpv/pendientes", requirePermission(deps, PERMISSION.OrdersView), async (c) => {
    const restaurant = c.get("restaurant");
    const access = c.get("access");
    const tpvChannels = operationRulesOf(await loadConfig(sql, restaurant.id)).tpvChannels;
    const rows = await sql<
      {
        id: number;
        pedido_codigo: string | null;
        canal: string | null;
        estado: string;
        metodo_pago: string | null;
        total: string;
        created_at: Date;
        sucursal_id: number | null;
      }[]
    >`
      SELECT p.id, p.pedido_codigo, p.canal, p.estado, p.metodo_pago, p.total, p.created_at, p.sucursal_id
      FROM   public.pedidos p
      WHERE  p.restaurante_id = ${restaurant.id}
        AND  p.canal IN ${sql([...tpvChannels])}
        AND  p.estado NOT IN ('cancelado', 'expirado', 'en_curso')
        AND  NOT EXISTS (SELECT 1 FROM public.pedido_pasado_tpv t WHERE t.pedido_id = p.id)
      ORDER  BY p.created_at
      LIMIT  200
    `;
    return c.json({
      pendientes: rows
        .filter((row) => row.sucursal_id !== null && canAccessBranch(access, row.sucursal_id))
        .map((row) => ({
          id: row.id,
          pedido_codigo: row.pedido_codigo,
          canal: row.canal,
          estado: row.estado,
          metodo_pago: row.metodo_pago,
          total: Number(row.total),
          hora: row.created_at.toISOString(),
        })),
    });
  });
}
