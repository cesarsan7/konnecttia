import {
  CASH_CLOSE_LEGEND,
  type CloseType,
  type CobroRow,
  cashDiscrepancy,
  expectedCash,
  summarizeCobros,
  taxBreakdown,
} from "@konnecttia/domain";
import type { TransactionSql } from "postgres";
import type { Sql } from "../lib/db";
import { operationRulesOf } from "./operation";
import { CONFIG_KEY, loadConfig, type Restaurant } from "./restaurants";

type Tx = TransactionSql<{ bigint: number }>;
type Db = Sql | Tx;

export const CASH_ERROR = {
  ShiftOpen: "shift_open",
  ShiftNotFound: "shift_not_found",
  ShiftClosed: "shift_closed",
  OpenShifts: "open_shifts",
  DayClosed: "day_already_closed",
  NothingToClose: "nothing_to_close",
  BranchNotFound: "branch_not_found",
} as const;

export type TaxConfig = { readonly name: string; readonly rate: number } | null;

/** Impuesto a desglosar, de la configuración del restaurante (sin valor: no se desglosa). */
export function taxConfig(config: ReadonlyMap<string, string>): TaxConfig {
  const name = (config.get(CONFIG_KEY.CloseTaxName) ?? "").trim();
  const rate = Number((config.get(CONFIG_KEY.CloseTaxRate) ?? "").replace(",", "."));
  if (!name || !Number.isFinite(rate) || rate < 0 || rate > 100) return null;
  return { name, rate };
}

// ------------------------------------------------------------------------------------ cajas

/** Caja principal del local; se crea la primera vez que se abre un turno. */
export async function ensurePrincipalBox(
  sql: Db,
  restaurantId: number,
  branchId: number,
): Promise<number> {
  const [existing] = await sql<{ id: number }[]>`
    SELECT id FROM public.caja WHERE sucursal_id = ${branchId} AND restaurante_id = ${restaurantId} AND es_principal
  `;
  if (existing) return existing.id;
  const [created] = await sql<{ id: number }[]>`
    INSERT INTO public.caja (restaurante_id, sucursal_id, nombre, es_principal)
    VALUES (${restaurantId}, ${branchId}, 'Caja principal', true)
    ON CONFLICT (sucursal_id) WHERE es_principal DO UPDATE SET nombre = public.caja.nombre
    RETURNING id
  `;
  return Number(created?.id);
}

export type Shift = {
  readonly id: number;
  readonly sucursalId: number;
  readonly cajaId: number;
  readonly estado: "abierto" | "cerrado";
  readonly fondoCents: number;
  readonly fianzaCents: number;
  readonly abiertoPor: string;
  readonly abiertoAt: Date;
  readonly cerradoAt: Date | null;
};

type ShiftRow = {
  id: number;
  sucursal_id: number;
  caja_id: number;
  estado: "abierto" | "cerrado";
  fondo_centimos: number;
  fianza_centimos: number;
  abierto_por: string;
  abierto_at: Date;
  cerrado_at: Date | null;
};

const toShift = (row: ShiftRow): Shift => ({
  id: Number(row.id),
  sucursalId: row.sucursal_id,
  cajaId: Number(row.caja_id),
  estado: row.estado,
  fondoCents: row.fondo_centimos,
  fianzaCents: row.fianza_centimos,
  abiertoPor: row.abierto_por,
  abiertoAt: row.abierto_at,
  cerradoAt: row.cerrado_at,
});

export async function findShift(
  sql: Db,
  restaurantId: number,
  shiftId: number,
  lock = false,
): Promise<Shift | null> {
  const [row] = await sql<ShiftRow[]>`
    SELECT id, sucursal_id, caja_id, estado, fondo_centimos, fianza_centimos, abierto_por,
           abierto_at, cerrado_at
    FROM   public.caja_turno
    WHERE  id = ${shiftId} AND restaurante_id = ${restaurantId}
    ${lock ? sql`FOR UPDATE` : sql``}
  `;
  return row ? toShift(row) : null;
}

/** Turno abierto del local (el mismo que recibe los cobros: la caja principal primero). */
export async function openShiftOf(
  sql: Db,
  restaurantId: number,
  branchId: number,
): Promise<Shift | null> {
  const [row] = await sql<ShiftRow[]>`
    SELECT t.id, t.sucursal_id, t.caja_id, t.estado, t.fondo_centimos, t.fianza_centimos,
           t.abierto_por, t.abierto_at, t.cerrado_at
    FROM   public.caja_turno t JOIN public.caja c ON c.id = t.caja_id
    WHERE  t.restaurante_id = ${restaurantId} AND t.sucursal_id = ${branchId} AND t.estado = 'abierto'
    ORDER  BY c.es_principal DESC, t.id
    LIMIT  1
  `;
  return row ? toShift(row) : null;
}

export async function openShift(
  sql: Sql,
  input: {
    readonly restaurantId: number;
    readonly branchId: number;
    readonly fundCents: number;
    readonly depositCents: number;
    readonly actor: string;
  },
): Promise<{ ok: true; shift: Shift } | { ok: false; error: typeof CASH_ERROR.ShiftOpen }> {
  return sql.begin(async (tx) => {
    const boxId = await ensurePrincipalBox(tx, input.restaurantId, input.branchId);
    // Bloquea la caja para que dos aperturas a la vez no creen dos turnos.
    await tx`SELECT id FROM public.caja WHERE id = ${boxId} FOR UPDATE`;
    const [open] = await tx<{ id: number }[]>`
      SELECT id FROM public.caja_turno WHERE caja_id = ${boxId} AND estado = 'abierto'
    `;
    if (open) return { ok: false as const, error: CASH_ERROR.ShiftOpen };
    const [row] = await tx<ShiftRow[]>`
      INSERT INTO public.caja_turno
        (restaurante_id, sucursal_id, caja_id, fondo_centimos, fianza_centimos, abierto_por)
      VALUES (${input.restaurantId}, ${input.branchId}, ${boxId}, ${input.fundCents},
              ${input.depositCents}, ${input.actor})
      RETURNING id, sucursal_id, caja_id, estado, fondo_centimos, fianza_centimos, abierto_por,
                abierto_at, cerrado_at
    `;
    if (!row) throw new Error("El INSERT del turno no devolvió filas");
    return { ok: true as const, shift: toShift(row) };
  });
}

export async function addMovement(
  sql: Sql,
  input: {
    readonly restaurantId: number;
    readonly shiftId: number;
    readonly type: "entrada" | "salida";
    readonly cents: number;
    readonly reason: string;
    readonly actor: string;
  },
): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  return sql.begin(async (tx) => {
    const shift = await findShift(tx, input.restaurantId, input.shiftId, true);
    if (!shift) return { ok: false as const, error: CASH_ERROR.ShiftNotFound };
    if (shift.estado !== "abierto") return { ok: false as const, error: CASH_ERROR.ShiftClosed };
    const [row] = await tx<{ id: number }[]>`
      INSERT INTO public.caja_movimiento
        (restaurante_id, turno_id, tipo, importe_centimos, motivo, creado_por)
      VALUES (${input.restaurantId}, ${input.shiftId}, ${input.type}, ${input.cents},
              ${input.reason.trim()}, ${input.actor})
      RETURNING id
    `;
    return { ok: true as const, id: Number(row?.id) };
  });
}

// ----------------------------------------------------------------------------------- resumen

export type SalesLine = {
  readonly nombre: string;
  readonly centimos: number;
  readonly pedidos: number;
};

export type CashSummary = {
  readonly leyenda: string;
  readonly moneda: string;
  readonly periodo: { readonly desde: string; readonly hasta: string };
  readonly apertura: {
    readonly fondo_centimos: number;
    readonly fianza_centimos: number;
    readonly abierto_por: string;
    readonly abierto_at: string;
  } | null;
  readonly movimientos: {
    readonly entradas_centimos: number;
    readonly salidas_centimos: number;
    readonly detalle: readonly {
      readonly tipo: string;
      readonly importe_centimos: number;
      readonly motivo: string;
      readonly por: string;
      readonly at: string;
    }[];
  };
  readonly ventas: {
    readonly total_centimos: number;
    readonly pedidos: number;
    readonly por_metodo: readonly { metodo: string; centimos: number; operaciones: number }[];
    readonly por_tipo: readonly SalesLine[];
    readonly por_mesero: readonly SalesLine[];
    readonly por_categoria: readonly SalesLine[];
  };
  readonly impuesto: {
    readonly nombre: string;
    readonly porcentaje: number;
    readonly base_centimos: number;
    readonly cuota_centimos: number;
  } | null;
  readonly anulaciones: {
    readonly lineas: number;
    readonly lineas_centimos: number;
    readonly devoluciones: number;
    readonly devoluciones_centimos: number;
  };
  /** Aún no hay descuentos en el producto: siempre 0, la estructura queda lista. */
  readonly descuentos_centimos: number;
  readonly recargos: { readonly envio_centimos: number };
  /** Cobros anotados sin turno abierto (solo cierre del día). */
  readonly sin_turno_centimos: number;
  /** Solo en el cierre: durante el turno no se muestra para que el cajero cuente a ciegas. */
  readonly efectivo?: {
    readonly esperado_centimos: number;
    readonly declarado_centimos: number | null;
    readonly descuadre_centimos: number | null;
  };
};

type CobroSql = {
  tipo: "cobro" | "devolucion";
  metodo: string;
  importe_centimos: number;
  pedido_id: number;
};

const toRow = (row: CobroSql): CobroRow => ({
  tipo: row.tipo,
  metodo: row.metodo,
  importeCents: row.importe_centimos,
  pedidoId: row.pedido_id,
});

function sortLines(map: Map<string, { centimos: number; pedidos: Set<number> }>): SalesLine[] {
  return [...map.entries()]
    .map(([nombre, value]) => ({
      nombre,
      centimos: value.centimos,
      pedidos: value.pedidos.size,
    }))
    .sort((a, b) => b.centimos - a.centimos || a.nombre.localeCompare(b.nombre));
}

/** Reparto de las ventas de unos cobros por tipo de pedido, mesero y categoría. */
async function breakdown(
  sql: Db,
  restaurantId: number,
  rows: readonly CobroSql[],
): Promise<{
  porTipo: SalesLine[];
  porMesero: SalesLine[];
  porCategoria: SalesLine[];
  envioCents: number;
  pedidos: number;
}> {
  const net = new Map<number, number>();
  for (const row of rows) {
    const signed = row.tipo === "cobro" ? row.importe_centimos : -row.importe_centimos;
    net.set(row.pedido_id, (net.get(row.pedido_id) ?? 0) + signed);
  }
  const ids = [...net.entries()].filter(([, cents]) => cents > 0).map(([id]) => id);
  if (ids.length === 0) {
    return { porTipo: [], porMesero: [], porCategoria: [], envioCents: 0, pedidos: 0 };
  }
  const orders = await sql<
    {
      id: number;
      tipo_despacho: string | null;
      mesero: string | null;
      costo_envio: string | null;
    }[]
  >`
    SELECT p.id, p.tipo_despacho, w.nombre AS mesero, p.costo_envio
    FROM   public.pedidos p LEFT JOIN public.meseros w ON w.id = p.mesero_id
    WHERE  p.restaurante_id = ${restaurantId} AND p.id IN ${sql(ids)}
  `;
  const types = new Map<string, { centimos: number; pedidos: Set<number> }>();
  const waiters = new Map<string, { centimos: number; pedidos: Set<number> }>();
  let shipping = 0;
  const add = (
    map: Map<string, { centimos: number; pedidos: Set<number> }>,
    key: string,
    cents: number,
    id: number,
  ) => {
    const entry = map.get(key) ?? { centimos: 0, pedidos: new Set<number>() };
    entry.centimos += cents;
    entry.pedidos.add(id);
    map.set(key, entry);
  };
  for (const order of orders) {
    const cents = net.get(order.id) ?? 0;
    add(types, order.tipo_despacho ?? "sin_tipo", cents, order.id);
    add(waiters, order.mesero ?? "Sin mesero", cents, order.id);
    shipping += Math.round(Number(order.costo_envio ?? 0) * 100);
  }

  // Categorías: de las líneas enviadas por rondas; los pedidos sin rondas, de su copia JSON.
  const categories = new Map<string, { centimos: number; pedidos: Set<number> }>();
  const lines = await sql<{ pedido_id: number; categoria: string; centimos: number }[]>`
    SELECT l.pedido_id, COALESCE(cat.name, 'Sin categoría') AS categoria,
           SUM(l.total_centimos)::int AS centimos
    FROM   public.pedido_linea l
    LEFT   JOIN public.menu_item i ON i.menu_item_id = l.menu_item_id
    LEFT   JOIN public.menu_category cat ON cat.menu_category_id = i.menu_category_id
    WHERE  l.restaurante_id = ${restaurantId} AND l.pedido_id IN ${sql(ids)} AND l.estado = 'activa'
    GROUP  BY l.pedido_id, cat.name
  `;
  for (const line of lines) add(categories, line.categoria, line.centimos, line.pedido_id);
  const legacy = await sql<{ pedido_id: number; categoria: string; centimos: number }[]>`
    SELECT p.id AS pedido_id, COALESCE(cat.name, 'Sin categoría') AS categoria,
           round(CASE WHEN e->>'line_total' ~ '^[0-9]+(\\.[0-9]+)?$'
                      THEN (e->>'line_total')::numeric ELSE 0 END * 100)::int AS centimos
    FROM   public.pedidos p
    CROSS  JOIN LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(p.items) = 'array' THEN p.items ELSE '[]'::jsonb END) e
    LEFT   JOIN public.menu_item i
           ON i.menu_item_id = CASE WHEN e->>'menu_item_id' ~ '^[0-9]+$'
                                    THEN (e->>'menu_item_id')::int END
    LEFT   JOIN public.menu_category cat ON cat.menu_category_id = i.menu_category_id
    WHERE  p.restaurante_id = ${restaurantId} AND p.id IN ${sql(ids)}
      AND  NOT EXISTS (SELECT 1 FROM public.pedido_linea l WHERE l.pedido_id = p.id)
  `;
  for (const line of legacy) add(categories, line.categoria, line.centimos, line.pedido_id);

  return {
    porTipo: sortLines(types),
    porMesero: sortLines(waiters),
    porCategoria: sortLines(categories),
    envioCents: shipping,
    pedidos: ids.length,
  };
}

async function currency(sql: Db, restaurantId: number): Promise<string> {
  const [row] = await sql<{ moneda: string | null }[]>`
    SELECT moneda FROM public.restaurante WHERE id = ${restaurantId}
  `;
  return row?.moneda ?? "€";
}

/**
 * Resumen de un turno. `blind` oculta el efectivo esperado y el descuadre: el cajero declara lo que
 * cuenta antes de ver cuánto debería haber.
 */
export async function shiftSummary(
  sql: Db,
  restaurant: Pick<Restaurant, "id">,
  shift: Shift,
  options: {
    readonly blind: boolean;
    readonly declaredCents?: number;
    readonly until?: Date;
  },
): Promise<CashSummary> {
  const until = options.until ?? shift.cerradoAt ?? new Date();
  const cobros = await sql<CobroSql[]>`
    SELECT tipo, metodo, importe_centimos, pedido_id
    FROM   public.pedido_cobro WHERE restaurante_id = ${restaurant.id} AND turno_id = ${shift.id}
    ORDER  BY id
  `;
  const movements = await sql<
    {
      tipo: string;
      importe_centimos: number;
      motivo: string;
      creado_por: string;
      created_at: Date;
    }[]
  >`
    SELECT tipo, importe_centimos, motivo, creado_por, created_at
    FROM   public.caja_movimiento WHERE turno_id = ${shift.id} ORDER BY id
  `;
  const [voided] = await sql<{ n: number; centimos: number | null }[]>`
    SELECT count(*)::int AS n, SUM(l.total_centimos)::int AS centimos
    FROM   public.pedido_linea l JOIN public.pedidos p ON p.id = l.pedido_id
    WHERE  l.restaurante_id = ${restaurant.id} AND l.estado = 'anulada'
      AND  p.sucursal_id = ${shift.sucursalId}
      AND  l.anulada_at >= ${shift.abiertoAt} AND l.anulada_at <= ${until}
  `;
  const config = await loadConfig(sql as Sql, restaurant.id);
  const tax = taxConfig(config);
  const summary = summarizeCobros(cobros.map(toRow));
  const parts = await breakdown(sql, restaurant.id, cobros);
  const inCents = movements
    .filter((movement) => movement.tipo === "entrada")
    .reduce((sum, movement) => sum + movement.importe_centimos, 0);
  const outCents = movements
    .filter((movement) => movement.tipo === "salida")
    .reduce((sum, movement) => sum + movement.importe_centimos, 0);
  const expected = expectedCash({
    fundCents: shift.fondoCents,
    depositCents: shift.fianzaCents,
    cashSalesCents: summary.cashCents,
    inCents,
    outCents,
  });
  const split = tax ? taxBreakdown(summary.totalCents, tax.rate) : null;

  return {
    leyenda: CASH_CLOSE_LEGEND,
    moneda: await currency(sql, restaurant.id),
    periodo: { desde: shift.abiertoAt.toISOString(), hasta: until.toISOString() },
    apertura: {
      fondo_centimos: shift.fondoCents,
      fianza_centimos: shift.fianzaCents,
      abierto_por: shift.abiertoPor,
      abierto_at: shift.abiertoAt.toISOString(),
    },
    movimientos: {
      entradas_centimos: inCents,
      salidas_centimos: outCents,
      detalle: movements.map((movement) => ({
        tipo: movement.tipo,
        importe_centimos: movement.importe_centimos,
        motivo: movement.motivo,
        por: movement.creado_por,
        at: movement.created_at.toISOString(),
      })),
    },
    ventas: {
      total_centimos: summary.totalCents,
      pedidos: parts.pedidos,
      por_metodo: summary.byMethod.map((item) => ({ ...item })),
      por_tipo: parts.porTipo,
      por_mesero: parts.porMesero,
      por_categoria: parts.porCategoria,
    },
    impuesto:
      tax && split
        ? {
            nombre: tax.name,
            porcentaje: tax.rate,
            base_centimos: split.baseCents,
            cuota_centimos: split.taxCents,
          }
        : null,
    anulaciones: {
      lineas: voided?.n ?? 0,
      lineas_centimos: voided?.centimos ?? 0,
      devoluciones: summary.refundCount,
      devoluciones_centimos: summary.refundsCents,
    },
    descuentos_centimos: 0,
    recargos: { envio_centimos: parts.envioCents },
    sin_turno_centimos: 0,
    ...(options.blind
      ? {}
      : {
          efectivo: {
            esperado_centimos: expected,
            declarado_centimos: options.declaredCents ?? null,
            descuadre_centimos:
              options.declaredCents === undefined
                ? null
                : cashDiscrepancy(options.declaredCents, expected),
          },
        }),
  };
}

// ------------------------------------------------------------------------------------ cierres

export type CloseRecord = {
  readonly id: number;
  readonly tipo: CloseType;
  readonly numero: number;
  readonly sucursalId: number;
  readonly turnoId: number | null;
  readonly fecha: string;
  readonly periodoDesde: Date;
  readonly periodoHasta: Date;
  readonly efectivoEsperado: number | null;
  readonly efectivoDeclarado: number | null;
  readonly descuadre: number | null;
  readonly resumen: unknown;
  readonly cerradoPor: string;
  readonly cerradoAt: Date;
};

type CloseRow = {
  id: number;
  tipo: CloseType;
  numero: number;
  sucursal_id: number;
  turno_id: number | null;
  fecha: string;
  periodo_desde: Date;
  periodo_hasta: Date;
  efectivo_esperado_centimos: number | null;
  efectivo_declarado_centimos: number | null;
  descuadre_centimos: number | null;
  resumen: unknown;
  cerrado_por: string;
  cerrado_at: Date;
};

const CLOSE_COLUMNS = `id, tipo, numero, sucursal_id, turno_id, fecha::text AS fecha, periodo_desde,
  periodo_hasta, efectivo_esperado_centimos, efectivo_declarado_centimos, descuadre_centimos,
  resumen, cerrado_por, cerrado_at`;

const toClose = (row: CloseRow): CloseRecord => ({
  id: Number(row.id),
  tipo: row.tipo,
  numero: row.numero,
  sucursalId: row.sucursal_id,
  turnoId: row.turno_id === null ? null : Number(row.turno_id),
  fecha: row.fecha,
  periodoDesde: row.periodo_desde,
  periodoHasta: row.periodo_hasta,
  efectivoEsperado: row.efectivo_esperado_centimos,
  efectivoDeclarado: row.efectivo_declarado_centimos,
  descuadre: row.descuadre_centimos,
  resumen: row.resumen,
  cerradoPor: row.cerrado_por,
  cerradoAt: row.cerrado_at,
});

/** Siguiente número correlativo del restaurante y tipo, sin huecos ni repeticiones. */
async function nextNumber(tx: Tx, restaurantId: number, type: CloseType): Promise<number> {
  const [row] = await tx<{ ultimo: number }[]>`
    INSERT INTO public.cierre_caja_contador (restaurante_id, tipo, ultimo)
    VALUES (${restaurantId}, ${type}, 1)
    ON CONFLICT (restaurante_id, tipo) DO UPDATE SET ultimo = public.cierre_caja_contador.ultimo + 1
    RETURNING ultimo
  `;
  return Number(row?.ultimo);
}

async function localDate(sql: Db, restaurantId: number, at: Date): Promise<string> {
  const [row] = await sql<{ fecha: string }[]>`
    SELECT (${at}::timestamptz AT TIME ZONE COALESCE(zona_horaria, 'UTC'))::date::text AS fecha
    FROM   public.restaurante WHERE id = ${restaurantId}
  `;
  return row?.fecha ?? at.toISOString().slice(0, 10);
}

export async function closeShift(
  sql: Sql,
  input: {
    readonly restaurant: Pick<Restaurant, "id">;
    readonly shiftId: number;
    readonly declaredCents: number;
    readonly actor: string;
    readonly now: Date;
  },
): Promise<{ ok: true; close: CloseRecord } | { ok: false; error: string }> {
  return sql.begin(async (tx) => {
    const shift = await findShift(tx, input.restaurant.id, input.shiftId, true);
    if (!shift) return { ok: false as const, error: CASH_ERROR.ShiftNotFound };
    if (shift.estado !== "abierto") return { ok: false as const, error: CASH_ERROR.ShiftClosed };
    const summary = await shiftSummary(tx, input.restaurant, shift, {
      blind: false,
      declaredCents: input.declaredCents,
      until: input.now,
    });
    const number = await nextNumber(tx, input.restaurant.id, "turno");
    const date = await localDate(tx, input.restaurant.id, shift.abiertoAt);
    const [row] = await tx<CloseRow[]>`
      INSERT INTO public.cierre_caja
        (restaurante_id, sucursal_id, tipo, numero, caja_id, turno_id, fecha, periodo_desde,
         periodo_hasta, efectivo_esperado_centimos, efectivo_declarado_centimos, descuadre_centimos,
         resumen, cerrado_por, cerrado_at)
      VALUES (${input.restaurant.id}, ${shift.sucursalId}, 'turno', ${number}, ${shift.cajaId},
              ${shift.id}, ${date}, ${shift.abiertoAt}, ${input.now},
              ${summary.efectivo?.esperado_centimos ?? 0}, ${input.declaredCents},
              ${summary.efectivo?.descuadre_centimos ?? 0}, ${tx.json(summary as never)},
              ${input.actor}, ${input.now})
      RETURNING ${tx.unsafe(CLOSE_COLUMNS)}
    `;
    if (!row) throw new Error("El INSERT del cierre no devolvió filas");
    await tx`
      UPDATE public.caja_turno SET estado = 'cerrado', cerrado_por = ${input.actor},
             cerrado_at = ${input.now}
      WHERE  id = ${shift.id}
    `;
    return { ok: true as const, close: toClose(row) };
  });
}

function addLines(
  target: Map<string, { centimos: number; pedidos: number }>,
  lines: readonly SalesLine[],
) {
  for (const line of lines) {
    const entry = target.get(line.nombre) ?? { centimos: 0, pedidos: 0 };
    entry.centimos += line.centimos;
    entry.pedidos += line.pedidos;
    target.set(line.nombre, entry);
  }
}

const mapLines = (map: Map<string, { centimos: number; pedidos: number }>): SalesLine[] =>
  [...map.entries()]
    .map(([nombre, value]) => ({ nombre, ...value }))
    .sort((a, b) => b.centimos - a.centimos || a.nombre.localeCompare(b.nombre));

/**
 * Cierre del día de un local: suma los cierres de turno de esa fecha. Exige que no haya turnos
 * abiertos. Los cobros anotados sin turno abierto ese día se suman aparte y se indican.
 */
export async function closeDay(
  sql: Sql,
  input: {
    readonly restaurant: Pick<Restaurant, "id">;
    readonly branchId: number;
    readonly date: string;
    readonly actor: string;
    readonly now: Date;
  },
): Promise<{ ok: true; close: CloseRecord } | { ok: false; error: string }> {
  return sql.begin(async (tx) => {
    // Un cierre del día por local y fecha: se bloquea el contador para serializarlos.
    await tx`
      INSERT INTO public.cierre_caja_contador (restaurante_id, tipo, ultimo)
      VALUES (${input.restaurant.id}, 'dia', 0) ON CONFLICT DO NOTHING
    `;
    await tx`
      SELECT 1 FROM public.cierre_caja_contador
      WHERE restaurante_id = ${input.restaurant.id} AND tipo = 'dia' FOR UPDATE
    `;
    const [open] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM public.caja_turno
      WHERE  restaurante_id = ${input.restaurant.id} AND sucursal_id = ${input.branchId}
        AND  estado = 'abierto'
    `;
    if ((open?.n ?? 0) > 0) return { ok: false as const, error: CASH_ERROR.OpenShifts };
    const [already] = await tx<{ id: number }[]>`
      SELECT id FROM public.cierre_caja
      WHERE  restaurante_id = ${input.restaurant.id} AND sucursal_id = ${input.branchId}
        AND  tipo = 'dia' AND fecha = ${input.date}::date
    `;
    if (already) return { ok: false as const, error: CASH_ERROR.DayClosed };
    const shifts = await tx<CloseRow[]>`
      SELECT ${tx.unsafe(CLOSE_COLUMNS)} FROM public.cierre_caja
      WHERE  restaurante_id = ${input.restaurant.id} AND sucursal_id = ${input.branchId}
        AND  tipo = 'turno' AND fecha = ${input.date}::date
      ORDER  BY numero
    `;
    // Cobros anotados ese día sin turno abierto.
    const loose = await tx<CobroSql[]>`
      SELECT c.tipo, c.metodo, c.importe_centimos, c.pedido_id
      FROM   public.pedido_cobro c JOIN public.restaurante r ON r.id = c.restaurante_id
      WHERE  c.restaurante_id = ${input.restaurant.id} AND c.sucursal_id = ${input.branchId}
        AND  c.turno_id IS NULL
        AND  (c.created_at AT TIME ZONE COALESCE(r.zona_horaria, 'UTC'))::date = ${input.date}::date
    `;
    if (shifts.length === 0 && loose.length === 0) {
      return { ok: false as const, error: CASH_ERROR.NothingToClose };
    }
    const config = await loadConfig(tx as unknown as Sql, input.restaurant.id);
    const tax = taxConfig(config);
    const parts = shifts.map((row) => toClose(row));
    const summaries = parts.map((part) => part.resumen as CashSummary);
    const looseSummary = summarizeCobros(loose.map(toRow));
    const looseBreak = await breakdown(tx, input.restaurant.id, loose);

    const methods = new Map<string, { centimos: number; operaciones: number }>();
    const bump = (metodo: string, centimos: number, operaciones: number) => {
      const entry = methods.get(metodo) ?? { centimos: 0, operaciones: 0 };
      entry.centimos += centimos;
      entry.operaciones += operaciones;
      methods.set(metodo, entry);
    };
    const types = new Map<string, { centimos: number; pedidos: number }>();
    const waiters = new Map<string, { centimos: number; pedidos: number }>();
    const categories = new Map<string, { centimos: number; pedidos: number }>();
    let total = looseSummary.totalCents;
    let orders = looseBreak.pedidos;
    let expected = 0;
    let declared = 0;
    let discrepancy = 0;
    let ins = 0;
    let outs = 0;
    let fund = 0;
    let deposit = 0;
    let voidedLines = 0;
    let voidedCents = 0;
    let refunds = looseSummary.refundCount;
    let refundCents = looseSummary.refundsCents;
    let shipping = looseBreak.envioCents;
    for (const item of looseSummary.byMethod) bump(item.metodo, item.centimos, item.operaciones);
    addLines(types, looseBreak.porTipo);
    addLines(waiters, looseBreak.porMesero);
    addLines(categories, looseBreak.porCategoria);
    for (const [index, summary] of summaries.entries()) {
      const part = parts[index];
      total += summary.ventas.total_centimos;
      orders += summary.ventas.pedidos;
      for (const item of summary.ventas.por_metodo)
        bump(item.metodo, item.centimos, item.operaciones);
      addLines(types, summary.ventas.por_tipo);
      addLines(waiters, summary.ventas.por_mesero);
      addLines(categories, summary.ventas.por_categoria);
      expected += part?.efectivoEsperado ?? 0;
      declared += part?.efectivoDeclarado ?? 0;
      discrepancy += part?.descuadre ?? 0;
      ins += summary.movimientos.entradas_centimos;
      outs += summary.movimientos.salidas_centimos;
      fund += summary.apertura?.fondo_centimos ?? 0;
      deposit += summary.apertura?.fianza_centimos ?? 0;
      voidedLines += summary.anulaciones.lineas;
      voidedCents += summary.anulaciones.lineas_centimos;
      refunds += summary.anulaciones.devoluciones;
      refundCents += summary.anulaciones.devoluciones_centimos;
      shipping += summary.recargos.envio_centimos;
    }
    const split = tax ? taxBreakdown(total, tax.rate) : null;
    const from = parts[0]?.periodoDesde ?? new Date(`${input.date}T00:00:00Z`);
    const to = input.now;
    const resumen: CashSummary & { turnos: readonly unknown[] } = {
      leyenda: CASH_CLOSE_LEGEND,
      moneda: await currency(tx, input.restaurant.id),
      periodo: { desde: from.toISOString(), hasta: to.toISOString() },
      apertura: {
        fondo_centimos: fund,
        fianza_centimos: deposit,
        abierto_por: "varios",
        abierto_at: from.toISOString(),
      },
      movimientos: { entradas_centimos: ins, salidas_centimos: outs, detalle: [] },
      ventas: {
        total_centimos: total,
        pedidos: orders,
        por_metodo: [...methods.entries()]
          .map(([metodo, value]) => ({ metodo, ...value }))
          .sort((a, b) => b.centimos - a.centimos || a.metodo.localeCompare(b.metodo)),
        por_tipo: mapLines(types),
        por_mesero: mapLines(waiters),
        por_categoria: mapLines(categories),
      },
      impuesto:
        tax && split
          ? {
              nombre: tax.name,
              porcentaje: tax.rate,
              base_centimos: split.baseCents,
              cuota_centimos: split.taxCents,
            }
          : null,
      anulaciones: {
        lineas: voidedLines,
        lineas_centimos: voidedCents,
        devoluciones: refunds,
        devoluciones_centimos: refundCents,
      },
      descuentos_centimos: 0,
      recargos: { envio_centimos: shipping },
      sin_turno_centimos: looseSummary.totalCents,
      efectivo: {
        esperado_centimos: expected,
        declarado_centimos: declared,
        descuadre_centimos: discrepancy,
      },
      turnos: parts.map((part) => ({
        cierre_id: part.id,
        numero: part.numero,
        efectivo_esperado_centimos: part.efectivoEsperado,
        efectivo_declarado_centimos: part.efectivoDeclarado,
        descuadre_centimos: part.descuadre,
      })),
    };
    const number = await nextNumber(tx, input.restaurant.id, "dia");
    const [row] = await tx<CloseRow[]>`
      INSERT INTO public.cierre_caja
        (restaurante_id, sucursal_id, tipo, numero, fecha, periodo_desde, periodo_hasta,
         efectivo_esperado_centimos, efectivo_declarado_centimos, descuadre_centimos, resumen,
         cerrado_por, cerrado_at)
      VALUES (${input.restaurant.id}, ${input.branchId}, 'dia', ${number}, ${input.date}::date,
              ${from}, ${to}, ${expected}, ${declared}, ${discrepancy}, ${tx.json(resumen as never)},
              ${input.actor}, ${input.now})
      RETURNING ${tx.unsafe(CLOSE_COLUMNS)}
    `;
    if (!row) throw new Error("El INSERT del cierre no devolvió filas");
    return { ok: true as const, close: toClose(row) };
  });
}

export async function listCloses(
  sql: Sql,
  restaurantId: number,
  filter: { readonly branchIds: readonly number[] | null; readonly type: CloseType | null },
  page: number,
  pageSize: number,
): Promise<readonly CloseRecord[]> {
  const rows = await sql<CloseRow[]>`
    SELECT ${sql.unsafe(CLOSE_COLUMNS)} FROM public.cierre_caja
    WHERE  restaurante_id = ${restaurantId}
      ${filter.type ? sql`AND tipo = ${filter.type}` : sql``}
      ${filter.branchIds ? sql`AND sucursal_id IN ${sql(filter.branchIds)}` : sql``}
    ORDER  BY cerrado_at DESC, id DESC
    LIMIT  ${pageSize} OFFSET ${(page - 1) * pageSize}
  `;
  return rows.map(toClose);
}

export async function findClose(
  sql: Sql,
  restaurantId: number,
  closeId: number,
): Promise<CloseRecord | null> {
  const [row] = await sql<CloseRow[]>`
    SELECT ${sql.unsafe(CLOSE_COLUMNS)} FROM public.cierre_caja
    WHERE  id = ${closeId} AND restaurante_id = ${restaurantId}
  `;
  return row ? toClose(row) : null;
}

// ------------------------------------------------------------------ pedidos digitales (TPV propio)

export type DigitalOrder = {
  readonly id: number;
  readonly codigo: string | null;
  readonly canal: string | null;
  readonly estado: string;
  readonly metodo: string;
  readonly total_centimos: number;
  readonly hora: string;
  readonly pasado_tpv: {
    readonly referencia: string | null;
    readonly por: string;
    readonly at: string;
  } | null;
};

export type DigitalSummary = {
  readonly titulo: string;
  readonly leyenda: string;
  readonly moneda: string;
  readonly periodo: { readonly desde: string; readonly hasta: string };
  readonly pedidos: readonly DigitalOrder[];
  readonly por_metodo: readonly { metodo: string; centimos: number; operaciones: number }[];
  readonly total_centimos: number;
  readonly cancelados: number;
  readonly pasados: number;
  readonly pendientes_tpv: number;
  readonly pendientes_centimos: number;
};

/**
 * Concilia los pedidos digitales (web, QR, WhatsApp) de un local en un periodo: total por método
 * y cuáles siguen sin pasarse al TPV. No es la caja principal: el cobro y la factura son del TPV.
 */
export async function digitalSummary(
  sql: Db,
  restaurant: Pick<Restaurant, "id">,
  input: { readonly branchId: number; readonly from: Date; readonly to: Date },
): Promise<DigitalSummary> {
  const tpvChannels = operationRulesOf(await loadConfig(sql as Sql, restaurant.id)).tpvChannels;
  const rows = await sql<
    {
      id: number;
      pedido_codigo: string | null;
      canal: string | null;
      estado: string;
      metodo_pago: string | null;
      total: string | null;
      created_at: Date;
      referencia: string | null;
      marcado_por: string | null;
      marcado_at: Date | null;
      marcado: boolean;
    }[]
  >`
    SELECT p.id, p.pedido_codigo, p.canal, p.estado, p.metodo_pago, p.total, p.created_at,
           t.referencia, t.marcado_por, t.marcado_at, (t.pedido_id IS NOT NULL) AS marcado
    FROM   public.pedidos p
    LEFT   JOIN public.pedido_pasado_tpv t ON t.pedido_id = p.id
    WHERE  p.restaurante_id = ${restaurant.id} AND p.sucursal_id = ${input.branchId}
      AND  p.canal IN ${sql([...tpvChannels])}
      AND  p.estado NOT IN ('en_curso')
      AND  p.created_at >= ${input.from} AND p.created_at < ${input.to}
    ORDER  BY p.created_at, p.id
  `;
  const orders: DigitalOrder[] = rows.map((row) => ({
    id: row.id,
    codigo: row.pedido_codigo,
    canal: row.canal,
    estado: row.estado,
    metodo: row.metodo_pago ?? "sin_metodo",
    total_centimos: Math.round(Number(row.total ?? 0) * 100),
    hora: row.created_at.toISOString(),
    pasado_tpv: row.marcado
      ? {
          referencia: row.referencia,
          por: row.marcado_por ?? "",
          at: row.marcado_at?.toISOString() ?? "",
        }
      : null,
  }));
  const live = orders.filter(
    (order) => order.estado !== "cancelado" && order.estado !== "expirado",
  );
  const methods = new Map<string, { centimos: number; operaciones: number }>();
  for (const order of live) {
    const entry = methods.get(order.metodo) ?? { centimos: 0, operaciones: 0 };
    entry.centimos += order.total_centimos;
    entry.operaciones += 1;
    methods.set(order.metodo, entry);
  }
  const pending = live.filter((order) => order.pasado_tpv === null);
  return {
    titulo: "Cierre de pedidos digitales",
    leyenda: CASH_CLOSE_LEGEND,
    moneda: await currency(sql, restaurant.id),
    periodo: { desde: input.from.toISOString(), hasta: input.to.toISOString() },
    pedidos: orders,
    por_metodo: [...methods.entries()]
      .map(([metodo, value]) => ({ metodo, ...value }))
      .sort((a, b) => b.centimos - a.centimos || a.metodo.localeCompare(b.metodo)),
    total_centimos: live.reduce((sum, order) => sum + order.total_centimos, 0),
    cancelados: orders.length - live.length,
    pasados: live.length - pending.length,
    pendientes_tpv: pending.length,
    pendientes_centimos: pending.reduce((sum, order) => sum + order.total_centimos, 0),
  };
}

export async function closeDigital(
  sql: Sql,
  input: {
    readonly restaurant: Pick<Restaurant, "id">;
    readonly branchId: number;
    readonly from: Date;
    readonly to: Date;
    readonly actor: string;
    readonly now: Date;
  },
): Promise<CloseRecord> {
  return sql.begin(async (tx) => {
    const summary = await digitalSummary(tx, input.restaurant, input);
    const number = await nextNumber(tx, input.restaurant.id, "digital");
    const date = await localDate(tx, input.restaurant.id, input.from);
    const [row] = await tx<CloseRow[]>`
      INSERT INTO public.cierre_caja
        (restaurante_id, sucursal_id, tipo, numero, fecha, periodo_desde, periodo_hasta, resumen,
         cerrado_por, cerrado_at)
      VALUES (${input.restaurant.id}, ${input.branchId}, 'digital', ${number}, ${date}::date,
              ${input.from}, ${input.to}, ${tx.json(summary as never)}, ${input.actor}, ${input.now})
      RETURNING ${tx.unsafe(CLOSE_COLUMNS)}
    `;
    if (!row) throw new Error("El INSERT del cierre no devolvió filas");
    return toClose(row);
  });
}
