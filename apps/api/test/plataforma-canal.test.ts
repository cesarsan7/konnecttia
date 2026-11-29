import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, setupTestApp, TEST_DATABASE_URL, type TestContext, USERS } from "./harness";

// biome-ignore lint/suspicious/noExplicitAny: respuestas JSON de la API en las pruebas
type Json = Record<string, any>;
let ctx: TestContext;

async function call(user: keyof typeof USERS, method: string, path: string, body?: unknown) {
  const response = await ctx.app.request(`/plataforma${path}`, {
    method,
    headers: { ...auth(user), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Json };
}

const channel = (over: Json = {}) => ({
  phone_number_id: "pn-prueba-1",
  numero_e164: "+34600000001",
  modo_conexion: "coexistencia",
  ...over,
});

const modules = async (restaurante: number) =>
  ctx.sql<{ modulo_code: string; estado: string; origen: string }[]>`
    SELECT modulo_code, estado, origen FROM public.restaurante_modulo
    WHERE  restaurante_id = ${restaurante} AND modulo_code LIKE 'whatsapp.%'
    ORDER  BY modulo_code
  `;

const agentActive = async (restaurante: number) => {
  const [row] = await ctx.sql<{ config_value: string }[]>`
    SELECT config_value FROM public.restaurante_config
    WHERE  restaurante_id = ${restaurante} AND config_key = 'agente_activo'
  `;
  return row?.config_value ?? null;
};

describe.skipIf(!TEST_DATABASE_URL)("canal de WhatsApp (interno)", () => {
  beforeAll(async () => {
    ctx = await setupTestApp();
    await ctx.sql`
      INSERT INTO public.plataforma_miembro (user_id, email, rol, activo) VALUES
        (${USERS.platformAdmin.userId}::uuid, ${USERS.platformAdmin.email}, 'admin', true),
        (${USERS.platformSupport.userId}::uuid, ${USERS.platformSupport.email}, 'soporte', true)
    `;
  }, 60_000);

  afterAll(async () => {
    await ctx?.close();
  });

  it("soporte lee; solo el administrador escribe; un restaurante no entra", async () => {
    const read = await call("platformSupport", "GET", "/restaurantes/102/canal");
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({
      canales: [],
      modulo_canal: false,
      modulo_agente: false,
      agente_activo: false,
    });
    expect(
      (await call("platformSupport", "PUT", "/restaurantes/102/canal", channel())).status,
    ).toBe(403);
    expect((await call("ownerA", "GET", "/restaurantes/102/canal")).status).toBe(403);
    expect((await call("platformSupport", "GET", "/restaurantes/9999/canal")).status).toBe(404);
  });

  it("valida el cuerpo", async () => {
    for (const bad of [
      channel({ numero_e164: "600000001" }),
      channel({ numero_e164: "+0123456789" }),
      channel({ modo_conexion: "otro" }),
      channel({ phone_number_id: "con espacios" }),
      channel({ estado: "roto" }),
      {},
    ]) {
      expect((await call("platformAdmin", "PUT", "/restaurantes/102/canal", bad)).status).toBe(400);
    }
    expect(
      (await ctx.sql`SELECT 1 FROM public.canal_whatsapp WHERE restaurante_id = 102`).length,
    ).toBe(0);
  });

  it("crea el canal y activa módulos y agente en una sola acción, y la audita sin el teléfono", async () => {
    const created = await call("platformAdmin", "PUT", "/restaurantes/102/canal", channel());
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      creado: true,
      modulos_activados: ["whatsapp.channel", "whatsapp.agent"],
      agente_activo: true,
      canal: { modo_conexion: "coexistencia", estado: "activo", sucursal_id: null },
    });
    expect(await modules(102)).toEqual([
      { modulo_code: "whatsapp.agent", estado: "activo", origen: "complemento" },
      { modulo_code: "whatsapp.channel", estado: "activo", origen: "complemento" },
    ]);
    expect(await agentActive(102)).toBe("true");

    const read = await call("platformSupport", "GET", "/restaurantes/102/canal");
    expect(read.body).toMatchObject({
      modulo_canal: true,
      modulo_agente: true,
      agente_activo: true,
    });
    expect(read.body.canales).toHaveLength(1);

    const [log] = await ctx.sql<{ detalle: string }[]>`
      SELECT detalle::text AS detalle FROM public.auditoria
      WHERE  accion = 'plataforma.canal.crear' AND restaurante_id = 102
    `;
    expect(log).toBeDefined();
    expect(log?.detalle).not.toContain("34600000001");
  });

  it("guardar otra vez el mismo número lo actualiza sin duplicar ni repetir módulos", async () => {
    const again = await call(
      "platformAdmin",
      "PUT",
      "/restaurantes/102/canal",
      channel({ numero_e164: "+34600000002", modo_conexion: "dedicado" }),
    );
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({
      creado: false,
      modulos_activados: [],
      canal: { numero_e164: "+34600000002", modo_conexion: "dedicado" },
    });
    expect(
      (await ctx.sql`SELECT 1 FROM public.canal_whatsapp WHERE restaurante_id = 102`).length,
    ).toBe(1);
  });

  it("un número de otro restaurante da 409 y no cambia nada", async () => {
    const taken = await call("platformAdmin", "PUT", "/restaurantes/101/canal", channel());
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ reason: "number_in_use" });
    expect(await modules(101)).toEqual([]);
    expect(await agentActive(101)).toBeNull();
  });

  it("un local de otro restaurante da 422 y se deshace todo", async () => {
    const wrong = await call(
      "platformAdmin",
      "PUT",
      "/restaurantes/101/canal",
      channel({ phone_number_id: "pn-prueba-2", sucursal_id: 3002 }),
    );
    expect(wrong.status).toBe(422);
    expect(wrong.body).toMatchObject({ reason: "unknown_branch" });
    expect(
      (await ctx.sql`SELECT 1 FROM public.canal_whatsapp WHERE restaurante_id = 101`).length,
    ).toBe(0);
    expect(await modules(101)).toEqual([]);
  });

  it("un número de un local propio queda ligado a él", async () => {
    const ok = await call(
      "platformAdmin",
      "PUT",
      "/restaurantes/103/canal",
      channel({ phone_number_id: "pn-prueba-3", numero_e164: "+34600000003", sucursal_id: 3002 }),
    );
    expect(ok.status).toBe(201);
    expect(ok.body.canal).toMatchObject({ sucursal_id: 3002 });
  });

  it("en estado pendiente, o sin pedir el agente, no activa módulos ni agente", async () => {
    const pending = await call(
      "platformAdmin",
      "PUT",
      "/restaurantes/101/canal",
      channel({ phone_number_id: "pn-prueba-4", numero_e164: "+34600000004", estado: "pendiente" }),
    );
    expect(pending.status).toBe(201);
    expect(pending.body).toMatchObject({ modulos_activados: [], agente_activo: false });
    expect(await modules(101)).toEqual([]);
    expect(await agentActive(101)).toBeNull();

    const noAgent = await call(
      "platformAdmin",
      "PUT",
      "/restaurantes/101/canal",
      channel({
        phone_number_id: "pn-prueba-4",
        numero_e164: "+34600000004",
        estado: "activo",
        activar_agente: false,
      }),
    );
    expect(noAgent.status).toBe(200);
    expect(await modules(101)).toEqual([]);
  });

  it("reactiva módulos suspendidos conservando su origen", async () => {
    await ctx.sql`
      UPDATE public.restaurante_modulo SET estado = 'suspendido'
      WHERE  restaurante_id = 102 AND modulo_code = 'whatsapp.agent'
    `;
    const res = await call("platformAdmin", "PUT", "/restaurantes/102/canal", channel());
    expect(res.status).toBe(200);
    expect(res.body.modulos_activados).toEqual(["whatsapp.agent"]);
    expect((await modules(102)).find((m) => m.modulo_code === "whatsapp.agent")).toMatchObject({
      estado: "activo",
      origen: "complemento",
    });
  });

  it("solo se elimina un canal que no está activo y que es del restaurante de la URL", async () => {
    const [row] = await ctx.sql<{ id: string }[]>`
      SELECT id FROM public.canal_whatsapp WHERE restaurante_id = 102
    `;
    const id = row?.id;
    const active = await call("platformAdmin", "DELETE", `/restaurantes/102/canal/${id}`);
    expect(active.status).toBe(422);
    expect(active.body).toMatchObject({ reason: "channel_active" });

    expect((await call("platformAdmin", "DELETE", `/restaurantes/101/canal/${id}`)).status).toBe(
      404,
    );
    expect((await call("platformSupport", "DELETE", `/restaurantes/102/canal/${id}`)).status).toBe(
      403,
    );

    await call(
      "platformAdmin",
      "PUT",
      "/restaurantes/102/canal",
      channel({ estado: "desconectado" }),
    );
    const removed = await call("platformAdmin", "DELETE", `/restaurantes/102/canal/${id}`);
    expect(removed.status).toBe(200);
    expect((await call("platformSupport", "GET", "/restaurantes/102/canal")).body.canales).toEqual(
      [],
    );
  });

  it("tras eliminarlo, el número queda libre para otro restaurante", async () => {
    const moved = await call("platformAdmin", "PUT", "/restaurantes/101/canal", channel());
    expect(moved.status).toBe(201);
  });
});
