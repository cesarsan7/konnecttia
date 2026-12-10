import { Hono } from "hono";
import type { AppDeps, AppEnv } from "../context";
import {
  CLOUDPRNT_MEDIA_TYPES,
  PLAIN_TEXT,
  renderCloudPrntTicket,
  STAR_MARKUP,
} from "../lib/cloudprnt-markup";
import {
  claimCloudPrntJob,
  cloudprntDevice,
  dbNow,
  findCloudPrntPrinter,
  finishJob,
  nextCloudPrntJob,
  visitCloudPrnt,
} from "../repositories/comandas";

/**
 * Impresoras con CloudPRNT (Star): la impresora llama sola al servidor, no al revés.
 *
 *  · POST   /cloudprnt/:token   la impresora pregunta («sondeo»): estado, MAC y si hay trabajo.
 *  · GET    /cloudprnt/:token   la impresora pide el contenido del trabajo (`?token=<id>&type=...`).
 *  · DELETE /cloudprnt/:token   la impresora confirma («code=200 OK») o informa del error.
 *
 * Sin sesión de usuario: la autenticación es el secreto de la URL (solo se guarda su hash) y la MAC
 * de la impresora, que queda fijada en la primera llamada. Cada trabajo se reclama una sola vez a
 * la vez y comparte la clave única anti-duplicado de `print_job`: un reintento o un sondeo doble
 * nunca imprime dos veces.
 */
export function cloudprntRoutes(deps: AppDeps) {
  const { sql } = deps;
  const app = new Hono<AppEnv>();

  const deny = (c: { json: (body: unknown, status: 404) => Response }) =>
    c.json({ error: "not_found" }, 404);

  app.post("/:token", async (c) => {
    const found = await findCloudPrntPrinter(sql, c.req.param("token"));
    if (!found) return deny(c);
    const body = (await c.req.json().catch(() => null)) as {
      printerMAC?: unknown;
      statusCode?: unknown;
    } | null;
    const mac = typeof body?.printerMAC === "string" ? body.printerMAC : null;
    const status = typeof body?.statusCode === "string" ? body.statusCode : null;
    const visit = await visitCloudPrnt(sql, found.printer, mac, status);
    if (!visit.ok) return deny(c);
    const jobId = await nextCloudPrntJob(sql, found.restaurant, found.printer, await dbNow(sql));
    if (jobId === null) return c.json({ jobReady: false });
    return c.json({ jobReady: true, mediaTypes: CLOUDPRNT_MEDIA_TYPES, jobToken: String(jobId) });
  });

  app.get("/:token", async (c) => {
    const found = await findCloudPrntPrinter(sql, c.req.param("token"));
    if (!found) return deny(c);
    const jobId = Number(c.req.query("token"));
    if (!Number.isSafeInteger(jobId) || jobId <= 0) return c.body(null, 404);
    const ticket = await claimCloudPrntJob(sql, found.restaurant, found.printer, jobId);
    if (!ticket) return c.body(null, 404);
    const rendered = renderCloudPrntTicket(ticket, {
      restaurante: found.restaurant.nombre,
      timeZone: found.restaurant.zonaHoraria,
    });
    const wantsPlain = c.req.query("type") === PLAIN_TEXT;
    return c.body(wantsPlain ? rendered.plain : rendered.markup, 200, {
      "Content-Type": `${wantsPlain ? PLAIN_TEXT : STAR_MARKUP}; charset=utf-8`,
      "Cache-Control": "no-store",
    });
  });

  app.delete("/:token", async (c) => {
    const found = await findCloudPrntPrinter(sql, c.req.param("token"));
    if (!found) return deny(c);
    const jobId = Number(c.req.query("token"));
    if (!Number.isSafeInteger(jobId) || jobId <= 0) return c.body(null, 404);
    const code = c.req.query("code") ?? "";
    // «200 OK» y cualquier 2xx es impreso; el resto es un fallo que vuelve a la cola.
    const ok = /^2\d\d/.test(code);
    await finishJob(
      sql,
      found.restaurant.id,
      jobId,
      cloudprntDevice(found.printer.id),
      ok,
      ok ? null : `CloudPRNT: ${code || "sin código"}`,
    );
    return c.body(null, 200);
  });

  return app;
}
