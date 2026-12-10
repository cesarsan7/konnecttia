"use client";

import "./cash.css";

import { useCallback, useEffect, useState } from "react";
import { HelpNote } from "@/components/HelpNote";
import { eurosFromCents } from "@/lib/format";
import { MODULE_HELP } from "@/lib/module-help";
import { describePanelError } from "@/lib/panel/api";
import {
  type CashBranch,
  type CashClose,
  type CashState,
  type CloseListItem,
  type DigitalSummary,
  describeCashError,
  isDigital,
  METHOD_LABEL,
  parseCents,
} from "@/lib/panel/cash";
import { cashCloseHtml } from "@/lib/panel/cash-ticket";
import { printHtml, readPrintSettings } from "@/lib/panel/comanda";
import { usePanel } from "../PanelProvider";
import { PERMISSION, useAccess } from "../PanelShell";

const money = (cents: number | null | undefined) => eurosFromCents((cents ?? 0) as never);

function today(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** Caja operativa: turnos, movimientos y cierres numerados. Sin valor fiscal. */
export function CashView() {
  const { api } = usePanel();
  const { slug, access, can } = useAccess();
  const [state, setState] = useState<CashState | null>(null);
  const [closes, setCloses] = useState<CloseListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [detail, setDetail] = useState<CashClose | null>(null);
  const timeZone = access.restaurante.zona_horaria;
  const canOperate = can(PERMISSION.CashOperate);
  const canClose = can(PERMISSION.CashClose);

  const load = useCallback(async () => {
    const [current, list] = await Promise.all([api.cash(slug), api.closes(slug)]);
    if (!current.ok) return setError(describePanelError(current.status, current.body));
    setState(current.data);
    if (list.ok) setCloses(list.data.cierres);
  }, [api, slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act<T>(
    run: () => Promise<
      { ok: true; data: T } | { ok: false; status: number; body: { error?: string } | null }
    >,
    done: string,
  ): Promise<T | null> {
    setError(null);
    setNotice(null);
    const result = await run();
    if (!result.ok) {
      setError(describeCashError(result.status, result.body?.error));
      return null;
    }
    setNotice(done);
    await load();
    return result.data;
  }

  async function open(id: number) {
    const result = await api.close(slug, id);
    if (result.ok) setDetail(result.data);
  }

  function print(close: CashClose) {
    const branch = state?.locales.find((item) => item.id === close.sucursal_id);
    printHtml(
      cashCloseHtml(close, {
        restaurante: access.restaurante.nombre,
        local: branch?.nombre ?? "",
        timeZone,
        paper: readPrintSettings().paper,
      }),
    );
  }

  async function csv(close: CashClose | CloseListItem) {
    const blob = await api.cashCsv(slug, `/cierres/${close.id}?formato=csv`);
    if (!blob) return setError("No se pudo exportar. Inténtalo de nuevo.");
    download(blob, `${close.etiqueta}.csv`);
  }

  return (
    <>
      <header className="k-page-head">
        <div>
          <p className="k-eyebrow">{access.restaurante.nombre}</p>
          <h1 className="k-heading">Caja</h1>
        </div>
      </header>
      <div className="k-page k-cash-grid">
        {error ? <p className="k-card k-alert">{error}</p> : null}
        {notice ? <p className="k-card k-notice">{notice}</p> : null}
        {!state ? (
          <div className="k-skeleton k-skeleton-tall" aria-busy="true" />
        ) : (
          <>
            <p className="k-cash-legend">{state.leyenda}</p>
            {state.caja_completa ? (
              state.locales.map((branch) => (
                <ShiftCard
                  key={branch.id}
                  branch={branch}
                  canOperate={canOperate}
                  canClose={canClose}
                  timeZone={timeZone}
                  onOpen={(fondo, fianza) =>
                    act(
                      () =>
                        api.openShift(slug, {
                          sucursal_id: branch.id,
                          fondo_centimos: fondo,
                          fianza_centimos: fianza,
                        }),
                      "Turno abierto.",
                    )
                  }
                  onMovement={(tipo, importe, motivo) =>
                    branch.turno
                      ? act(
                          () =>
                            api.cashMovement(slug, branch.turno?.id ?? 0, {
                              tipo,
                              importe_centimos: importe,
                              motivo,
                            }),
                          "Movimiento anotado.",
                        )
                      : Promise.resolve(null)
                  }
                  onClose={async (declared) => {
                    const made = await act(
                      () => api.closeShift(slug, branch.turno?.id ?? 0, declared),
                      "Turno cerrado.",
                    );
                    if (made) setDetail(made);
                  }}
                  onDay={async (date) => {
                    const made = await act(
                      () => api.closeDay(slug, branch.id, date),
                      "Día cerrado.",
                    );
                    if (made) setDetail(made);
                  }}
                />
              ))
            ) : (
              <DigitalCard
                state={state}
                canClose={canClose}
                timeZone={timeZone}
                onClosed={(made) => {
                  setNotice("Cierre de pedidos digitales creado.");
                  setDetail(made);
                  void load();
                }}
                onError={setError}
                onCsv={async (branchId, from, to) => {
                  const query = new URLSearchParams({
                    local: String(branchId),
                    desde: from,
                    hasta: to,
                    formato: "csv",
                  });
                  const blob = await api.cashCsv(slug, `/digital?${query}`);
                  if (!blob) return setError("No se pudo exportar. Inténtalo de nuevo.");
                  download(blob, "pedidos-digitales.csv");
                }}
              />
            )}
            {state.caja_completa && canClose ? <TaxCard state={state} onSaved={load} /> : null}
            <HelpNote items={MODULE_HELP.caja} summary="¿Cómo funciona la caja?" />
          </>
        )}

        {detail ? (
          <CloseDetail
            close={detail}
            onPrint={() => print(detail)}
            onCsv={() => csv(detail)}
            onDismiss={() => setDetail(null)}
          />
        ) : null}

        <section className="k-card k-settings" aria-label="Cierres">
          <h2 className="k-title">Cierres</h2>
          {closes.length === 0 ? (
            <p className="k-muted">Todavía no hay cierres.</p>
          ) : (
            <table className="k-cash-table">
              <thead>
                <tr>
                  <th>Número</th>
                  <th>Fecha</th>
                  <th className="num">Ventas</th>
                  <th className="num">Descuadre</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {closes.map((item) => (
                  <tr key={item.id}>
                    <td>{item.etiqueta}</td>
                    <td>{item.fecha}</td>
                    <td className="num">{money(item.total_centimos)}</td>
                    <td className="num">
                      {item.descuadre_centimos === null ? (
                        "—"
                      ) : (
                        <Diff cents={item.descuadre_centimos} />
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="k-btn k-btn-secondary k-btn-sm"
                        onClick={() => open(item.id)}
                      >
                        Ver
                      </button>{" "}
                      <button
                        type="button"
                        className="k-btn k-btn-secondary k-btn-sm"
                        onClick={() => csv(item)}
                      >
                        CSV
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}

function Diff({ cents }: { readonly cents: number }) {
  return <span className={cents === 0 ? "k-cash-diff-ok" : "k-cash-diff-bad"}>{money(cents)}</span>;
}

function ShiftCard(props: {
  readonly branch: CashBranch;
  readonly canOperate: boolean;
  readonly canClose: boolean;
  readonly timeZone: string;
  readonly onOpen: (fondo: number, fianza: number) => Promise<unknown>;
  readonly onMovement: (
    tipo: "entrada" | "salida",
    importe: number,
    motivo: string,
  ) => Promise<unknown>;
  readonly onClose: (declared: number) => Promise<void>;
  readonly onDay: (date: string) => Promise<void>;
}) {
  const { branch } = props;
  const shift = branch.turno;
  const [fondo, setFondo] = useState("0");
  const [fianza, setFianza] = useState("0");
  const [kind, setKind] = useState<"entrada" | "salida">("salida");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [declared, setDeclared] = useState("");
  const [local, setLocal] = useState<string | null>(null);
  const [date, setDate] = useState(today(props.timeZone));

  async function submitMovement() {
    const cents = parseCents(amount);
    if (!cents || !reason.trim()) return setLocal("Escribe un importe mayor que 0 y el motivo.");
    setLocal(null);
    await props.onMovement(kind, cents, reason.trim());
    setAmount("");
    setReason("");
  }

  async function submitClose() {
    const cents = parseCents(declared);
    if (cents === null) return setLocal("Escribe el efectivo contado, por ejemplo 125,50.");
    if (!window.confirm("¿Cerrar el turno? El cierre queda guardado y no se puede editar.")) return;
    setLocal(null);
    await props.onClose(cents);
    setDeclared("");
  }

  async function submitOpen() {
    const open = parseCents(fondo);
    const bail = parseCents(fianza);
    if (open === null || bail === null)
      return setLocal("Escribe el fondo y la fianza (puede ser 0).");
    setLocal(null);
    await props.onOpen(open, bail);
  }

  const sales = shift?.resumen.ventas;
  return (
    <section className="k-card k-settings" aria-label={`Caja de ${branch.nombre}`}>
      <h2 className="k-title">{branch.nombre}</h2>
      {local ? <p className="k-alert">{local}</p> : null}
      {!shift ? (
        props.canOperate ? (
          <div className="k-cash-row">
            <label className="k-field">
              <span>Fondo de caja (€)</span>
              <input inputMode="decimal" value={fondo} onChange={(e) => setFondo(e.target.value)} />
            </label>
            <label className="k-field">
              <span>Fianza (€)</span>
              <input
                inputMode="decimal"
                value={fianza}
                onChange={(e) => setFianza(e.target.value)}
              />
            </label>
            <button type="button" className="k-btn k-btn-primary" onClick={submitOpen}>
              Abrir turno
            </button>
          </div>
        ) : (
          <p className="k-muted">No hay turno abierto.</p>
        )
      ) : (
        <>
          <p className="k-muted k-small">
            Turno abierto el{" "}
            {new Intl.DateTimeFormat("es-ES", {
              dateStyle: "short",
              timeStyle: "short",
              timeZone: props.timeZone,
            }).format(new Date(shift.abierto_at))}{" "}
            · fondo {money(shift.fondo_centimos)}
            {shift.fianza_centimos > 0 ? ` · fianza ${money(shift.fianza_centimos)}` : ""}
          </p>
          <table className="k-cash-table">
            <tbody>
              <tr>
                <th>Ventas del turno</th>
                <td className="num">{money(sales?.total_centimos)}</td>
              </tr>
              {sales?.por_metodo.map((item) => (
                <tr key={item.metodo}>
                  <td>
                    {METHOD_LABEL[item.metodo] ?? item.metodo} ({item.operaciones})
                  </td>
                  <td className="num">{money(item.centimos)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="k-muted k-small">
            El efectivo esperado se muestra al cerrar, después de contar.
          </p>

          {props.canOperate ? (
            <div className="k-cash-row">
              <label className="k-field">
                <span>Movimiento</span>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as "entrada" | "salida")}
                >
                  <option value="salida">Salida</option>
                  <option value="entrada">Entrada</option>
                </select>
              </label>
              <label className="k-field">
                <span>Importe (€)</span>
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <label className="k-field">
                <span>Motivo</span>
                <input value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} />
              </label>
              <button type="button" className="k-btn k-btn-secondary" onClick={submitMovement}>
                Anotar
              </button>
            </div>
          ) : null}

          {props.canClose ? (
            <div className="k-cash-row">
              <label className="k-field">
                <span>Efectivo contado (€)</span>
                <input
                  inputMode="decimal"
                  value={declared}
                  onChange={(e) => setDeclared(e.target.value)}
                />
              </label>
              <button type="button" className="k-btn k-btn-primary" onClick={submitClose}>
                Cerrar caja
              </button>
            </div>
          ) : null}
        </>
      )}

      {props.canClose && !shift ? (
        <div className="k-cash-row">
          <label className="k-field">
            <span>Cierre del día</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <button type="button" className="k-btn k-btn-secondary" onClick={() => props.onDay(date)}>
            Cerrar el día
          </button>
        </div>
      ) : null}
    </section>
  );
}

function TaxCard({
  state,
  onSaved,
}: {
  readonly state: CashState;
  readonly onSaved: () => Promise<void>;
}) {
  const { api } = usePanel();
  const { slug } = useAccess();
  const [name, setName] = useState(state.impuesto?.nombre ?? "IGIC");
  const [rate, setRate] = useState(String(state.impuesto?.porcentaje ?? 7));
  const [message, setMessage] = useState<string | null>(null);

  async function save() {
    const value = Number(rate.replace(",", "."));
    if (!name.trim() || !Number.isFinite(value) || value < 0 || value > 100) {
      return setMessage("Escribe un nombre y un porcentaje entre 0 y 100.");
    }
    const result = await api.changeTax(slug, { nombre: name.trim(), porcentaje: value });
    setMessage(result.ok ? "Guardado." : describeCashError(result.status, undefined));
    if (result.ok) await onSaved();
  }

  return (
    <section className="k-card k-settings" aria-label="Impuesto del resumen">
      <h2 className="k-title">Impuesto del resumen</h2>
      <p className="k-muted k-small">
        Solo informativo: se desglosa en los cierres, con los precios con impuesto incluido.
      </p>
      <div className="k-cash-row">
        <label className="k-field">
          <span>Nombre</span>
          <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="k-field">
          <span>Porcentaje (%)</span>
          <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
        </label>
        <button type="button" className="k-btn k-btn-secondary" onClick={save}>
          Guardar
        </button>
      </div>
      {message ? <p className="k-muted k-small">{message}</p> : null}
    </section>
  );
}

function DigitalCard(props: {
  readonly state: CashState;
  readonly canClose: boolean;
  readonly timeZone: string;
  readonly onClosed: (close: CashClose) => void;
  readonly onError: (message: string | null) => void;
  readonly onCsv: (branchId: number, from: string, to: string) => Promise<void>;
}) {
  const { api } = usePanel();
  const { slug } = useAccess();
  const [branchId, setBranchId] = useState(props.state.locales[0]?.id ?? 0);
  const [date, setDate] = useState(today(props.timeZone));
  const [summary, setSummary] = useState<DigitalSummary | null>(null);
  const from = new Date(`${date}T00:00:00`).toISOString();
  const to = new Date(`${date}T23:59:59.999`).toISOString();

  const load = useCallback(async () => {
    if (!branchId) return;
    const result = await api.digitalSummary(slug, branchId, from, to);
    if (result.ok) setSummary(result.data);
    else props.onError(describeCashError(result.status, undefined));
  }, [api, slug, branchId, from, to, props.onError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function close() {
    if (
      !window.confirm("¿Crear el cierre de pedidos digitales? Queda guardado y no se puede editar.")
    )
      return;
    const result = await api.closeDigital(slug, branchId, from, to);
    if (!result.ok) return props.onError(describeCashError(result.status, result.body?.error));
    props.onError(null);
    props.onClosed(result.data);
  }

  return (
    <section className="k-card k-settings" aria-label="Cierre de pedidos digitales">
      <h2 className="k-title">Cierre de pedidos digitales</h2>
      <p className="k-muted k-small">
        Este local cobra en su TPV. Aquí se concilian solo los pedidos que entraron por web, QR o
        WhatsApp.
      </p>
      <div className="k-cash-row">
        {props.state.locales.length > 1 ? (
          <label className="k-field">
            <span>Local</span>
            <select value={branchId} onChange={(e) => setBranchId(Number(e.target.value))}>
              {props.state.locales.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.nombre}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="k-field">
          <span>Día</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      {summary ? (
        <>
          <table className="k-cash-table">
            <tbody>
              <tr>
                <th>Total digital</th>
                <td className="num">{money(summary.total_centimos)}</td>
              </tr>
              {summary.por_metodo.map((item) => (
                <tr key={item.metodo}>
                  <td>
                    {METHOD_LABEL[item.metodo] ?? item.metodo} ({item.operaciones})
                  </td>
                  <td className="num">{money(item.centimos)}</td>
                </tr>
              ))}
              <tr>
                <th>Pasados al TPV</th>
                <td className="num">{summary.pasados}</td>
              </tr>
              <tr>
                <th>Pendientes de pasar</th>
                <td className="num">
                  {summary.pendientes_tpv} · {money(summary.pendientes_centimos)}
                </td>
              </tr>
            </tbody>
          </table>
          <div className="k-cash-row">
            <button
              type="button"
              className="k-btn k-btn-secondary"
              onClick={() => props.onCsv(branchId, from, to)}
            >
              Exportar CSV
            </button>
            {props.canClose ? (
              <button type="button" className="k-btn k-btn-primary" onClick={close}>
                Crear cierre
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}

function CloseDetail(props: {
  readonly close: CashClose;
  readonly onPrint: () => void;
  readonly onCsv: () => void;
  readonly onDismiss: () => void;
}) {
  const { close } = props;
  const summary = close.resumen;
  return (
    <section className="k-card k-settings" aria-label={`Cierre ${close.etiqueta}`}>
      <header className="k-settings-head">
        <h2 className="k-title">Cierre {close.etiqueta}</h2>
        <p className="k-cash-legend">{summary.leyenda}</p>
      </header>
      {isDigital(summary) ? (
        <p>
          {summary.titulo}: {money(summary.total_centimos)} · pendientes de pasar al TPV:{" "}
          {summary.pendientes_tpv} ({money(summary.pendientes_centimos)})
        </p>
      ) : (
        <table className="k-cash-table">
          <tbody>
            <tr>
              <th>Ventas</th>
              <td className="num">{money(summary.ventas.total_centimos)}</td>
            </tr>
            {summary.impuesto ? (
              <tr>
                <td>
                  Base · {summary.impuesto.nombre} {summary.impuesto.porcentaje}%
                </td>
                <td className="num">
                  {money(summary.impuesto.base_centimos)} · {money(summary.impuesto.cuota_centimos)}
                </td>
              </tr>
            ) : null}
            {summary.efectivo ? (
              <>
                <tr>
                  <td>Efectivo esperado</td>
                  <td className="num">{money(summary.efectivo.esperado_centimos)}</td>
                </tr>
                <tr>
                  <td>Efectivo declarado</td>
                  <td className="num">{money(summary.efectivo.declarado_centimos)}</td>
                </tr>
                <tr>
                  <th>Descuadre</th>
                  <td className="num">
                    <Diff cents={summary.efectivo.descuadre_centimos ?? 0} />
                  </td>
                </tr>
              </>
            ) : null}
          </tbody>
        </table>
      )}
      <div className="k-cash-row">
        <button type="button" className="k-btn k-btn-primary" onClick={props.onPrint}>
          Imprimir
        </button>
        <button type="button" className="k-btn k-btn-secondary" onClick={props.onCsv}>
          CSV
        </button>
        <button type="button" className="k-btn k-btn-secondary" onClick={props.onDismiss}>
          Cerrar
        </button>
      </div>
    </section>
  );
}
