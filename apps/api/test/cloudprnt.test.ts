import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ascii, renderCloudPrntTicket, wrap } from "../src/lib/cloudprnt-markup";
import { auth, setupTestApp, TEST_DATABASE_URL, type TestContext, type USERS } from "./harness";

let ctx: TestContext;
type User = keyof typeof USERS;

async function call(user: User, method: string, path: string, body?: unknown, headers = {}) {
  const response = await ctx.app.request(path, {
    method,
    headers: {
      ...auth(user),
      ...headers,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // biome-ignore lint/suspicious/noExplicitAny: respuestas JSON de la API en las pruebas
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

/** La impresora simulada: sin sesión de usuario, solo con la URL secreta. */
async function printer(method: string, token: string, query = "", body?: unknown) {
  const response = await ctx.app.request(`/cloudprnt/${token}${query}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = {};
  }
  return { status: response.status, json, text, type: response.headers.get("content-type") };
}

const SLUG = "prueba-c";
const MAC = "00:11:62:aa:bb:cc";
const poll = (token: string, mac = MAC, statusCode = "200 OK") =>
  printer("POST", token, "", { printerMAC: mac, statusCode });

describe("ticket CloudPRNT (Star Markup)", () => {
  it("transliteración a ASCII y sin etiquetas inyectables", () => {
    expect(ascii("Café con leche — 2,50 €")).toBe("Cafe con leche - 2,50 EUR");
    expect(ascii("[cut] \\x \n hola")).toBe("cut x hola");
  });
  it("ajusta el texto al ancho del papel", () => {
    expect(wrap("uno dos tres cuatro", 9).every((row) => row.length <= 9)).toBe(true);
    expect(wrap("a".repeat(20), 8)).toEqual(["aaaaaaaa", "aaaaaaaa", "aaaa"]);
  });
});

describe.skipIf(!TEST_DATABASE_URL)("impresoras CloudPRNT", () => {
  let centro = 0;
  let mesa = 0;
  let token = "";
  let printerId = 0;

  beforeAll(async () => {
    ctx = await setupTestApp();
    centro =
      (
        await ctx.sql<
          { id: number }[]
        >`SELECT id FROM public.sucursal WHERE restaurante_id = 103 AND es_principal`
      )[0]?.id ?? 0;
    const zone = await call("ownerC", "POST", `/panel/${SLUG}/mesas/zonas`, {
      nombre: "Sala",
      sucursal_id: centro,
    });
    const table = await call("ownerC", "POST", `/panel/${SLUG}/mesas`, {
      numero: 1,
      zona_id: zone.body.id,
      sucursal_id: centro,
    });
    mesa = table.body.id;
  }, 60_000);

  afterAll(async () => {
    await ctx?.close();
  });

  const send = (note?: string) =>
    call(
      "ownerC",
      "POST",
      `/panel/${SLUG}/mesas/${mesa}/comandas`,
      {
        metodo_pago: "efectivo",
        lineas: [
          {
            menu_item_id: 3201,
            menu_variant_id: 3301,
            quantity: 2,
            ...(note ? { nota: note } : {}),
          },
        ],
      },
      { "Idempotency-Key": crypto.randomUUID() },
    );

  it("crear la impresora devuelve el secreto una vez y solo guarda su hash", async () => {
    const created = await call("ownerC", "POST", `/panel/${SLUG}/impresoras`, {
      nombre: "Cocina Star",
      tipo: "cloudprnt",
      sucursal_id: centro,
      destinos: ["cocina"],
      papel_mm: 80,
    });
    expect(created.status).toBe(201);
    token = created.body.cloudprnt_token;
    printerId = created.body.id;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const [row] = await ctx.sql<{ cloudprnt_token_hash: string }[]>`
      SELECT cloudprnt_token_hash FROM public.impresora WHERE id = ${printerId}`;
    expect(row?.cloudprnt_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.cloudprnt_token_hash).not.toBe(token);
    // Una impresora de navegador no recibe secreto.
    const browser = await call("ownerC", "POST", `/panel/${SLUG}/impresoras`, {
      nombre: "Barra",
      sucursal_id: centro,
      destinos: ["barra"],
    });
    expect(browser.body.cloudprnt_token).toBeUndefined();
    // Nadie puede ser «titular» de una impresora CloudPRNT desde un navegador.
    const take = await call("ownerC", "POST", `/panel/${SLUG}/impresoras/${printerId}/equipo`, {
      equipo_id: "equipo-cualquiera-1",
      equipo_nombre: "Tablet",
    });
    expect(take.status).toBe(404);
  });

  it("un secreto desconocido o mal formado no revela nada", async () => {
    expect((await poll("0".repeat(64))).status).toBe(404);
    expect((await poll("corto")).status).toBe(404);
    expect((await printer("GET", "x".repeat(64), "?token=1")).status).toBe(404);
  });

  it("la primera llamada detecta la impresora (MAC) y sin trabajos responde jobReady=false", async () => {
    const first = await poll(token);
    expect(first.status).toBe(200);
    expect(first.json).toEqual({ jobReady: false });
    const state = await call("ownerC", "GET", `/panel/${SLUG}/impresion`);
    const listed = state.body.impresoras.find((item: { id: number }) => item.id === printerId);
    expect(listed).toMatchObject({
      tipo: "cloudprnt",
      cloudprnt_mac: MAC,
      cloudprnt_conectada: true,
      cloudprnt_estado: "200 OK",
    });
  });

  it("otra impresora con el mismo secreto (otra MAC) es rechazada", async () => {
    expect((await poll(token, "00:11:62:de:ad:00")).status).toBe(404);
    expect((await poll(token, MAC.toUpperCase().replace(/:/g, "-"))).status).toBe(200);
  });

  it("anuncia, entrega e imprime un trabajo una sola vez", async () => {
    const round = await send("sin cebolla [cut]");
    expect(round.status).toBe(201);
    const ready = await poll(token);
    expect(ready.json).toMatchObject({ jobReady: true });
    expect(ready.json.mediaTypes).toEqual(["text/vnd.star.markup", "text/plain"]);
    const jobToken = String(ready.json.jobToken);

    const content = await printer("GET", token, `?token=${jobToken}&type=text/vnd.star.markup`);
    expect(content.status).toBe(200);
    expect(content.type).toContain("text/vnd.star.markup");
    expect(content.text).toContain("COCINA");
    expect(content.text).toContain("Ronda 1");
    expect(content.text).toContain("2x");
    expect(content.text).toContain("[cut: feed; partial]");
    // La nota del cliente no puede inyectar órdenes a la impresora.
    expect(content.text).toContain("sin cebolla cut");
    expect(content.text).not.toContain("[cut]");

    // Mientras el trabajo está reclamado, otro sondeo no lo vuelve a anunciar.
    expect((await poll(token)).json).toEqual({ jobReady: false });

    const done = await printer("DELETE", token, `?token=${jobToken}&code=200%20OK`);
    expect(done.status).toBe(200);
    const [job] = await ctx.sql<{ estado: string; reclamado_por: string }[]>`
      SELECT estado, reclamado_por FROM public.print_job WHERE id = ${Number(jobToken)}`;
    expect(job).toEqual({ estado: "impreso", reclamado_por: `cloudprnt:${printerId}` });
    expect((await poll(token)).json).toEqual({ jobReady: false });
    // Reclamar de nuevo un trabajo ya impreso no lo imprime otra vez.
    expect((await printer("GET", token, `?token=${jobToken}`)).status).toBe(404);
  });

  it("text/plain devuelve el mismo ticket sin estilos", async () => {
    await send();
    const ready = await poll(token);
    const jobToken = String(ready.json.jobToken);
    const content = await printer("GET", token, `?token=${jobToken}&type=text/plain`);
    expect(content.type).toContain("text/plain");
    expect(content.text).toContain("COCINA");
    expect(content.text).not.toContain("[align");
    await printer("DELETE", token, `?token=${jobToken}&code=200%20OK`);
  });

  it("un error de la impresora devuelve el trabajo a la cola, y tras varios intentos queda en error", async () => {
    await send();
    const ready = await poll(token);
    const jobToken = String(ready.json.jobToken);
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const content = await printer("GET", token, `?token=${jobToken}`);
      expect(content.status).toBe(200);
      await printer("DELETE", token, `?token=${jobToken}&code=520%20Printer%20error`);
    }
    const [job] = await ctx.sql<{ estado: string; intentos: number; error: string | null }[]>`
      SELECT estado, intentos, error FROM public.print_job WHERE id = ${Number(jobToken)}`;
    expect(job?.estado).toBe("error");
    expect(job?.intentos).toBe(5);
    expect(job?.error).toContain("520");
    expect((await poll(token)).json).toEqual({ jobReady: false });
  });

  it("un trabajo reclamado y sin confirmar vuelve a anunciarse pasado el plazo", async () => {
    await send();
    const ready = await poll(token);
    const jobToken = String(ready.json.jobToken);
    await printer("GET", token, `?token=${jobToken}`);
    await ctx.sql`
      UPDATE public.print_job SET reclamado_at = now() - interval '5 minutes' WHERE id = ${Number(jobToken)}`;
    expect((await poll(token)).json).toMatchObject({ jobReady: true, jobToken });
    await printer("DELETE", token, `?token=${jobToken}&code=200%20OK`);
  });

  it("solo la impresora de ese trabajo puede pedirlo", async () => {
    const other = await call("ownerC", "POST", `/panel/${SLUG}/impresoras`, {
      nombre: "Otra Star",
      tipo: "cloudprnt",
      sucursal_id: centro,
      destinos: ["barra"],
    });
    await send();
    const ready = await poll(token);
    const jobToken = String(ready.json.jobToken);
    // La otra impresora (destino barra) no puede pedir un trabajo de la primera.
    expect((await printer("GET", other.body.cloudprnt_token, `?token=${jobToken}`)).status).toBe(
      404,
    );
    await printer("GET", token, `?token=${jobToken}`);
    await printer("DELETE", token, `?token=${jobToken}&code=200%20OK`);
  });

  it("regenerar el secreto invalida la URL anterior y vuelve a detectar la MAC", async () => {
    const denied = await call(
      "cashierPlaya",
      "POST",
      `/panel/${SLUG}/impresoras/${printerId}/cloudprnt/token`,
    );
    expect([403, 404]).toContain(denied.status);
    const fresh = await call(
      "ownerC",
      "POST",
      `/panel/${SLUG}/impresoras/${printerId}/cloudprnt/token`,
    );
    expect(fresh.status).toBe(200);
    expect(fresh.body.cloudprnt_token).not.toBe(token);
    expect((await poll(token)).status).toBe(404);
    expect((await poll(fresh.body.cloudprnt_token, "00:11:62:11:22:33")).status).toBe(200);
    const state = await call("ownerC", "GET", `/panel/${SLUG}/impresion`);
    expect(
      state.body.impresoras.find((item: { id: number }) => item.id === printerId).cloudprnt_mac,
    ).toBe("00:11:62:11:22:33");
    token = fresh.body.cloudprnt_token;
  });

  it("una impresora desactivada deja de atender y otro restaurante no puede regenerarla", async () => {
    expect(
      (await call("ownerA", "POST", `/panel/prueba-a/impresoras/${printerId}/cloudprnt/token`))
        .status,
    ).toBe(404);
    await call("ownerC", "PATCH", `/panel/${SLUG}/impresoras/${printerId}`, { activa: false });
    expect((await poll(token, "00:11:62:11:22:33")).status).toBe(404);
  });
});

describe("renderCloudPrntTicket", () => {
  it("lleva rótulos, ronda y leyenda de la copia de cliente", () => {
    const ticket = {
      id: 1,
      tipo: "copia" as const,
      destino: "cocina" as const,
      copiaN: 1,
      ronda: 2,
      impresora: { id: 1, papelMm: 58 as const, copia: "cliente" },
      pedido: {
        id: 9,
        codigo: "E-0009",
        tipoDespacho: "recogida",
        canal: "web",
        mesa: null,
        local: "Arrecife",
        nombre: "Ana",
        telefono: null,
        mesero: null,
        direccion: null,
        tiempoEstimado: null,
        metodoPago: "tarjeta",
        estadoPago: "pendiente",
        creadoAt: "2026-12-09T10:00:00Z",
        total: 12.5,
        envio: 0,
      },
      lineas: [
        {
          cantidad: 1,
          nombre: "Arepa de pernil",
          variante: null,
          extras: ["queso"],
          nota: null,
          anulada: false,
          tiempo: null,
        },
      ],
      rotulos: ["PEDIDO DIGITAL", "COPIA"],
      leyenda: "No es factura; el ticket fiscal lo emite el establecimiento",
    };
    const { plain } = renderCloudPrntTicket(ticket, {
      restaurante: "Arepas Factory",
      timeZone: "Atlantic/Canary",
    });
    expect(plain).toContain("** PEDIDO DIGITAL **");
    expect(plain).toContain("** COPIA **");
    expect(plain).toContain("E-0009  Ronda 2");
    expect(plain).toContain("TOTAL");
    expect(plain).toContain("12,50 EUR");
    expect(plain).toContain("PENDIENTE DE COBRO");
    expect(plain).toContain("No es factura");
    expect(plain.split("\n").every((row) => row.length <= 32)).toBe(true);
  });
});
