/** Respuestas de las rutas de rondas e impresión (apps/api/src/routes/panel-comandas.ts y panel-printing.ts). */

export const PRINT_DESTINATION_LABEL = { barra: "Barra", cocina: "Cocina" } as const;
export type PrintDestination = keyof typeof PRINT_DESTINATION_LABEL;

export type OperationMode = "independiente" | "convive_tpv";

export type RoundLine = {
  readonly id: number;
  readonly destino: PrintDestination;
  readonly estado: "activa" | "anulada";
  readonly cantidad: number;
  readonly nombre: string;
  readonly variante: string | null;
  readonly total: number;
  readonly anulada_motivo: string | null;
};

export type Round = {
  readonly id: number;
  readonly pedido_id: number;
  readonly pedido_codigo: string | null;
  readonly ronda: number;
  readonly estado: string;
  readonly enviado_por: string;
  readonly mesero: string | null;
  readonly hora: string;
  readonly lineas: readonly RoundLine[];
  readonly impresion: readonly {
    readonly destino: PrintDestination;
    readonly estado: string;
    readonly trabajos: number;
  }[];
};

export type RoundSent = {
  readonly pedido_id: number;
  readonly pedido_codigo: string | null;
  readonly comanda_id: number;
  readonly ronda: number;
  readonly total: number;
  readonly sin_impresora: readonly PrintDestination[];
};

export type Printer = {
  readonly id: number;
  readonly nombre: string;
  readonly sucursal_id: number;
  readonly tipo: "navegador" | "cloudprnt" | "sunmi_cloud";
  readonly destinos: readonly PrintDestination[];
  readonly papel_mm: 58 | 80;
  readonly copia: "cocina" | "cliente";
  readonly activa: boolean;
  /** Equipo que imprime ahora (con señal de vida); null si nadie. */
  readonly equipo: { readonly id: string; readonly nombre: string | null } | null;
  readonly cloudprnt_mac: string | null;
  readonly cloudprnt_visto_at: string | null;
  readonly cloudprnt_estado: string | null;
  /** CloudPRNT: la impresora ha llamado al servidor hace poco. */
  readonly cloudprnt_conectada: boolean;
  /** Sunmi Cloud: número de serie, último contacto, estado físico y si está en línea. */
  readonly sunmi_sn: string | null;
  readonly sunmi_visto_at: string | null;
  readonly sunmi_estado: SunmiState | null;
  readonly sunmi_conectada: boolean;
};

/** Estado físico que informa una impresora Sunmi. */
export type SunmiState =
  | "ok"
  | "sin_papel"
  | "papel_por_acabar"
  | "tapa_abierta"
  | "atasco"
  | "fallo_cortador";

export const SUNMI_STATE_LABEL: Readonly<Record<SunmiState, string>> = {
  ok: "Todo bien",
  sin_papel: "Sin papel: pon un rollo nuevo",
  papel_por_acabar: "Queda poco papel",
  tapa_abierta: "Tapa abierta: ciérrala",
  atasco: "Papel atascado: ábrela y revísalo",
  fallo_cortador: "Falla el cortador: apaga y enciende la impresora",
};

/** Por qué no se pudo dar de alta una impresora Sunmi (`reason` de la API). */
export const SUNMI_ADD_ERROR: Readonly<Record<string, string>> = {
  sunmi_sn_in_use: "Ese número de serie ya está dado de alta en EasyOrder.",
  sunmi_not_our_channel:
    "Sunmi no reconoce esta impresora como de Konnecttia. Pide a Konnecttia que la pase a su cuenta con el distribuidor y vuelve a intentarlo.",
  sunmi_unknown_device:
    "Sunmi no encuentra ese número de serie. Revisa que esté bien escrito y que la impresora tenga internet.",
  sunmi_not_configured:
    "Las impresoras Sunmi aún no están activadas en este entorno. Avisa a Konnecttia.",
  sunmi_unreachable: "No se pudo contactar con Sunmi. Inténtalo en unos minutos.",
};

export type PrintingState = {
  readonly modo_operacion: OperationMode;
  /** Con `convive_tpv`: pedidos de mesa y rondas con EasyOrder (la cuenta la cobra el TPV). */
  readonly mesa_en_convive_tpv: boolean;
  readonly impresion_automatica_momento: "llegar" | "aceptar";
  /** Si el servidor tiene las claves de Sunmi y se pueden dar de alta impresoras Sunmi. */
  readonly sunmi_disponible: boolean;
  readonly relevo_segundos: number;
  readonly locales: readonly { readonly id: number; readonly nombre: string }[];
  readonly impresoras: readonly Printer[];
};

export type PrintTicket = {
  readonly id: number;
  readonly tipo: "comanda" | "anulacion" | "copia";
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
  readonly rotulos: readonly string[];
  readonly leyenda: string | null;
};

export type TpvPending = {
  readonly id: number;
  readonly pedido_codigo: string | null;
  readonly canal: string | null;
  readonly estado: string;
  readonly metodo_pago: string | null;
  readonly total: number;
  readonly hora: string;
};

/** Mensaje para el equipo a partir del error de una ronda. */
export function describeRoundError(status: number, error: string | undefined): string {
  if (error === "rounds_disabled") {
    return "Este local trabaja con su TPV: los pedidos de mesa se toman allí, no aquí.";
  }
  if (error === "order_closed") return "La cuenta de esta mesa ya está cerrada.";
  if (status === 403) return "Tu usuario no puede enviar comandas.";
  if (status === 404) return "Esa mesa ya no está disponible.";
  return "No se pudo enviar la comanda. Inténtalo de nuevo.";
}
