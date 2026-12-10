/** Respuestas de las rutas de caja (apps/api/src/routes/panel-cash.ts). Sin valor fiscal. */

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
      readonly tipo: "entrada" | "salida";
      readonly importe_centimos: number;
      readonly motivo: string;
      readonly por: string;
      readonly at: string;
    }[];
  };
  readonly ventas: {
    readonly total_centimos: number;
    readonly pedidos: number;
    readonly por_metodo: readonly {
      readonly metodo: string;
      readonly centimos: number;
      readonly operaciones: number;
    }[];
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
  readonly descuentos_centimos: number;
  readonly recargos: { readonly envio_centimos: number };
  readonly sin_turno_centimos: number;
  /** Solo en un cierre ya hecho: durante el turno no se muestra (el cajero cuenta a ciegas). */
  readonly efectivo?: {
    readonly esperado_centimos: number;
    readonly declarado_centimos: number | null;
    readonly descuadre_centimos: number | null;
  };
};

export type CashBranch = {
  readonly id: number;
  readonly nombre: string;
  readonly turno: {
    readonly id: number;
    readonly abierto_por: string;
    readonly abierto_at: string;
    readonly fondo_centimos: number;
    readonly fianza_centimos: number;
    readonly resumen: CashSummary;
  } | null;
};

export type CashState = {
  readonly modo_operacion: "independiente" | "convive_tpv";
  readonly caja_completa: boolean;
  readonly leyenda: string;
  readonly impuesto: { readonly nombre: string; readonly porcentaje: number } | null;
  readonly locales: readonly CashBranch[];
};

export type CloseType = "turno" | "dia" | "digital";

export type CloseListItem = {
  readonly id: number;
  readonly tipo: CloseType;
  readonly numero: number;
  readonly etiqueta: string;
  readonly sucursal_id: number;
  readonly fecha: string;
  readonly desde: string;
  readonly hasta: string;
  readonly total_centimos: number;
  readonly descuadre_centimos: number | null;
  readonly cerrado_por: string;
  readonly cerrado_at: string;
};

export type CashClose = Omit<CloseListItem, "total_centimos"> & {
  readonly turno_id: number | null;
  readonly efectivo_esperado_centimos: number | null;
  readonly efectivo_declarado_centimos: number | null;
  readonly resumen: CashSummary | DigitalSummary;
};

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
  readonly por_metodo: readonly {
    readonly metodo: string;
    readonly centimos: number;
    readonly operaciones: number;
  }[];
  readonly total_centimos: number;
  readonly cancelados: number;
  readonly pasados: number;
  readonly pendientes_tpv: number;
  readonly pendientes_centimos: number;
};

export function isDigital(summary: CashSummary | DigitalSummary): summary is DigitalSummary {
  return "pedidos" in summary;
}

/** Céntimos como texto: «12,34». Convierte la entrada del cajero («12,5», «12.50») a céntimos. */
export function parseCents(text: string): number | null {
  const clean = text.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

export const METHOD_LABEL: Readonly<Record<string, string>> = {
  efectivo: "Efectivo",
  tarjeta: "Tarjeta",
  bizum: "Bizum",
  transferencia: "Transferencia",
  online: "Online",
  sin_metodo: "Sin método",
};

export const SERVICE_LABEL: Readonly<Record<string, string>> = {
  recogida: "Recogida",
  retiro: "Recogida",
  delivery: "Reparto",
  mesa: "Mesa",
  sin_tipo: "Sin tipo",
};

export function describeCashError(status: number, error: string | undefined): string {
  if (error === "shift_open") return "Ya hay un turno abierto en este local.";
  if (error === "shift_closed") return "Ese turno ya está cerrado.";
  if (error === "open_shifts") return "Cierra antes todos los turnos abiertos de este local.";
  if (error === "day_already_closed") return "El día ya está cerrado en este local.";
  if (error === "nothing_to_close") return "No hay nada que cerrar en ese día.";
  if (error === "cash_disabled") {
    return "Este local trabaja con su TPV: aquí solo se cierran los pedidos digitales.";
  }
  if (error === "digital_close_not_applicable") {
    return "El cierre de pedidos digitales es solo para locales que conviven con un TPV.";
  }
  if (error === "declared_invalid") return "Escribe el efectivo contado, por ejemplo 125,50.";
  if (status === 403) return "Tu usuario no puede hacer esto en la caja.";
  if (status === 404) return "No se encontró. Recarga la pantalla.";
  return "No se pudo completar. Inténtalo de nuevo.";
}
