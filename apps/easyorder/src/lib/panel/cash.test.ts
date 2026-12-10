import { describe, expect, it } from "vitest";
import type { CashClose, CashSummary, DigitalSummary } from "./cash";
import { describeCashError, parseCents } from "./cash";
import { cashCloseHtml } from "./cash-ticket";

const LEGEND = "CIERRE OPERATIVO - SIN VALOR FISCAL";
const summary: CashSummary = {
  leyenda: LEGEND,
  moneda: "€",
  periodo: { desde: "2026-12-09T09:00:00Z", hasta: "2026-12-09T17:00:00Z" },
  apertura: {
    fondo_centimos: 10000,
    fianza_centimos: 0,
    abierto_por: "u",
    abierto_at: "2026-12-09T09:00:00Z",
  },
  movimientos: { entradas_centimos: 0, salidas_centimos: 0, detalle: [] },
  ventas: {
    total_centimos: 3500,
    pedidos: 2,
    por_metodo: [{ metodo: "efectivo", centimos: 3500, operaciones: 2 }],
    por_tipo: [{ nombre: "mesa", centimos: 3500, pedidos: 2 }],
    por_mesero: [{ nombre: "Ana <b>", centimos: 3500, pedidos: 2 }],
    por_categoria: [],
  },
  impuesto: { nombre: "IGIC", porcentaje: 7, base_centimos: 3271, cuota_centimos: 229 },
  anulaciones: { lineas: 0, lineas_centimos: 0, devoluciones: 0, devoluciones_centimos: 0 },
  descuentos_centimos: 0,
  recargos: { envio_centimos: 0 },
  sin_turno_centimos: 0,
  efectivo: { esperado_centimos: 13500, declarado_centimos: 13400, descuadre_centimos: -100 },
};
const close: CashClose = {
  id: 1,
  tipo: "turno",
  numero: 12,
  etiqueta: "T-000012",
  sucursal_id: 1,
  turno_id: 1,
  fecha: "2026-12-09",
  desde: "2026-12-09T09:00:00Z",
  hasta: "2026-12-09T17:00:00Z",
  efectivo_esperado_centimos: 13500,
  efectivo_declarado_centimos: 13400,
  descuadre_centimos: -100,
  cerrado_por: "abcdef1234",
  cerrado_at: "2026-12-09T17:00:00Z",
  resumen: summary,
};
const options = {
  restaurante: "Arepas Factory",
  local: "Arrecife",
  timeZone: "Atlantic/Canary",
  paper: 80 as const,
};

describe("cashCloseHtml", () => {
  it("lleva la leyenda sin valor fiscal arriba y abajo y su número propio", () => {
    const html = cashCloseHtml(close, options);
    expect(html.match(/CIERRE OPERATIVO - SIN VALOR FISCAL/g)).toHaveLength(2);
    expect(html).toContain("T-000012");
    expect(html).toContain("DESCUADRE");
    expect(html).toContain("-1,00");
  });
  it("desglosa el impuesto configurado y escapa los nombres", () => {
    const html = cashCloseHtml(close, options);
    expect(html).toContain("IGIC 7%");
    expect(html).not.toContain("<b>");
    expect(html).toContain("Ana &lt;b&gt;");
  });
  it("sin impuesto configurado no desglosa nada", () => {
    const html = cashCloseHtml({ ...close, resumen: { ...summary, impuesto: null } }, options);
    expect(html).not.toContain("IGIC");
  });
  it("el cierre de pedidos digitales muestra lo pendiente de pasar al TPV", () => {
    const digital: DigitalSummary = {
      titulo: "Cierre de pedidos digitales",
      leyenda: LEGEND,
      moneda: "€",
      periodo: summary.periodo,
      pedidos: [],
      por_metodo: [{ metodo: "tarjeta", centimos: 1500, operaciones: 1 }],
      total_centimos: 1500,
      cancelados: 0,
      pasados: 0,
      pendientes_tpv: 1,
      pendientes_centimos: 1500,
    };
    const html = cashCloseHtml(
      { ...close, tipo: "digital", etiqueta: "P-000001", resumen: digital },
      options,
    );
    expect(html).toContain("Cierre de pedidos digitales");
    expect(html).toContain("Pendientes de pasar");
    expect(html).not.toContain("DESCUADRE");
  });
});

describe("parseCents", () => {
  it("acepta coma o punto y rechaza lo que no es un importe", () => {
    expect(parseCents("125,50")).toBe(12550);
    expect(parseCents(" 12.5 ")).toBe(1250);
    expect(parseCents("0")).toBe(0);
    expect(parseCents("")).toBeNull();
    expect(parseCents("-3")).toBeNull();
    expect(parseCents("1,234")).toBeNull();
    expect(parseCents("abc")).toBeNull();
  });
  it("describe los errores conocidos", () => {
    expect(describeCashError(409, "shift_open")).toContain("turno abierto");
    expect(describeCashError(403, undefined)).toContain("no puede");
  });
});
