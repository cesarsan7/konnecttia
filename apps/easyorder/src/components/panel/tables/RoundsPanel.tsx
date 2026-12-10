"use client";

import { useCallback, useEffect, useState } from "react";
import { euros } from "@/lib/format";
import { describePanelError } from "@/lib/panel/api";
import { PRINT_DESTINATION_LABEL, type Round } from "@/lib/panel/rounds";
import { usePanel } from "../PanelProvider";
import { useAccess } from "../PanelShell";
import "./rounds-panel.css";

const hour = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit", timeZone }).format(
    new Date(iso),
  );

/**
 * Historial de rondas (comandas) de la cuenta de una mesa: qué se envió, a qué destino, a qué hora
 * y quién lo envió. Una línea enviada no se borra: se anula con motivo y sale un ticket de ANULACIÓN.
 */
export function RoundsPanel(props: {
  readonly tableId: number;
  /** Cambia al enviar una ronda: vuelve a cargar el historial. */
  readonly version: number;
  readonly canVoid: boolean;
  readonly onChanged: (message: string, tone?: "ok" | "error") => void;
}) {
  const { api } = usePanel();
  const { slug, access } = useAccess();
  const [rounds, setRounds] = useState<Round[] | null>(null);
  const [voiding, setVoiding] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await api.rounds(slug, props.tableId);
    if (result.ok) setRounds(result.data.comandas);
  }, [api, slug, props.tableId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` fuerza la recarga.
  useEffect(() => {
    void load();
  }, [load, props.version]);

  async function reprint(round: Round) {
    setBusy(true);
    const result = await api.reprintRound(slug, round.id);
    setBusy(false);
    props.onChanged(
      result.ok
        ? result.data.trabajos > 0
          ? `Ronda ${round.ronda}: copia en cola (COPIA ${result.data.copia}).`
          : "No hay impresora configurada para esa comanda."
        : describePanelError(result.status, result.body),
      result.ok && result.data.trabajos > 0 ? "ok" : "error",
    );
    void load();
  }

  async function confirmVoid(lineId: number) {
    if (!reason.trim()) return props.onChanged("Escribe el motivo de la anulación.", "error");
    setBusy(true);
    const result = await api.voidLine(slug, lineId, reason.trim());
    setBusy(false);
    setVoiding(null);
    setReason("");
    props.onChanged(
      result.ok
        ? "Línea anulada. Sale un ticket de ANULACIÓN en su destino."
        : describePanelError(result.status, result.body),
      result.ok ? "ok" : "error",
    );
    void load();
  }

  if (rounds === null || rounds.length === 0) return null;
  return (
    <section aria-label="Rondas de la mesa" className="k-rounds">
      <h3 className="k-subtitle">Rondas enviadas</h3>
      <ol className="k-rounds-list">
        {rounds.map((round) => (
          <li key={round.id} className="k-round">
            <header className="k-round-head">
              <strong>Ronda {round.ronda}</strong>
              <span className="k-small k-muted">
                {hour(round.hora, access.restaurante.zona_horaria)} · {round.enviado_por}
              </span>
              <button
                type="button"
                className="k-btn k-btn-secondary k-btn-sm"
                disabled={busy}
                onClick={() => void reprint(round)}
              >
                Reimprimir
              </button>
            </header>
            <ul className="k-round-lines">
              {round.lineas.map((line) => (
                <li key={line.id} className={line.estado === "anulada" ? "is-void" : ""}>
                  <span>
                    {line.cantidad}× {line.nombre}
                    {line.variante ? ` (${line.variante})` : ""}
                  </span>
                  <span className="k-chip">{PRINT_DESTINATION_LABEL[line.destino]}</span>
                  <span className="k-small">{euros(line.total)}</span>
                  {line.estado === "anulada" ? (
                    <span className="k-small k-muted">Anulada: {line.anulada_motivo}</span>
                  ) : props.canVoid ? (
                    voiding === line.id ? (
                      <span className="k-round-void">
                        <input
                          className="k-input"
                          placeholder="Motivo"
                          maxLength={200}
                          value={reason}
                          onChange={(event) => setReason(event.target.value)}
                        />
                        <button
                          type="button"
                          className="k-btn k-btn-go k-btn-sm"
                          disabled={busy}
                          onClick={() => void confirmVoid(line.id)}
                        >
                          Anular
                        </button>
                        <button
                          type="button"
                          className="k-btn k-btn-secondary k-btn-sm"
                          onClick={() => setVoiding(null)}
                        >
                          No
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="k-btn k-btn-secondary k-btn-sm"
                        onClick={() => {
                          setVoiding(line.id);
                          setReason("");
                        }}
                      >
                        Anular
                      </button>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
            {round.impresion.some((job) => job.estado !== "impreso") ? (
              <p className="k-small k-muted">
                Impresión:{" "}
                {round.impresion
                  .map((job) => `${PRINT_DESTINATION_LABEL[job.destino]} ${job.estado}`)
                  .join(" · ")}
              </p>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
