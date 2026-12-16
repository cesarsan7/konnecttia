import { describe, expect, it } from "vitest";
import {
  accountIsOpen,
  checkVoidLine,
  DEFAULT_PRINT_RELAY_SECONDS,
  groupByDestination,
  holderIsAlive,
  mayPrint,
  nextRound,
  OPERATION_MODE,
  operationRules,
  PRINT_DESTINATION,
  PRINT_JOB_TYPE,
  parseOperationMode,
  printersFor,
  printJobKey,
  printsChannel,
  VOID_ERROR,
} from "./comandas";
import { ORDER_STATUS } from "./order-status";

const BAR = PRINT_DESTINATION.Bar;
const KITCHEN = PRINT_DESTINATION.Kitchen;

describe("groupByDestination", () => {
  it("agrupa una ronda en un ticket por destino y conserva el orden", () => {
    const lines = [
      { destino: KITCHEN, name: "Arepa" },
      { destino: BAR, name: "Cerveza" },
      { destino: KITCHEN, name: "Tequeños" },
    ];
    const groups = groupByDestination(lines);
    expect([...groups.keys()]).toEqual([BAR, KITCHEN]);
    expect(groups.get(KITCHEN)?.map((line) => line.name)).toEqual(["Arepa", "Tequeños"]);
    expect(groups.get(BAR)?.map((line) => line.name)).toEqual(["Cerveza"]);
  });

  it("no crea ticket para un destino sin líneas", () => {
    const groups = groupByDestination([{ destino: BAR }]);
    expect([...groups.keys()]).toEqual([BAR]);
    expect(groupByDestination([]).size).toBe(0);
  });
});

describe("nextRound", () => {
  it("empieza en 1 y suma una ronda cada vez", () => {
    expect(nextRound([])).toBe(1);
    expect(nextRound([1])).toBe(2);
    expect(nextRound([1, 2, 3])).toBe(4);
    expect(nextRound([3, 1])).toBe(4);
  });
});

describe("accountIsOpen", () => {
  it("admite rondas mientras la cuenta no esté cerrada", () => {
    for (const status of [
      ORDER_STATUS.Received,
      ORDER_STATUS.Confirmed,
      ORDER_STATUS.Preparing,
      ORDER_STATUS.Ready,
    ]) {
      expect(accountIsOpen(status)).toBe(true);
    }
    for (const status of [ORDER_STATUS.Delivered, ORDER_STATUS.Cancelled, ORDER_STATUS.Expired]) {
      expect(accountIsOpen(status)).toBe(false);
    }
  });
});

describe("checkVoidLine", () => {
  const open = { orderStatus: ORDER_STATUS.Preparing, lineVoided: false, reason: "Error de mesa" };

  it("permite anular una línea enviada con motivo", () => {
    expect(checkVoidLine(open)).toEqual({ ok: true });
  });

  it("exige motivo: nada se anula en silencio", () => {
    expect(checkVoidLine({ ...open, reason: "  " })).toEqual({
      ok: false,
      error: VOID_ERROR.ReasonRequired,
    });
  });

  it("no anula dos veces ni en una cuenta cerrada", () => {
    expect(checkVoidLine({ ...open, lineVoided: true })).toEqual({
      ok: false,
      error: VOID_ERROR.AlreadyVoided,
    });
    expect(checkVoidLine({ ...open, orderStatus: ORDER_STATUS.Delivered })).toEqual({
      ok: false,
      error: VOID_ERROR.AccountClosed,
    });
  });
});

describe("printJobKey (anti-duplicado)", () => {
  const base = {
    pedidoId: 10,
    comandaId: 3,
    destino: KITCHEN,
    impresoraId: 7,
    tipo: PRINT_JOB_TYPE.Comanda,
  } as const;

  it("es la misma al reenviar o recargar", () => {
    expect(printJobKey(base)).toBe(printJobKey({ ...base }));
  });

  it("cambia con el destino, la impresora, la anulación y cada reimpresión", () => {
    const keys = new Set([
      printJobKey(base),
      printJobKey({ ...base, destino: BAR }),
      printJobKey({ ...base, impresoraId: 8 }),
      printJobKey({ ...base, tipo: PRINT_JOB_TYPE.Void, lineaId: 55 }),
      printJobKey({ ...base, tipo: PRINT_JOB_TYPE.Copy, copiaN: 1 }),
      printJobKey({ ...base, tipo: PRINT_JOB_TYPE.Copy, copiaN: 2 }),
    ]);
    expect(keys.size).toBe(6);
  });
});

describe("printersFor", () => {
  const printers = [
    { id: 1, sucursalId: 1, destinos: [BAR], activa: true },
    { id: 2, sucursalId: 1, destinos: [KITCHEN], activa: true },
    { id: 3, sucursalId: 1, destinos: [BAR, KITCHEN], activa: true },
    { id: 4, sucursalId: 2, destinos: [BAR], activa: true },
    { id: 5, sucursalId: 1, destinos: [BAR], activa: false },
  ] as const;

  it("devuelve varias impresoras por destino, solo del local y activas", () => {
    expect(printersFor(printers, 1, BAR).map((printer) => printer.id)).toEqual([1, 3]);
    expect(printersFor(printers, 1, KITCHEN).map((printer) => printer.id)).toEqual([2, 3]);
    expect(printersFor(printers, 2, KITCHEN)).toEqual([]);
  });
});

describe("equipo que imprime (titular y relevo)", () => {
  const now = new Date("2026-12-10T10:00:00Z");
  const seconds = (s: number) => new Date(now.getTime() - s * 1000);

  it("sin titular o sin señal reciente la impresora está libre", () => {
    expect(
      holderIsAlive({ equipoId: null, latidoAt: null }, now, DEFAULT_PRINT_RELAY_SECONDS),
    ).toBe(false);
    expect(
      holderIsAlive({ equipoId: "a", latidoAt: seconds(60) }, now, DEFAULT_PRINT_RELAY_SECONDS),
    ).toBe(false);
    expect(
      holderIsAlive({ equipoId: "a", latidoAt: seconds(10) }, now, DEFAULT_PRINT_RELAY_SECONDS),
    ).toBe(true);
  });

  it("solo imprime el titular mientras da señal; el otro navegador no", () => {
    const holder = { equipoId: "a", latidoAt: seconds(5) };
    expect(mayPrint(holder, "a", now, DEFAULT_PRINT_RELAY_SECONDS)).toBe(true);
    expect(mayPrint(holder, "b", now, DEFAULT_PRINT_RELAY_SECONDS)).toBe(false);
  });

  it("si el titular deja de dar señal, otro equipo toma el relevo", () => {
    const stale = { equipoId: "a", latidoAt: seconds(120) };
    expect(mayPrint(stale, "b", now, DEFAULT_PRINT_RELAY_SECONDS)).toBe(true);
  });
});

describe("modo de operación", () => {
  it("por defecto es independiente y un valor raro no activa el otro modo", () => {
    expect(parseOperationMode(undefined)).toBe(OPERATION_MODE.Independent);
    expect(parseOperationMode(null)).toBe(OPERATION_MODE.Independent);
    expect(parseOperationMode("otra cosa")).toBe(OPERATION_MODE.Independent);
    expect(parseOperationMode("convive_tpv")).toBe(OPERATION_MODE.WithPos);
  });

  it("independiente: pedido manual, rondas y cierre completo, todos los canales", () => {
    const rules = operationRules(OPERATION_MODE.Independent);
    expect(rules).toMatchObject({
      manualOrders: true,
      passToPos: false,
      fullCashClose: true,
      digitalLabel: false,
    });
    expect(printsChannel(OPERATION_MODE.Independent, "telefono")).toBe(true);
  });

  it("convive_tpv: sin pedido manual, imprime solo web, QR y WhatsApp como «pedido digital»", () => {
    const rules = operationRules(OPERATION_MODE.WithPos);
    expect(rules).toMatchObject({
      manualOrders: false,
      passToPos: true,
      fullCashClose: false,
      digitalLabel: true,
    });
    for (const channel of ["web", "qr", "whatsapp"]) {
      expect(printsChannel(OPERATION_MODE.WithPos, channel)).toBe(true);
    }
    for (const channel of ["telefono", "mostrador", null]) {
      expect(printsChannel(OPERATION_MODE.WithPos, channel)).toBe(false);
    }
    expect(rules.tableOrders).toBe(false);
    expect(rules.tpvChannels).toEqual(["web", "qr", "whatsapp"]);
  });

  it("convive_tpv con la mesa activada: mesa y rondas con EasyOrder, la cuenta se pasa al TPV", () => {
    const rules = operationRules(OPERATION_MODE.WithPos, true);
    expect(rules).toMatchObject({ manualOrders: false, tableOrders: true, passToPos: true });
    expect(rules.tpvChannels).toEqual(["web", "qr", "whatsapp", "mostrador"]);
    // Al llegar solo se imprimen solos los digitales: las rondas de mesa se imprimen al enviarlas.
    expect(printsChannel(OPERATION_MODE.WithPos, "mostrador")).toBe(false);
    expect(operationRules(OPERATION_MODE.Independent).tableOrders).toBe(true);
  });
});
