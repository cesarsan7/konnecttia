import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderEscPosTicket } from "../src/lib/escpos";
import {
  createSunmiClient,
  parseStatusReport,
  SUNMI_ERROR,
  type SunmiClient,
  SunmiError,
  signCallback,
  signOpenApi,
  verifyCallback,
} from "../src/lib/sunmi";
import { notifySunmiPrinters } from "../src/lib/sunmi-notifier";
import { auth, setupTestApp, TEST_DATABASE_URL, type TestContext, type USERS } from "./harness";

const APP_ID = "sm5b9b4daef3463";
const APP_KEY = "dd3ac24736589ae17d333e362859bf4c";
const NOW = new Date("2026-11-03T13:00:00Z");
const TS = String(Math.floor(NOW.getTime() / 1000));

describe("firmas de Sunmi", () => {
  it("la firma MD5 reproduce el ejemplo oficial de la documentación", () => {
    const params = {
      app_id: "sm5b9b4daef3463",
      msn: "NT1234DF23456",
      timeStamp: "1589277365",
      shop_id: "1",
    };
    expect(signCallback(params, APP_KEY)).toBe("B364A4C3C313EB69F45CB28F445AA4D7");
  });

  it("verifica app, firma y marca de tiempo", () => {
    const base = { app_id: APP_ID, msn: "NT311ABC123", timeStamp: TS };
    const signed = { ...base, sign: signCallback(base, APP_KEY) };
    const credentials = { appId: APP_ID, appKey: APP_KEY };
    expect(verifyCallback(signed, credentials, NOW)).toEqual({ ok: true, sn: "NT311ABC123" });
    expect(
      verifyCallback({ ...signed, sign: signed.sign.toLowerCase() }, credentials, NOW).ok,
    ).toBe(true);
    expect(verifyCallback({ ...signed, msn: "OTRA000001" }, credentials, NOW)).toMatchObject({
      reason: "bad_sign",
    });
    expect(verifyCallback({ ...signed, app_id: "otra" }, credentials, NOW)).toMatchObject({
      reason: "bad_app",
    });
    expect(verifyCallback(signed, credentials, new Date(NOW.getTime() + 3_600_000))).toMatchObject({
      reason: "stale",
    });
    expect(verifyCallback({ app_id: APP_ID }, credentials, NOW)).toMatchObject({
      reason: "malformed",
    });
  });

  it("firma las llamadas a la API con HMAC-SHA256 y las cabeceras de Sunmi", async () => {
    const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
    const client = createSunmiClient({
      appId: APP_ID,
      appKey: APP_KEY,
      now: () => NOW,
      nonce: () => "123456",
      fetcher: (async (url: string, init: RequestInit) => {
        calls.push({
          url,
          headers: init.headers as Record<string, string>,
          body: String(init.body),
        });
        return Response.json({ code: 1, data: [{ is_online: 1 }], msg: "" });
      }) as unknown as typeof fetch,
    });
    expect(await client.onlineStatus("NT311ABC123")).toEqual({ sn: "NT311ABC123", online: true });
    const [call] = calls;
    expect(call?.url).toBe("https://openapi.sunmi.com/v2/printer/open/open/device/onlineStatus");
    expect(call?.body).toBe(JSON.stringify({ sn: "NT311ABC123" }));
    expect(call?.headers).toMatchObject({
      "Sunmi-Appid": APP_ID,
      "Sunmi-Timestamp": TS,
      "Sunmi-Nonce": "123456",
      Source: "openapi",
    });
    const expected = createHmac("sha256", APP_KEY)
      .update(`{"sn":"NT311ABC123"}${APP_ID}${TS}123456`)
      .digest("hex");
    expect(call?.headers["Sunmi-Sign"]).toBe(expected);
    expect(signOpenApi(call?.body ?? "", APP_ID, TS, "123456", APP_KEY)).toBe(expected);
  });

  it("convierte los errores de Sunmi en SunmiError con su código", async () => {
    const client = createSunmiClient({
      appId: APP_ID,
      appKey: APP_KEY,
      fetcher: (async () =>
        Response.json({
          code: SUNMI_ERROR.NotOurChannel,
          msg: "not belong to this channel",
        })) as unknown as typeof fetch,
    });
    await expect(client.bindShop("NT311ABC123", 1)).rejects.toMatchObject({
      name: "SunmiError",
      code: SUNMI_ERROR.NotOurChannel,
    });
    await expect(client.bindShop("NT311ABC123", 1)).rejects.toBeInstanceOf(SunmiError);
  });

  it("acepta code 1 y 10000 como éxito", async () => {
    for (const code of [1, 10000]) {
      const client = createSunmiClient({
        appId: APP_ID,
        appKey: APP_KEY,
        fetcher: (async () => Response.json({ code, data: null })) as unknown as typeof fetch,
      });
      await expect(client.notifyNewTicket("NT311ABC123")).resolves.toBeUndefined();
    }
  });

  it("interpreta los estados de la impresora", () => {
    expect(parseStatusReport({ sn: "A1", report_type: 4, is_online: 0 })).toEqual({
      sn: "A1",
      online: false,
      state: null,
    });
    expect(parseStatusReport({ data: { sn: "A1", report_type: 2, lack_paper_count: 1 } })).toEqual({
      sn: "A1",
      online: null,
      state: "sin_papel",
    });
    expect(parseStatusReport({ sn: "A1", report_type: 2, open_count: 2 })?.state).toBe(
      "tapa_abierta",
    );
    expect(parseStatusReport({ sn: "A1", report_type: 2 })?.state).toBe("ok");
    expect(parseStatusReport({ report_type: 2 })).toBeNull();
    expect(parseStatusReport("x")).toBeNull();
  });
});

describe("ticket ESC/POS en UTF-8 (Sunmi Cloud)", () => {
  const ticket = {
    id: 1,
    tipo: "comanda",
    destino: "cocina",
    copiaN: 1,
    ronda: 1,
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
        cantidad: 1,
        nombre: "Arepa de pernil ñ",
        variante: null,
        extras: [],
        nota: "Sin cebolla 😀 \u001bE",
        anulada: false,
        tiempo: null,
      },
    ],
    rotulos: [],
    leyenda: null,
    // biome-ignore lint/suspicious/noExplicitAny: ticket mínimo de prueba
  } as any;
  const options = { restaurante: "Arepas Factory €", timeZone: "Atlantic/Canary" };

  it("no fija página de códigos y escribe € y ñ como UTF-8", () => {
    const bytes = Array.from(renderEscPosTicket(ticket, { ...options, encoding: "utf8" }));
    expect(bytes.slice(0, 2)).toEqual([0x1b, 0x40]);
    // Ningún `ESC t n` (0x1b 0x74).
    expect(bytes.some((b, i) => b === 0x1b && bytes[i + 1] === 0x74)).toBe(false);
    const text = Buffer.from(bytes).toString("utf8");
    expect(text).toContain("€");
    expect(text).toContain("pernil ñ");
    expect(text).not.toContain("😀");
  });

  it("el modo cp858 sigue igual", () => {
    const bytes = Array.from(renderEscPosTicket(ticket, options));
    expect(bytes.slice(0, 5)).toEqual([0x1b, 0x40, 0x1b, 0x74, 19]);
  });
});

type User = keyof typeof USERS;
let ctx: TestContext;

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

type FakeCalls = { bind: [string, number][]; notify: string[]; unbind: [string, number][] };

describe.skipIf(!TEST_DATABASE_URL)("impresoras Sunmi Cloud (Device to Cloud)", () => {
  const SLUG = "prueba-c";
  const SN = "NT311TEST0001";
  const calls: FakeCalls = { bind: [], notify: [], unbind: [] };
  let bindError: SunmiError | null = null;
  let app: TestContext["app"];
  let centro = 0;
  let mesa = 0;
  let printerId = 0;

  const client: SunmiClient = {
    bindShop: async (sn, shop) => {
      if (bindError) throw bindError;
      calls.bind.push([sn, shop]);
    },
    unbindShop: async (sn, shop) => {
      calls.unbind.push([sn, shop]);
    },
    notifyNewTicket: async (sn) => {
      calls.notify.push(sn);
    },
    onlineStatus: async (sn) => ({ sn, online: true }),
    clearPrintJobs: async () => {},
  };

  beforeAll(async () => {
    ctx = await setupTestApp();
    app = ctx.appWith({ sunmi: { appId: APP_ID, appKey: APP_KEY, client }, now: () => NOW });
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

  /** Llamada de la impresora: sin sesión, firmada con la appkey. */
  async function printer(path: string, extra: Record<string, string> = {}, sn = SN, key = APP_KEY) {
    const params: Record<string, string> = { app_id: APP_ID, msn: sn, timeStamp: TS, ...extra };
    params.sign = signCallback(params, key);
    const response = await app.request(`/sunmi/${path}?${new URLSearchParams(params)}`);
    return {
      status: response.status,
      // biome-ignore lint/suspicious/noExplicitAny: respuesta JSON de la API en las pruebas
      json: (await response.json()) as Record<string, any>,
    };
  }

  const send = () =>
    call(
      "ownerC",
      "POST",
      `/panel/${SLUG}/mesas/${mesa}/comandas`,
      {
        metodo_pago: "efectivo",
        lineas: [{ menu_item_id: 3201, menu_variant_id: 3301, quantity: 2 }],
      },
      { "Idempotency-Key": crypto.randomUUID() },
    );

  const createPrinter = async (body: Record<string, unknown>) => {
    const response = await app.request(`/panel/${SLUG}/impresoras`, {
      method: "POST",
      headers: { ...auth("ownerC"), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    // biome-ignore lint/suspicious/noExplicitAny: respuesta JSON de la API en las pruebas
    return { status: response.status, body: (await response.json()) as Record<string, any> };
  };

  it("el alta exige el número de serie y lo vincula en Sunmi", async () => {
    const base = { nombre: "Cocina NT311", sucursal_id: centro, destinos: ["cocina"] };
    expect((await createPrinter({ ...base, tipo: "sunmi_cloud" })).status).toBe(400);
    expect(
      (await createPrinter({ ...base, tipo: "sunmi_cloud", sunmi_sn: "no valido!" })).status,
    ).toBe(400);
    expect((await createPrinter({ ...base, sunmi_sn: SN })).status).toBe(400);
    const created = await createPrinter({
      ...base,
      tipo: "sunmi_cloud",
      sunmi_sn: ` ${SN.toLowerCase()} `,
    });
    expect(created.status).toBe(201);
    printerId = created.body.id;
    expect(calls.bind).toEqual([[SN, centro]]);
    const [row] = await ctx.sql<{ sunmi_sn: string; tipo: string }[]>`
      SELECT sunmi_sn, tipo FROM public.impresora WHERE id = ${printerId}`;
    expect(row).toEqual({ sunmi_sn: SN, tipo: "sunmi_cloud" });
    // El mismo número de serie no se puede repetir.
    const again = await createPrinter({ ...base, tipo: "sunmi_cloud", sunmi_sn: SN });
    expect(again.status).toBe(409);
    expect(again.body.reason).toBe("sunmi_sn_in_use");
  });

  it("si la impresora no es de nuestro canal, no se da de alta", async () => {
    bindError = new SunmiError(SUNMI_ERROR.NotOurChannel, "not belong to this channel");
    const result = await createPrinter({
      nombre: "Ajena",
      tipo: "sunmi_cloud",
      sunmi_sn: "NT311AJENA01",
      sucursal_id: centro,
      destinos: ["barra"],
    });
    bindError = null;
    expect(result.status).toBe(422);
    expect(result.body.reason).toBe("sunmi_not_our_channel");
    const [count] = await ctx.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM public.impresora WHERE upper(sunmi_sn) = 'NT311AJENA01'`;
    expect(count?.n).toBe(0);
  });

  it("sin credenciales de Sunmi en el servidor no se pueden dar de alta", async () => {
    const result = await call("ownerC", "POST", `/panel/${SLUG}/impresoras`, {
      nombre: "Sin claves",
      tipo: "sunmi_cloud",
      sunmi_sn: "NT311SINCLA1",
      sucursal_id: centro,
      destinos: ["barra"],
    });
    expect(result.status).toBe(503);
  });

  it("rechaza llamadas sin firma válida, de otra app, caducadas o de un SN desconocido", async () => {
    expect((await printer("printTicket/getPrintTicketOrderId", {}, SN, "otra-clave")).status).toBe(
      404,
    );
    expect((await printer("printTicket/getPrintTicketOrderId", {}, "NT311NOEXIST")).status).toBe(
      404,
    );
    expect((await app.request("/sunmi/printTicket/getPrintTicketOrderId")).status).toBe(404);
    const params = { app_id: "otra", msn: SN, timeStamp: TS };
    const sign = signCallback(params, APP_KEY);
    const wrongApp = await app.request(
      `/sunmi/printTicket/getPrintTicketOrderId?${new URLSearchParams({ ...params, sign })}`,
    );
    expect(wrongApp.status).toBe(404);
    const old = { app_id: APP_ID, msn: SN, timeStamp: String(Number(TS) - 7200) };
    const stale = await app.request(
      `/sunmi/printTicket/getPrintTicketOrderId?${new URLSearchParams({ ...old, sign: signCallback(old, APP_KEY) })}`,
    );
    expect(stale.status).toBe(404);
    // Sin SUNMI_APP_ID/KEY en el servidor, la ruta no responde a nadie.
    expect((await ctx.app.request("/sunmi/printTicket/getPrintTicketOrderId")).status).toBe(404);
  });

  it("sin trabajos devuelve data null; con trabajos, los ids y el avisador avisa una vez", async () => {
    const empty = await printer("printTicket/getPrintTicketOrderId");
    expect(empty.json).toEqual({ code: 1, data: null, msg: "" });

    expect((await send()).status).toBe(201);
    const notice = {
      sql: ctx.sql,
      client,
      intervalMs: 1000,
      gapSeconds: 30,
      now: () => NOW,
      log: () => {},
    };
    expect(await notifySunmiPrinters(notice)).toBe(1);
    expect(calls.notify).toEqual([SN]);
    // Hasta que pase el margen no se vuelve a avisar.
    expect(await notifySunmiPrinters(notice)).toBe(0);

    const list = await printer("printTicket/getPrintTicketOrderId");
    expect(list.json.code).toBe(1);
    expect(list.json.data).toHaveLength(1);
  });

  it("entrega el ticket en hexadecimal UTF-8, lo da por impreso y no lo repite", async () => {
    const list = await printer("printTicket/getPrintTicketOrderId");
    const orderId = String(list.json.data[0]);
    const info = await printer("printTicket/getPrintTicketInfo", { orderId });
    expect(info.status).toBe(200);
    expect(info.json.data).toMatchObject({ orderType: 1, orderCnt: 1, voiceCnt: 0 });
    const bytes = Buffer.from(String(info.json.data.data), "hex");
    expect(Array.from(bytes.subarray(0, 2))).toEqual([0x1b, 0x40]);
    expect(bytes.toString("utf8")).toContain("COCINA");

    // Reclamado: otra lista no lo vuelve a ofrecer mientras la impresora lo imprime.
    expect((await printer("printTicket/getPrintTicketOrderId")).json.data).toBeNull();

    const done = await printer("printTicket/updatePrintTicketStatus", { orderId, status: "1" });
    expect(done.json).toEqual({ code: 1, data: "success", msg: "" });
    const [job] = await ctx.sql<{ estado: string; reclamado_por: string }[]>`
      SELECT estado, reclamado_por FROM public.print_job WHERE id = ${Number(orderId)}`;
    expect(job).toEqual({ estado: "impreso", reclamado_por: `sunmi:${printerId}` });
    expect((await printer("printTicket/getPrintTicketOrderId")).json.data).toBeNull();

    // La reimpresión desde la propia impresora devuelve el mismo ticket sin tocar la cola.
    const again = await printer("printTicket/getPrintTicketInfo", { orderId });
    expect(again.status).toBe(200);
    const [after] = await ctx.sql<{ estado: string; intentos: number }[]>`
      SELECT estado, intentos FROM public.print_job WHERE id = ${Number(orderId)}`;
    expect(after?.estado).toBe("impreso");
  });

  it("un fallo de impresión devuelve el trabajo a la cola; un trabajo ajeno no se entrega", async () => {
    await send();
    const orderId = String((await printer("printTicket/getPrintTicketOrderId")).json.data[0]);
    await printer("printTicket/getPrintTicketInfo", { orderId });
    await printer("printTicket/updatePrintTicketStatus", { orderId, status: "-2" });
    const [job] = await ctx.sql<{ estado: string; error: string | null }[]>`
      SELECT estado, error FROM public.print_job WHERE id = ${Number(orderId)}`;
    expect(job?.estado).toBe("pendiente");
    expect(job?.error).toContain("-2");
    expect((await printer("printTicket/getPrintTicketOrderId")).json.data).toEqual([orderId]);
    // Un id inventado no revela nada.
    expect((await printer("printTicket/getPrintTicketInfo", { orderId: "99999999" })).status).toBe(
      404,
    );
    expect((await printer("printTicket/getPrintTicketInfo", { orderId: "abc" })).status).toBe(404);
    await printer("printTicket/getPrintTicketInfo", { orderId });
    await printer("printTicket/updatePrintTicketStatus", { orderId, status: "1" });
  });

  describe("estados de la impresora", () => {
    const statusCall = async (body: unknown, type: string, appKey = APP_KEY) => {
      const raw = JSON.stringify(body);
      const nonce = "654321";
      const sign = createHmac("sha256", appKey)
        .update(raw + APP_ID + TS + nonce + type)
        .digest("hex");
      const response = await app.request("/sunmi/status", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Sunmi-Appid": APP_ID,
          "Sunmi-Timestamp": TS,
          "Sunmi-Nonce": nonce,
          "Sunmi-NotifyType": type,
          "Sunmi-Sign": sign,
        },
        body: raw,
      });
      return response.status;
    };

    it("guarda papel, tapa y conexión, y el panel los muestra", async () => {
      expect(
        await statusCall({ sn: SN, report_type: 2, lack_paper_count: 1 }, "Cloud Printed_2"),
      ).toBe(200);
      expect(await statusCall({ sn: SN, report_type: 4, is_online: 1 }, "Cloud Printed_4")).toBe(
        200,
      );
      const state = await call("ownerC", "GET", `/panel/${SLUG}/impresion`);
      expect(state.body.sunmi_disponible).toBe(false);
      const listed = state.body.impresoras.find((item: { id: number }) => item.id === printerId);
      expect(listed).toMatchObject({
        tipo: "sunmi_cloud",
        sunmi_sn: SN,
        sunmi_estado: "sin_papel",
        sunmi_conectada: true,
      });
      await statusCall({ sn: SN, report_type: 4, is_online: 0 }, "Cloud Printed_4");
      const offline = await call("ownerC", "GET", `/panel/${SLUG}/impresion`);
      expect(
        offline.body.impresoras.find((item: { id: number }) => item.id === printerId)
          .sunmi_conectada,
      ).toBe(false);
    });

    it("rechaza un estado mal firmado", async () => {
      expect(await statusCall({ sn: SN, report_type: 2 }, "Cloud Printed_2", "otra-clave")).toBe(
        404,
      );
    });
  });

  it("«Comprobar» consulta la conexión en Sunmi", async () => {
    const result = await app.request(`/panel/${SLUG}/impresoras/${printerId}/sunmi/comprobar`, {
      method: "POST",
      headers: auth("ownerC"),
    });
    expect(await result.json()).toEqual({ conectada: true });
  });

  it("borrar una Sunmi con historial la desactiva, la desvincula y libera su número de serie", async () => {
    const result = await app.request(`/panel/${SLUG}/impresoras/${printerId}`, {
      method: "DELETE",
      headers: auth("ownerC"),
    });
    expect(await result.json()).toEqual({ ok: true, desactivada: true });
    expect(calls.unbind).toEqual([[SN, centro]]);
    const [row] = await ctx.sql<{ sunmi_sn: string | null; activa: boolean }[]>`
      SELECT sunmi_sn, activa FROM public.impresora WHERE id = ${printerId}`;
    expect(row).toEqual({ sunmi_sn: null, activa: false });
    // Desactivada: la impresora ya no recibe llamadas.
    expect((await printer("printTicket/getPrintTicketOrderId")).status).toBe(404);
  });
});
