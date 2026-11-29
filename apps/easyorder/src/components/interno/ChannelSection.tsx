"use client";

import { useCallback, useEffect, useState } from "react";
import { HelpNote } from "@/components/HelpNote";
import { INTERNO_HELP } from "@/lib/interno/help";
import {
  channelActivationPlan,
  normalizePhone,
  platformErrorMessage,
  validateChannelForm,
} from "@/lib/interno/logic";
import type { ChannelInfo, ChannelMode, ChannelRow, RestaurantDetail } from "@/lib/interno/types";
import "./channel-section.css";
import { usePlatform } from "./InternalShell";

const MODE_LABEL: Record<ChannelMode, string> = {
  coexistencia: "Coexistencia (con la app WhatsApp Business)",
  dedicado: "Dedicado (solo API)",
  sandbox: "Sandbox (pruebas)",
};

const STATE_LABEL: Record<ChannelRow["estado"], string> = {
  pendiente: "Pendiente",
  activo: "Activo",
  pausado: "Pausado",
  desconectado: "Desconectado",
};

type Props = {
  readonly detail: RestaurantDetail;
  readonly onChanged: () => Promise<void>;
};

/**
 * Interno → canal de WhatsApp del restaurante. Una sola acción («Activar WhatsApp») guarda el
 * número y deja listos los módulos y el agente, en lugar del INSERT manual en `canal_whatsapp`.
 */
export function ChannelSection({ detail, onChanged }: Props) {
  const { api, canWrite, toast } = usePlatform();
  const id = detail.restaurante.id;
  const [info, setInfo] = useState<ChannelInfo | null>(null);
  const [number, setNumber] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [mode, setMode] = useState<ChannelMode>("coexistencia");
  const [branch, setBranch] = useState("");
  const [agent, setAgent] = useState(true);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await api.restaurantChannel(id);
    if (result.ok) setInfo(result.data);
  }, [api, id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!info) return null;

  const errors = touched ? validateChannelForm(number, identifier) : {};
  const steps = agent ? channelActivationPlan(info) : [];
  const branches = detail.locales.filter((local) => local.activo);

  function edit(row: ChannelRow) {
    setNumber(row.numero_e164);
    setIdentifier(row.phone_number_id);
    setMode(row.modo_conexion);
    setBranch(row.sucursal_id === null ? "" : String(row.sucursal_id));
    setTouched(false);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);
    const problems = validateChannelForm(number, identifier);
    const phone = normalizePhone(number);
    if (problems.numero || problems.identificador || phone === null) return;
    setBusy(true);
    const result = await api.saveChannel(id, {
      phone_number_id: identifier.trim(),
      numero_e164: phone,
      modo_conexion: mode,
      sucursal_id: branch === "" ? null : Number(branch),
      estado: "activo",
      activar_agente: agent,
    });
    setBusy(false);
    if (!result.ok) {
      toast(platformErrorMessage(result.status, result.body), "error");
      return;
    }
    toast(result.data.creado ? "WhatsApp activado." : "Canal actualizado.", "ok");
    setNumber("");
    setIdentifier("");
    setBranch("");
    setTouched(false);
    await Promise.all([load(), onChanged()]);
  }

  async function disconnect(row: ChannelRow) {
    setBusy(true);
    const result = await api.saveChannel(id, {
      phone_number_id: row.phone_number_id,
      numero_e164: row.numero_e164,
      modo_conexion: row.modo_conexion,
      sucursal_id: row.sucursal_id,
      estado: "desconectado",
      activar_agente: false,
    });
    setBusy(false);
    if (!result.ok) {
      toast(platformErrorMessage(result.status, result.body), "error");
      return;
    }
    toast("Canal desconectado: el agente deja de responder por este número.", "ok");
    await load();
  }

  async function remove(row: ChannelRow) {
    setBusy(true);
    const result = await api.deleteChannel(id, row.id);
    setBusy(false);
    if (!result.ok) {
      toast(platformErrorMessage(result.status, result.body), "error");
      return;
    }
    toast("Canal eliminado.", "ok");
    await load();
  }

  const branchName = (branchId: number | null) =>
    branchId === null
      ? "Todo el restaurante"
      : (detail.locales.find((local) => local.id === branchId)?.nombre ?? `Local ${branchId}`);

  return (
    <section className="k-card k-ch" aria-labelledby="ch-title">
      <h2 id="ch-title" className="k-title">
        WhatsApp
      </h2>
      <p className="k-muted k-small">
        Número por el que el agente atiende a los clientes de este restaurante.{" "}
        {info.canales.length === 0
          ? "Todavía no tiene ninguno."
          : `Agente ${info.agente_activo ? "encendido" : "apagado"}.`}
      </p>
      <HelpNote items={INTERNO_HELP.whatsapp} />

      {info.canales.length > 0 ? (
        <ul className="k-ch-list">
          {info.canales.map((row) => (
            <li key={row.id} className="k-ch-row">
              <div>
                <strong>{row.numero_e164}</strong>
                <span className={`k-ch-state k-ch-state-${row.estado}`}>
                  {STATE_LABEL[row.estado]}
                </span>
                <p className="k-muted k-small">
                  {MODE_LABEL[row.modo_conexion]} · {branchName(row.sucursal_id)}
                </p>
              </div>
              {canWrite ? (
                <div className="k-ch-actions">
                  <button
                    type="button"
                    className="k-btn k-btn-secondary"
                    disabled={busy}
                    onClick={() => edit(row)}
                  >
                    Editar
                  </button>
                  {row.estado === "activo" ? (
                    <button
                      type="button"
                      className="k-btn k-btn-secondary"
                      disabled={busy}
                      onClick={() => void disconnect(row)}
                    >
                      Desconectar
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="k-btn k-btn-secondary"
                      disabled={busy}
                      onClick={() => void remove(row)}
                    >
                      Eliminar
                    </button>
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {canWrite ? (
        <form className="k-ch-form" onSubmit={(event) => void save(event)} noValidate>
          <label className="k-field">
            <span>Número de WhatsApp</span>
            <input
              type="tel"
              inputMode="tel"
              autoComplete="off"
              placeholder="+34 600 000 000"
              value={number}
              onChange={(event) => setNumber(event.target.value)}
            />
            {errors.numero ? (
              <span className="k-field-error" role="alert">
                {errors.numero}
              </span>
            ) : null}
          </label>
          <label className="k-field">
            <span>Identificador del número en Kapso</span>
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={64}
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
            />
            {errors.identificador ? (
              <span className="k-field-error" role="alert">
                {errors.identificador}
              </span>
            ) : null}
          </label>
          <label className="k-field">
            <span>Modo de conexión</span>
            <select value={mode} onChange={(event) => setMode(event.target.value as ChannelMode)}>
              {(Object.keys(MODE_LABEL) as ChannelMode[]).map((key) => (
                <option key={key} value={key}>
                  {MODE_LABEL[key]}
                </option>
              ))}
            </select>
          </label>
          {branches.length > 1 ? (
            <label className="k-field">
              <span>Local</span>
              <select value={branch} onChange={(event) => setBranch(event.target.value)}>
                <option value="">Todo el restaurante</option>
                {branches.map((local) => (
                  <option key={local.id} value={local.id}>
                    {local.nombre}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="k-ch-check">
            <input
              type="checkbox"
              checked={agent}
              onChange={(event) => setAgent(event.target.checked)}
            />
            <span>Encender también el agente de pedidos</span>
          </label>
          {steps.length > 0 ? (
            <p className="k-muted k-small" role="status">
              Al guardar se hará esto: {steps.join(", ")}.
            </p>
          ) : null}
          <div className="k-ch-submit">
            <button type="submit" className="k-btn k-btn-primary" disabled={busy}>
              {busy ? "Guardando…" : "Activar WhatsApp"}
            </button>
          </div>
        </form>
      ) : (
        <p className="k-muted k-small">Tu rol es de consulta: no puedes cambiar el canal.</p>
      )}
    </section>
  );
}
