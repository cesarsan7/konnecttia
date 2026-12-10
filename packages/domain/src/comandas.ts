import { ORDER_STATUS } from "./order-status";

/**
 * Pedido con varias comandas (rondas) e impresión por destino. Reglas puras, sin I/O.
 * Ver migración 0052.
 */

/** Puesto de preparación de una categoría de la carta. */
export const PRINT_DESTINATION = { Bar: "barra", Kitchen: "cocina" } as const;
export type PrintDestination = (typeof PRINT_DESTINATION)[keyof typeof PRINT_DESTINATION];

export const PRINT_DESTINATIONS: readonly PrintDestination[] = Object.values(PRINT_DESTINATION);

export function isPrintDestination(value: unknown): value is PrintDestination {
  return PRINT_DESTINATIONS.includes(value as PrintDestination);
}

/** Cómo convive EasyOrder con el TPV del local (`restaurante_config.modo_operacion`). */
export const OPERATION_MODE = { Independent: "independiente", WithPos: "convive_tpv" } as const;
export type OperationMode = (typeof OPERATION_MODE)[keyof typeof OPERATION_MODE];

/** Sin valor, o con un valor desconocido, el local trabaja solo con EasyOrder. */
export function parseOperationMode(value: string | null | undefined): OperationMode {
  return value === OPERATION_MODE.WithPos ? OPERATION_MODE.WithPos : OPERATION_MODE.Independent;
}

/** Qué puede hacer el equipo del local según el modo. Cada pedido se imprime y cobra en un solo sistema. */
export type OperationRules = {
  /** Pedido manual de teléfono o mostrador. */
  readonly manualOrders: boolean;
  /**
   * Pedido de mesa y rondas tomados con EasyOrder (el mesero o el cliente en la mesa). Con el TPV
   * conviviendo solo está si el local lo activa (`mesa_en_convive_tpv`): la cuenta se cobra en el TPV.
   */
  readonly tableOrders: boolean;
  /** Imprime las comandas de pedidos digitales con el rótulo «PEDIDO DIGITAL». */
  readonly digitalLabel: boolean;
  /** Los pedidos digitales se marcan «Pasado al TPV». */
  readonly passToPos: boolean;
  /** Cierre de caja operativo completo (si no, «Cierre de pedidos digitales»). */
  readonly fullCashClose: boolean;
  /** Canales cuyos pedidos imprime EasyOrder solos al llegar. `null` = todos. */
  readonly printChannels: readonly string[] | null;
  /** Canales cuyos pedidos hay que pasar al TPV (y entran en el cierre de pedidos digitales). */
  readonly tpvChannels: readonly string[];
};

/** Canales digitales (los que no toma el personal desde el panel). */
export const DIGITAL_CHANNELS: readonly string[] = ["web", "qr", "whatsapp"];

/** Canal con el que se anotan los pedidos de mesa tomados por el personal en el panel. */
export const TABLE_STAFF_CHANNEL = "mostrador";

export function operationRules(mode: OperationMode, tableOrdersWithPos = false): OperationRules {
  if (mode === OPERATION_MODE.WithPos) {
    return {
      manualOrders: false,
      tableOrders: tableOrdersWithPos,
      digitalLabel: true,
      passToPos: true,
      fullCashClose: false,
      printChannels: DIGITAL_CHANNELS,
      // Con la mesa activada, los pedidos de mesa del personal también hay que pasarlos al TPV
      // (el pedido manual de teléfono/mostrador sigue desactivado: todo «mostrador» es de mesa).
      tpvChannels: tableOrdersWithPos
        ? [...DIGITAL_CHANNELS, TABLE_STAFF_CHANNEL]
        : DIGITAL_CHANNELS,
    };
  }
  return {
    manualOrders: true,
    tableOrders: true,
    tpvChannels: DIGITAL_CHANNELS,
    digitalLabel: false,
    passToPos: false,
    fullCashClose: true,
    printChannels: null,
  };
}

/** ¿EasyOrder imprime la comanda de un pedido de este canal en este modo? */
export function printsChannel(mode: OperationMode, channel: string | null): boolean {
  const { printChannels } = operationRules(mode);
  return printChannels === null || (channel !== null && printChannels.includes(channel));
}

export type RoundLine = {
  readonly destino: PrintDestination;
  /** Anulada tras enviarse: no cuenta, pero se conserva. */
  readonly anulada?: boolean;
};

/** Agrupa las líneas por destino conservando el orden de entrada y el de los destinos. */
export function groupByDestination<T extends { readonly destino: PrintDestination }>(
  lines: readonly T[],
): ReadonlyMap<PrintDestination, readonly T[]> {
  const groups = new Map<PrintDestination, T[]>();
  for (const destination of PRINT_DESTINATIONS) {
    const own = lines.filter((line) => line.destino === destination);
    if (own.length > 0) groups.set(destination, own);
  }
  return groups;
}

/** Número de la ronda siguiente a las que ya tiene el pedido (empieza en 1). */
export function nextRound(existingRounds: readonly number[]): number {
  return existingRounds.length === 0 ? 1 : Math.max(...existingRounds) + 1;
}

/** Estados en los que la cuenta de la mesa admite una ronda nueva. */
const OPEN_ACCOUNT_STATUSES: readonly string[] = [
  ORDER_STATUS.Received,
  ORDER_STATUS.Confirmed,
  ORDER_STATUS.Paid,
  ORDER_STATUS.Preparing,
  ORDER_STATUS.Ready,
];

/** Una cuenta cerrada (entregada, cancelada o expirada) no admite más rondas ni anulaciones. */
export function accountIsOpen(status: string): boolean {
  return OPEN_ACCOUNT_STATUSES.includes(status);
}

export const PRINT_JOB_TYPE = { Comanda: "comanda", Void: "anulacion", Copy: "copia" } as const;
export type PrintJobType = (typeof PRINT_JOB_TYPE)[keyof typeof PRINT_JOB_TYPE];

export type PrintJobKeyInput = {
  readonly pedidoId: number;
  readonly comandaId: number | null;
  readonly destino: PrintDestination;
  readonly impresoraId: number;
  readonly tipo: PrintJobType;
  readonly lineaId?: number | null;
  /** Nº de la reimpresión manual (0 = el trabajo original). */
  readonly copiaN?: number;
};

/**
 * Clave única de un trabajo de impresión. Enviar dos veces la misma comanda, recargar el panel o
 * reconectar el directo da la misma clave: el segundo intento no crea otro trabajo.
 */
export function printJobKey(input: PrintJobKeyInput): string {
  return [
    input.pedidoId,
    input.comandaId ?? 0,
    input.destino,
    input.impresoraId,
    input.tipo,
    input.lineaId ?? 0,
    input.copiaN ?? 0,
  ].join(":");
}

export type PrinterRoute = {
  readonly id: number;
  readonly sucursalId: number;
  readonly destinos: readonly PrintDestination[];
  readonly activa: boolean;
};

/**
 * Impresoras que sacan un destino de un local. Varias impresoras por destino son copias
 * deliberadas (p. ej. barra y caja). Sin ninguna, el destino no se imprime (el panel lo avisa).
 */
export function printersFor(
  printers: readonly PrinterRoute[],
  sucursalId: number,
  destination: PrintDestination,
): readonly PrinterRoute[] {
  return printers.filter(
    (printer) =>
      printer.activa && printer.sucursalId === sucursalId && printer.destinos.includes(destination),
  );
}

/** Segundos sin señal tras los que otro equipo toma el relevo (clave `impresion_relevo_segundos`). */
export const DEFAULT_PRINT_RELAY_SECONDS = 30;

export type PrinterHolder = {
  readonly equipoId: string | null;
  readonly latidoAt: Date | null;
};

/** ¿Sigue vigente el equipo titular? Sin titular o sin señal reciente, la impresora está libre. */
export function holderIsAlive(holder: PrinterHolder, now: Date, relaySeconds: number): boolean {
  if (holder.equipoId === null || holder.latidoAt === null) return false;
  return now.getTime() - holder.latidoAt.getTime() <= relaySeconds * 1000;
}

/**
 * Un equipo puede imprimir si es el titular vigente o si la impresora está libre (entonces la
 * toma). Un equipo en espera no imprime mientras el titular dé señal: así no hay duplicados.
 */
export function mayPrint(
  holder: PrinterHolder,
  deviceId: string,
  now: Date,
  relaySeconds: number,
): boolean {
  return holder.equipoId === deviceId || !holderIsAlive(holder, now, relaySeconds);
}

/** Motivos por los que una línea enviada no se puede anular. */
export const VOID_ERROR = {
  AccountClosed: "account_closed",
  AlreadyVoided: "already_voided",
  ReasonRequired: "reason_required",
} as const;

export type VoidCheck = { readonly ok: true } | { readonly ok: false; readonly error: string };

export function checkVoidLine(input: {
  readonly orderStatus: string;
  readonly lineVoided: boolean;
  readonly reason: string;
}): VoidCheck {
  if (!accountIsOpen(input.orderStatus)) return { ok: false, error: VOID_ERROR.AccountClosed };
  if (input.lineVoided) return { ok: false, error: VOID_ERROR.AlreadyVoided };
  if (input.reason.trim().length === 0) return { ok: false, error: VOID_ERROR.ReasonRequired };
  return { ok: true };
}

export const DIGITAL_LABEL = "PEDIDO DIGITAL";
export const NOT_AN_INVOICE_LEGEND = "No es factura; el ticket fiscal lo emite el establecimiento";
export const COPY_LABEL = "COPIA";
export const VOID_LABEL = "ANULACIÓN";
