import { describe, expect, it } from "vitest";
import type { PrintTicket } from "./rounds";
import { ticketHtml } from "./ticket";

const base: PrintTicket = {
  id: 1,
  tipo: "comanda",
  destino: "barra",
  copiaN: 0,
  ronda: 2,
  impresora: { id: 7, papelMm: 80, copia: "cocina" },
  pedido: {
    id: 10,
    codigo: "E-0010",
    tipoDespacho: "mesa",
    canal: "mostrador",
    mesa: "Mesa 4",
    local: "Arrecife",
    nombre: null,
    telefono: null,
    mesero: "Ana",
    direccion: null,
    tiempoEstimado: null,
    metodoPago: "efectivo",
    estadoPago: "pendiente",
    creadoAt: "2026-12-09T20:30:00Z",
    total: 12.5,
    envio: 0,
  },
  lineas: [
    {
      cantidad: 2,
      nombre: "Cerveza <script>",
      variante: "Caña",
      extras: [],
      nota: "sin hielo",
      anulada: false,
      tiempo: null,
    },
  ],
  rotulos: [],
  leyenda: null,
};
const options = { restaurante: "Arepas Factory", timeZone: "Atlantic/Canary" };

describe("ticketHtml", () => {
  it("titula con el destino y la ronda, sin precios en la copia de cocina", () => {
    const html = ticketHtml(base, options);
    expect(html).toContain("BARRA");
    expect(html).toContain("Ronda 2");
    expect(html).toContain("Atiende: Ana");
    expect(html).not.toContain("TOTAL");
  });

  it("escapa el texto del pedido", () => {
    const html = ticketHtml(base, options);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("pinta los rótulos y la leyenda que decide el servidor", () => {
    const html = ticketHtml(
      {
        ...base,
        tipo: "copia",
        rotulos: ["PEDIDO DIGITAL", "COPIA"],
        leyenda: "No es factura; el ticket fiscal lo emite el establecimiento",
        impresora: { ...base.impresora, copia: "cliente" },
      },
      options,
    );
    expect(html).toContain("PEDIDO DIGITAL");
    expect(html).toContain("COPIA");
    expect(html).toContain("No es factura");
    expect(html).toContain("TOTAL");
  });

  it("la anulación se titula ANULACIÓN y tacha la línea", () => {
    const html = ticketHtml(
      {
        ...base,
        tipo: "anulacion",
        rotulos: ["ANULACIÓN"],
        lineas: base.lineas.map((line) => ({ ...line, anulada: true })),
      },
      options,
    );
    expect(html).toContain("ANULACIÓN");
    expect(html).toContain("line void");
  });

  it("nunca lleva serie ni numeración fiscal", () => {
    expect(ticketHtml(base, options)).not.toMatch(/factura simplificada|serie/i);
  });
});
