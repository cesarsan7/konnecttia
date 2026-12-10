"use client";

import "./tpv-pending.css";

import { useCallback, useEffect, useState } from "react";
import { euros } from "@/lib/format";
import { describePanelError } from "@/lib/panel/api";
import type { TpvPending as Pending } from "@/lib/panel/rounds";
import { usePanel } from "../PanelProvider";
import { useAccess } from "../PanelShell";

const CHANNEL_LABEL: Record<string, string> = {
  web: "Web",
  whatsapp: "WhatsApp",
  qr: "QR en mesa",
};

/**
 * Pedidos digitales que aún no se han pasado al TPV (solo en modo «Convive con mi TPV»).
 * Quien los teclea en el TPV los marca aquí, con la referencia del TPV si quiere.
 */
export function TpvPending({ refreshKey }: { readonly refreshKey: number }) {
  const { api } = usePanel();
  const { slug, access } = useAccess();
  const [items, setItems] = useState<Pending[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    const result = await api.tpvPending(slug);
    if (result.ok) setItems(result.data.pendientes);
  }, [api, slug]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `refreshKey` recarga con el tablero.
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function mark(item: Pending) {
    const reference = window.prompt("Referencia del TPV (opcional):", "") ?? null;
    if (reference === null) return;
    setBusyId(item.id);
    const result = await api.passToTpv(slug, item.id, reference.trim() || undefined);
    setBusyId(null);
    if (!result.ok) return setError(describePanelError(result.status, result.body));
    setError(null);
    void load();
  }

  if (!items || items.length === 0) return null;
  return (
    <section className="k-card k-settings" aria-label="Pendientes de pasar al TPV">
      <header className="k-settings-head">
        <h2 className="k-title">Pendientes de pasar al TPV ({items.length})</h2>
        <p className="k-muted k-small">
          Pedidos digitales de {access.restaurante.nombre} que aún no están en tu TPV.
        </p>
      </header>
      {error ? <p className="k-alert">{error}</p> : null}
      <ul className="k-tpv-list">
        {items.map((item) => (
          <li key={item.id}>
            <strong>{item.pedido_codigo ?? `#${item.id}`}</strong>
            <span className="k-small k-muted">
              {CHANNEL_LABEL[item.canal ?? ""] ?? item.canal} · {euros(item.total)}
            </span>
            <button
              type="button"
              className="k-btn k-btn-secondary k-btn-sm"
              disabled={busyId === item.id}
              onClick={() => void mark(item)}
            >
              Pasado al TPV
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
