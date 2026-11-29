import { PLATFORM_ROLE } from "@konnecttia/domain";
import type { Hono } from "hono";
import type { TransactionSql } from "postgres";
import { z } from "zod";
import type { AppDeps, AppEnv } from "../context";
import { UNIQUE_VIOLATION } from "../lib/db";
import { API_ERROR, fail } from "../lib/http";
import { requirePlatform } from "../middleware/platform";
import { audit } from "../repositories/access";
import { changeModule, MODULE_ORIGIN, MODULE_STATE } from "../repositories/platform";

type Tx = TransactionSql<{ bigint: number }>;

/** Proveedor único por ahora (ADR 0012). */
const PROVIDER = "kapso";
const CHANNEL_MODULE = "whatsapp.channel";
const AGENT_MODULE = "whatsapp.agent";
const AGENT_ACTIVE_KEY = "agente_activo";

const CHANNEL_MODE = ["coexistencia", "dedicado", "sandbox"] as const;
const CHANNEL_STATE = ["pendiente", "activo", "pausado", "desconectado"] as const;

const channelSchema = z.object({
  /** Identificador del número en Kapso (el que llega en el webhook). */
  phone_number_id: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,64}$/),
  /** Mismo patrón que la restricción de la tabla. */
  numero_e164: z
    .string()
    .trim()
    .regex(/^\+[1-9][0-9]{6,14}$/),
  modo_conexion: z.enum(CHANNEL_MODE),
  /** null = número general del restaurante. */
  sucursal_id: z.number().int().positive().nullable().default(null),
  estado: z.enum(CHANNEL_STATE).default("activo"),
  /** Con el canal activo: activa también los módulos del canal y del agente y `agente_activo`. */
  activar_agente: z.boolean().default(true),
});

type ChannelRow = {
  id: string;
  sucursal_id: string | null;
  proveedor: string;
  phone_number_id: string;
  numero_e164: string;
  modo_conexion: string;
  estado: string;
  updated_at: Date;
};

const presentChannel = (row: ChannelRow) => ({
  id: Number(row.id),
  sucursal_id: row.sucursal_id === null ? null : Number(row.sucursal_id),
  proveedor: row.proveedor,
  phone_number_id: row.phone_number_id,
  numero_e164: row.numero_e164,
  modo_conexion: row.modo_conexion,
  estado: row.estado,
  actualizado: row.updated_at,
});

/** Se lanza dentro de la transacción para deshacerla y devolver el motivo. */
class ChannelRejected extends Error {
  constructor(
    readonly status: 404 | 409 | 422,
    readonly reason: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(reason);
  }
}

async function activeModules(tx: Tx | AppDeps["sql"], restauranteId: number) {
  const rows = await tx<{ modulo_code: string; estado: string }[]>`
    SELECT modulo_code, estado FROM public.restaurante_modulo
    WHERE  restaurante_id = ${restauranteId} AND modulo_code IN (${CHANNEL_MODULE}, ${AGENT_MODULE})
  `;
  return new Map(rows.map((row) => [row.modulo_code, row.estado]));
}

/**
 * Interno → canal de WhatsApp de un restaurante (ADR 0012). Sustituye al INSERT manual en
 * `canal_whatsapp`: una sola acción guarda el número y, si se pide, activa los módulos del canal
 * y del agente y `agente_activo`. «soporte» lee y «admin» escribe; toda escritura se audita.
 */
export function registerPlatformChannelRoutes(app: Hono<AppEnv>, deps: AppDeps) {
  const { sql } = deps;
  const reader = requirePlatform(deps, PLATFORM_ROLE.Support);
  const writer = requirePlatform(deps, PLATFORM_ROLE.Admin);

  const restaurantId = async (raw: string | undefined) => {
    const id = Number(raw);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const [row] = await sql<{ id: number }[]>`SELECT id FROM public.restaurante WHERE id = ${id}`;
    return row?.id ?? null;
  };

  const loadChannels = (id: number) =>
    sql<ChannelRow[]>`
      SELECT id, sucursal_id, proveedor, phone_number_id, numero_e164, modo_conexion, estado,
             updated_at
      FROM   public.canal_whatsapp
      WHERE  restaurante_id = ${id}
      ORDER  BY id
    `;

  app.get("/restaurantes/:id/canal", reader, async (c) => {
    const id = await restaurantId(c.req.param("id"));
    if (id === null) return fail(c, 404, API_ERROR.RestaurantNotFound);
    const [channels, modules, config] = await Promise.all([
      loadChannels(id),
      activeModules(sql, id),
      sql<{ config_value: string }[]>`
        SELECT config_value FROM public.restaurante_config
        WHERE  restaurante_id = ${id} AND config_key = ${AGENT_ACTIVE_KEY}
      `,
    ]);
    return c.json({
      canales: channels.map(presentChannel),
      modulo_canal: modules.get(CHANNEL_MODULE) === MODULE_STATE.Active,
      modulo_agente: modules.get(AGENT_MODULE) === MODULE_STATE.Active,
      agente_activo: config[0]?.config_value === "true",
    });
  });

  app.put("/restaurantes/:id/canal", writer, async (c) => {
    const id = await restaurantId(c.req.param("id"));
    if (id === null) return fail(c, 404, API_ERROR.RestaurantNotFound);
    const parsed = channelSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(c, 400, API_ERROR.InvalidBody, {
        field: String(parsed.error.issues[0]?.path[0]),
      });
    }
    const input = parsed.data;

    try {
      const result = await sql.begin(async (tx) => {
        if (input.sucursal_id !== null) {
          const [branch] = await tx<{ id: string }[]>`
            SELECT id FROM public.sucursal
            WHERE  id = ${input.sucursal_id} AND restaurante_id = ${id}
          `;
          if (!branch) throw new ChannelRejected(422, "unknown_branch", { field: "sucursal_id" });
        }

        const [existing] = await tx<{ id: string; restaurante_id: number }[]>`
          SELECT id, restaurante_id FROM public.canal_whatsapp
          WHERE  proveedor = ${PROVIDER} AND phone_number_id = ${input.phone_number_id}
          FOR UPDATE
        `;
        if (existing && existing.restaurante_id !== id) {
          throw new ChannelRejected(409, "number_in_use", {
            restaurante_id: existing.restaurante_id,
          });
        }

        const [saved] = existing
          ? await tx<ChannelRow[]>`
              UPDATE public.canal_whatsapp
              SET    numero_e164 = ${input.numero_e164}, modo_conexion = ${input.modo_conexion},
                     sucursal_id = ${input.sucursal_id}, estado = ${input.estado}, updated_at = now()
              WHERE  id = ${existing.id}
              RETURNING id, sucursal_id, proveedor, phone_number_id, numero_e164, modo_conexion,
                        estado, updated_at
            `
          : await tx<ChannelRow[]>`
              INSERT INTO public.canal_whatsapp
                (restaurante_id, sucursal_id, proveedor, phone_number_id, numero_e164,
                 modo_conexion, estado)
              VALUES (${id}, ${input.sucursal_id}, ${PROVIDER}, ${input.phone_number_id},
                      ${input.numero_e164}, ${input.modo_conexion}, ${input.estado})
              RETURNING id, sucursal_id, proveedor, phone_number_id, numero_e164, modo_conexion,
                        estado, updated_at
            `;
        if (!saved) throw new Error("canal_whatsapp: la escritura no devolvió fila");

        const activated: string[] = [];
        let agentActive = false;
        if (input.activar_agente && input.estado === "activo") {
          const current = await activeModules(tx, id);
          for (const code of [CHANNEL_MODULE, AGENT_MODULE]) {
            const state = current.get(code);
            if (state === MODULE_STATE.Active) continue;
            // Si ya existe la fila (suspendido o cancelado) se conserva su origen.
            const outcome = await changeModule(
              tx,
              id,
              code,
              state
                ? { estado: MODULE_STATE.Active }
                : { estado: MODULE_STATE.Active, origen: MODULE_ORIGIN.Addon },
              deps.now(),
            );
            if (!outcome.ok) {
              throw new ChannelRejected(
                outcome.status === 404 ? 422 : outcome.status,
                outcome.reason,
                {
                  ...(outcome.modules ? { modulos: outcome.modules } : {}),
                  modulo: code,
                },
              );
            }
            activated.push(code);
          }
          await tx`
            INSERT INTO public.restaurante_config (restaurante_id, config_key, config_value)
            VALUES (${id}, ${AGENT_ACTIVE_KEY}, 'true')
            ON CONFLICT (config_key, restaurante_id)
            DO UPDATE SET config_value = 'true', updated_at = now()
          `;
          agentActive = true;
        }
        return { channel: saved, created: !existing, activated, agentActive };
      });

      await audit(sql, {
        restauranteId: id,
        actorTipo: "plataforma",
        actorId: c.get("platform").userId,
        accion: result.created ? "plataforma.canal.crear" : "plataforma.canal.actualizar",
        recursoTipo: "canal_whatsapp",
        recursoId: result.channel.id,
        resultado: "ok",
        // Sin el número de teléfono: la auditoría no lo necesita.
        detalle: {
          modo: result.channel.modo_conexion,
          estado: result.channel.estado,
          modulos_activados: result.activated,
          agente_activo: result.agentActive,
        },
        requestId: c.get("requestId"),
      });
      return c.json(
        {
          canal: presentChannel(result.channel),
          creado: result.created,
          modulos_activados: result.activated,
          agente_activo: result.agentActive,
        },
        result.created ? 201 : 200,
      );
    } catch (error) {
      if (error instanceof ChannelRejected) {
        return error.status === 409
          ? fail(c, 409, API_ERROR.Conflict, { reason: error.reason, ...error.extra })
          : error.status === 404
            ? fail(c, 404, API_ERROR.NotFound, { reason: error.reason })
            : fail(c, 422, API_ERROR.Unprocessable, { reason: error.reason, ...error.extra });
      }
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
        return fail(c, 409, API_ERROR.Conflict, { reason: "number_in_use" });
      }
      throw error;
    }
  });

  // Solo un canal que no está activo: así no se corta una línea en uso por un clic.
  app.delete("/restaurantes/:id/canal/:canalId", writer, async (c) => {
    const id = await restaurantId(c.req.param("id"));
    if (id === null) return fail(c, 404, API_ERROR.RestaurantNotFound);
    const canalId = Number(c.req.param("canalId"));
    if (!Number.isSafeInteger(canalId) || canalId <= 0) return fail(c, 404, API_ERROR.NotFound);
    const [channel] = await sql<{ estado: string }[]>`
      SELECT estado FROM public.canal_whatsapp WHERE id = ${canalId} AND restaurante_id = ${id}
    `;
    if (!channel) return fail(c, 404, API_ERROR.NotFound);
    if (channel.estado === "activo") {
      return fail(c, 422, API_ERROR.Unprocessable, { reason: "channel_active" });
    }
    await sql`DELETE FROM public.canal_whatsapp WHERE id = ${canalId} AND restaurante_id = ${id}`;
    await audit(sql, {
      restauranteId: id,
      actorTipo: "plataforma",
      actorId: c.get("platform").userId,
      accion: "plataforma.canal.eliminar",
      recursoTipo: "canal_whatsapp",
      recursoId: String(canalId),
      resultado: "ok",
      detalle: { estado: channel.estado },
      requestId: c.get("requestId"),
    });
    return c.json({ eliminado: true });
  });
}
