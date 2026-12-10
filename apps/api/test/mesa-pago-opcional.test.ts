import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
  return {
    status: response.status,
    // biome-ignore lint/suspicious/noExplicitAny: respuestas JSON de la API en las pruebas
    body: (await response.json().catch(() => ({}))) as Record<string, any>,
  };
}

const SLUG = "prueba-c";
const key = () => ({ "Idempotency-Key": crypto.randomUUID() });
const ITEM = { menu_item_id: 3201, menu_variant_id: 3301, quantity: 1 };

describe.skipIf(!TEST_DATABASE_URL)("mesa: cobro al final y mesa con el TPV", () => {
  let centro = 0;
  let zone = 0;
  let seq = 10;
  const newTable = async () => {
    seq += 1;
    const table = await call("ownerC", "POST", `/panel/${SLUG}/mesas`, {
      numero: seq,
      zona_id: zone,
      sucursal_id: centro,
    });
    return table.body.id as number;
  };
  const orderOf = (mesa: number, extra: Record<string, unknown> = {}) =>
    call(
      "ownerC",
      "POST",
      `/panel/${SLUG}/orders`,
      { canal: "mostrador", tipo_despacho: "mesa", mesa_id: mesa, items: [ITEM], ...extra },
      key(),
    );
  const row = async (id: number) =>
    (
      await ctx.sql<{ metodo_pago: string | null; estado_pago: string; estado: string }[]>`
        SELECT metodo_pago, estado_pago, estado FROM public.pedidos WHERE id = ${id}`
    )[0];
  const setMode = (body: Record<string, unknown>) =>
    call("ownerC", "PATCH", `/panel/${SLUG}/impresion`, body);

  beforeAll(async () => {
    ctx = await setupTestApp();
    centro =
      (
        await ctx.sql<
          { id: number }[]
        >`SELECT id FROM public.sucursal WHERE restaurante_id = 103 AND es_principal`
      )[0]?.id ?? 0;
    const created = await call("ownerC", "POST", `/panel/${SLUG}/mesas/zonas`, {
      nombre: "Sala",
      sucursal_id: centro,
    });
    zone = created.body.id;
    // Una impresora de navegador para cocina, para comprobar que las rondas generan trabajos.
    await call("ownerC", "POST", `/panel/${SLUG}/impresoras`, {
      nombre: "Cocina",
      sucursal_id: centro,
      destinos: ["cocina", "barra"],
    });
  }, 60_000);

  afterAll(async () => {
    await ctx?.close();
  });

  describe("modo independiente: el método de pago se elige al cobrar", () => {
    it("un pedido de mesa sin método queda por cobrar y no se puede entregar", async () => {
      const created = await orderOf(await newTable());
      expect(created.status).toBe(201);
      const id = created.body.order?.id ?? created.body.id;
      expect(await row(id)).toMatchObject({ metodo_pago: null, estado_pago: "pendiente" });
      // Mientras no se cobre, no puede pasar a entregado.
      for (const estado of ["confirmado", "preparando", "listo"]) {
        await call("ownerC", "PATCH", `/panel/${SLUG}/orders/${id}/status`, { estado });
      }
      const blocked = await call("ownerC", "PATCH", `/panel/${SLUG}/orders/${id}/status`, {
        estado: "entregado",
      });
      expect(blocked.status).toBeGreaterThanOrEqual(400);
      expect((await row(id))?.estado).not.toBe("entregado");
    });

    it("al cobrar se elige el método; sin él no se puede cobrar", async () => {
      const created = await orderOf(await newTable());
      const id = created.body.order?.id ?? created.body.id;
      const without = await call("ownerC", "PATCH", `/panel/${SLUG}/orders/${id}/pago`, {
        estado_pago: "pagado",
      });
      expect(without.status).toBe(400);
      const invalid = await call("ownerC", "PATCH", `/panel/${SLUG}/orders/${id}/pago`, {
        estado_pago: "pagado",
        metodo_pago: "criptomoneda",
      });
      expect(invalid.status).toBe(400);
      const paid = await call("ownerC", "PATCH", `/panel/${SLUG}/orders/${id}/pago`, {
        estado_pago: "pagado",
        metodo_pago: "tarjeta",
      });
      expect(paid.status).toBe(200);
      expect(await row(id)).toMatchObject({ metodo_pago: "tarjeta", estado_pago: "pagado" });
      // El cobro entra en la caja con su método.
      const ledger = await ctx.sql<{ metodo: string; tipo: string }[]>`
        SELECT metodo, tipo FROM public.pedido_cobro WHERE pedido_id = ${id}`;
      expect(ledger).toEqual([{ metodo: "tarjeta", tipo: "cobro" }]);
      // Un método ya guardado no se pisa.
      const again = await call("ownerC", "PATCH", `/panel/${SLUG}/orders/${id}/pago`, {
        estado_pago: "pagado",
        metodo_pago: "efectivo",
      });
      expect(again.status).toBeGreaterThanOrEqual(400);
      expect((await row(id))?.metodo_pago).toBe("tarjeta");
    });

    it("con método elegido al pedir, todo sigue como antes", async () => {
      const created = await orderOf(await newTable(), { metodo_pago: "efectivo" });
      expect(created.status).toBe(201);
      const id = created.body.order?.id ?? created.body.id;
      expect(await row(id)).toMatchObject({ metodo_pago: "efectivo", estado_pago: "no_aplica" });
    });

    it("las rondas también se envían sin método de pago", async () => {
      const mesa = await newTable();
      const round = await call(
        "ownerC",
        "POST",
        `/panel/${SLUG}/mesas/${mesa}/comandas`,
        { lineas: [ITEM] },
        key(),
      );
      expect(round.status).toBe(201);
      const [pedido] = await ctx.sql<{ metodo_pago: string | null; estado_pago: string }[]>`
        SELECT metodo_pago, estado_pago FROM public.pedidos WHERE id = ${round.body.pedido_id}`;
      expect(pedido).toEqual({ metodo_pago: null, estado_pago: "pendiente" });
    });

    it("pedidos de teléfono o mostrador siguen exigiendo método de pago", async () => {
      const result = await call(
        "ownerC",
        "POST",
        `/panel/${SLUG}/orders`,
        {
          canal: "mostrador",
          nombre: "Ana",
          nombre_pedido: "Ana",
          telefono: "+34600111222",
          tipo_despacho: "retiro",
          items: [ITEM],
        },
        key(),
      );
      expect(result.status).toBe(400);
    });
  });

  describe("modo convive_tpv", () => {
    beforeAll(async () => {
      expect((await setMode({ modo_operacion: "convive_tpv" })).status).toBe(200);
    });

    it("sin activar la opción, la mesa se toma en el TPV (como antes)", async () => {
      const mesa = await newTable();
      expect((await orderOf(mesa)).status).toBe(409);
      const round = await call(
        "ownerC",
        "POST",
        `/panel/${SLUG}/mesas/${mesa}/comandas`,
        { lineas: [ITEM] },
        key(),
      );
      expect(round.status).toBe(409);
      const state = await call("ownerC", "GET", `/panel/${SLUG}/impresion`);
      expect(state.body.mesa_en_convive_tpv).toBe(false);
    });

    it("con la opción activada: mesa y rondas con EasyOrder, la cuenta la cobra el TPV", async () => {
      expect((await setMode({ mesa_en_convive_tpv: true })).status).toBe(200);
      const state = await call("ownerC", "GET", `/panel/${SLUG}/impresion`);
      expect(state.body.mesa_en_convive_tpv).toBe(true);

      const mesa = await newTable();
      const round = await call(
        "ownerC",
        "POST",
        `/panel/${SLUG}/mesas/${mesa}/comandas`,
        { lineas: [ITEM] },
        key(),
      );
      expect(round.status).toBe(201);
      const pedidoId = round.body.pedido_id as number;
      // No queda «por cobrar» en EasyOrder: el cobro es del TPV.
      expect(await row(pedidoId)).toMatchObject({ metodo_pago: null, estado_pago: "no_aplica" });
      // Se imprime en cocina.
      const jobs = await ctx.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM public.print_job WHERE pedido_id = ${pedidoId}`;
      expect(jobs[0]?.n).toBeGreaterThan(0);

      // Hay que pasarlo al TPV: sale en pendientes y en el cierre de pedidos digitales.
      const pending = await call("ownerC", "GET", `/panel/${SLUG}/tpv/pendientes`);
      expect(pending.body.pendientes.map((item: { id: number }) => item.id)).toContain(pedidoId);
      const from = new Date(Date.now() - 3_600_000).toISOString();
      const to = new Date(Date.now() + 3_600_000).toISOString();
      const digital = await call(
        "ownerC",
        "GET",
        `/panel/${SLUG}/caja/digital?local=${centro}&desde=${encodeURIComponent(from)}&hasta=${encodeURIComponent(to)}`,
      );
      expect(digital.body.pedidos.map((item: { id: number }) => item.id)).toContain(pedidoId);
      const passed = await call("ownerC", "POST", `/panel/${SLUG}/orders/${pedidoId}/pasado-tpv`, {
        referencia: "T-9",
      });
      expect(passed.status).toBeLessThan(300);
      const after = await call("ownerC", "GET", `/panel/${SLUG}/tpv/pendientes`);
      expect(after.body.pendientes.map((item: { id: number }) => item.id)).not.toContain(pedidoId);
    });

    it("el pedido de teléfono o mostrador sigue desactivado", async () => {
      const result = await call(
        "ownerC",
        "POST",
        `/panel/${SLUG}/orders`,
        {
          canal: "telefono",
          nombre: "Ana",
          nombre_pedido: "Ana",
          telefono: "+34600111222",
          tipo_despacho: "retiro",
          metodo_pago: "efectivo",
          items: [ITEM],
        },
        key(),
      );
      expect(result.status).toBe(409);
      expect(result.body.error).toBe("manual_orders_disabled");
    });

    it("solo propietarios y encargados cambian la opción; apagarla vuelve a bloquear la mesa", async () => {
      expect(
        (
          await call("cashierPlaya", "PATCH", `/panel/${SLUG}/impresion`, {
            mesa_en_convive_tpv: false,
          })
        ).status,
      ).toBeGreaterThanOrEqual(403);
      expect((await setMode({ mesa_en_convive_tpv: false })).status).toBe(200);
      expect((await orderOf(await newTable())).status).toBe(409);
    });
  });
});
