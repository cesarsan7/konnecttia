import { Hono } from "hono";
import type { AppDeps, AppEnv } from "../context";
import { renderEscPosTicket } from "../lib/escpos";
import {
  parseStatusReport,
  SUNMI_MAX_ORDER_IDS,
  safeEqual,
  signStatusCallback,
  toHex,
  verifyCallback,
} from "../lib/sunmi";
import {
  dbNow,
  findSunmiPrinter,
  finishSunmiJob,
  pendingSunmiJobIds,
  recordSunmiStatus,
  sunmiTicket,
  visitSunmi,
} from "../repositories/comandas";

/**
 * Impresoras Sunmi Cloud en modo «Device to Cloud»: la nube de Sunmi solo avisa («hay pedidos») y
 * la impresora llama a estas rutas a recoger el contenido. El ticket no pasa por Sunmi.
 *
 * La URL base que se registra en el portal de socios de Sunmi es `<api>/sunmi`; la impresora le
 * añade el resto. Sin sesión de usuario: cada llamada va firmada con MD5 y la `appkey` de la
 * aplicación (secreto del servidor), con marca de tiempo reciente; el número de serie (`msn`)
 * identifica la impresora y, con ella, el restaurante. Una firma válida con un SN desconocido, o
 * de una impresora desactivada, recibe el mismo error que una firma mala.
 *
 *  · GET  /sunmi/printTicket/getPrintTicketOrderId       hasta 5 trabajos pendientes (null si no hay)
 *  · GET  /sunmi/printTicket/getPrintTicketInfo          el ticket de un trabajo (ESC/POS en hex, UTF-8)
 *  · GET  /sunmi/printTicket/updatePrintTicketStatus     impreso (1) o fallo (0, -1, -2, -3)
 *  · POST /sunmi/status                                  estados: conexión, papel, tapa, atasco
 */

/** Respuestas con el formato de Sunmi: `code` 1 = bien, -1 = error. */
const ok = (data: unknown) => ({ code: 1, data, msg: "" });
const failure = (msg: string) => ({ code: -1, data: null, msg });

export function sunmiRoutes(deps: AppDeps) {
  const { sql } = deps;
  const app = new Hono<AppEnv>();

  /** Verifica la firma y devuelve la impresora; null si algo no cuadra (misma respuesta siempre). */
  async function authenticate(query: Record<string, string>) {
    const credentials = deps.sunmi;
    if (!credentials) return null;
    const check = verifyCallback(query, credentials, deps.now());
    if (!check.ok) return null;
    return findSunmiPrinter(sql, check.sn);
  }

  app.get("/printTicket/getPrintTicketOrderId", async (c) => {
    const found = await authenticate(c.req.query());
    if (!found) return c.json(failure("not_found"), 404);
    const ids = await pendingSunmiJobIds(
      sql,
      found.restaurant,
      found.printer,
      await dbNow(sql),
      SUNMI_MAX_ORDER_IDS,
    );
    await visitSunmi(sql, found.printer.id, ids.length === 0);
    return c.json(ok(ids.length === 0 ? null : ids.map(String)));
  });

  app.get("/printTicket/getPrintTicketInfo", async (c) => {
    const query = c.req.query();
    const found = await authenticate(query);
    if (!found) return c.json(failure("not_found"), 404);
    const jobId = Number(query.orderId);
    if (!Number.isSafeInteger(jobId) || jobId <= 0) return c.json(failure("not_found"), 404);
    const ticket = await sunmiTicket(sql, found.restaurant, found.printer, jobId);
    if (!ticket) return c.json(failure("not_found"), 404);
    const bytes = renderEscPosTicket(ticket, {
      restaurante: found.restaurant.nombre,
      timeZone: found.restaurant.zonaHoraria,
      encoding: "utf8",
    });
    return c.json(
      ok({
        voiceCnt: 0,
        voice: "",
        voiceUrl: "",
        orderCnt: 1,
        orderType: 1,
        data: toHex(bytes),
      }),
    );
  });

  app.get("/printTicket/updatePrintTicketStatus", async (c) => {
    const query = c.req.query();
    const found = await authenticate(query);
    if (!found) return c.json(failure("not_found"), 404);
    const jobId = Number(query.orderId);
    const status = Number(query.status);
    if (!Number.isSafeInteger(jobId) || jobId <= 0 || !Number.isInteger(status)) {
      return c.json(failure("not_found"), 404);
    }
    await finishSunmiJob(sql, found.restaurant.id, found.printer.id, jobId, status);
    await visitSunmi(sql, found.printer.id, false);
    return c.json(ok("success"));
  });

  // Estados de la impresora (conexión, papel, tapa, atasco). Firma HMAC-SHA256 en cabeceras.
  app.post("/status", async (c) => {
    const credentials = deps.sunmi;
    if (!credentials) return c.json(failure("not_found"), 404);
    const raw = await c.req.text();
    const header = (name: string) => c.req.header(name) ?? "";
    const stamp = Number(header("Sunmi-Timestamp"));
    const expected = signStatusCallback(
      raw,
      {
        appId: header("Sunmi-Appid"),
        timestamp: header("Sunmi-Timestamp"),
        nonce: header("Sunmi-Nonce"),
        notifyType: header("Sunmi-NotifyType"),
      },
      credentials.appKey,
    );
    const fresh = Number.isFinite(stamp) && Math.abs(deps.now().getTime() / 1000 - stamp) <= 600;
    if (
      header("Sunmi-Appid") !== credentials.appId ||
      !safeEqual(header("Sunmi-Sign"), expected) ||
      !fresh
    ) {
      return c.json(failure("not_found"), 404);
    }
    let body: unknown = null;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json(failure("bad_request"), 400);
    }
    const report = parseStatusReport(body);
    if (report) await recordSunmiStatus(sql, report.sn, report);
    return c.json(ok("success"));
  });

  return app;
}
