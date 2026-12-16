import { createHash, randomBytes } from "node:crypto";
import {
  accountIsOpen,
  checkVoidLine,
  DEFAULT_PRINT_RELAY_SECONDS,
  DIGITAL_CHANNELS,
  FULFILLMENT,
  groupByDestination,
  isPrintDestination,
  mayPrint,
  nextRound,
  OPERATION_MODE,
  type OperationMode,
  ORDER_STATUS,
  operationRules,
  PRINT_DESTINATION,
  PRINT_JOB_TYPE,
  type PrintDestination,
  type PrinterRoute,
  type PrintJobType,
  parseOperationMode,
  priceOrder,
  printersFor,
  printJobKey,
  printsChannel,
  type Quote,
  type RequestedLine,
} from "@konnecttia/domain";
import type { TransactionSql } from "postgres";
import type { AppDeps } from "../context";
import { type Sql, UNIQUE_VIOLATION } from "../lib/db";
import { unavailableItems } from "./branches";
import { loadCatalogForItems } from "./catalog";
import { operationOf } from "./operation";
import { legacyItemsSnapshot, ORDER_CHANNEL } from "./orders";
import { type OrderInput, placeOrder } from "./place-order";
import {
  CONFIG_KEY,
  findRestaurantById,
  loadConfig,
  type Restaurant,
  surchargeRules,
} from "./restaurants";

type Tx = TransactionSql<{ bigint: number }>;

/** Segundos tras los que un trabajo reclamado y sin confirmar vuelve a la cola. */
export const PRINT_CLAIM_TIMEOUT_SECONDS = 60;
/** Intentos de impresión antes de dar un trabajo por fallido. */
export const PRINT_MAX_ATTEMPTS = 5;
/** Trabajos que un equipo reclama de una vez. */
const CLAIM_BATCH = 10;
/** Antigüedad máxima (horas) de un pedido para imprimirse solo: no reimprime el historial. */
const AUTO_PRINT_WINDOW_HOURS = 12;
/** Valores de `impresion_automatica_momento`. */
export const AUTO_PRINT_MOMENT = { Arrival: "llegar", Accept: "aceptar" } as const;
type AutoPrintMoment = (typeof AUTO_PRINT_MOMENT)[keyof typeof AUTO_PRINT_MOMENT];

export const ROUND_ERROR = {
  RoundsDisabled: "rounds_disabled",
  TableNotFound: "table_not_found",
  InvalidItems: "invalid_items",
  Unavailable: "item_not_available",
  OrderRejected: "order_rejected",
} as const;

export async function loadOperationMode(sql: Sql, restauranteId: number): Promise<OperationMode> {
  const config = await loadConfig(sql, restauranteId);
  return parseOperationMode(config.get(CONFIG_KEY.OperationMode));
}

export function autoPrintMoment(config: ReadonlyMap<string, string>): AutoPrintMoment | null {
  const value = config.get(CONFIG_KEY.AutoPrintMoment);
  return value === AUTO_PRINT_MOMENT.Arrival || value === AUTO_PRINT_MOMENT.Accept ? value : null;
}

export function relaySeconds(config: ReadonlyMap<string, string>): number {
  const value = Number(config.get(CONFIG_KEY.PrintRelaySeconds));
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_PRINT_RELAY_SECONDS;
}

export type PrinterRecord = PrinterRoute & {
  readonly restauranteId: number;
  readonly nombre: string;
  readonly tipo: string;
  readonly papelMm: 58 | 80;
  readonly copia: "cocina" | "cliente";
  readonly equipoId: string | null;
  readonly equipoNombre: string | null;
  readonly equipoLatidoAt: Date | null;
  readonly cloudprntMac: string | null;
  readonly cloudprntVistoAt: Date | null;
  readonly cloudprntEstado: string | null;
  readonly sunmiSn: string | null;
  readonly sunmiVistoAt: Date | null;
  readonly sunmiEstado: string | null;
  readonly sunmiConectada: boolean | null;
};

type PrinterRow = {
  id: number;
  restaurante_id: number;
  sucursal_id: number;
  nombre: string;
  tipo: string;
  destinos: string[];
  papel_mm: number;
  copia: string;
  activa: boolean;
  equipo_id: string | null;
  equipo_nombre: string | null;
  equipo_latido_at: Date | null;
  cloudprnt_mac: string | null;
  cloudprnt_visto_at: Date | null;
  cloudprnt_estado: string | null;
  sunmi_sn: string | null;
  sunmi_visto_at: Date | null;
  sunmi_estado: string | null;
  sunmi_conectada: boolean | null;
};

function toPrinter(row: PrinterRow): PrinterRecord {
  return {
    id: row.id,
    restauranteId: row.restaurante_id,
    sucursalId: row.sucursal_id,
    nombre: row.nombre,
    tipo: row.tipo,
    destinos: row.destinos.filter(isPrintDestination),
    papelMm: row.papel_mm === 58 ? 58 : 80,
    copia: row.copia === "cliente" ? "cliente" : "cocina",
    activa: row.activa,
    equipoId: row.equipo_id,
    equipoNombre: row.equipo_nombre,
    equipoLatidoAt: row.equipo_latido_at,
    cloudprntMac: row.cloudprnt_mac,
    cloudprntVistoAt: row.cloudprnt_visto_at,
    cloudprntEstado: row.cloudprnt_estado,
    sunmiSn: row.sunmi_sn,
    sunmiVistoAt: row.sunmi_visto_at,
    sunmiEstado: row.sunmi_estado,
    sunmiConectada: row.sunmi_conectada,
  };
}

export async function loadPrinters(sql: Sql | Tx, restauranteId: number): Promise<PrinterRecord[]> {
  const rows = await sql<PrinterRow[]>`
    SELECT id, restaurante_id, sucursal_id, nombre, tipo, destinos, papel_mm, copia, activa,
           equipo_id, equipo_nombre, equipo_latido_at, cloudprnt_mac, cloudprnt_visto_at,
           cloudprnt_estado, sunmi_sn, sunmi_visto_at, sunmi_estado, sunmi_conectada
    FROM   public.impresora
    WHERE  restaurante_id = ${restauranteId}
    ORDER  BY sucursal_id, id
  `;
  return rows.map(toPrinter);
}

/** Destino de preparación de cada producto (el de su categoría). */
export async function destinationsOfItems(
  sql: Sql | Tx,
  restauranteId: number,
  itemIds: readonly number[],
): Promise<Map<number, PrintDestination>> {
  if (itemIds.length === 0) return new Map();
  const rows = await sql<{ menu_item_id: number; destino: string }[]>`
    SELECT i.menu_item_id, c.destino
    FROM   public.menu_item i
    JOIN   public.menu_category c ON c.menu_category_id = i.menu_category_id
    WHERE  i.restaurante_id = ${restauranteId} AND i.menu_item_id IN ${sql([...itemIds])}
  `;
  return new Map(
    rows.map((row) => [
      row.menu_item_id,
      isPrintDestination(row.destino) ? row.destino : PRINT_DESTINATION.Kitchen,
    ]),
  );
}

type NewLine = {
  readonly itemId: number;
  readonly destino: PrintDestination;
  readonly snapshot: Record<string, unknown>;
  readonly totalCents: number;
  readonly tiempo: number | null;
};

/** Líneas con su destino a partir de un presupuesto ya calculado por el servidor. */
function linesOfQuote(
  quote: Quote,
  destinations: ReadonlyMap<number, PrintDestination>,
  times: readonly (number | null)[],
): NewLine[] {
  const snapshots = legacyItemsSnapshot(quote);
  return quote.lines.map((line, index) => ({
    itemId: line.itemId,
    destino: destinations.get(line.itemId) ?? PRINT_DESTINATION.Kitchen,
    snapshot: snapshots[index] ?? {},
    totalCents: line.lineTotalCents,
    tiempo: times[index] ?? null,
  }));
}

type Origin = { readonly actor: string; readonly meseroId: number | null };

/**
 * Crea la comanda de una ronda con sus líneas y un trabajo de impresión por destino e impresora.
 * Todo en la transacción del llamador. Si `idempotencyKey` ya existe, devuelve la comanda original.
 */
async function persistRound(
  tx: Tx,
  input: {
    readonly restauranteId: number;
    readonly pedidoId: number;
    readonly sucursalId: number;
    readonly lines: readonly NewLine[];
    readonly origin: Origin;
    readonly idempotencyKey: string | null;
    readonly printers: readonly PrinterRecord[];
  },
): Promise<{ comandaId: number; ronda: number; created: boolean; sinImpresora: string[] }> {
  if (input.idempotencyKey) {
    const [existing] = await tx<{ id: number; ronda: number }[]>`
      SELECT id, ronda FROM public.pedido_comanda
      WHERE  restaurante_id = ${input.restauranteId} AND idempotency_key = ${input.idempotencyKey}
    `;
    if (existing) {
      return { comandaId: existing.id, ronda: existing.ronda, created: false, sinImpresora: [] };
    }
  }
  const rounds = await tx<{ ronda: number }[]>`
    SELECT ronda FROM public.pedido_comanda WHERE pedido_id = ${input.pedidoId}
  `;
  const ronda = nextRound(rounds.map((row) => row.ronda));
  const [comanda] = await tx<{ id: number }[]>`
    INSERT INTO public.pedido_comanda
      (restaurante_id, pedido_id, ronda, mesero_id, enviado_por, idempotency_key)
    VALUES (${input.restauranteId}, ${input.pedidoId}, ${ronda}, ${input.origin.meseroId},
            ${input.origin.actor}, ${input.idempotencyKey})
    RETURNING id
  `;
  if (!comanda) throw new Error("El INSERT de la comanda no devolvió filas");
  for (const line of input.lines) {
    await tx`
      INSERT INTO public.pedido_linea
        (restaurante_id, pedido_id, comanda_id, destino, tiempo, menu_item_id, linea, total_centimos)
      VALUES (${input.restauranteId}, ${input.pedidoId}, ${comanda.id}, ${line.destino},
              ${line.tiempo}, ${line.itemId}, ${tx.json(line.snapshot as never)}, ${line.totalCents})
    `;
  }
  const sinImpresora: string[] = [];
  for (const [destino] of groupByDestination(input.lines)) {
    const targets = printersFor(input.printers, input.sucursalId, destino);
    if (targets.length === 0) sinImpresora.push(destino);
    for (const printer of targets) {
      await insertJob(tx, {
        restauranteId: input.restauranteId,
        sucursalId: input.sucursalId,
        pedidoId: input.pedidoId,
        comandaId: comanda.id,
        lineaId: null,
        impresoraId: printer.id,
        destino,
        tipo: PRINT_JOB_TYPE.Comanda,
        copiaN: 0,
        creadoPor: input.origin.actor,
      });
    }
  }
  return { comandaId: comanda.id, ronda, created: true, sinImpresora };
}

async function insertJob(
  tx: Tx | Sql,
  job: {
    readonly restauranteId: number;
    readonly sucursalId: number;
    readonly pedidoId: number;
    readonly comandaId: number | null;
    readonly lineaId: number | null;
    readonly impresoraId: number;
    readonly destino: PrintDestination;
    readonly tipo: PrintJobType;
    readonly copiaN: number;
    readonly creadoPor: string;
  },
): Promise<boolean> {
  const key = printJobKey({
    pedidoId: job.pedidoId,
    comandaId: job.comandaId,
    destino: job.destino,
    impresoraId: job.impresoraId,
    tipo: job.tipo,
    lineaId: job.lineaId,
    copiaN: job.copiaN,
  });
  const inserted = await tx<{ id: number }[]>`
    INSERT INTO public.print_job
      (restaurante_id, sucursal_id, pedido_id, comanda_id, linea_id, impresora_id, destino,
       tipo, clave, copia_n, creado_por)
    VALUES (${job.restauranteId}, ${job.sucursalId}, ${job.pedidoId}, ${job.comandaId},
            ${job.lineaId}, ${job.impresoraId}, ${job.destino}, ${job.tipo}, ${key},
            ${job.copiaN}, ${job.creadoPor})
    ON CONFLICT (clave) DO NOTHING
    RETURNING id
  `;
  return inserted.length > 0;
}

export type SendRoundInput = {
  readonly mesaId: number;
  readonly sucursalId: number;
  readonly lines: readonly (RequestedLine & { readonly tiempo?: number | null })[];
  readonly waiterId: number | null;
  readonly actor: string;
  readonly idempotencyKey: string;
  /** `null` = se elige al cobrar la cuenta. */
  readonly metodoPago: string | null;
  readonly nombre: string;
  readonly nombreMesa: string;
  readonly branchAllowed: (branchId: number) => boolean;
};

export type SendRoundResult =
  | {
      readonly ok: true;
      readonly pedidoId: number;
      readonly pedidoCodigo: string | null;
      readonly comandaId: number;
      readonly ronda: number;
      readonly created: boolean;
      readonly totalCents: number;
      readonly sinImpresora: readonly string[];
    }
  | {
      readonly ok: false;
      readonly status: 404 | 409 | 422;
      readonly error: string;
      readonly extra?: Record<string, unknown>;
    };

/** Pedido abierto de la mesa que ya trabaja por rondas (la cuenta a la que se añade la ronda). */
async function openAccount(tx: Tx, restauranteId: number, mesaId: number) {
  const [row] = await tx<{ id: number; estado: string; pedido_codigo: string | null }[]>`
    SELECT p.id, p.estado, p.pedido_codigo
    FROM   public.pedidos p
    WHERE  p.restaurante_id = ${restauranteId} AND p.mesa_id = ${mesaId}
      AND  EXISTS (SELECT 1 FROM public.pedido_comanda c WHERE c.pedido_id = p.id)
    ORDER  BY p.created_at DESC
    LIMIT  1
    FOR UPDATE OF p
  `;
  return row && accountIsOpen(row.estado) ? row : null;
}

/**
 * «Enviar a cocina»: todo lo no enviado se agrupa en una comanda nueva (ronda N) de la cuenta de
 * la mesa. Si la mesa no tiene cuenta abierta, se crea el pedido con la ronda 1. Los precios los
 * calcula siempre el servidor y el total del pedido se actualiza con cada ronda.
 */
export async function sendRound(
  deps: AppDeps,
  restaurant: Restaurant,
  input: SendRoundInput,
): Promise<SendRoundResult> {
  const config = await loadConfig(deps.sql, restaurant.id);
  if (!operationOf(config).rules.tableOrders) {
    return { ok: false, status: 409, error: ROUND_ERROR.RoundsDisabled };
  }
  const itemIds = [...new Set(input.lines.map((line) => line.itemId))];
  const hidden = await unavailableItems(deps.sql, input.sucursalId);
  const notHere = itemIds.filter((id) => hidden.has(id));
  if (notHere.length > 0) {
    return {
      ok: false,
      status: 422,
      error: ROUND_ERROR.Unavailable,
      extra: { items: notHere },
    };
  }
  const requested: RequestedLine[] = input.lines.map((line) => ({
    itemId: line.itemId,
    variantId: line.variantId,
    quantity: line.quantity,
    ...(line.modifiers ? { modifiers: line.modifiers } : {}),
    ...(line.note ? { note: line.note } : {}),
  }));
  const times = input.lines.map((line) => line.tiempo ?? null);
  const printers = await loadPrinters(deps.sql, restaurant.id);
  const origin: Origin = { actor: input.actor, meseroId: input.waiterId };

  // ¿Hay ya una cuenta abierta con rondas? Se añade a ella.
  const account = await deps.sql.begin(async (tx) => openAccount(tx, restaurant.id, input.mesaId));
  if (account) {
    const catalog = await loadCatalogForItems(deps.sql, restaurant.id, itemIds);
    const priced = priceOrder(catalog, requested, {
      fulfillment: FULFILLMENT.DineIn,
      surcharges: surchargeRules(config),
    });
    if (!priced.ok) {
      return {
        ok: false,
        status: 422,
        error: ROUND_ERROR.InvalidItems,
        extra: { errors: priced.errors },
      };
    }
    const destinations = await destinationsOfItems(deps.sql, restaurant.id, itemIds);
    const lines = linesOfQuote(priced.quote, destinations, times);
    return deps.sql.begin(async (tx) => {
      const locked = await openAccount(tx, restaurant.id, input.mesaId);
      if (!locked || locked.id !== account.id) {
        return { ok: false, status: 409, error: ROUND_ERROR.OrderRejected } as const;
      }
      const round = await persistRound(tx, {
        restauranteId: restaurant.id,
        pedidoId: locked.id,
        sucursalId: input.sucursalId,
        lines,
        origin,
        idempotencyKey: input.idempotencyKey,
        printers,
      });
      if (round.created) {
        const added = legacyItemsSnapshot(priced.quote);
        await tx`
          UPDATE public.pedidos
          SET    items      = COALESCE(items, '[]'::jsonb) || ${tx.json(added as never)},
                 subtotal   = COALESCE(subtotal, 0) + ${priced.quote.totalCents / 100},
                 total      = COALESCE(total, 0) + ${priced.quote.totalCents / 100},
                 updated_at = now()
          WHERE  id = ${locked.id} AND restaurante_id = ${restaurant.id}
        `;
      }
      const [totals] = await tx<{ total: string }[]>`
        SELECT total FROM public.pedidos WHERE id = ${locked.id}
      `;
      return {
        ok: true,
        pedidoId: locked.id,
        pedidoCodigo: locked.pedido_codigo,
        comandaId: round.comandaId,
        ronda: round.ronda,
        created: round.created,
        totalCents: Math.round(Number(totals?.total ?? 0) * 100),
        sinImpresora: round.sinImpresora,
      } as const;
    });
  }

  // Sin cuenta abierta: se crea el pedido (ronda 1) con las mismas reglas que el pedido manual.
  const body: OrderInput = {
    tipo_despacho: FULFILLMENT.DineIn,
    sucursal_id: input.sucursalId,
    nombre: input.nombre,
    nombre_pedido: input.nombreMesa,
    telefono: "",
    ...(input.metodoPago !== null ? { metodo_pago: input.metodoPago } : {}),
    items: input.lines.map((line) => ({
      menu_item_id: line.itemId,
      menu_variant_id: line.variantId,
      quantity: line.quantity,
      ...(line.modifiers
        ? { extras: line.modifiers.map((m) => ({ extra_id: m.optionId, quantity: m.quantity })) }
        : {}),
      ...(line.note ? { nota: line.note } : {}),
    })),
    mesa_id: input.mesaId,
  } as OrderInput;
  const placed = await placeOrder(
    deps,
    restaurant,
    body,
    `panel-${input.idempotencyKey}`,
    ORDER_CHANNEL.Counter,
    input.branchAllowed,
  );
  if (!placed.ok) {
    return {
      ok: false,
      status: 422,
      error: placed.error,
      ...(placed.extra ? { extra: placed.extra } : {}),
    };
  }
  const destinations = await destinationsOfItems(deps.sql, restaurant.id, itemIds);
  const lines = linesOfQuote(placed.priced.quote, destinations, times);
  try {
    return await deps.sql.begin(async (tx) => {
      if (input.waiterId !== null) {
        await tx`
          UPDATE public.pedidos SET mesero_id = ${input.waiterId}
          WHERE  id = ${placed.order.id} AND restaurante_id = ${restaurant.id} AND mesero_id IS NULL
        `;
      }
      const round = await persistRound(tx, {
        restauranteId: restaurant.id,
        pedidoId: placed.order.id,
        sucursalId: input.sucursalId,
        lines,
        origin,
        idempotencyKey: input.idempotencyKey,
        printers,
      });
      return {
        ok: true,
        pedidoId: placed.order.id,
        pedidoCodigo: placed.order.pedidoCodigo,
        comandaId: round.comandaId,
        ronda: round.ronda,
        created: round.created,
        totalCents: placed.order.totalCents,
        sinImpresora: round.sinImpresora,
      } as const;
    });
  } catch (error) {
    if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
      return { ok: false, status: 409, error: ROUND_ERROR.OrderRejected };
    }
    throw error;
  }
}

export type VoidLineResult =
  | { readonly ok: true; readonly lineaId: number; readonly trabajos: number }
  | { readonly ok: false; readonly status: 404 | 409 | 422; readonly error: string };

/**
 * Anula una línea ya enviada: nunca se borra. Resta su importe del pedido y manda un ticket de
 * ANULACIÓN al destino (a cada impresora de ese destino).
 */
export async function voidLine(
  sql: Sql,
  restauranteId: number,
  lineaId: number,
  motivo: string,
  actor: string,
  canAccessBranch: (branchId: number) => boolean,
): Promise<VoidLineResult> {
  const printers = await loadPrinters(sql, restauranteId);
  return sql.begin(async (tx) => {
    const [line] = await tx<
      {
        id: number;
        pedido_id: number;
        estado: string;
        destino: string;
        total_centimos: number;
        pedido_estado: string;
        sucursal_id: number | null;
        linea: { quantity?: number; line_total?: number };
      }[]
    >`
      SELECT l.id, l.pedido_id, l.estado, l.destino, l.total_centimos, l.linea,
             p.estado AS pedido_estado, p.sucursal_id
      FROM   public.pedido_linea l
      JOIN   public.pedidos p ON p.id = l.pedido_id
      WHERE  l.id = ${lineaId} AND l.restaurante_id = ${restauranteId}
      FOR UPDATE OF l, p
    `;
    if (!line || line.sucursal_id === null || !canAccessBranch(line.sucursal_id)) {
      return { ok: false, status: 404, error: "line_not_found" } as const;
    }
    const check = checkVoidLine({
      orderStatus: line.pedido_estado,
      lineVoided: line.estado === "anulada",
      reason: motivo,
    });
    if (!check.ok) return { ok: false, status: 409, error: check.error } as const;
    await tx`
      UPDATE public.pedido_linea
      SET    estado = 'anulada', anulada_at = now(), anulada_por = ${actor}, anulada_motivo = ${motivo.trim()}
      WHERE  id = ${line.id}
    `;
    await tx`
      UPDATE public.pedidos
      SET    subtotal   = GREATEST(COALESCE(subtotal, 0) - ${line.total_centimos / 100}, 0),
             total      = GREATEST(COALESCE(total, 0) - ${line.total_centimos / 100}, 0),
             updated_at = now()
      WHERE  id = ${line.pedido_id} AND restaurante_id = ${restauranteId}
    `;
    const destino = isPrintDestination(line.destino) ? line.destino : PRINT_DESTINATION.Kitchen;
    let trabajos = 0;
    const [comanda] = await tx<{ comanda_id: number }[]>`
      SELECT comanda_id FROM public.pedido_linea WHERE id = ${line.id}
    `;
    for (const printer of printersFor(printers, line.sucursal_id, destino)) {
      const created = await insertJob(tx, {
        restauranteId,
        sucursalId: line.sucursal_id,
        pedidoId: line.pedido_id,
        comandaId: comanda?.comanda_id ?? null,
        lineaId: line.id,
        impresoraId: printer.id,
        destino,
        tipo: PRINT_JOB_TYPE.Void,
        copiaN: 0,
        creadoPor: actor,
      });
      if (created) trabajos += 1;
    }
    return { ok: true, lineaId: line.id, trabajos } as const;
  });
}

export type ReprintResult =
  | { readonly ok: true; readonly trabajos: number; readonly copiaN: number }
  | { readonly ok: false; readonly status: 404 | 409; readonly error: string };

/**
 * Reimpresión manual: un trabajo nuevo de tipo «copia» (sale marcado COPIA). No crea otra comanda
 * ni cambia el pedido: el original queda como está.
 */
export async function reprintComanda(
  sql: Sql,
  restauranteId: number,
  comandaId: number,
  destino: PrintDestination | null,
  actor: string,
  canAccessBranch: (branchId: number) => boolean,
): Promise<ReprintResult> {
  const printers = await loadPrinters(sql, restauranteId);
  return sql.begin(async (tx) => {
    const [row] = await tx<{ pedido_id: number; sucursal_id: number | null }[]>`
      SELECT c.pedido_id, p.sucursal_id
      FROM   public.pedido_comanda c
      JOIN   public.pedidos p ON p.id = c.pedido_id
      WHERE  c.id = ${comandaId} AND c.restaurante_id = ${restauranteId}
      FOR UPDATE OF c
    `;
    if (!row || row.sucursal_id === null || !canAccessBranch(row.sucursal_id)) {
      return { ok: false, status: 404, error: "comanda_not_found" } as const;
    }
    const destinos = await tx<{ destino: string }[]>`
      SELECT DISTINCT destino FROM public.pedido_linea WHERE comanda_id = ${comandaId}
    `;
    const wanted = destinos
      .map((d) => d.destino)
      .filter(isPrintDestination)
      .filter((d) => destino === null || d === destino);
    if (wanted.length === 0) return { ok: false, status: 409, error: "nothing_to_print" } as const;
    const [last] = await tx<{ copia_n: number }[]>`
      SELECT COALESCE(MAX(copia_n), 0) AS copia_n FROM public.print_job
      WHERE  comanda_id = ${comandaId} AND tipo = ${PRINT_JOB_TYPE.Copy}
    `;
    const copiaN = (last?.copia_n ?? 0) + 1;
    let trabajos = 0;
    for (const dest of wanted) {
      for (const printer of printersFor(printers, row.sucursal_id, dest)) {
        const created = await insertJob(tx, {
          restauranteId,
          sucursalId: row.sucursal_id,
          pedidoId: row.pedido_id,
          comandaId,
          lineaId: null,
          impresoraId: printer.id,
          destino: dest,
          tipo: PRINT_JOB_TYPE.Copy,
          copiaN,
          creadoPor: actor,
        });
        if (created) trabajos += 1;
      }
    }
    return { ok: true, trabajos, copiaN } as const;
  });
}

type DigitalOrder = {
  id: number;
  sucursal_id: number | null;
  canal: string | null;
  estado: string;
  items: unknown;
};

/** Estados en los que el pedido ya fue aceptado (para «imprimir al aceptar»). */
const ACCEPTED_STATES: readonly string[] = [
  ORDER_STATUS.Confirmed,
  ORDER_STATUS.Paid,
  ORDER_STATUS.Preparing,
  ORDER_STATUS.Ready,
  ORDER_STATUS.OnTheWay,
  ORDER_STATUS.Delivered,
];
/** Estados que no se imprimen nunca solos. */
const NEVER_PRINTED: readonly string[] = [
  ORDER_STATUS.Cancelled,
  ORDER_STATUS.Expired,
  ORDER_STATUS.InCart,
];

/**
 * Impresión automática desde el servidor: crea la comanda (ronda 1) y sus trabajos de los pedidos
 * que aún no tienen ninguna. Una sola clave por pedido (`auto:<id>`): «al llegar» y «al aceptar»
 * no pueden dispararse los dos, y ni recargar el panel ni reconectar el directo reimprimen.
 * Sirve también para los pedidos que crea n8n directamente en `pedidos`.
 */
export async function materializeAutoPrints(
  sql: Sql,
  restaurant: Restaurant,
  now: Date,
): Promise<number> {
  const config = await loadConfig(sql, restaurant.id);
  const moment = autoPrintMoment(config);
  if (moment === null) return 0;
  const mode = parseOperationMode(config.get(CONFIG_KEY.OperationMode));
  const printers = (await loadPrinters(sql, restaurant.id)).filter((p) => p.activa);
  if (printers.length === 0) return 0;
  const since = new Date(now.getTime() - AUTO_PRINT_WINDOW_HOURS * 3_600_000);
  const orders = await sql<DigitalOrder[]>`
    SELECT p.id, p.sucursal_id, p.canal, p.estado, p.items
    FROM   public.pedidos p
    WHERE  p.restaurante_id = ${restaurant.id}
      AND  p.created_at >= ${since}
      AND  p.sucursal_id IS NOT NULL
      AND  p.estado NOT IN ${sql(NEVER_PRINTED)}
      AND  NOT EXISTS (SELECT 1 FROM public.pedido_comanda c WHERE c.pedido_id = p.id)
    ORDER  BY p.id
    LIMIT  50
  `;
  let created = 0;
  for (const order of orders) {
    if (order.sucursal_id === null) continue;
    if (!printsChannel(mode, order.canal)) continue;
    if (moment === AUTO_PRINT_MOMENT.Accept && !ACCEPTED_STATES.includes(order.estado)) continue;
    const items = Array.isArray(order.items) ? (order.items as Record<string, unknown>[]) : [];
    if (items.length === 0) continue;
    const itemIds = items
      .map((item) => Number(item.menu_item_id))
      .filter((id) => Number.isSafeInteger(id) && id > 0);
    const destinations = await destinationsOfItems(sql, restaurant.id, itemIds);
    const lines: NewLine[] = items.map((item) => ({
      itemId: Number(item.menu_item_id) || 0,
      destino: destinations.get(Number(item.menu_item_id)) ?? PRINT_DESTINATION.Kitchen,
      snapshot: item,
      totalCents: Math.round(Number(item.line_total ?? 0) * 100),
      tiempo: null,
    }));
    try {
      const done = await sql.begin((tx) =>
        persistRound(tx, {
          restauranteId: restaurant.id,
          pedidoId: order.id,
          sucursalId: order.sucursal_id as number,
          lines,
          origin: { actor: "sistema", meseroId: null },
          idempotencyKey: `auto:${order.id}`,
          printers,
        }),
      );
      if (done.created) created += 1;
    } catch (error) {
      // Dos peticiones a la vez: gana la primera.
      if ((error as { code?: string }).code !== UNIQUE_VIOLATION) throw error;
    }
  }
  return created;
}

export const PRINT_LABELS = {
  Digital: "PEDIDO DIGITAL",
  Copy: "COPIA",
  Void: "ANULACIÓN",
} as const;

export type JobTicket = {
  readonly id: number;
  readonly tipo: PrintJobType;
  readonly destino: PrintDestination;
  readonly copiaN: number;
  readonly ronda: number | null;
  readonly impresora: { readonly id: number; readonly papelMm: 58 | 80; readonly copia: string };
  readonly pedido: {
    readonly id: number;
    readonly codigo: string | null;
    readonly tipoDespacho: string | null;
    readonly canal: string | null;
    readonly mesa: string | null;
    readonly local: string | null;
    readonly nombre: string | null;
    readonly telefono: string | null;
    readonly mesero: string | null;
    readonly direccion: string | null;
    readonly tiempoEstimado: string | null;
    readonly metodoPago: string | null;
    readonly estadoPago: string | null;
    readonly creadoAt: string;
    readonly total: number;
    readonly envio: number;
  };
  readonly lineas: readonly {
    readonly cantidad: number;
    readonly nombre: string;
    readonly variante: string | null;
    readonly extras: readonly string[];
    readonly nota: string | null;
    readonly anulada: boolean;
    readonly tiempo: number | null;
  }[];
  /** Rótulos que debe llevar el ticket (modo convive_tpv, copia, anulación). */
  readonly rotulos: readonly string[];
  /** Leyenda legal de la copia de cliente en modo convive_tpv. */
  readonly leyenda: string | null;
};

type ClaimedRow = {
  id: number;
  pedido_id: number;
  comanda_id: number | null;
  linea_id: number | null;
  impresora_id: number;
  destino: string;
  tipo: string;
  copia_n: number;
};

/**
 * Trabajos pendientes de las impresoras de las que este equipo es titular vigente. Los reclama
 * con SKIP LOCKED: dos peticiones a la vez nunca se llevan el mismo trabajo.
 */
export async function claimJobs(
  sql: Sql,
  restaurant: Restaurant,
  deviceId: string,
  now: Date,
  branchAllowed: (branchId: number) => boolean,
): Promise<JobTicket[]> {
  const config = await loadConfig(sql, restaurant.id);
  const relay = relaySeconds(config);
  const mode = parseOperationMode(config.get(CONFIG_KEY.OperationMode));
  await materializeAutoPrints(sql, restaurant, now);
  const printers = (await loadPrinters(sql, restaurant.id)).filter(
    (printer) =>
      printer.activa &&
      printer.tipo === "navegador" &&
      branchAllowed(printer.sucursalId) &&
      printer.equipoId === deviceId &&
      mayPrint(
        { equipoId: printer.equipoId, latidoAt: printer.equipoLatidoAt },
        deviceId,
        now,
        relay,
      ),
  );
  if (printers.length === 0) return [];
  const claimed = await sql<ClaimedRow[]>`
    UPDATE public.print_job j
    SET    estado = 'reclamado', reclamado_por = ${deviceId}, reclamado_at = now(),
           intentos = j.intentos + 1
    WHERE  j.id IN (
             SELECT id FROM public.print_job
             WHERE  restaurante_id = ${restaurant.id}
               AND  impresora_id IN ${sql(printers.map((printer) => printer.id))}
               AND  intentos < ${PRINT_MAX_ATTEMPTS}
               AND  (estado = 'pendiente'
                     OR (estado = 'reclamado'
                         AND reclamado_at < now() - make_interval(secs => ${PRINT_CLAIM_TIMEOUT_SECONDS})))
             ORDER  BY id
             LIMIT  ${CLAIM_BATCH}
             FOR UPDATE SKIP LOCKED
           )
    RETURNING j.id, j.pedido_id, j.comanda_id, j.linea_id, j.impresora_id, j.destino, j.tipo, j.copia_n
  `;
  const tickets: JobTicket[] = [];
  for (const job of claimed) {
    const printer = printers.find((candidate) => candidate.id === job.impresora_id);
    if (!printer) continue;
    const ticket = await buildTicket(sql, restaurant.id, job, printer, mode);
    if (ticket) tickets.push(ticket);
  }
  return tickets;
}

async function buildTicket(
  sql: Sql,
  restauranteId: number,
  job: ClaimedRow,
  printer: PrinterRecord,
  mode: OperationMode,
): Promise<JobTicket | null> {
  const [order] = await sql<
    {
      id: number;
      pedido_codigo: string | null;
      tipo_despacho: string | null;
      canal: string | null;
      mesa_nombre: string | null;
      local_nombre: string | null;
      nombre_pedido: string | null;
      telefono: string | null;
      mesero: string | null;
      direccion: string | null;
      tiempo_estimado: string | null;
      metodo_pago: string | null;
      estado_pago: string | null;
      created_at: Date;
      total: string;
      costo_envio: string;
    }[]
  >`
    SELECT p.id, p.pedido_codigo, p.tipo_despacho, p.canal, m.nombre AS mesa_nombre,
           s.nombre AS local_nombre, p.nombre_pedido, p.telefono, w.nombre AS mesero,
           p.direccion, p.tiempo_estimado, p.metodo_pago, p.estado_pago, p.created_at,
           p.total, p.costo_envio
    FROM   public.pedidos p
    LEFT   JOIN public.mesa m ON m.id = p.mesa_id
    LEFT   JOIN public.sucursal s ON s.id = p.sucursal_id
    LEFT   JOIN public.meseros w ON w.id = p.mesero_id
    WHERE  p.id = ${job.pedido_id} AND p.restaurante_id = ${restauranteId}
  `;
  if (!order) return null;
  const [round] = job.comanda_id
    ? await sql<{ ronda: number }[]>`
        SELECT ronda FROM public.pedido_comanda WHERE id = ${job.comanda_id}
      `
    : [];
  const rows = await sql<
    { id: number; linea: Record<string, unknown>; estado: string; tiempo: number | null }[]
  >`
    SELECT id, linea, estado, tiempo
    FROM   public.pedido_linea
    WHERE  pedido_id = ${job.pedido_id}
      AND  destino = ${job.destino}
      AND  ${
        job.tipo === PRINT_JOB_TYPE.Void && job.linea_id !== null
          ? sql`id = ${job.linea_id}`
          : job.comanda_id !== null
            ? sql`comanda_id = ${job.comanda_id}`
            : sql`true`
      }
    ORDER  BY id
  `;
  const lineas = rows.map((row) => {
    const raw = row.linea;
    const extras = Array.isArray(raw.extras)
      ? (raw.extras as Record<string, unknown>[]).map((extra) => {
          const qty = Number(extra.quantity ?? 1);
          const lineQty = Number(raw.quantity ?? 1) || 1;
          const each = Math.round(qty / lineQty);
          const name = String(extra.name ?? "Extra");
          return each > 1 ? `${each}× ${name}` : name;
        })
      : [];
    return {
      cantidad: Number(raw.quantity ?? 1),
      nombre: String(raw.item_name ?? raw.name ?? "Producto"),
      variante: raw.variant_name ? String(raw.variant_name) : null,
      extras,
      nota: raw.nota ? String(raw.nota) : null,
      anulada: row.estado === "anulada",
      tiempo: row.tiempo,
    };
  });
  const tipo = job.tipo as PrintJobType;
  const rules = operationRules(mode);
  const rotulos: string[] = [];
  if (rules.digitalLabel && DIGITAL_CHANNELS.includes(order.canal ?? "")) {
    rotulos.push(PRINT_LABELS.Digital);
  }
  if (tipo === PRINT_JOB_TYPE.Copy) rotulos.push(PRINT_LABELS.Copy);
  if (tipo === PRINT_JOB_TYPE.Void) rotulos.push(PRINT_LABELS.Void);
  const withLegend = mode === OPERATION_MODE.WithPos && printer.copia === "cliente";
  return {
    id: job.id,
    tipo,
    destino: isPrintDestination(job.destino) ? job.destino : PRINT_DESTINATION.Kitchen,
    copiaN: job.copia_n,
    ronda: round?.ronda ?? null,
    impresora: { id: printer.id, papelMm: printer.papelMm, copia: printer.copia },
    pedido: {
      id: order.id,
      codigo: order.pedido_codigo,
      tipoDespacho: order.tipo_despacho,
      canal: order.canal,
      mesa: order.mesa_nombre,
      local: order.local_nombre,
      nombre: order.nombre_pedido,
      telefono: order.telefono,
      mesero: order.mesero,
      direccion: order.direccion,
      tiempoEstimado: order.tiempo_estimado,
      metodoPago: order.metodo_pago,
      estadoPago: order.estado_pago,
      creadoAt: order.created_at.toISOString(),
      total: Number(order.total),
      envio: Number(order.costo_envio),
    },
    lineas,
    rotulos,
    leyenda: withLegend ? NOT_AN_INVOICE_LEGEND_TEXT : null,
  };
}

/** Leyenda de la copia de cliente cuando el TPV es quien factura (nunca una serie fiscal). */
export const NOT_AN_INVOICE_LEGEND_TEXT =
  "No es factura; el ticket fiscal lo emite el establecimiento";

/** El equipo informa del resultado: impreso o error. Solo el equipo que lo reclamó puede cerrarlo. */
export async function finishJob(
  sql: Sql,
  restauranteId: number,
  jobId: number,
  deviceId: string,
  ok: boolean,
  error: string | null,
): Promise<boolean> {
  const rows = await sql<{ id: number }[]>`
    UPDATE public.print_job
    SET    estado     = ${ok ? "impreso" : "pendiente"},
           impreso_at = ${ok ? sql`now()` : null},
           error      = ${ok ? null : (error ?? "error").slice(0, 300)}
    WHERE  id = ${jobId} AND restaurante_id = ${restauranteId}
      AND  estado = 'reclamado' AND reclamado_por = ${deviceId}
    RETURNING id
  `;
  if (!ok) {
    // Tras demasiados intentos fallidos el trabajo queda en error y se ve en el panel.
    await sql`
      UPDATE public.print_job SET estado = 'error'
      WHERE  id = ${jobId} AND estado = 'pendiente' AND intentos >= ${PRINT_MAX_ATTEMPTS}
    `;
  }
  return rows.length > 0;
}

export type TakeResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly holder: string | null };

/**
 * Un equipo pide imprimir en una impresora. Lo consigue si está libre, si ya es suyo o si el
 * titular dejó de dar señal; con `force` el propietario puede quitársela a otro equipo.
 */
export async function takePrinter(
  sql: Sql,
  restauranteId: number,
  printerId: number,
  deviceId: string,
  deviceName: string,
  now: Date,
  relay: number,
  force: boolean,
): Promise<TakeResult> {
  return sql.begin(async (tx) => {
    const [row] = await tx<PrinterRow[]>`
      SELECT id, restaurante_id, sucursal_id, nombre, tipo, destinos, papel_mm, copia, activa,
             equipo_id, equipo_nombre, equipo_latido_at, cloudprnt_mac
      FROM   public.impresora
      WHERE  id = ${printerId} AND restaurante_id = ${restauranteId} AND tipo = 'navegador'
      FOR UPDATE
    `;
    if (!row) return { ok: false, holder: null } as const;
    const printer = toPrinter(row);
    if (
      !force &&
      !mayPrint(
        { equipoId: printer.equipoId, latidoAt: printer.equipoLatidoAt },
        deviceId,
        now,
        relay,
      )
    ) {
      return { ok: false, holder: printer.equipoNombre ?? printer.equipoId } as const;
    }
    await tx`
      UPDATE public.impresora
      SET    equipo_id = ${deviceId}, equipo_nombre = ${deviceName.slice(0, 80)}, equipo_latido_at = now()
      WHERE  id = ${printerId}
    `;
    return { ok: true } as const;
  });
}

/** Señal de vida del equipo: renueva las impresoras de las que es titular. */
export async function heartbeat(
  sql: Sql,
  restauranteId: number,
  deviceId: string,
): Promise<number> {
  const rows = await sql<{ id: number }[]>`
    UPDATE public.impresora SET equipo_latido_at = now()
    WHERE  restaurante_id = ${restauranteId} AND equipo_id = ${deviceId}
    RETURNING id
  `;
  return rows.length;
}

/** Libera las impresoras que tiene este equipo (dejar de imprimir aquí). */
export async function releasePrinters(
  sql: Sql,
  restauranteId: number,
  deviceId: string,
  printerId: number | null,
): Promise<void> {
  await sql`
    UPDATE public.impresora
    SET    equipo_id = NULL, equipo_nombre = NULL, equipo_latido_at = NULL
    WHERE  restaurante_id = ${restauranteId} AND equipo_id = ${deviceId}
      AND  (${printerId}::bigint IS NULL OR id = ${printerId})
  `;
}

/** Reloj de la base de datos: la señal de vida y su comprobación usan siempre la misma hora. */
export async function dbNow(sql: Sql): Promise<Date> {
  const [row] = await sql<{ ahora: Date }[]>`SELECT now() AS ahora`;
  return row?.ahora ?? new Date();
}

// ---------------------------------------------------------------------------
// CloudPRNT: la impresora consulta al servidor con su URL secreta
// ---------------------------------------------------------------------------

/** Identidad con la que una impresora CloudPRNT reclama y cierra sus trabajos. */
export const cloudprntDevice = (printerId: number) => `cloudprnt:${printerId}`;

/** Hash del secreto de la URL: en la base solo se guarda esto. */
export function hashCloudPrntToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Secreto nuevo para la URL de una impresora (256 bits, hexadecimal). */
export function newCloudPrntToken(): string {
  return randomBytes(32).toString("hex");
}

export const CLOUDPRNT_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export type CloudPrntPrinter = PrinterRecord;

/** Impresora CloudPRNT activa de esa URL secreta, con su restaurante. */
export async function findCloudPrntPrinter(
  sql: Sql,
  token: string,
): Promise<{ printer: CloudPrntPrinter; restaurant: Restaurant } | null> {
  if (!CLOUDPRNT_TOKEN_PATTERN.test(token)) return null;
  const [row] = await sql<PrinterRow[]>`
    SELECT id, restaurante_id, sucursal_id, nombre, tipo, destinos, papel_mm, copia, activa,
           equipo_id, equipo_nombre, equipo_latido_at, cloudprnt_mac, cloudprnt_visto_at,
           cloudprnt_estado, sunmi_sn, sunmi_visto_at, sunmi_estado, sunmi_conectada
    FROM   public.impresora
    WHERE  cloudprnt_token_hash = ${hashCloudPrntToken(token)}
      AND  tipo = 'cloudprnt' AND activa
  `;
  if (!row) return null;
  const restaurant = await findRestaurantById(sql, row.restaurante_id);
  if (!restaurant) return null;
  return { printer: toPrinter(row), restaurant };
}

export const normalizeMac = (mac: string) => mac.trim().toLowerCase().replace(/-/g, ":");

export type CloudPrntVisit =
  | { readonly ok: true; readonly detected: boolean }
  | { readonly ok: false; readonly reason: "mac_mismatch" };

/**
 * Anota que la impresora ha llamado. La primera MAC que llega queda fijada («detectada»): si luego
 * llama otra distinta con el mismo secreto se rechaza (secreto copiado a otra impresora).
 */
export async function visitCloudPrnt(
  sql: Sql,
  printer: CloudPrntPrinter,
  mac: string | null,
  status: string | null,
): Promise<CloudPrntVisit> {
  const seen = mac ? normalizeMac(mac) : null;
  if (printer.cloudprntMac && seen && normalizeMac(printer.cloudprntMac) !== seen) {
    return { ok: false, reason: "mac_mismatch" };
  }
  const detected = printer.cloudprntMac === null && seen !== null;
  try {
    await sql`
      UPDATE public.impresora
      SET    cloudprnt_visto_at = now(),
             cloudprnt_estado   = ${status ? status.slice(0, 80) : null},
             cloudprnt_mac      = COALESCE(cloudprnt_mac, ${seen})
      WHERE  id = ${printer.id}
    `;
  } catch (error) {
    // Esa MAC ya es de otra impresora del sistema: no se puede repetir.
    if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
      return { ok: false, reason: "mac_mismatch" };
    }
    throw error;
  }
  return { ok: true, detected };
}

/** Primer trabajo de la impresora que se puede reclamar ya (pendiente o reclamado y vencido). */
export async function nextCloudPrntJob(
  sql: Sql,
  restaurant: Restaurant,
  printer: CloudPrntPrinter,
  now: Date,
): Promise<number | null> {
  await materializeAutoPrints(sql, restaurant, now);
  const [row] = await sql<{ id: number }[]>`
    SELECT id FROM public.print_job
    WHERE  impresora_id = ${printer.id} AND restaurante_id = ${restaurant.id}
      AND  intentos < ${PRINT_MAX_ATTEMPTS}
      AND  (estado = 'pendiente'
            OR (estado = 'reclamado'
                AND reclamado_at < now() - make_interval(secs => ${PRINT_CLAIM_TIMEOUT_SECONDS})))
    ORDER  BY id
    LIMIT  1
  `;
  return row?.id ?? null;
}

/** La impresora pide el contenido de un trabajo: se reclama (una sola vez a la vez) y se arma el ticket. */
export async function claimCloudPrntJob(
  sql: Sql,
  restaurant: Restaurant,
  printer: CloudPrntPrinter,
  jobId: number,
  device = cloudprntDevice(printer.id),
): Promise<JobTicket | null> {
  const mode = parseOperationMode(
    (await loadConfig(sql, restaurant.id)).get(CONFIG_KEY.OperationMode),
  );
  const [job] = await sql<ClaimedRow[]>`
    UPDATE public.print_job
    SET    estado = 'reclamado', reclamado_por = ${device},
           reclamado_at = now(), intentos = intentos + 1
    WHERE  id = ${jobId} AND impresora_id = ${printer.id} AND restaurante_id = ${restaurant.id}
      AND  intentos < ${PRINT_MAX_ATTEMPTS}
      AND  (estado = 'pendiente'
            OR (estado = 'reclamado'
                AND (reclamado_por = ${device}
                     OR reclamado_at < now() - make_interval(secs => ${PRINT_CLAIM_TIMEOUT_SECONDS}))))
    RETURNING id, pedido_id, comanda_id, linea_id, impresora_id, destino, tipo, copia_n
  `;
  if (!job) return null;
  return buildTicket(sql, restaurant.id, job, printer, mode);
}

// ---------------------------------------------------------------------------
// Sunmi Cloud (Device to Cloud): la impresora llama a la API cuando Sunmi se lo avisa
// ---------------------------------------------------------------------------

/** Identidad con la que una impresora Sunmi reclama y cierra sus trabajos. */
export const sunmiDevice = (printerId: number) => `sunmi:${printerId}`;

/** Número de serie normalizado (mayúsculas, sin espacios). */
export const normalizeSn = (sn: string) => sn.trim().toUpperCase();

/** Impresora Sunmi activa con ese número de serie, con su restaurante. */
export async function findSunmiPrinter(
  sql: Sql,
  sn: string,
): Promise<{ printer: PrinterRecord; restaurant: Restaurant } | null> {
  const [row] = await sql<PrinterRow[]>`
    SELECT id, restaurante_id, sucursal_id, nombre, tipo, destinos, papel_mm, copia, activa,
           equipo_id, equipo_nombre, equipo_latido_at, cloudprnt_mac, cloudprnt_visto_at,
           cloudprnt_estado, sunmi_sn, sunmi_visto_at, sunmi_estado, sunmi_conectada
    FROM   public.impresora
    WHERE  upper(sunmi_sn) = ${normalizeSn(sn)} AND tipo = 'sunmi_cloud' AND activa
  `;
  if (!row) return null;
  const restaurant = await findRestaurantById(sql, row.restaurante_id);
  if (!restaurant) return null;
  return { printer: toPrinter(row), restaurant };
}

/** Anota que la impresora Sunmi ha llamado. Con `drained` el avisador vuelve a avisar sin esperar. */
export async function visitSunmi(sql: Sql, printerId: number, drained: boolean): Promise<void> {
  await sql`
    UPDATE public.impresora
    SET    sunmi_visto_at = now(),
           sunmi_avisada_at = CASE WHEN ${drained} THEN NULL ELSE sunmi_avisada_at END
    WHERE  id = ${printerId}
  `;
}

/** Hasta `limit` trabajos que la impresora puede reclamar ya, del más antiguo al más nuevo. */
export async function pendingSunmiJobIds(
  sql: Sql,
  restaurant: Restaurant,
  printer: PrinterRecord,
  now: Date,
  limit: number,
): Promise<number[]> {
  await materializeAutoPrints(sql, restaurant, now);
  const rows = await sql<{ id: number }[]>`
    SELECT id FROM public.print_job
    WHERE  impresora_id = ${printer.id} AND restaurante_id = ${restaurant.id}
      AND  intentos < ${PRINT_MAX_ATTEMPTS}
      AND  (estado = 'pendiente'
            OR (estado = 'reclamado'
                AND reclamado_at < now() - make_interval(secs => ${PRINT_CLAIM_TIMEOUT_SECONDS})))
    ORDER  BY id
    LIMIT  ${limit}
  `;
  return rows.map((row) => Number(row.id));
}

/** La impresora Sunmi informa del resultado de un trabajo (1 = impreso; cualquier otro, fallo). */
export async function finishSunmiJob(
  sql: Sql,
  restauranteId: number,
  printerId: number,
  jobId: number,
  status: number,
): Promise<boolean> {
  const ok = status === 1;
  return finishJob(
    sql,
    restauranteId,
    jobId,
    sunmiDevice(printerId),
    ok,
    ok ? null : `Sunmi: estado ${status}`,
  );
}

/** Guarda el estado que Sunmi informa por callback (conexión y/o estado físico). */
export async function recordSunmiStatus(
  sql: Sql,
  sn: string,
  report: { readonly online: boolean | null; readonly state: string | null },
): Promise<boolean> {
  const rows = await sql<{ id: number }[]>`
    UPDATE public.impresora
    SET    sunmi_visto_at  = now(),
           sunmi_conectada = COALESCE(${report.online}::boolean, sunmi_conectada),
           sunmi_estado    = COALESCE(${report.state}::text, sunmi_estado)
    WHERE  upper(sunmi_sn) = ${normalizeSn(sn)} AND tipo = 'sunmi_cloud'
    RETURNING id
  `;
  return rows.length > 0;
}

/**
 * Impresoras Sunmi con trabajos pendientes a las que toca avisar: nunca avisadas o con el último
 * aviso más viejo que `gapSeconds`. Antes crea las comandas automáticas que aún no existen.
 */
export async function dueSunmiNotices(
  sql: Sql,
  now: Date,
  gapSeconds: number,
): Promise<{ id: number; sn: string }[]> {
  const restaurants = await sql<{ restaurante_id: number }[]>`
    SELECT DISTINCT restaurante_id FROM public.impresora
    WHERE  tipo = 'sunmi_cloud' AND activa
  `;
  for (const { restaurante_id } of restaurants) {
    const restaurant = await findRestaurantById(sql, restaurante_id);
    if (restaurant) await materializeAutoPrints(sql, restaurant, now);
  }
  const rows = await sql<{ id: number; sunmi_sn: string }[]>`
    SELECT i.id, i.sunmi_sn
    FROM   public.impresora i
    WHERE  i.tipo = 'sunmi_cloud' AND i.activa
      AND  (i.sunmi_avisada_at IS NULL
            OR i.sunmi_avisada_at < now() - make_interval(secs => ${gapSeconds}))
      AND  EXISTS (
             SELECT 1 FROM public.print_job j
             WHERE  j.impresora_id = i.id AND j.intentos < ${PRINT_MAX_ATTEMPTS}
               AND  (j.estado = 'pendiente'
                     OR (j.estado = 'reclamado'
                         AND j.reclamado_at < now() - make_interval(secs => ${PRINT_CLAIM_TIMEOUT_SECONDS}))))
  `;
  return rows.map((row) => ({ id: Number(row.id), sn: row.sunmi_sn }));
}

export async function markSunmiNotified(sql: Sql, printerId: number): Promise<void> {
  await sql`UPDATE public.impresora SET sunmi_avisada_at = now() WHERE id = ${printerId}`;
}

/**
 * Contenido de un trabajo que la impresora Sunmi pide. Un trabajo pendiente se reclama (una sola
 * vez a la vez). Uno ya impreso de esa misma impresora se devuelve sin cambiar nada: es la
 * reimpresión desde la propia impresora, que Sunmi exige permitir.
 */
export async function sunmiTicket(
  sql: Sql,
  restaurant: Restaurant,
  printer: PrinterRecord,
  jobId: number,
): Promise<JobTicket | null> {
  const claimed = await claimCloudPrntJob(sql, restaurant, printer, jobId, sunmiDevice(printer.id));
  if (claimed) return claimed;
  const [job] = await sql<ClaimedRow[]>`
    SELECT id, pedido_id, comanda_id, linea_id, impresora_id, destino, tipo, copia_n
    FROM   public.print_job
    WHERE  id = ${jobId} AND impresora_id = ${printer.id} AND restaurante_id = ${restaurant.id}
      AND  estado = 'impreso'
  `;
  if (!job) return null;
  const mode = parseOperationMode(
    (await loadConfig(sql, restaurant.id)).get(CONFIG_KEY.OperationMode),
  );
  return buildTicket(sql, restaurant.id, job, printer, mode);
}
