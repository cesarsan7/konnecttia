import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Cliente mínimo de Sunmi Cloud Printer V2 por HTTP (sin SDK), modo «Device to Cloud».
 *
 * Dos firmas distintas (documentación de Sunmi, Cloud Printer V2):
 *  · Llamadas NUESTRAS a la API de Sunmi (`https://openapi.sunmi.com`): cabeceras `Sunmi-*` y
 *    `Sunmi-Sign = HMAC-SHA256(cuerpo-json + appid + timestamp + nonce, appkey)` en hexadecimal.
 *  · Llamadas de la IMPRESORA a nuestro servidor (GET): parámetro `sign` =
 *    MD5(«clave=valor» ordenados alfabéticamente y unidos por «&», seguido de la appkey), en
 *    MAYÚSCULAS (32 caracteres). Ejemplo oficial en los tests.
 *
 * El `appid` y la `appkey` son secretos del servidor (variables de entorno): nunca se escriben en
 * archivos ni se envían al navegador.
 */

export const SUNMI_API = "https://openapi.sunmi.com";

/** La documentación usa `code: 1` en los ejemplos y `10000` en la tabla de códigos: ambos son éxito. */
const SUCCESS_CODES: readonly number[] = [1, 10000];

/** Hasta cuántos pedidos devuelve `getPrintTicketOrderId` de una vez (límite de Sunmi). */
export const SUNMI_MAX_ORDER_IDS = 5;

/** Margen de reloj admitido entre la impresora y el servidor (segundos). */
export const SUNMI_TIMESTAMP_TOLERANCE_SECONDS = 600;

export class SunmiError extends Error {
  constructor(
    readonly code: number | null,
    message: string,
  ) {
    super(message);
    this.name = "SunmiError";
  }
}

/** Códigos de error de Sunmi que nos interesa distinguir. */
export const SUNMI_ERROR = {
  /** Impresora no encontrada en la nube. */
  UnknownDevice: 10071701,
  /** Ya está vinculada (a este u otro local de nuestra cuenta). */
  AlreadyBound: 10071702,
  /** La impresora no pertenece a nuestro canal: hay que pedir a Geonpos/Sunmi que la transfiera. */
  NotOurChannel: 10071704,
  /** Ese pedido ya se había enviado. */
  DuplicateOrder: 10071705,
  /** IP no autorizada o autenticación. */
  Auth: 30000,
  /** La capacidad «Cloud Printed» no está vinculada a la aplicación. */
  CapabilityNotLinked: 30001,
  BadSignature: 40000,
} as const;

export type SunmiOnlineStatus = { readonly sn: string; readonly online: boolean };

export type SunmiClient = {
  /** Vincula la impresora (por su SN) a un «local» de Sunmi. */
  readonly bindShop: (sn: string, shopId: number) => Promise<void>;
  readonly unbindShop: (sn: string, shopId: number) => Promise<void>;
  /** Avisa de que hay pedidos nuevos: la impresora llamará a nuestras rutas a recogerlos. */
  readonly notifyNewTicket: (sn: string) => Promise<void>;
  readonly onlineStatus: (sn: string) => Promise<SunmiOnlineStatus>;
  /** Vacía la cola de impresión de la nube de Sunmi de esa impresora. */
  readonly clearPrintJobs: (sn: string) => Promise<void>;
};

type Fetch = typeof fetch;

export type SunmiClientOptions = {
  readonly appId: string;
  readonly appKey: string;
  readonly baseUrl?: string;
  readonly fetcher?: Fetch;
  readonly now?: () => Date;
  /** Sustituible en tests para fijar el nonce. */
  readonly nonce?: () => string;
};

/** Firma HMAC-SHA256 de una llamada nuestra a Sunmi. */
export function signOpenApi(
  body: string,
  appId: string,
  timestamp: string,
  nonce: string,
  appKey: string,
): string {
  return createHmac("sha256", appKey)
    .update(body + appId + timestamp + nonce)
    .digest("hex");
}

export function createSunmiClient(options: SunmiClientOptions): SunmiClient {
  const base = options.baseUrl ?? SUNMI_API;
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? (() => new Date());
  const nonce = options.nonce ?? (() => String(randomInt(100000, 1000000)));

  async function call(path: string, payload: Record<string, unknown>): Promise<unknown> {
    const body = JSON.stringify(payload);
    const timestamp = String(Math.floor(now().getTime() / 1000));
    const n = nonce();
    const response = await fetcher(`${base}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Sunmi-Timestamp": timestamp,
        "Sunmi-Nonce": n,
        "Sunmi-Appid": options.appId,
        "Sunmi-Sign": signOpenApi(body, options.appId, timestamp, n, options.appKey),
        Source: "openapi",
      },
      body,
    });
    const parsed = (await response.json().catch(() => null)) as {
      code?: number;
      msg?: string;
      data?: unknown;
    } | null;
    if (!response.ok || !parsed || !SUCCESS_CODES.includes(Number(parsed.code))) {
      throw new SunmiError(
        parsed?.code === undefined ? null : Number(parsed.code),
        `Sunmi ${path}: ${parsed?.msg ?? `HTTP ${response.status}`}`,
      );
    }
    return parsed.data;
  }

  const DEVICE = "/v2/printer/open/open/device";
  return {
    bindShop: async (sn, shopId) => {
      await call(`${DEVICE}/bindShop`, { sn, shop_id: shopId });
    },
    unbindShop: async (sn, shopId) => {
      await call(`${DEVICE}/unbindShop`, { sn, shop_id: shopId });
    },
    notifyNewTicket: async (sn) => {
      await call("/v2/printer/open/open/ticket/newTicketNotify", { sn });
    },
    onlineStatus: async (sn) => {
      const data = (await call(`${DEVICE}/onlineStatus`, { sn })) as
        | { is_online?: number }
        | { is_online?: number }[]
        | null;
      const first = Array.isArray(data) ? data[0] : data;
      return { sn, online: Number(first?.is_online) === 1 };
    },
    clearPrintJobs: async (sn) => {
      await call(`${DEVICE}/clearPrintJob`, { sn });
    },
  };
}

// ---------------------------------------------------------------------------
// Llamadas de la impresora a nuestro servidor (Device to Cloud)
// ---------------------------------------------------------------------------

/** Comparación de textos en tiempo constante. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** MD5 en mayúsculas de «clave=valor» ordenados + appkey. Los parámetros vacíos no se firman. */
export function signCallback(params: Readonly<Record<string, string>>, appKey: string): string {
  const joined = Object.keys(params)
    .filter((key) => key !== "sign" && params[key] !== "")
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return createHash("md5")
    .update(joined + appKey)
    .digest("hex")
    .toUpperCase();
}

export type CallbackCheck =
  | { readonly ok: true; readonly sn: string }
  | { readonly ok: false; readonly reason: "bad_app" | "bad_sign" | "stale" | "malformed" };

/**
 * Verifica una llamada de la impresora: app correcta, marca de tiempo reciente y firma válida.
 * Devuelve el número de serie (`msn`) que la firma avala.
 */
export function verifyCallback(
  params: Readonly<Record<string, string>>,
  credentials: { readonly appId: string; readonly appKey: string },
  now: Date,
): CallbackCheck {
  const { app_id: appId, msn, timeStamp, sign } = params;
  if (!appId || !msn || !timeStamp || !sign) return { ok: false, reason: "malformed" };
  if (appId !== credentials.appId) return { ok: false, reason: "bad_app" };
  if (!safeEqual(signCallback(params, credentials.appKey), sign.toUpperCase())) {
    return { ok: false, reason: "bad_sign" };
  }
  const seconds = Number(timeStamp);
  if (
    !Number.isFinite(seconds) ||
    Math.abs(now.getTime() / 1000 - seconds) > SUNMI_TIMESTAMP_TOLERANCE_SECONDS
  ) {
    return { ok: false, reason: "stale" };
  }
  return { ok: true, sn: msn };
}

/** Bytes del ticket como hexadecimal en minúsculas (el formato de `data` en `getPrintTicketInfo`). */
export function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

// ---------------------------------------------------------------------------
// Estados que Sunmi envía por callback (POST)
// ---------------------------------------------------------------------------

/** Firma HMAC-SHA256 de un callback de estado: cuerpo + appid + timestamp + nonce + tipo. */
export function signStatusCallback(
  body: string,
  headers: { appId: string; timestamp: string; nonce: string; notifyType: string },
  appKey: string,
): string {
  return createHmac("sha256", appKey)
    .update(body + headers.appId + headers.timestamp + headers.nonce + headers.notifyType)
    .digest("hex");
}

export const SUNMI_STATE = {
  Ok: "ok",
  NoPaper: "sin_papel",
  PaperLow: "papel_por_acabar",
  CoverOpen: "tapa_abierta",
  Jam: "atasco",
  CutterFault: "fallo_cortador",
} as const;
export type SunmiState = (typeof SUNMI_STATE)[keyof typeof SUNMI_STATE];

export type SunmiStatusReport = {
  readonly sn: string;
  /** Conexión (aviso tipo 4), o null si el aviso no la informa. */
  readonly online: boolean | null;
  /** Estado físico (aviso tipo 2), o null si el aviso no lo informa. */
  readonly state: SunmiState | null;
};

const count = (value: unknown) => Number(value) > 0;

/**
 * Interpreta el cuerpo de un callback de estado de Sunmi. El formato exacto de cada tipo
 * (`report_type` 1–4) debe confirmarse con la impresora real; aquí solo se leen los contadores
 * documentados y todo lo desconocido se ignora sin fallar.
 */
export function parseStatusReport(raw: unknown): SunmiStatusReport | null {
  if (typeof raw !== "object" || raw === null) return null;
  const body = raw as Record<string, unknown>;
  const data = (typeof body.data === "object" && body.data !== null ? body.data : body) as Record<
    string,
    unknown
  >;
  const sn = typeof data.sn === "string" ? data.sn : typeof body.sn === "string" ? body.sn : null;
  if (!sn) return null;
  const type = Number(data.report_type ?? body.report_type);
  let online: boolean | null = null;
  let state: SunmiState | null = null;
  if (type === 4) {
    const flag = data.is_online ?? data.online ?? data.status;
    if (flag !== undefined) online = Number(flag) === 1;
  }
  if (type === 2) {
    if (count(data.lack_paper_count)) state = SUNMI_STATE.NoPaper;
    else if (count(data.open_count)) state = SUNMI_STATE.CoverOpen;
    else if (count(data.paper_blocking_count)) state = SUNMI_STATE.Jam;
    else if (count(data.cutter_error_count) || count(data.cutter_fault_count)) {
      state = SUNMI_STATE.CutterFault;
    } else if (count(data.paper_will_end_count)) state = SUNMI_STATE.PaperLow;
    else state = SUNMI_STATE.Ok;
  }
  return { sn, online, state };
}
