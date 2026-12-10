import { describe, expect, it } from "vitest";
import {
  CASH_CLOSE_LEGEND,
  cashDiscrepancy,
  closeLabel,
  csvRow,
  expectedCash,
  isSettled,
  summarizeCobros,
  taxBreakdown,
  validDeclared,
} from "./caja";

describe("isSettled", () => {
  it("cuenta lo pagado y lo entregado sin cobro diferido", () => {
    expect(isSettled("confirmado", "pagado")).toBe(true);
    expect(isSettled("entregado", "no_aplica")).toBe(true);
  });
  it("no cuenta un pedido en marcha sin cobro, pendiente, ni cancelado o expirado", () => {
    expect(isSettled("preparando", "no_aplica")).toBe(false);
    expect(isSettled("entregado", "pendiente")).toBe(false);
    expect(isSettled("cancelado", "pagado")).toBe(false);
    expect(isSettled("expirado", "no_aplica")).toBe(false);
  });
});

describe("taxBreakdown", () => {
  it("separa base y cuota con el impuesto incluido y siempre suman el total", () => {
    const { baseCents, taxCents } = taxBreakdown(10_700, 7);
    expect(baseCents).toBe(10_000);
    expect(taxCents).toBe(700);
    for (const gross of [1, 99, 1_234, 56_789]) {
      const result = taxBreakdown(gross, 7);
      expect(result.baseCents + result.taxCents).toBe(gross);
    }
  });
  it("un porcentaje no válido no desglosa nada", () => {
    expect(taxBreakdown(1_000, -1)).toEqual({ baseCents: 1_000, taxCents: 0 });
    expect(taxBreakdown(1_000, Number.NaN)).toEqual({ baseCents: 1_000, taxCents: 0 });
  });
});

describe("summarizeCobros", () => {
  const rows = [
    { tipo: "cobro", metodo: "efectivo", importeCents: 1_000, pedidoId: 1 },
    { tipo: "cobro", metodo: "tarjeta", importeCents: 2_500, pedidoId: 2 },
    { tipo: "cobro", metodo: "efectivo", importeCents: 500, pedidoId: 3 },
    { tipo: "devolucion", metodo: "efectivo", importeCents: 500, pedidoId: 3 },
  ] as const;
  it("suma neto por método y cuenta devoluciones", () => {
    const summary = summarizeCobros(rows);
    expect(summary.totalCents).toBe(3_500);
    expect(summary.cashCents).toBe(1_000);
    expect(summary.refundsCents).toBe(500);
    expect(summary.refundCount).toBe(1);
    expect(summary.byMethod[0]).toEqual({ metodo: "tarjeta", centimos: 2_500, operaciones: 1 });
  });
  it("sin cobros todo es cero", () => {
    expect(summarizeCobros([])).toMatchObject({ totalCents: 0, cashCents: 0, byMethod: [] });
  });
});

describe("efectivo y descuadre", () => {
  const expected = expectedCash({
    fundCents: 10_000,
    depositCents: 2_000,
    cashSalesCents: 45_000,
    inCents: 1_000,
    outCents: 3_500,
  });
  it("esperado = fondo + fianza + ventas en efectivo + entradas − salidas", () => {
    expect(expected).toBe(54_500);
  });
  it("descuadre negativo falta dinero, positivo sobra", () => {
    expect(cashDiscrepancy(54_000, expected)).toBe(-500);
    expect(cashDiscrepancy(55_000, expected)).toBe(500);
    expect(cashDiscrepancy(54_500, expected)).toBe(0);
  });
  it("el declarado es un entero no negativo", () => {
    expect(validDeclared(0)).toBe(true);
    expect(validDeclared(12.5)).toBe(false);
    expect(validDeclared(-1)).toBe(false);
    expect(validDeclared("100")).toBe(false);
  });
});

describe("numeración y exportación", () => {
  it("el número es propio y no fiscal", () => {
    expect(closeLabel("turno", 12)).toBe("T-000012");
    expect(closeLabel("dia", 3)).toBe("D-000003");
    expect(closeLabel("digital", 1)).toBe("P-000001");
    expect(CASH_CLOSE_LEGEND).toContain("SIN VALOR FISCAL");
  });
  it("el CSV escapa comillas, separadores y fórmulas", () => {
    expect(csvRow(["a;b", 'di"jo', 3, null])).toBe('"a;b";"di""jo";3;');
    expect(csvRow(["=SUMA(A1)"])).toBe("'=SUMA(A1)");
  });
});
