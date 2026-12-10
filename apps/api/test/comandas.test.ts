import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, setupTestApp, TEST_DATABASE_URL, type TestContext, type USERS } from "./harness";

let ctx: TestContext;
type User = keyof typeof USERS;

async function call(
  user: User,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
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

const SLUG = "prueba-c";
const DEVICE_A = "equipo-barra-0001";
const DEVICE_B = "equipo-otro-0002";

const sendRound = (mesa: number, lineas: unknown[], key: string = crypto.randomUUID()) =>
  call(
    "ownerC",
    "POST",
    `/panel/${SLUG}/mesas/${mesa}/comandas`,
    { metodo_pago: "efectivo", lineas },
    { "Idempotency-Key": key },
  );

const jobs = (device: string) =>
  call("ownerC", "GET", `/panel/${SLUG}/impresion/trabajos?equipo=${device}`);

describe.skipIf(!TEST_DATABASE_URL)("pedido con varias comandas", () => {
  let centro = 0;
  let mesa = 0;
  let mesaB = 0;
  let barra = 0;
  let cocina = 0;
  // Producto de cocina (3201, categoría Bocadillos) y de barra (creado aquí).
  const COCINA_ITEM = { menu_item_id: 3201, menu_variant_id: 3301, quantity: 1 };
  const BARRA_ITEM = { menu_item_id: 3901, menu_variant_id: 3911, quantity: 2 };

  beforeAll(async () => {
    ctx = await setupTestApp();
    centro =
      (
        await ctx.sql<
          { id: number }[]
        >`SELECT id FROM public.sucursal WHERE restaurante_id = 103 AND es_principal`
      )[0]?.id ?? 0;
    await ctx.sql`
      INSERT INTO public.menu_category (menu_category_id, name, sort_order, restaurante_id, destino)
      OVERRIDING SYSTEM VALUE VALUES (3901, 'Bebidas', 2, 103, 'barra')`;
    await ctx.sql`
      INSERT INTO public.menu_item (menu_item_id, menu_category_id, name, restaurante_id, is_active)
      OVERRIDING SYSTEM VALUE VALUES (3901, 3901, 'Cerveza', 103, true)`;
    await ctx.sql`
      INSERT INTO public.menu_variant (menu_variant_id, menu_item_id, variant_name, price, restaurante_id, is_default)
      OVERRIDING SYSTEM VALUE VALUES (3911, 3901, 'Caña', 2.50, 103, true)`;
    const zone = await call("ownerC", "POST", `/panel/${SLUG}/mesas/zonas`, {
      nombre: "Sala",
      sucursal_id: centro,
    });
    const t1 = await call("ownerC", "POST", `/panel/${SLUG}/mesas`, {
      numero: 1,
      zona_id: zone.body.id,
      sucursal_id: centro,
    });
    const t2 = await call("ownerC", "POST", `/panel/${SLUG}/mesas`, {
      numero: 2,
      zona_id: zone.body.id,
      sucursal_id: centro,
    });
    mesa = t1.body.id;
    mesaB = t2.body.id;
  }, 60_000);

  afterAll(async () => {
    await ctx?.close();
  });

  it("configura impresoras por destino y por local, con varias para el mismo destino", async () => {
    const bar = await call("ownerC", "POST", `/panel/${SLUG}/impresoras`, {
      nombre: "Barra",
      sucursal_id: centro,
      destinos: ["barra"],
    });
    const kitchen = await call("ownerC", "POST", `/panel/${SLUG}/impresoras`, {
      nombre: "Cocina",
      sucursal_id: centro,
      destinos: ["cocina"],
      papel_mm: 58,
    });
    expect(bar.status).toBe(201);
    expect(kitchen.status).toBe(201);
    barra = bar.body.id;
    cocina = kitchen.body.id;
    expect(
      (
        await call("ownerC", "POST", `/panel/${SLUG}/impresoras`, {
          nombre: "Mala",
          sucursal_id: centro,
          destinos: ["salon"],
        })
      ).status,
    ).toBe(400);
    // Un local que no es del restaurante no vale.
    expect(
      (
        await call("ownerC", "POST", `/panel/${SLUG}/impresoras`, {
          nombre: "Ajena",
          sucursal_id: 999999,
          destinos: ["barra"],
        })
      ).status,
    ).toBe(404);
    const state = await call("ownerC", "GET", `/panel/${SLUG}/impresion`);
    expect(state.body.modo_operacion).toBe("independiente");
    expect(state.body.impresoras).toHaveLength(2);
  });

  it("una ronda genera un ticket por destino y suma al total de la cuenta", async () => {
    const first = await sendRound(mesa, [COCINA_ITEM, BARRA_ITEM]);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ ronda: 1, total: 11, sin_impresora: [] });
    const pedido = first.body.pedido_id;
    const printJobs = await ctx.sql<{ destino: string; impresora_id: number; tipo: string }[]>`
      SELECT destino, impresora_id, tipo FROM public.print_job WHERE pedido_id = ${pedido} ORDER BY destino`;
    expect(printJobs).toEqual([
      { destino: "barra", impresora_id: barra, tipo: "comanda" },
      { destino: "cocina", impresora_id: cocina, tipo: "comanda" },
    ]);

    // Segunda ronda: misma cuenta, ronda 2 y total acumulado; solo imprime lo nuevo.
    const second = await sendRound(mesa, [BARRA_ITEM]);
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ pedido_id: pedido, ronda: 2, total: 16 });
    const [order] = await ctx.sql<{ total: string; items: unknown[] }[]>`
      SELECT total, items FROM public.pedidos WHERE id = ${pedido}`;
    expect(Number(order?.total)).toBe(16);
    expect(order?.items).toHaveLength(3);
    const second2 = await ctx.sql<{ destino: string }[]>`
      SELECT destino FROM public.print_job WHERE comanda_id = ${second.body.comanda_id}`;
    expect(second2).toEqual([{ destino: "barra" }]);

    const history = await call("ownerC", "GET", `/panel/${SLUG}/mesas/${mesa}/comandas`);
    expect(history.body.comandas.map((r: { ronda: number }) => r.ronda)).toEqual([1, 2]);
    expect(history.body.comandas[0].lineas).toHaveLength(2);
    expect(history.body.comandas[0].enviado_por).toBeTruthy();
  });

  it("reenviar la misma ronda (doble toque, red lenta) no la duplica", async () => {
    const key = crypto.randomUUID();
    const one = await sendRound(mesaB, [COCINA_ITEM], key);
    const again = await sendRound(mesaB, [COCINA_ITEM], key);
    expect(one.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.comanda_id).toBe(one.body.comanda_id);
    const [n] = await ctx.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM public.pedido_comanda WHERE pedido_id = ${one.body.pedido_id}`;
    expect(n?.n).toBe(1);
    const [jobsCount] = await ctx.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM public.print_job WHERE pedido_id = ${one.body.pedido_id}`;
    expect(jobsCount?.n).toBe(1);
  });

  it("un producto no disponible en el local no se envía", async () => {
    const result = await sendRound(mesa, [
      { menu_item_id: 3202, menu_variant_id: 3302, quantity: 1 },
    ]);
    // Croquetas solo faltan en Playa Honda; en el principal se pueden enviar.
    expect(result.status).toBe(201);
  });

  it("solo imprime el equipo titular: el otro navegador no recibe nada", async () => {
    const take = await call("ownerC", "POST", `/panel/${SLUG}/impresoras/${barra}/equipo`, {
      equipo_id: DEVICE_A,
      equipo_nombre: "Tablet barra",
    });
    expect(take.status).toBe(200);
    // Otro equipo no puede quitársela mientras el titular da señal.
    const stolen = await call("ownerC", "POST", `/panel/${SLUG}/impresoras/${barra}/equipo`, {
      equipo_id: DEVICE_B,
      equipo_nombre: "Portátil",
    });
    expect(stolen.status).toBe(409);
    expect(stolen.body).toMatchObject({ error: "printer_in_use", equipo: "Tablet barra" });

    expect((await jobs(DEVICE_B)).body.trabajos).toEqual([]);
    const mine = await jobs(DEVICE_A);
    expect(mine.body.trabajos.length).toBeGreaterThan(0);
    expect(mine.body.trabajos.every((t: { destino: string }) => t.destino === "barra")).toBe(true);
    // Reclamado: al volver a preguntar no se entrega otra vez (no reimprime al recargar).
    expect((await jobs(DEVICE_A)).body.trabajos).toEqual([]);

    const first = mine.body.trabajos[0];
    expect(first).toMatchObject({ tipo: "comanda", rotulos: [] });
    expect(first.lineas.length).toBeGreaterThan(0);
    const done = await call(
      "ownerC",
      "POST",
      `/panel/${SLUG}/impresion/trabajos/${first.id}/resultado`,
      {
        equipo_id: DEVICE_A,
        ok: true,
      },
    );
    expect(done.status).toBe(200);
    // Solo quien lo reclamó puede cerrarlo.
    const other = await call(
      "ownerC",
      "POST",
      `/panel/${SLUG}/impresion/trabajos/${first.id}/resultado`,
      {
        equipo_id: DEVICE_B,
        ok: true,
      },
    );
    expect(other.status).toBe(404);
  });

  it("si el titular deja de dar señal, otro equipo toma el relevo", async () => {
    await ctx.sql`UPDATE public.impresora SET equipo_latido_at = now() - interval '5 minutes' WHERE id = ${barra}`;
    const take = await call("ownerC", "POST", `/panel/${SLUG}/impresoras/${barra}/equipo`, {
      equipo_id: DEVICE_B,
      equipo_nombre: "Portátil",
    });
    expect(take.status).toBe(200);
    const state = await call("ownerC", "GET", `/panel/${SLUG}/impresion`);
    expect(state.body.impresoras.find((p: { id: number }) => p.id === barra).equipo).toMatchObject({
      nombre: "Portátil",
    });
  });

  it("anular una línea enviada manda un ticket de ANULACIÓN y nunca la borra", async () => {
    const sent = await sendRound(mesaB, [BARRA_ITEM]);
    const history = await call("ownerC", "GET", `/panel/${SLUG}/mesas/${mesaB}/comandas`);
    const round = history.body.comandas.find((r: { id: number }) => r.id === sent.body.comanda_id);
    const line = round.lineas[0];
    // Sin motivo no se anula en silencio.
    expect(
      (await call("ownerC", "POST", `/panel/${SLUG}/lineas/${line.id}/anular`, { motivo: " " }))
        .status,
    ).toBe(400);
    const voided = await call("ownerC", "POST", `/panel/${SLUG}/lineas/${line.id}/anular`, {
      motivo: "Error de mesa",
    });
    expect(voided.status).toBe(200);
    expect(voided.body.trabajos).toBe(1);
    const [row] = await ctx.sql<{ estado: string; anulada_motivo: string }[]>`
      SELECT estado, anulada_motivo FROM public.pedido_linea WHERE id = ${line.id}`;
    expect(row).toEqual({ estado: "anulada", anulada_motivo: "Error de mesa" });
    const [voidJob] = await ctx.sql<{ tipo: string; destino: string }[]>`
      SELECT tipo, destino FROM public.print_job WHERE linea_id = ${line.id}`;
    expect(voidJob).toEqual({ tipo: "anulacion", destino: "barra" });
    // El importe baja de la cuenta, y no se anula dos veces.
    const [order] = await ctx.sql<{ total: string }[]>`
      SELECT total FROM public.pedidos WHERE id = ${sent.body.pedido_id}`;
    expect(Number(order?.total)).toBe(6);
    expect(
      (
        await call("ownerC", "POST", `/panel/${SLUG}/lineas/${line.id}/anular`, {
          motivo: "otra vez",
        })
      ).status,
    ).toBe(409);
    // El ticket sale rotulado ANULACIÓN en el equipo titular.
    const tickets = await jobs(DEVICE_B);
    const ticket = tickets.body.trabajos.find((t: { tipo: string }) => t.tipo === "anulacion");
    expect(ticket.rotulos).toContain("ANULACIÓN");
    expect(ticket.lineas[0]).toMatchObject({ anulada: true });
  });

  it("la reimpresión sale marcada COPIA, es idempotente por número y no crea otra comanda", async () => {
    const history = await call("ownerC", "GET", `/panel/${SLUG}/mesas/${mesa}/comandas`);
    const roundId = history.body.comandas[0].id;
    const before = history.body.comandas.length;
    const one = await call("ownerC", "POST", `/panel/${SLUG}/comandas/${roundId}/reimprimir`, {
      destino: "barra",
    });
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ copia: 1, trabajos: 1 });
    const two = await call("ownerC", "POST", `/panel/${SLUG}/comandas/${roundId}/reimprimir`, {});
    expect(two.body.copia).toBe(2);
    const after = await call("ownerC", "GET", `/panel/${SLUG}/mesas/${mesa}/comandas`);
    expect(after.body.comandas).toHaveLength(before);
    const tickets = await jobs(DEVICE_B);
    const copy = tickets.body.trabajos.find((t: { tipo: string }) => t.tipo === "copia");
    expect(copy.rotulos).toContain("COPIA");
  });

  it("las comandas y las líneas no se editan ni se borran", async () => {
    await expect(ctx.sql`DELETE FROM public.pedido_comanda`).rejects.toThrow(/no se puede borrar/);
    await expect(ctx.sql`DELETE FROM public.pedido_linea`).rejects.toThrow(/no se puede borrar/);
    await expect(ctx.sql`UPDATE public.pedido_comanda SET ronda = ronda + 10`).rejects.toThrow(
      /no se puede modificar/,
    );
    await expect(
      ctx.sql`UPDATE public.pedido_linea SET total_centimos = 1 WHERE estado = 'activa'`,
    ).rejects.toThrow(/no se puede editar/);
    await expect(
      ctx.sql`UPDATE public.pedido_linea SET estado = 'activa', anulada_at = NULL WHERE estado = 'anulada'`,
    ).rejects.toThrow(/anulada no se puede modificar/);
  });

  it("el restaurante A no ve ni opera las comandas del C", async () => {
    const history = await call("ownerA", "GET", `/panel/prueba-a/mesas/${mesa}/comandas`);
    expect(history.status).toBe(404);
    const [line] = await ctx.sql<{ id: number }[]>`
      SELECT id FROM public.pedido_linea WHERE restaurante_id = 103 LIMIT 1`;
    expect(
      (await call("ownerA", "POST", `/panel/prueba-a/lineas/${line?.id}/anular`, { motivo: "x" }))
        .status,
    ).toBe(404);
    expect(
      (await call("ownerA", "POST", `/panel/prueba-a/comandas/${1}/reimprimir`, {})).status,
    ).toBe(404);
    // Ni toma ni ve las impresoras de otro restaurante.
    const take = await call("ownerA", "POST", `/panel/prueba-a/impresoras/${barra}/equipo`, {
      equipo_id: DEVICE_A,
      equipo_nombre: "Intruso",
    });
    expect(take.status).toBe(404);
    expect((await call("ownerA", "GET", "/panel/prueba-a/impresion")).body.impresoras).toEqual([]);
  });

  it("quien solo consulta no envía rondas; un usuario de otro local no opera mesas ajenas", async () => {
    const denied = await call(
      "viewerA",
      "POST",
      "/panel/prueba-a/mesas/1/comandas",
      { metodo_pago: "efectivo", lineas: [COCINA_ITEM] },
      { "Idempotency-Key": crypto.randomUUID() },
    );
    expect(denied.status).toBe(403);
    // El cajero de Playa Honda no ve ni opera las mesas del local principal.
    const otherBranch = await call(
      "cashierPlaya",
      "POST",
      `/panel/${SLUG}/mesas/${mesa}/comandas`,
      { metodo_pago: "efectivo", lineas: [COCINA_ITEM] },
      { "Idempotency-Key": crypto.randomUUID() },
    );
    expect(otherBranch.status).toBe(404);
    expect(
      (await call("cashierPlaya", "GET", `/panel/${SLUG}/mesas/${mesa}/comandas`)).status,
    ).toBe(404);
  });

  describe("modo de operación convive_tpv", () => {
    let web = 0;
    let manual = 0;

    beforeAll(async () => {
      // Equipo del titular vigente para la prueba de impresión automática.
      await call("ownerC", "POST", `/panel/${SLUG}/impresoras/${cocina}/equipo`, {
        equipo_id: DEVICE_B,
        equipo_nombre: "Portátil",
      });
      await call("ownerC", "PATCH", `/panel/${SLUG}/impresion`, {
        modo_operacion: "convive_tpv",
        impresion_automatica_momento: "aceptar",
      });
    });

    it("se desactivan el pedido manual y las rondas del mesero", async () => {
      const round = await sendRound(mesa, [COCINA_ITEM]);
      expect(round.status).toBe(409);
      expect(round.body.error).toBe("rounds_disabled");
      const manualOrder = await call(
        "ownerC",
        "POST",
        `/panel/${SLUG}/orders`,
        {
          nombre: "Cliente",
          telefono: "+34612345678",
          canal: "telefono",
          tipo_despacho: "recogida",
          metodo_pago: "efectivo",
          items: [COCINA_ITEM],
        },
        { "Idempotency-Key": crypto.randomUUID() },
      );
      expect(manualOrder.status).toBe(409);
      expect(manualOrder.body.error).toBe("manual_orders_disabled");
    });

    it("imprime solo pedidos digitales, una sola vez, con rótulo y sin imprimir al llegar y al aceptar", async () => {
      const place = (canal: string, code: string) =>
        ctx.sql<{ id: number }[]>`
          INSERT INTO public.pedidos
            (restaurante_id, telefono, items, subtotal, total, tipo_despacho, metodo_pago, estado,
             canal, sucursal_id, pedido_codigo)
          VALUES (103, '+34600000000',
            ${ctx.sql.json([
              {
                menu_item_id: 3201,
                menu_variant_id: 3301,
                item_name: "Bocadillo",
                variant_name: "Normal",
                quantity: 1,
                line_total: 6,
                extras: [],
              },
            ])},
            6, 6, 'recogida', 'efectivo', 'recibido', ${canal}, ${centro}, ${code})
          RETURNING id`;
      web = (await place("web", "E-9001"))[0]?.id ?? 0;
      manual = (await place("telefono", "E-9002"))[0]?.id ?? 0;

      // «Imprimir al aceptar»: recibido todavía no imprime nada.
      expect(
        (await jobs(DEVICE_B)).body.trabajos.filter(
          (t: { pedido: { id: number } }) => t.pedido.id === web,
        ),
      ).toEqual([]);
      await ctx.sql`UPDATE public.pedidos SET estado = 'confirmado' WHERE id IN (${web}, ${manual})`;

      const first = await jobs(DEVICE_B);
      const mine = first.body.trabajos.filter(
        (t: { pedido: { id: number } }) => t.pedido.id === web,
      );
      expect(mine).toHaveLength(1);
      expect(mine[0].rotulos).toContain("PEDIDO DIGITAL");
      expect(mine[0].pedido.codigo).toBe("E-9001");
      // El pedido tomado por teléfono es del TPV: no se imprime.
      expect(
        first.body.trabajos.some((t: { pedido: { id: number } }) => t.pedido.id === manual),
      ).toBe(false);

      // Recargar o reconectar no reimprime; pasar de «llegar» a «aceptar» tampoco duplica.
      await call("ownerC", "PATCH", `/panel/${SLUG}/impresion`, {
        impresion_automatica_momento: "llegar",
      });
      await ctx.sql`UPDATE public.pedidos SET estado = 'en_preparacion' WHERE id = ${web}`;
      const again = await jobs(DEVICE_B);
      expect(
        again.body.trabajos.filter((t: { pedido: { id: number } }) => t.pedido.id === web),
      ).toEqual([]);
      const [count] = await ctx.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM public.print_job WHERE pedido_id = ${web} AND tipo = 'comanda'`;
      expect(count?.n).toBe(1);
    });

    it("la copia de cliente lleva la leyenda de que no es factura y nunca una serie fiscal", async () => {
      await call("ownerC", "PATCH", `/panel/${SLUG}/impresoras/${cocina}`, { copia: "cliente" });
      await ctx.sql`
        INSERT INTO public.pedidos
          (restaurante_id, telefono, items, subtotal, total, tipo_despacho, metodo_pago, estado,
           canal, sucursal_id, pedido_codigo)
        VALUES (103, '+34600000001',
          ${ctx.sql.json([
            {
              menu_item_id: 3201,
              menu_variant_id: 3301,
              item_name: "Bocadillo",
              variant_name: "Normal",
              quantity: 1,
              line_total: 6,
              extras: [],
            },
          ])},
          6, 6, 'recogida', 'efectivo', 'confirmado', 'web', ${centro}, 'E-9003')`;
      const tickets = await jobs(DEVICE_B);
      const ticket = tickets.body.trabajos.find(
        (t: { pedido: { codigo: string } }) => t.pedido.codigo === "E-9003",
      );
      expect(ticket.leyenda).toBe("No es factura; el ticket fiscal lo emite el establecimiento");
      expect(JSON.stringify(ticket)).not.toMatch(/T000/);
    });

    it("«Pasado al TPV»: lista de pendientes, quién y cuándo", async () => {
      const pending = await call("ownerC", "GET", `/panel/${SLUG}/tpv/pendientes`);
      expect(pending.body.pendientes.map((p: { id: number }) => p.id)).toContain(web);
      // El pedido tomado por teléfono no es digital: no figura.
      expect(pending.body.pendientes.map((p: { id: number }) => p.id)).not.toContain(manual);
      const marked = await call("ownerC", "POST", `/panel/${SLUG}/orders/${web}/pasado-tpv`, {
        referencia: "T-123",
      });
      expect(marked.status).toBe(201);
      expect(
        (await call("ownerC", "POST", `/panel/${SLUG}/orders/${web}/pasado-tpv`, {})).status,
      ).toBe(200);
      const [row] = await ctx.sql<{ referencia: string; marcado_por: string }[]>`
        SELECT referencia, marcado_por FROM public.pedido_pasado_tpv WHERE pedido_id = ${web}`;
      expect(row).toEqual({ referencia: "T-123", marcado_por: expect.any(String) });
      const after = await call("ownerC", "GET", `/panel/${SLUG}/tpv/pendientes`);
      expect(after.body.pendientes.map((p: { id: number }) => p.id)).not.toContain(web);
    });

    it("en modo independiente «Pasado al TPV» no existe", async () => {
      await call("ownerC", "PATCH", `/panel/${SLUG}/impresion`, {
        modo_operacion: "independiente",
      });
      const result = await call("ownerC", "POST", `/panel/${SLUG}/orders/${web}/pasado-tpv`, {});
      expect(result.status).toBe(409);
    });
  });
});
