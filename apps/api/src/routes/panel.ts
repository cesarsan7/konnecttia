import { authorize, branchFilter, can, canAccessBranch, PERMISSION } from "@konnecttia/access";
import { isOrderStatus, ORDER_STATUS, PAYMENT_STATUS, TRIAL_STATE } from "@konnecttia/domain";
import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps, AppEnv } from "../context";
import { emailPayload } from "../lib/customer-email";
import { API_ERROR, fail } from "../lib/http";
import { canSeeMemberEmails, displayName } from "../lib/member-name";
import { requireMember, requirePermission } from "../middleware/auth";
import { resolveRestaurant } from "../middleware/tenant";
import { audit } from "../repositories/access";
import { changeOrderStatus } from "../repositories/order-status";
import { OUTBOX_EVENT } from "../repositories/orders";
import { loadSalesOverview, parseReportRange } from "../repositories/reports";
import { busyModeSettings, loadConfig } from "../repositories/restaurants";
import { loadPlatformConfig, loadTrial } from "../repositories/trial";
import { registerActivityRoutes } from "./panel-activity";
import { registerAgentSettingsRoutes } from "./panel-agent-settings";
import { registerBillingRoutes } from "./panel-billing";
import { registerCashRoutes } from "./panel-cash";
import { registerComandaRoutes } from "./panel-comandas";
import { registerCustomerRoutes } from "./panel-customers";
import { registerDeliveryRoutes } from "./panel-delivery";
import { registerDriverRoutes } from "./panel-drivers";
import { registerHandoffRoutes } from "./panel-handoffs";
import { registerIncidentRoutes } from "./panel-incidents";
import { registerMenuRoutes } from "./panel-menu";
import { registerOnboardingRoutes } from "./panel-onboarding";
import { registerManualOrderRoutes } from "./panel-orders";
import { registerOrderListRoutes } from "./panel-orders-list";
import { registerPrintingRoutes } from "./panel-printing";
import { registerProofRoutes } from "./panel-proofs";
import { registerPushRoutes } from "./panel-push";
import { registerRoleRoutes } from "./panel-roles";
import { registerSettingsRoutes } from "./panel-settings";
import { registerStreamRoutes } from "./panel-stream";
import { registerSupportLogRoutes } from "./panel-support-log";
import { registerTableRoutes } from "./panel-tables";
import { registerTeamRoutes } from "./panel-team";
import { registerWaiterRoutes } from "./panel-waiters";

const PAGE_SIZE = 100;

const statusBodySchema = z.object({ estado: z.string().refine(isOrderStatus) });

const paymentBodySchema = z.object({
  /** Método con el que se cobró (cuenta de mesa sin método al pedir). */
  metodo_pago: z.string().trim().min(1).max(40).optional(),
  estado_pago: z.enum([PAYMENT_STATUS.Paid, PAYMENT_STATUS.Rejected]),
});

/** Estados que siguen en marcha: el tablero los muestra siempre, aunque sean de ayer. */
const ACTIVE_STATES = [
  ORDER_STATUS.Received,
  ORDER_STATUS.PendingPayment,
  ORDER_STATUS.Confirmed,
  ORDER_STATUS.Paid,
  ORDER_STATUS.Preparing,
  ORDER_STATUS.Ready,
  ORDER_STATUS.OnTheWay,
];
/** Horas durante las que el tablero sigue mostrando los pedidos entregados o cancelados. */
const BOARD_CLOSED_HOURS = 12;

const busyModeSchema = z.object({
  minutos_extra: z.number().int().min(1).max(240),
  /** Se ignora: la duración la fija modo_ocupado_duracion_minutos. Se acepta por compatibilidad. */
  duracion_minutos: z.number().int().min(5).max(720).optional(),
  servicio: z.enum(["recogida", "reparto", "ambos"]).default("ambos"),
  motivo: z.string().trim().max(200).optional(),
});

/** Estados que no cuentan como venta. */
const NOT_A_SALE = [ORDER_STATUS.InCart, ORDER_STATUS.Cancelled, ORDER_STATUS.Expired];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_REPORT_DAYS = 366;

function parseBranchQuery(value: string | undefined): number | null | "invalid" {
  if (value === undefined) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : "invalid";
}

/** Panel del restaurante. Toda ruta exige membresía y un permiso concreto. */
export function panelRoutes(deps: AppDeps) {
  const app = new Hono<AppEnv>();
  app.use("/:slug/*", resolveRestaurant(deps), requireMember(deps));
  registerMenuRoutes(app, deps);
  registerSettingsRoutes(app, deps);
  registerDeliveryRoutes(app, deps);
  registerDriverRoutes(app, deps);
  registerTeamRoutes(app, deps);
  registerRoleRoutes(app, deps);
  registerManualOrderRoutes(app, deps);
  registerOnboardingRoutes(app, deps);
  registerOrderListRoutes(app, deps);
  registerProofRoutes(app, deps);
  registerCustomerRoutes(app, deps);
  registerIncidentRoutes(app, deps);
  registerHandoffRoutes(app, deps);
  registerAgentSettingsRoutes(app, deps);
  registerStreamRoutes(app, deps);
  registerWaiterRoutes(app, deps);
  registerActivityRoutes(app, deps);
  registerTableRoutes(app, deps);
  registerComandaRoutes(app, deps);
  registerCashRoutes(app, deps);
  registerPrintingRoutes(app, deps);
  registerBillingRoutes(app, deps);
  registerPushRoutes(app, deps);
  registerSupportLogRoutes(app, deps);

  app.get("/:slug/orders", requirePermission(deps, PERMISSION.OrdersView), async (c) => {
    const restaurant = c.get("restaurant");
    const estado = c.req.query("estado");
    if (estado !== undefined && !isOrderStatus(estado)) {
      return fail(c, 400, API_ERROR.InvalidBody, { field: "estado" });
    }
    const requested = parseBranchQuery(c.req.query("local"));
    if (requested === "invalid") {
      return fail(c, 400, API_ERROR.InvalidBody, { field: "local" });
    }
    // Cada usuario solo ve los pedidos de sus locales.
    const branches = branchFilter(c.get("access"), requested);
    if (branches !== null && branches.length === 0) {
      return fail(c, 403, API_ERROR.Forbidden, { reason: "branch_out_of_scope" });
    }
    // «tablero»: pedidos en marcha (de cualquier fecha) y los cerrados de las últimas horas.
    const board = c.req.query("vista") === "tablero";
    const now = deps.now();
    const rows = await deps.sql`
      SELECT p.id, p.pedido_codigo, p.estado, p.estado_pago, p.tipo_despacho, p.canal,
             p.nombre_pedido, p.telefono, p.direccion, p.items, p.subtotal, p.costo_envio,
             p.total, p.metodo_pago, p.tiempo_estimado, p.notas,
             p.created_at AT TIME ZONE 'UTC' AS created_at,
             p.updated_at AT TIME ZONE 'UTC' AS updated_at,
             p.sucursal_id, s.nombre AS local_nombre, p.mesa_id, me.nombre AS mesa_nombre,
             mw.nombre AS mesero_nombre,
             pr.membership_id::int AS repartidor_id, pr.repartidor_email,
             COALESCE(dm.apodo, dm.nombre) AS repartidor_nombre,
             pr.salida_at, pr.entregado_at,
             (SELECT count(*)::int FROM public.pedido_justificante j WHERE j.pedido_id = p.id)
               AS justificantes,
             (SELECT count(*)::int FROM public.pedido_foto_entrega f WHERE f.pedido_id = p.id)
               AS fotos_entrega,
             EXISTS (SELECT 1 FROM public.pedido_estado_log l
                     WHERE  l.pedido_id = p.id AND l.estado_nuevo = ${ORDER_STATUS.Cancelled}
                       AND  l.origen = 'cliente') AS cancelado_por_cliente,
             (SELECT count(*)::int FROM public.pedido_incidencia i
              WHERE  i.pedido_id = p.id AND i.estado = 'abierta') AS incidencias_abiertas
      FROM   public.pedidos p
      LEFT   JOIN public.sucursal s ON s.id = p.sucursal_id
      LEFT   JOIN public.mesa me    ON me.id = p.mesa_id
      LEFT   JOIN public.meseros mw ON mw.id = p.mesero_id AND mw.restaurante_id = p.restaurante_id
      LEFT   JOIN public.pedido_reparto pr ON pr.pedido_id = p.id
      LEFT   JOIN public.local_memberships dm ON dm.id = pr.membership_id
      WHERE  p.restaurante_id = ${restaurant.id}
        AND  (${estado ?? null}::text IS NULL OR p.estado = ${estado ?? null})
        AND  p.estado <> ${ORDER_STATUS.InCart}
        ${branches === null ? deps.sql`` : deps.sql`AND p.sucursal_id IN ${deps.sql(branches)}`}
        ${
          board
            ? deps.sql`AND (p.estado IN ${deps.sql(ACTIVE_STATES)}
                OR COALESCE(p.updated_at, p.created_at) >
                   (${now}::timestamptz AT TIME ZONE 'UTC') - make_interval(hours => ${BOARD_CLOSED_HOURS}))`
            : deps.sql``
        }
      ORDER  BY p.created_at DESC
      LIMIT  ${PAGE_SIZE}
    `;
    // El email del repartidor solo lo ven quienes pueden ver el equipo; el resto ve su nombre.
    const emails = canSeeMemberEmails(c.get("access"));
    const pedidos = rows.map((row) => (emails ? row : { ...row, repartidor_email: null }));
    return c.json({ pedidos, ahora: now.toISOString() });
  });

  app.patch(
    "/:slug/orders/:id/status",
    requirePermission(deps, PERMISSION.OrdersChangeStatus),
    async (c) => {
      const restaurant = c.get("restaurant");
      const user = c.get("user");
      const id = Number.parseInt(c.req.param("id"), 10);
      if (!Number.isSafeInteger(id) || id < 1) {
        return fail(c, 400, API_ERROR.InvalidBody, { field: "id" });
      }
      const parsed = statusBodySchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return fail(c, 400, API_ERROR.InvalidBody, { field: "estado" });
      }
      const target = parsed.data.estado;

      const result = await changeOrderStatus(deps.sql, {
        restaurantId: restaurant.id,
        orderId: id,
        target,
        origin: "panel",
        actor: user.email ?? user.userId,
        // Un pedido de otro local se trata como inexistente para no revelar nada.
        allowed: (order) => canAccessBranch(c.get("access"), order.sucursal_id),
      });

      if (result.kind === "not_found") {
        return fail(c, 404, API_ERROR.OrderNotFound);
      }
      if (result.kind === "out_of_scope") {
        await audit(deps.sql, {
          restauranteId: restaurant.id,
          actorTipo: "usuario",
          actorId: user.userId,
          accion: "orders.change_status",
          recursoTipo: "pedido",
          recursoId: String(id),
          resultado: "denegado",
          detalle: { motivo: "branch_out_of_scope" },
          requestId: c.get("requestId"),
        });
        return fail(c, 404, API_ERROR.OrderNotFound);
      }
      await audit(deps.sql, {
        restauranteId: restaurant.id,
        actorTipo: "usuario",
        actorId: user.userId,
        accion: "orders.change_status",
        recursoTipo: "pedido",
        recursoId: String(id),
        resultado: result.kind === "updated" ? "ok" : "denegado",
        detalle: { desde: result.from, hacia: target },
        requestId: c.get("requestId"),
      });
      if (result.kind === "rejected") {
        return fail(c, 422, API_ERROR.InvalidTransition, {
          from: result.from,
          to: target,
          reason: result.error,
        });
      }
      return c.json({ id, estado: target });
    },
  );

  // Locales que el usuario puede ver (para el selector de local del panel).
  app.get("/:slug/locales", requirePermission(deps, PERMISSION.OrdersView), async (c) => {
    const restaurant = c.get("restaurant");
    const branches = branchFilter(c.get("access"));
    const rows = await deps.sql`
      SELECT s.id, s.nombre, s.slug, s.direccion, s.telefono, s.es_principal AS principal, s.activo,
             s.acepta_recogida AS recogida, s.acepta_reparto AS reparto,
             (SELECT json_build_object('minutos_extra', m.minutos_extra, 'servicio', m.servicio,
                                       'hasta', m.hasta)
              FROM   public.modo_ocupado m
              WHERE  m.restaurante_id = s.restaurante_id AND m.sucursal_id = s.id
                AND  m.finalizado_at IS NULL AND m.desde <= ${deps.now()} AND m.hasta > ${deps.now()}
              ORDER  BY m.hasta DESC
              LIMIT  1) AS modo_ocupado
      FROM   public.sucursal s
      WHERE  s.restaurante_id = ${restaurant.id}
        ${branches === null ? deps.sql`` : deps.sql`AND s.id IN ${deps.sql(branches)}`}
      ORDER  BY s.es_principal DESC, s.nombre
    `;
    return c.json({ locales: rows });
  });

  /**
   * Ventas por local entre dos fechas (ambas incluidas). Base para analítica, inventario y
   * compras por local. Respeta el alcance por locales del usuario.
   */
  app.get("/:slug/reports/sales", requirePermission(deps, PERMISSION.AnalyticsView), async (c) => {
    const restaurant = c.get("restaurant");
    const desde = c.req.query("desde") ?? "";
    const hasta = c.req.query("hasta") ?? "";
    const from = Date.parse(`${desde}T00:00:00Z`);
    const to = Date.parse(`${hasta}T00:00:00Z`);
    if (
      !DATE_PATTERN.test(desde) ||
      !DATE_PATTERN.test(hasta) ||
      Number.isNaN(from) ||
      Number.isNaN(to) ||
      to < from ||
      (to - from) / 86_400_000 > MAX_REPORT_DAYS
    ) {
      return fail(c, 400, API_ERROR.InvalidBody, { field: "desde/hasta" });
    }
    const requested = parseBranchQuery(c.req.query("local"));
    if (requested === "invalid") {
      return fail(c, 400, API_ERROR.InvalidBody, { field: "local" });
    }
    const branches = branchFilter(c.get("access"), requested);
    if (branches !== null && branches.length === 0) {
      return fail(c, 403, API_ERROR.Forbidden, { reason: "branch_out_of_scope" });
    }
    const rows = await deps.sql<
      {
        sucursal_id: number;
        local: string;
        pedidos: number;
        ventas: string;
        ticket_medio: string;
        pendientes_pago: number;
        recogida: number;
        reparto: number;
        web: number;
        whatsapp: number;
      }[]
    >`
      SELECT s.id AS sucursal_id, s.nombre AS local,
             count(p.id)::int                                            AS pedidos,
             COALESCE(sum(p.total), 0)                                   AS ventas,
             COALESCE(round(avg(p.total), 2), 0)                         AS ticket_medio,
             count(p.id) FILTER (WHERE p.estado_pago = 'pendiente')::int AS pendientes_pago,
             count(p.id) FILTER (WHERE p.tipo_despacho = 'retiro')::int   AS recogida,
             count(p.id) FILTER (WHERE p.tipo_despacho = 'delivery')::int AS reparto,
             count(p.id) FILTER (WHERE p.canal = 'web')::int              AS web,
             count(p.id) FILTER (WHERE p.canal = 'whatsapp')::int         AS whatsapp
      FROM   public.sucursal s
      LEFT   JOIN public.pedidos p
             ON  p.sucursal_id = s.id
             AND p.restaurante_id = ${restaurant.id}
             AND p.estado NOT IN ${deps.sql(NOT_A_SALE)}
             AND p.created_at >= ((${desde}::date)::timestamp AT TIME ZONE ${restaurant.zonaHoraria}) AT TIME ZONE 'UTC'
             AND p.created_at <  ((${hasta}::date + 1)::timestamp AT TIME ZONE ${restaurant.zonaHoraria}) AT TIME ZONE 'UTC'
      WHERE  s.restaurante_id = ${restaurant.id}
        ${branches === null ? deps.sql`` : deps.sql`AND s.id IN ${deps.sql(branches)}`}
      GROUP  BY s.id, s.nombre, s.es_principal
      ORDER  BY s.es_principal DESC, s.nombre
    `;
    const locales = rows.map((row) => ({
      ...row,
      ventas: Number(row.ventas),
      ticket_medio: Number(row.ticket_medio),
    }));
    return c.json({
      desde,
      hasta,
      locales,
      total: {
        pedidos: locales.reduce((sum, row) => sum + row.pedidos, 0),
        ventas: Math.round(locales.reduce((sum, row) => sum + row.ventas, 0) * 100) / 100,
      },
    });
  });

  /**
   * «Modo ocupado» de un local: suma minutos al tiempo estimado durante un rato (como el de
   * Deliveroo). Solo para usuarios con alcance sobre ese local.
   */
  app.post(
    "/:slug/locales/:id/modo-ocupado",
    requirePermission(deps, PERMISSION.OrdersChangeStatus),
    async (c) => {
      const restaurant = c.get("restaurant");
      const user = c.get("user");
      const branchId = Number(c.req.param("id"));
      if (!Number.isSafeInteger(branchId) || !canAccessBranch(c.get("access"), branchId)) {
        return fail(c, 404, API_ERROR.BranchNotAvailable);
      }
      const parsed = busyModeSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return fail(c, 400, API_ERROR.InvalidBody, {
          field: parsed.error.issues[0]?.path.join("."),
        });
      }
      const body = parsed.data;
      // Las opciones y la duración son las del restaurante (restaurante_config).
      const settings = busyModeSettings(await loadConfig(deps.sql, restaurant.id));
      if (!settings) {
        return fail(c, 409, API_ERROR.InvalidBody, { reason: "busy_mode_not_configured" });
      }
      if (!settings.opciones.includes(body.minutos_extra)) {
        return fail(c, 400, API_ERROR.InvalidBody, { field: "minutos_extra" });
      }
      const now = deps.now();
      const until = new Date(now.getTime() + settings.duracion_minutos * 60_000);
      const rows = await deps.sql<{ id: number }[]>`
        INSERT INTO public.modo_ocupado
          (restaurante_id, sucursal_id, servicio, minutos_extra, desde, hasta, motivo, creado_por)
        SELECT ${restaurant.id}, s.id, ${body.servicio}, ${body.minutos_extra}, ${now}, ${until},
               ${body.motivo ?? null}, ${user.email ?? user.userId}
        FROM   public.sucursal s
        WHERE  s.id = ${branchId} AND s.restaurante_id = ${restaurant.id}
        RETURNING id
      `;
      if (rows.length === 0) {
        return fail(c, 404, API_ERROR.BranchNotAvailable);
      }
      await audit(deps.sql, {
        restauranteId: restaurant.id,
        actorTipo: "usuario",
        actorId: user.userId,
        accion: "locales.modo_ocupado.activar",
        recursoTipo: "sucursal",
        recursoId: String(branchId),
        resultado: "ok",
        detalle: { minutos_extra: body.minutos_extra, hasta: until.toISOString() },
        requestId: c.get("requestId"),
      });
      return c.json(
        { id: rows[0]?.id, minutos_extra: body.minutos_extra, hasta: until.toISOString() },
        201,
      );
    },
  );

  app.delete(
    "/:slug/locales/:id/modo-ocupado",
    requirePermission(deps, PERMISSION.OrdersChangeStatus),
    async (c) => {
      const restaurant = c.get("restaurant");
      const user = c.get("user");
      const branchId = Number(c.req.param("id"));
      if (!Number.isSafeInteger(branchId) || !canAccessBranch(c.get("access"), branchId)) {
        return fail(c, 404, API_ERROR.BranchNotAvailable);
      }
      const ended = await deps.sql`
        UPDATE public.modo_ocupado SET finalizado_at = ${deps.now()}
        WHERE  restaurante_id = ${restaurant.id} AND sucursal_id = ${branchId}
          AND  finalizado_at IS NULL AND hasta > ${deps.now()}
      `;
      await audit(deps.sql, {
        restauranteId: restaurant.id,
        actorTipo: "usuario",
        actorId: user.userId,
        accion: "locales.modo_ocupado.finalizar",
        recursoTipo: "sucursal",
        recursoId: String(branchId),
        resultado: "ok",
        detalle: { finalizados: ended.count },
        requestId: c.get("requestId"),
      });
      return c.json({ finalizados: ended.count });
    },
  );

  /**
   * Confirma (o rechaza) el cobro de un pedido con pago diferido (transferencia, Bizum). Si el
   * pedido estaba en «pendiente_pago», pasa a «pagado». El estado del pedido no se toca en otro caso.
   */
  app.patch(
    "/:slug/orders/:id/pago",
    requirePermission(deps, PERMISSION.OrdersUpdate),
    async (c) => {
      const restaurant = c.get("restaurant");
      const user = c.get("user");
      const id = Number.parseInt(c.req.param("id"), 10);
      if (!Number.isSafeInteger(id) || id < 1) {
        return fail(c, 400, API_ERROR.InvalidBody, { field: "id" });
      }
      const parsed = paymentBodySchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return fail(c, 400, API_ERROR.InvalidBody, { field: "estado_pago" });
      }
      const target = parsed.data.estado_pago;

      const result = await deps.sql.begin(async (tx) => {
        const rows = await tx<
          {
            id: number;
            estado: string;
            estado_pago: string;
            metodo_pago: string | null;
            sucursal_id: number | null;
            email_cliente: string | null;
          }[]
        >`
          SELECT id, estado, estado_pago, metodo_pago, sucursal_id, email_cliente
          FROM   public.pedidos
          WHERE  id = ${id} AND restaurante_id = ${restaurant.id}
          FOR UPDATE
        `;
        const order = rows[0];
        if (!order || !canAccessBranch(c.get("access"), order.sucursal_id)) {
          return { kind: "not_found" as const };
        }
        if (order.estado_pago !== PAYMENT_STATUS.Pending) {
          return { kind: "rejected" as const, from: order.estado_pago };
        }
        // Cuenta de mesa sin método: se elige al cobrar. Un método ya guardado no se pisa.
        const chosenMethod = order.metodo_pago ?? parsed.data.metodo_pago ?? null;
        if (target === PAYMENT_STATUS.Paid && chosenMethod === null) {
          return { kind: "method_required" as const };
        }
        if (
          chosenMethod !== null &&
          order.metodo_pago === null &&
          !restaurant.paymentMethods.includes(chosenMethod)
        ) {
          return { kind: "method_invalid" as const };
        }
        const nextStatus =
          target === PAYMENT_STATUS.Paid && order.estado === ORDER_STATUS.PendingPayment
            ? ORDER_STATUS.Paid
            : order.estado;
        await tx`SELECT set_config('app.origen', 'panel', true), set_config('app.actor', ${user.email ?? user.userId}, true)`;
        await tx`
          UPDATE public.pedidos
          SET    estado_pago = ${target}, estado = ${nextStatus}, updated_at = now(),
                 metodo_pago = COALESCE(metodo_pago, ${chosenMethod})
          WHERE  id = ${id} AND restaurante_id = ${restaurant.id}
        `;
        if (nextStatus !== order.estado) {
          await tx`
            INSERT INTO public.outbox_evento
              (restaurante_id, tipo, agregado_tipo, agregado_id, payload, clave_idempotencia)
            VALUES (
              ${restaurant.id}, ${OUTBOX_EVENT.OrderStatusChanged}, 'pedido', ${String(id)},
              ${tx.json({ pedido_id: id, desde: order.estado, hacia: nextStatus, ...emailPayload(order.email_cliente) })},
              ${`${OUTBOX_EVENT.OrderStatusChanged}:${id}:${order.estado}:${nextStatus}`}
            )
            ON CONFLICT (clave_idempotencia) DO NOTHING
          `;
        }
        return { kind: "updated" as const, from: order.estado_pago, estado: nextStatus };
      });

      if (result.kind === "method_required" || result.kind === "method_invalid") {
        return fail(c, 400, API_ERROR.InvalidBody, { field: "metodo_pago" });
      }
      if (result.kind === "not_found") {
        return fail(c, 404, API_ERROR.OrderNotFound);
      }
      await audit(deps.sql, {
        restauranteId: restaurant.id,
        actorTipo: "usuario",
        actorId: user.userId,
        accion: "orders.payment",
        recursoTipo: "pedido",
        recursoId: String(id),
        resultado: result.kind === "updated" ? "ok" : "denegado",
        detalle: { desde: result.from, hacia: target },
        requestId: c.get("requestId"),
      });
      if (result.kind === "rejected") {
        return fail(c, 422, API_ERROR.InvalidTransition, {
          from: result.from,
          to: target,
          reason: "payment_not_pending",
        });
      }
      return c.json({ id, estado_pago: target, estado: result.estado });
    },
  );

  /**
   * Lo que el usuario puede hacer en este restaurante: el panel lo usa para mostrar u ocultar
   * secciones y botones. La API vuelve a comprobar cada permiso en cada petición.
   */
  app.get("/:slug/acceso", async (c) => {
    const restaurant = c.get("restaurant");
    const user = c.get("user");
    const access = c.get("access");
    const roles = await deps.sql<{ code: string; nombre: string }[]>`
      SELECT r.code, r.nombre
      FROM   public.local_memberships m
      JOIN   public.membresia_rol mr ON mr.membership_id = m.id
      JOIN   public.rol r            ON r.id = mr.rol_id
      WHERE  m.user_id = ${user.userId}::uuid AND m.restaurante_id = ${restaurant.id}
      ORDER  BY r.id
    `;
    const [profile] = await deps.sql<{ nombre: string | null; apodo: string | null }[]>`
      SELECT nombre, apodo FROM public.local_memberships
      WHERE  user_id = ${user.userId}::uuid AND restaurante_id = ${restaurant.id}
    `;
    const config = await loadConfig(deps.sql, restaurant.id);
    // Prueba gratuita: el banner del panel. Convertida o sin prueba (los de siempre): null.
    const trial = await loadTrial(deps.sql, restaurant.id, deps.now());
    const prueba =
      trial && trial.estado !== TRIAL_STATE.Converted
        ? {
            estado: trial.estado,
            dias_restantes: trial.diasRestantes,
            pedidos_restantes: trial.pedidosRestantes,
            acepta_pedidos: trial.aceptaPedidos,
            contacto: (await loadPlatformConfig(deps.sql)).contactEmail,
          }
        : null;
    return c.json({
      prueba,
      ajustes: { modo_ocupado: busyModeSettings(config) },
      // El email es el de la propia persona; `mostrar` (apodo o nombre) es lo que enseña el panel.
      usuario: {
        email: user.email,
        nombre: profile?.nombre ?? null,
        apodo: profile?.apodo ?? null,
        mostrar: displayName(profile?.apodo ?? null, profile?.nombre ?? null),
      },
      restaurante: {
        nombre: restaurant.nombre,
        slug: restaurant.slug,
        zona_horaria: restaurant.zonaHoraria,
      },
      roles,
      // Modo soporte de Konnecttia (solo lectura): el panel lo avisa con una banda.
      soporte: c.get("support")
        ? {
            restaurante_id: restaurant.id,
            expira_en: c.get("support")?.expiraEn.toISOString(),
            motivo: c.get("support")?.motivo,
          }
        : null,
      permisos: [...access.permissions].filter(
        (permission) => authorize(access, permission).allowed,
      ),
      modulos: [...access.activeModules],
      locales: access.branchScope === "all" ? "todos" : [...access.branchScope],
    });
  });

  /**
   * Estadísticas de un periodo (fechas en la zona horaria del restaurante, ambas incluidas) y
   * comparación con el periodo anterior de la misma duración.
   */
  app.get(
    "/:slug/reports/overview",
    requirePermission(deps, PERMISSION.AnalyticsView),
    async (c) => {
      const restaurant = c.get("restaurant");
      const range = parseReportRange(c.req.query("desde"), c.req.query("hasta"));
      if (!range) {
        return fail(c, 400, API_ERROR.InvalidBody, { field: "desde/hasta" });
      }
      const requested = parseBranchQuery(c.req.query("local"));
      if (requested === "invalid") {
        return fail(c, 400, API_ERROR.InvalidBody, { field: "local" });
      }
      const branches = branchFilter(c.get("access"), requested);
      if (branches !== null && branches.length === 0) {
        return fail(c, 403, API_ERROR.Forbidden, { reason: "branch_out_of_scope" });
      }
      // «Por mesero» y «Por repartidor» solo se calculan para quien puede ver mesas / asignar repartos.
      const access = c.get("access");
      const sections = {
        meseros: can(access, PERMISSION.TablesView),
        repartidores: can(access, PERMISSION.DeliveryAssign),
        emails: canSeeMemberEmails(access),
      };
      return c.json(await loadSalesOverview(deps.sql, restaurant, range, branches, sections));
    },
  );

  return app;
}
