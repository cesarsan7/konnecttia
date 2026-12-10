import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, setupTestApp, TEST_DATABASE_URL, type TestContext, type USERS } from "./harness";

let ctx: TestContext;
type User = keyof typeof USERS;

async function call(user: User, method: string, path: string, body?: unknown) {
  const response = await ctx.app.request(path, {
    method,
    headers: {
      ...auth(user),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  // biome-ignore lint/suspicious/noExplicitAny: el cuerpo de la respuesta se inspecciona campo a campo.
  let parsed: Record<string, any> = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  return { status: response.status, body: parsed, headers: response.headers };
}

const SLUG = "prueba-c";
const LINE = (cents: number) => [
  {
    menu_item_id: 3201,
    menu_variant_id: 3301,
    item_name: "Bocadillo",
    variant_name: "Normal",
    quantity: 1,
    line_total: cents / 100,
    extras: [],
  },
];

describe.skipIf(!TEST_DATABASE_URL)("cierre de caja operativo", () => {
  let centro = 0;
  let seq = 100;
  /** Inserta un pedido ya con el estado dado (el trigger anota el cobro si cuenta). */
  const order = async (
    cents: number,
    over: { estado?: string; pago?: string; metodo?: string; canal?: string } = {},
  ) => {
    seq += 1;
    const [row] = await ctx.sql<{ id: number }[]>`
      INSERT INTO public.pedidos
        (restaurante_id, telefono, items, subtotal, total, tipo_despacho, metodo_pago, estado,
         estado_pago, canal, sucursal_id, pedido_codigo)
      VALUES (103, '+34600000000', ${ctx.sql.json(LINE(cents))}, ${cents / 100}, ${cents / 100},
              'recogida', ${over.metodo ?? "efectivo"}, ${over.estado ?? "recibido"},
              ${over.pago ?? "no_aplica"}, ${over.canal ?? "mostrador"}, ${centro}, ${`E-${seq}`})
      RETURNING id`;
    return row?.id ?? 0;
  };
  const ledger = (pedido: number) =>
    ctx.sql<{ tipo: string; importe_centimos: number; turno_id: number | null }[]>`
      SELECT tipo, importe_centimos, turno_id FROM public.pedido_cobro WHERE pedido_id = ${pedido} ORDER BY id`;

  beforeAll(async () => {
    ctx = await setupTestApp();
    centro =
      (
        await ctx.sql<
          { id: number }[]
        >`SELECT id FROM public.sucursal WHERE restaurante_id = 103 AND es_principal`
      )[0]?.id ?? 0;
  }, 60_000);

  afterAll(async () => {
    await ctx?.close();
  });

  it("anota el cobro cuando el pedido se paga o se entrega, y no antes", async () => {
    const cash = await order(1_000);
    expect(await ledger(cash)).toEqual([]);
    await ctx.sql`UPDATE public.pedidos SET estado = 'entregado' WHERE id = ${cash}`;
    expect(await ledger(cash)).toEqual([
      { tipo: "cobro", importe_centimos: 1_000, turno_id: null },
    ]);

    const transfer = await order(2_000, {
      metodo: "transferencia",
      pago: "pendiente",
      estado: "confirmado",
    });
    expect(await ledger(transfer)).toEqual([]);
    await ctx.sql`UPDATE public.pedidos SET estado_pago = 'pagado' WHERE id = ${transfer}`;
    expect(await ledger(transfer)).toHaveLength(1);
    // Una segunda actualización no duplica el cobro.
    await ctx.sql`UPDATE public.pedidos SET estado = 'preparando' WHERE id = ${transfer}`;
    expect(await ledger(transfer)).toHaveLength(1);
  });

  it("cancelar un pedido cobrado anota una devolución; bajar el total, la diferencia", async () => {
    const id = await order(3_000, { estado: "entregado" });
    await ctx.sql`UPDATE public.pedidos SET estado = 'cancelado' WHERE id = ${id}`;
    expect(await ledger(id)).toEqual([
      { tipo: "cobro", importe_centimos: 3_000, turno_id: null },
      { tipo: "devolucion", importe_centimos: 3_000, turno_id: null },
    ]);
    const lowered = await order(4_000, { estado: "entregado" });
    await ctx.sql`UPDATE public.pedidos SET total = 35 WHERE id = ${lowered}`;
    expect((await ledger(lowered)).map((row) => [row.tipo, row.importe_centimos])).toEqual([
      ["cobro", 4_000],
      ["devolucion", 500],
    ]);
  });

  it("un pedido cobrado antes de esta función (legado) no se anota al tocarlo", async () => {
    const id = await ctx.sql.begin(async (tx) => {
      await tx`SET LOCAL session_replication_role = replica`;
      const [row] = await tx<{ id: number }[]>`
        INSERT INTO public.pedidos
          (restaurante_id, telefono, items, subtotal, total, tipo_despacho, metodo_pago, estado,
           estado_pago, canal, sucursal_id)
        VALUES (103, '+34600000009', '[]'::jsonb, 9, 9, 'recogida', 'efectivo', 'entregado',
                'no_aplica', 'mostrador', ${centro})
        RETURNING id`;
      return row?.id ?? 0;
    });
    await ctx.sql`UPDATE public.pedidos SET notas = '["x"]'::jsonb, total = 9, estado = 'entregado' WHERE id = ${id}`;
    expect(await ledger(id)).toEqual([]);
  });

  describe("turno, movimientos y cierre", () => {
    let shift = 0;
    let firstClose = 0;
    let date = "";

    it("quien solo consulta no abre turno", async () => {
      const [own] = await ctx.sql<{ id: number }[]>`
        SELECT id FROM public.sucursal WHERE restaurante_id = 101 AND es_principal`;
      const denied = await call("viewerA", "POST", "/panel/prueba-a/caja/turnos", {
        sucursal_id: own?.id,
        fondo_centimos: 1_000,
      });
      expect(denied.status).toBe(403);
      // El cajero de Playa Honda puede abrir turno, pero solo en su local.
      const outside = await call("cashierPlaya", "POST", `/panel/${SLUG}/caja/turnos`, {
        sucursal_id: centro,
      });
      expect(outside.status).toBe(404);
    });

    it("abre turno con fondo y fianza; no se abren dos a la vez", async () => {
      const open = await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos`, {
        sucursal_id: centro,
        fondo_centimos: 10_000,
        fianza_centimos: 2_000,
      });
      expect(open.status).toBe(201);
      shift = open.body.id;
      const again = await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos`, {
        sucursal_id: centro,
        fondo_centimos: 0,
      });
      expect(again.status).toBe(409);
      expect(again.body.error).toBe("shift_open");
      // Un local que no es del restaurante no se acepta.
      expect(
        (await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos`, { sucursal_id: 999_999 }))
          .status,
      ).toBe(404);
    });

    it("anota entradas y salidas con motivo", async () => {
      const entrada = await call(
        "ownerC",
        "POST",
        `/panel/${SLUG}/caja/turnos/${shift}/movimientos`,
        {
          tipo: "entrada",
          importe_centimos: 500,
          motivo: "Cambio del banco",
        },
      );
      expect(entrada.status).toBe(201);
      const salida = await call(
        "ownerC",
        "POST",
        `/panel/${SLUG}/caja/turnos/${shift}/movimientos`,
        {
          tipo: "salida",
          importe_centimos: 300,
          motivo: "Hielo",
        },
      );
      expect(salida.status).toBe(201);
      for (const body of [
        { tipo: "salida", importe_centimos: 0, motivo: "Hielo" },
        { tipo: "salida", importe_centimos: 100, motivo: " " },
        { tipo: "otra", importe_centimos: 100, motivo: "Hielo" },
      ]) {
        expect(
          (await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos/${shift}/movimientos`, body))
            .status,
        ).toBe(400);
      }
    });

    it("los cobros con turno abierto van a ese turno", async () => {
      const cash = await order(1_200, { estado: "entregado" });
      const card = await order(2_300, { metodo: "tarjeta", pago: "pagado", estado: "confirmado" });
      const cancelled = await order(500, { estado: "entregado" });
      await ctx.sql`UPDATE public.pedidos SET estado = 'cancelado' WHERE id = ${cancelled}`;
      for (const id of [cash, card, cancelled]) {
        for (const row of await ledger(id)) expect(Number(row.turno_id)).toBe(shift);
      }
    });

    it("durante el turno el cajero no ve el efectivo esperado ni el descuadre", async () => {
      const state = await call("ownerC", "GET", `/panel/${SLUG}/caja`);
      expect(state.status).toBe(200);
      const local = state.body.locales.find((item: { id: number }) => item.id === centro);
      expect(local.turno.id).toBe(shift);
      expect(local.turno.resumen.efectivo).toBeUndefined();
      expect(JSON.stringify(local.turno.resumen)).not.toContain("descuadre");
      expect(local.turno.resumen.ventas.total_centimos).toBe(3_500);
      expect(state.body.impuesto).toEqual({ nombre: "IGIC", porcentaje: 7 });
      expect(state.body.leyenda).toBe("CIERRE OPERATIVO - SIN VALOR FISCAL");
    });

    it("el efectivo declarado debe ser un entero de céntimos no negativo", async () => {
      for (const value of [-1, 12.5, "100", null]) {
        const result = await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos/${shift}/cierre`, {
          efectivo_declarado_centimos: value,
        });
        expect(result.status).toBe(400);
        expect(result.body.error).toBe("declared_invalid");
      }
      // Sin permiso de cierre no se cierra.
      expect(
        (
          await call("cashierPlaya", "POST", `/panel/${SLUG}/caja/turnos/${shift}/cierre`, {
            efectivo_declarado_centimos: 1,
          })
        ).status,
      ).toBe(403);
    });

    it("cierra el turno: esperado, descuadre, impuesto, número correlativo y leyenda", async () => {
      // Esperado: 10.000 fondo + 2.000 fianza + 1.200 efectivo + 500 entrada − 300 salida = 13.400.
      const closed = await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos/${shift}/cierre`, {
        efectivo_declarado_centimos: 13_300,
      });
      expect(closed.status).toBe(201);
      firstClose = closed.body.id;
      date = closed.body.fecha;
      expect(closed.body).toMatchObject({
        tipo: "turno",
        numero: 1,
        etiqueta: "T-000001",
        efectivo_esperado_centimos: 13_400,
        efectivo_declarado_centimos: 13_300,
        descuadre_centimos: -100,
      });
      const summary = closed.body.resumen;
      expect(summary.leyenda).toBe("CIERRE OPERATIVO - SIN VALOR FISCAL");
      expect(summary.ventas.total_centimos).toBe(3_500);
      expect(summary.ventas.por_metodo).toEqual([
        { metodo: "tarjeta", centimos: 2_300, operaciones: 1 },
        { metodo: "efectivo", centimos: 1_200, operaciones: 2 },
      ]);
      // 35,00 con IGIC 7% incluido: base 32,71 y cuota 2,29.
      expect(summary.impuesto).toEqual({
        nombre: "IGIC",
        porcentaje: 7,
        base_centimos: 3_271,
        cuota_centimos: 229,
      });
      expect(summary.anulaciones.devoluciones).toBe(1);
      expect(summary.anulaciones.devoluciones_centimos).toBe(500);
      expect(summary.descuentos_centimos).toBe(0);
      expect(summary.movimientos).toMatchObject({ entradas_centimos: 500, salidas_centimos: 300 });
      expect(summary.ventas.por_tipo[0]).toMatchObject({ nombre: "recogida" });
      expect(summary.ventas.por_categoria[0]).toMatchObject({ nombre: "Bocadillos" });
    });

    it("un turno cerrado no admite más movimientos ni se cierra dos veces", async () => {
      expect(
        (
          await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos/${shift}/movimientos`, {
            tipo: "entrada",
            importe_centimos: 100,
            motivo: "Tarde",
          })
        ).body.error,
      ).toBe("shift_closed");
      const twice = await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos/${shift}/cierre`, {
        efectivo_declarado_centimos: 13_400,
      });
      expect(twice.status).toBe(409);
    });

    it("el cierre es inmutable: ni se edita ni se borra, ni sus cobros y movimientos", async () => {
      await expect(ctx.sql`UPDATE public.cierre_caja SET descuadre_centimos = 0`).rejects.toThrow(
        /no se puede modificar ni borrar/,
      );
      await expect(ctx.sql`DELETE FROM public.cierre_caja`).rejects.toThrow(
        /no se puede modificar/,
      );
      await expect(ctx.sql`UPDATE public.caja_turno SET fondo_centimos = 1`).rejects.toThrow(
        /cerrado no se puede modificar/,
      );
      await expect(ctx.sql`DELETE FROM public.caja_turno`).rejects.toThrow(/no se puede borrar/);
      await expect(ctx.sql`UPDATE public.pedido_cobro SET importe_centimos = 1`).rejects.toThrow(
        /no se puede modificar ni borrar/,
      );
      await expect(ctx.sql`DELETE FROM public.caja_movimiento`).rejects.toThrow(
        /no se puede modificar ni borrar/,
      );
    });

    it("el segundo cierre lleva el número siguiente y los cobros nuevos van al turno nuevo", async () => {
      const open = await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos`, {
        sucursal_id: centro,
        fondo_centimos: 5_000,
      });
      const second = open.body.id;
      const sale = await order(800, { estado: "entregado" });
      expect(Number((await ledger(sale))[0]?.turno_id)).toBe(second);
      const closed = await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos/${second}/cierre`, {
        efectivo_declarado_centimos: 5_800,
      });
      expect(closed.body).toMatchObject({ numero: 2, etiqueta: "T-000002", descuadre_centimos: 0 });
    });

    it("cierre del día: exige turnos cerrados, suma los turnos y los cobros sin turno, y no se repite", async () => {
      const open = await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos`, {
        sucursal_id: centro,
      });
      const blocked = await call("ownerC", "POST", `/panel/${SLUG}/caja/dia`, {
        sucursal_id: centro,
        fecha: date,
      });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error).toBe("open_shifts");
      await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos/${open.body.id}/cierre`, {
        efectivo_declarado_centimos: 0,
      });

      const day = await call("ownerC", "POST", `/panel/${SLUG}/caja/dia`, {
        sucursal_id: centro,
        fecha: date,
      });
      expect(day.status).toBe(201);
      expect(day.body).toMatchObject({ tipo: "dia", numero: 1, etiqueta: "D-000001" });
      // Turnos 1 y 2 (3.500 + 800) + cobros sin turno de antes (1.000 + 2.000 + 3.000 − 3.000 + 4.000 − 500).
      expect(day.body.resumen.sin_turno_centimos).toBe(6_500);
      expect(day.body.resumen.ventas.total_centimos).toBe(3_500 + 800 + 6_500);
      expect(day.body.resumen.efectivo.descuadre_centimos).toBe(-100);
      expect(day.body.resumen.turnos).toHaveLength(3);
      const repeated = await call("ownerC", "POST", `/panel/${SLUG}/caja/dia`, {
        sucursal_id: centro,
        fecha: date,
      });
      expect(repeated.body.error).toBe("day_already_closed");
    });

    it("lista los cierres, los exporta en CSV y respeta el restaurante", async () => {
      const list = await call("ownerC", "GET", `/panel/${SLUG}/caja/cierres`);
      expect(list.body.cierres.map((item: { etiqueta: string }) => item.etiqueta)).toEqual([
        "D-000001",
        "T-000003",
        "T-000002",
        "T-000001",
      ]);
      const csv = await ctx.app.request(`/panel/${SLUG}/caja/cierres/${firstClose}?formato=csv`, {
        headers: auth("ownerC"),
      });
      expect(csv.headers.get("content-type")).toContain("text/csv");
      const text = await csv.text();
      expect(text).toContain("CIERRE OPERATIVO - SIN VALOR FISCAL");
      expect(text).toContain("T-000001");
      expect(text).toContain("-1,00");
      // Otro restaurante no lo ve ni lo toca.
      expect(
        (await call("ownerA", "GET", `/panel/prueba-a/caja/cierres/${firstClose}`)).status,
      ).toBe(404);
      expect((await call("ownerA", "GET", `/panel/prueba-a/caja/cierres`)).body.cierres).toEqual(
        [],
      );
      expect(
        (
          await call("ownerA", "POST", `/panel/prueba-a/caja/turnos/${shift}/cierre`, {
            efectivo_declarado_centimos: 0,
          })
        ).status,
      ).toBe(404);
    });
  });

  it("el impuesto se configura por restaurante y solo con permiso de ajustes", async () => {
    const denied = await call("cashierPlaya", "PUT", `/panel/${SLUG}/caja/impuesto`, {
      nombre: "IVA",
      porcentaje: 10,
    });
    expect(denied.status).toBe(403);
    const saved = await call("ownerC", "PUT", `/panel/${SLUG}/caja/impuesto`, {
      nombre: "IVA",
      porcentaje: 10,
    });
    expect(saved.status).toBe(200);
    expect((await call("ownerC", "GET", `/panel/${SLUG}/caja`)).body.impuesto).toEqual({
      nombre: "IVA",
      porcentaje: 10,
    });
    expect(
      (
        await call("ownerC", "PUT", `/panel/${SLUG}/caja/impuesto`, {
          nombre: "X",
          porcentaje: 101,
        })
      ).status,
    ).toBe(400);
  });

  describe("modo convive_tpv: cierre de pedidos digitales", () => {
    let web = 0;
    let from = "";
    let to = "";

    beforeAll(async () => {
      web = await order(1_500, {
        canal: "web",
        metodo: "tarjeta",
        pago: "pagado",
        estado: "confirmado",
      });
      await order(900, { canal: "whatsapp", estado: "confirmado" });
      await order(700, { canal: "mostrador", estado: "confirmado" });
      from = new Date(Date.now() - 3_600_000).toISOString();
      to = new Date(Date.now() + 3_600_000).toISOString();
      await call("ownerC", "PATCH", `/panel/${SLUG}/impresion`, { modo_operacion: "convive_tpv" });
    });

    it("no hay caja completa: ni turnos ni cierre del día", async () => {
      expect((await call("ownerC", "GET", `/panel/${SLUG}/caja`)).body.caja_completa).toBe(false);
      const open = await call("ownerC", "POST", `/panel/${SLUG}/caja/turnos`, {
        sucursal_id: centro,
      });
      expect(open.status).toBe(409);
      expect(open.body.error).toBe("cash_disabled");
      expect(
        (
          await call("ownerC", "POST", `/panel/${SLUG}/caja/dia`, {
            sucursal_id: centro,
            fecha: "2026-12-01",
          })
        ).status,
      ).toBe(409);
    });

    it("concilia solo los pedidos digitales y muestra los que no están en el TPV", async () => {
      const url = `/panel/${SLUG}/caja/digital?local=${centro}&desde=${encodeURIComponent(from)}&hasta=${encodeURIComponent(to)}`;
      const summary = await call("ownerC", "GET", url);
      expect(summary.status).toBe(200);
      expect(summary.body.titulo).toBe("Cierre de pedidos digitales");
      expect(summary.body.pedidos.map((item: { canal: string }) => item.canal).sort()).toEqual([
        "web",
        "whatsapp",
      ]);
      expect(summary.body.total_centimos).toBe(2_400);
      expect(summary.body.pendientes_tpv).toBe(2);
      expect(summary.body.por_metodo).toEqual([
        { metodo: "tarjeta", centimos: 1_500, operaciones: 1 },
        { metodo: "efectivo", centimos: 900, operaciones: 1 },
      ]);
      await call("ownerC", "POST", `/panel/${SLUG}/orders/${web}/pasado-tpv`, {
        referencia: "T-77",
      });
      const after = await call("ownerC", "GET", url);
      expect(after.body).toMatchObject({ pasados: 1, pendientes_tpv: 1, pendientes_centimos: 900 });
      const csv = await ctx.app.request(`${url}&formato=csv`, { headers: auth("ownerC") });
      const text = await csv.text();
      expect(text).toContain("Cierre de pedidos digitales");
      expect(text).toContain("T-77");
    });

    it("el cierre digital se numera y es inmutable; en modo independiente no aplica", async () => {
      const closed = await call("ownerC", "POST", `/panel/${SLUG}/caja/digital`, {
        sucursal_id: centro,
        desde: from,
        hasta: to,
      });
      expect(closed.status).toBe(201);
      expect(closed.body).toMatchObject({ tipo: "digital", numero: 1, etiqueta: "P-000001" });
      expect(closed.body.efectivo_declarado_centimos).toBeNull();
      await expect(
        ctx.sql`UPDATE public.cierre_caja SET fecha = now()::date WHERE tipo = 'digital'`,
      ).rejects.toThrow();
      await call("ownerC", "PATCH", `/panel/${SLUG}/impresion`, {
        modo_operacion: "independiente",
      });
      const notApplicable = await call("ownerC", "POST", `/panel/${SLUG}/caja/digital`, {
        sucursal_id: centro,
        desde: from,
        hasta: to,
      });
      expect(notApplicable.status).toBe(409);
    });
  });
});
