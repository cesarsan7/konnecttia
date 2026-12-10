/**
 * Cierre de caja operativo (SIN valor fiscal). Reglas puras: cuándo cuenta un cobro, cómo se
 * desglosa el impuesto, cuál es el efectivo esperado y el descuadre. Todo el dinero en céntimos.
 *
 * No emite facturas ni numeración fiscal: la numeración de los cierres es propia y correlativa.
 */

export const CASH_CLOSE_LEGEND = "CIERRE OPERATIVO - SIN VALOR FISCAL";
export const DIGITAL_CLOSE_TITLE = "Cierre de pedidos digitales";

export const CLOSE_TYPE = { Shift: "turno", Day: "dia", Digital: "digital" } as const;
export type CloseType = (typeof CLOSE_TYPE)[keyof typeof CLOSE_TYPE];

export const CASH_MOVEMENT = { In: "entrada", Out: "salida" } as const;
export type CashMovementType = (typeof CASH_MOVEMENT)[keyof typeof CASH_MOVEMENT];

export const COBRO_TYPE = { Payment: "cobro", Refund: "devolucion" } as const;
export type CobroType = (typeof COBRO_TYPE)[keyof typeof COBRO_TYPE];

/** Método de pago con el que se anota el efectivo. */
export const CASH_METHOD = "efectivo";

const NOT_A_SALE = ["cancelado", "expirado", "en_curso"];

/**
 * ¿Cuenta como cobrado? Lo mismo que decide el trigger `fn_pedido_cobro_registrar` (0053): pagado,
 * o entregado sin cobro diferido. Un pedido cancelado, expirado o en carrito nunca cuenta.
 */
export function isSettled(status: string, paymentStatus: string): boolean {
  if (NOT_A_SALE.includes(status)) return false;
  return paymentStatus === "pagado" || (paymentStatus === "no_aplica" && status === "entregado");
}

export type TaxBreakdown = {
  readonly baseCents: number;
  readonly taxCents: number;
};

/**
 * Desglose de un importe con el impuesto incluido (los precios de la carta ya lo llevan).
 * La cuota es la diferencia, así base + cuota suman siempre el total sin descuadre de céntimos.
 */
export function taxBreakdown(grossCents: number, ratePercent: number): TaxBreakdown {
  if (!Number.isFinite(ratePercent) || ratePercent < 0)
    return { baseCents: grossCents, taxCents: 0 };
  const base = Math.round(grossCents / (1 + ratePercent / 100));
  return { baseCents: base, taxCents: grossCents - base };
}

export type CobroRow = {
  readonly tipo: CobroType;
  readonly metodo: string;
  readonly importeCents: number;
  readonly pedidoId: number;
};

export type MethodTotal = {
  readonly metodo: string;
  /** Neto: cobros menos devoluciones. */
  readonly centimos: number;
  readonly operaciones: number;
};

export type CobroSummary = {
  readonly totalCents: number;
  readonly refundsCents: number;
  readonly refundCount: number;
  readonly byMethod: readonly MethodTotal[];
  readonly cashCents: number;
};

/** Suma el libro de cobros: neto por método (cobros − devoluciones), ordenado por importe. */
export function summarizeCobros(rows: readonly CobroRow[]): CobroSummary {
  const methods = new Map<string, { centimos: number; orders: Set<number> }>();
  let total = 0;
  let refunds = 0;
  let refundCount = 0;
  for (const row of rows) {
    const signed = row.tipo === COBRO_TYPE.Payment ? row.importeCents : -row.importeCents;
    total += signed;
    if (row.tipo === COBRO_TYPE.Refund) {
      refunds += row.importeCents;
      refundCount += 1;
    }
    const entry = methods.get(row.metodo) ?? { centimos: 0, orders: new Set<number>() };
    entry.centimos += signed;
    entry.orders.add(row.pedidoId);
    methods.set(row.metodo, entry);
  }
  const byMethod = [...methods.entries()]
    .map(([metodo, entry]) => ({
      metodo,
      centimos: entry.centimos,
      operaciones: entry.orders.size,
    }))
    .sort((a, b) => b.centimos - a.centimos || a.metodo.localeCompare(b.metodo));
  return {
    totalCents: total,
    refundsCents: refunds,
    refundCount,
    byMethod,
    cashCents: byMethod.find((item) => item.metodo === CASH_METHOD)?.centimos ?? 0,
  };
}

/**
 * Efectivo que debe haber en caja: lo que había al abrir (fondo y fianza) más las ventas en
 * efectivo y las entradas, menos las salidas.
 */
export function expectedCash(input: {
  readonly fundCents: number;
  readonly depositCents: number;
  readonly cashSalesCents: number;
  readonly inCents: number;
  readonly outCents: number;
}): number {
  return (
    input.fundCents + input.depositCents + input.cashSalesCents + input.inCents - input.outCents
  );
}

/** Descuadre = declarado − esperado: negativo es dinero que falta; positivo, que sobra. */
export function cashDiscrepancy(declaredCents: number, expectedCents: number): number {
  return declaredCents - expectedCents;
}

export const CLOSE_ERROR = {
  ShiftClosed: "shift_closed",
  DeclaredInvalid: "declared_invalid",
  OpenShifts: "open_shifts",
  NothingToClose: "nothing_to_close",
  AlreadyClosed: "already_closed",
} as const;
export type CloseError = (typeof CLOSE_ERROR)[keyof typeof CLOSE_ERROR];

/** El efectivo declarado es un entero de céntimos no negativo. */
export function validDeclared(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

const CLOSE_PREFIX: Readonly<Record<CloseType, string>> = {
  turno: "T",
  dia: "D",
  digital: "P",
};

/** Número visible de un cierre: T-000012 (turno), D-000003 (día), P-000001 (pedidos digitales). */
export function closeLabel(type: CloseType, number: number): string {
  return `${CLOSE_PREFIX[type]}-${String(number).padStart(6, "0")}`;
}

/** Fila de CSV con las comillas y separadores escapados (compatible con Excel en español: `;`). */
export function csvRow(cells: readonly (string | number | null)[]): string {
  return cells
    .map((cell) => {
      if (cell === null) return "";
      const text = String(cell);
      const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    })
    .join(";");
}
