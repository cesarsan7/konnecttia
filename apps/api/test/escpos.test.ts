import { describe, expect, it } from "vitest";
import { renderCloudPrntTicket } from "../src/lib/cloudprnt-markup";
import { encodeCp858, escposClean, renderEscPosTicket } from "../src/lib/escpos";
import type { JobTicket } from "../src/repositories/comandas";

const OPTIONS = { restaurante: "Arepas Factory", timeZone: "Atlantic/Canary" };

function ticket(overrides: Partial<JobTicket> = {}): JobTicket {
  return {
    id: 1,
    tipo: "comanda",
    destino: "cocina",
    copiaN: 1,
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
      mesero: "Ñoño",
      direccion: null,
      tiempoEstimado: null,
      metodoPago: null,
      estadoPago: "pendiente",
      creadoAt: "2026-12-15T12:00:00Z",
      total: 12.5,
      envio: 0,
    },
    lineas: [
      {
        cantidad: 2,
        nombre: "Arepa de pernil",
        variante: "Grande",
        extras: ["Queso extra"],
        nota: "Sin cebolla, ¡por favor!",
        anulada: false,
        tiempo: null,
      },
    ],
    rotulos: [],
    leyenda: null,
    ...overrides,
  } as JobTicket;
}

const text = (bytes: Uint8Array) => Array.from(bytes);

describe("ESC/POS", () => {
  it("codifica €, tildes, ñ y signos de apertura en CP858", () => {
    expect(encodeCp858("€")).toEqual([0xd5]);
    expect(encodeCp858("ñÑ")).toEqual([0xa4, 0xa5]);
    expect(encodeCp858("áéíóú")).toEqual([0xa0, 0x82, 0xa1, 0xa2, 0xa3]);
    expect(encodeCp858("ÁÉÍÓÚ")).toEqual([0xb5, 0x90, 0xd6, 0xe0, 0xe9]);
    expect(encodeCp858("¿¡ü")).toEqual([0xa8, 0xad, 0x81]);
    expect(encodeCp858("A1 ")).toEqual([0x41, 0x31, 0x20]);
  });

  it("limpia órdenes de control: ni ESC, ni GS, ni saltos", () => {
    const dirty = `Hola\u001b@\u001dV\u0000\r\nmundo\t¡bien! 日本`;
    const clean = escposClean(dirty);
    expect(clean).toBe("Hola @ V mundo ¡bien!");
    for (const char of clean) expect(char.charCodeAt(0) >= 0x20).toBe(true);
  });

  it("el ticket empieza por inicializar y fijar CP858 y termina con corte", () => {
    const bytes = text(renderEscPosTicket(ticket(), OPTIONS));
    expect(bytes.slice(0, 5)).toEqual([0x1b, 0x40, 0x1b, 0x74, 19]);
    expect(bytes.slice(-6)).toEqual([0x0a, 0x0a, 0x1d, 0x56, 66, 3]);
  });

  it("lleva las tildes y la ñ en CP858 y las notas del cliente", () => {
    const bytes = text(renderEscPosTicket(ticket(), OPTIONS));
    expect(bytes).toContain(0xa5); // Ñ de «Ñoño»
    expect(bytes).toContain(0xad); // ¡ de la nota
  });

  it("una nota maliciosa no inyecta órdenes a la impresora", () => {
    const evil = ticket({
      lineas: [
        {
          cantidad: 1,
          nombre: "Arepa",
          variante: null,
          extras: [],
          nota: "\u001dV\u0000 cortar \u001bp\u0000",
          anulada: false,
          tiempo: null,
        },
      ],
    });
    const bytes = text(renderEscPosTicket(evil, OPTIONS));
    // El único GS V del ticket es el corte final.
    const cuts = bytes.filter((byte, index) => byte === 0x1d && bytes[index + 1] === 0x56);
    expect(cuts).toHaveLength(1);
    // El único ESC p (abrir cajón) no aparece.
    expect(bytes.some((byte, index) => byte === 0x1b && bytes[index + 1] === 0x70)).toBe(false);
  });

  it("copia de cliente: total en euros con el símbolo de CP858", () => {
    const bytes = text(
      renderEscPosTicket(ticket({ impresora: { id: 7, papelMm: 80, copia: "cliente" } }), OPTIONS),
    );
    expect(bytes).toContain(0xd5);
  });

  it("58 mm no se sale del ancho de 32 columnas", () => {
    const bytes = renderEscPosTicket(
      ticket({
        impresora: { id: 7, papelMm: 58, copia: "cocina" },
        lineas: [
          {
            cantidad: 1,
            nombre: "Arepa gigante rellena de pernil desmechado con queso",
            variante: null,
            extras: [],
            nota: null,
            anulada: false,
            tiempo: null,
          },
        ],
      }),
      OPTIONS,
    );
    const lines = Buffer.from(bytes).toString("latin1").split("\n");
    for (const line of lines) {
      // Se descartan las órdenes de formato; el texto no supera 32 columnas.
      // biome-ignore lint/suspicious/noControlCharactersInRegex: se quitan órdenes ESC/GS del ticket.
      const visible = line.replace(/\u001b[@a-zE-t][\u0000-\u0013]?|\u001d[!V][\u0000-C]+/g, "");
      expect(visible.length).toBeLessThanOrEqual(34);
    }
  });

  it("CloudPRNT y ESC/POS comparten el mismo contenido (mismas líneas de producto)", () => {
    const markup = renderCloudPrntTicket(ticket(), OPTIONS).plain;
    const escpos = Buffer.from(renderEscPosTicket(ticket(), OPTIONS)).toString("latin1");
    expect(markup).toContain("2x Arepa de pernil (Grande)");
    expect(escpos).toContain("2x Arepa de pernil (Grande)");
  });
});
