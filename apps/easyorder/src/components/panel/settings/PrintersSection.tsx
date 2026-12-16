"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { HelpNote } from "@/components/HelpNote";
import { MODULE_HELP } from "@/lib/module-help";
import { describePanelError } from "@/lib/panel/api";
import { deviceId, deviceName, readPrints, savePrints } from "@/lib/panel/print-device";
import {
  type OperationMode,
  PRINT_DESTINATION_LABEL,
  type PrintDestination,
  type Printer,
  type PrintingState,
  SUNMI_ADD_ERROR,
  SUNMI_STATE_LABEL,
} from "@/lib/panel/rounds";
import { usePanel } from "../PanelProvider";
import { useAccess } from "../PanelShell";
import "./printers-section.css";

const MODES: readonly { id: OperationMode; label: string; text: string }[] = [
  {
    id: "independiente",
    label: "EasyOrder lleva los pedidos y el cobro",
    text: "Pedidos de mesa por rondas, comandas a cocina y barra, y cierre de caja completo.",
  },
  {
    id: "convive_tpv",
    label: "Convive con mi TPV",
    text: "El TPV factura y cobra. EasyOrder solo imprime los pedidos web, QR y WhatsApp, marcados «PEDIDO DIGITAL».",
  },
];

const DESTINATIONS = Object.keys(PRINT_DESTINATION_LABEL) as PrintDestination[];

export function PrintersSection({
  editable,
  notify,
}: {
  readonly editable: boolean;
  readonly notify: (message: string, tone?: "ok" | "error") => void;
}) {
  const { api } = usePanel();
  const { slug } = useAccess();
  const [state, setState] = useState<PrintingState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [mine, setMine] = useState(false);
  /** URL secreta recién creada o regenerada: se enseña una sola vez. */
  const [secret, setSecret] = useState<{ nombre: string; token: string } | null>(null);
  const me = deviceId();

  const load = useCallback(async () => {
    const result = await api.printing(slug);
    if (result.ok) {
      setState(result.data);
      setError(null);
      const titular = result.data.impresoras.some((printer) => printer.equipo?.id === me);
      savePrints(titular);
      setMine(titular || readPrints());
    } else {
      setError(describePanelError(result.status, result.body));
    }
  }, [api, slug, me]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [load]);

  async function run(action: () => Promise<{ ok: boolean }>, done?: string) {
    const result = (await action()) as { ok: boolean; status?: number; body?: unknown };
    if (!result.ok) {
      const body = result.body as { error?: string; equipo?: string } | null;
      notify(
        body?.error === "printer_in_use"
          ? `Ahora imprime ahí «${body.equipo ?? "otro equipo"}». Cuando deje de dar señal podrás tomarla.`
          : "No se pudo guardar. Inténtalo de nuevo.",
        "error",
      );
    } else if (done) {
      notify(done);
    }
    await load();
  }

  if (error) return <p className="k-card k-alert">{error}</p>;
  if (!state) return <div className="k-skeleton" aria-busy="true" />;

  return (
    <div className="k-printers">
      <section className="k-card k-settings">
        <header className="k-settings-head">
          <h2 className="k-title">Cómo trabaja tu local</h2>
          <p className="k-muted k-small">
            Cada pedido se imprime y se cobra en un solo sistema. Elige cuál lleva el servicio.
          </p>
          <HelpNote items={MODULE_HELP.modoOperacion} summary="¿Qué cambia en cada modo?" />
        </header>
        <fieldset className="k-fieldset k-fieldset-flat">
          <legend className="k-sr-only">Modo de operación</legend>
          {MODES.map((mode) => (
            <label key={mode.id} className="k-printers-mode">
              <input
                type="radio"
                name="modo"
                checked={state.modo_operacion === mode.id}
                disabled={!editable}
                onChange={() =>
                  void run(
                    () => api.changePrinting(slug, { modo_operacion: mode.id }),
                    "Modo guardado.",
                  )
                }
              />
              <span>
                <strong>{mode.label}</strong>
                <span className="k-muted k-small k-block">{mode.text}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {state.modo_operacion === "convive_tpv" ? (
          <label className="k-printers-mode">
            <input
              type="checkbox"
              checked={state.mesa_en_convive_tpv}
              disabled={!editable}
              onChange={(event) =>
                void run(
                  () => api.changePrinting(slug, { mesa_en_convive_tpv: event.target.checked }),
                  event.target.checked
                    ? "Mesa con EasyOrder activada."
                    : "Mesa con EasyOrder desactivada.",
                )
              }
            />
            <span>
              <strong>Tomar los pedidos de mesa con EasyOrder</strong>
              <span className="k-muted k-small k-block">
                El mesero (o el cliente en la mesa) pide en EasyOrder y las comandas salen en cocina
                y barra. La cuenta se cobra en el TPV: los pedidos aparecen en «Pasado al TPV».
              </span>
            </span>
          </label>
        ) : null}
        <fieldset className="k-fieldset k-fieldset-flat">
          <legend className="k-field-label">Imprimir los pedidos nuevos…</legend>
          <div className="k-segment k-segment-sm">
            {(
              [
                ["llegar", "Al llegar"],
                ["aceptar", "Al aceptar"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                disabled={!editable}
                className={state.impresion_automatica_momento === id ? "is-on" : ""}
                aria-pressed={state.impresion_automatica_momento === id}
                onClick={() =>
                  void run(
                    () => api.changePrinting(slug, { impresion_automatica_momento: id }),
                    "Guardado.",
                  )
                }
              >
                {label}
              </button>
            ))}
          </div>
          <p className="k-muted k-small">
            Solo se imprime una vez por pedido: nunca al llegar y otra vez al aceptar.
          </p>
        </fieldset>
      </section>

      <section className="k-card k-settings">
        <header className="k-settings-head k-settings-head-row">
          <div>
            <h2 className="k-title">Impresoras</h2>
            <p className="k-muted k-small">
              Una por destino y local. Puedes tener varias para el mismo destino.
            </p>
          </div>
          {editable ? (
            <button
              type="button"
              className="k-btn k-btn-primary k-btn-sm"
              onClick={() => setAdding(true)}
            >
              Añadir impresora
            </button>
          ) : null}
        </header>
        <HelpNote items={MODULE_HELP.impresoras} summary="¿Cómo se conecta una impresora?" />
        {state.impresoras.length === 0 ? (
          <p className="k-muted k-small">
            Aún no hay impresoras. Sin ellas, las comandas se envían pero no sale ticket.
          </p>
        ) : (
          <ul className="k-printer-list">
            {state.impresoras.map((printer) => (
              <PrinterRow
                key={printer.id}
                printer={printer}
                state={state}
                me={me}
                mine={mine}
                editable={editable}
                onTake={() =>
                  void run(async () => {
                    const result = await api.printerChange(slug, `/${printer.id}/equipo`, "POST", {
                      equipo_id: me,
                      equipo_nombre: deviceName(),
                    });
                    if (result.ok) savePrints(true);
                    return result;
                  }, "Este equipo imprimirá aquí.")
                }
                onRelease={() =>
                  void run(
                    () =>
                      api.printerChange(
                        slug,
                        `/${printer.id}/equipo?${new URLSearchParams({ equipo: me })}`,
                        "DELETE",
                      ),
                    "Este equipo ya no imprime aquí.",
                  )
                }
                onNewUrl={() =>
                  void (async () => {
                    if (
                      !window.confirm(
                        "La URL actual dejará de funcionar y tendrás que configurar la nueva en la impresora. ¿Continuar?",
                      )
                    )
                      return;
                    const result = await api.printerChange(
                      slug,
                      `/${printer.id}/cloudprnt/token`,
                      "POST",
                    );
                    if (!result.ok || !result.data.cloudprnt_token) {
                      return notify("No se pudo generar la URL. Inténtalo de nuevo.", "error");
                    }
                    setSecret({ nombre: printer.nombre, token: result.data.cloudprnt_token });
                    await load();
                  })()
                }
                onCheck={() =>
                  void (async () => {
                    const result = await api.printerChange(
                      slug,
                      `/${printer.id}/sunmi/comprobar`,
                      "POST",
                    );
                    if (!result.ok) {
                      const reason = (result.body as { reason?: string } | null)?.reason;
                      notify(
                        (reason && SUNMI_ADD_ERROR[reason]) || "No se pudo comprobar la impresora.",
                        "error",
                      );
                    } else {
                      notify(
                        result.data.conectada
                          ? "La impresora está conectada."
                          : "Sunmi la ve desconectada. Revisa que esté encendida y con internet.",
                        result.data.conectada ? "ok" : "error",
                      );
                    }
                    await load();
                  })()
                }
                onToggle={() =>
                  void run(() =>
                    api.printerChange(slug, `/${printer.id}`, "PATCH", { activa: !printer.activa }),
                  )
                }
                onRemove={() =>
                  void run(
                    () => api.printerChange(slug, `/${printer.id}`, "DELETE"),
                    "Impresora eliminada.",
                  )
                }
              />
            ))}
          </ul>
        )}
      </section>

      {secret ? (
        <CloudPrntSecret
          nombre={secret.nombre}
          url={`${api.baseUrl}/cloudprnt/${secret.token}`}
          onClose={() => setSecret(null)}
        />
      ) : null}

      {adding ? (
        <AddPrinter
          state={state}
          onClose={() => setAdding(false)}
          onSave={async (body) => {
            const result = await api.printerChange(slug, "", "POST", body);
            if (!result.ok) {
              const reason = (result.body as { reason?: string } | null)?.reason;
              notify(
                (reason && SUNMI_ADD_ERROR[reason]) || "Revisa los datos de la impresora.",
                "error",
              );
              return false;
            }
            notify("Impresora añadida.");
            if (result.data.cloudprnt_token) {
              setSecret({
                nombre: String((body as { nombre: string }).nombre),
                token: result.data.cloudprnt_token,
              });
            }
            setAdding(false);
            await load();
            return true;
          }}
        />
      ) : null}
    </div>
  );
}

function PrinterRow(props: {
  readonly printer: Printer;
  readonly state: PrintingState;
  readonly me: string;
  readonly mine: boolean;
  readonly editable: boolean;
  readonly onTake: () => void;
  readonly onRelease: () => void;
  readonly onToggle: () => void;
  readonly onRemove: () => void;
  readonly onNewUrl: () => void;
  readonly onCheck: () => void;
}) {
  const { printer, state, me } = props;
  const branch = state.locales.find((item) => item.id === printer.sucursal_id)?.nombre ?? "Local";
  const holder = printer.equipo;
  const isMe = holder?.id === me;
  return (
    <li className={`k-printer${printer.activa ? "" : " is-off"}`}>
      <div className="k-printer-main">
        <strong>{printer.nombre}</strong>
        <span className="k-muted k-small">
          {branch} · {printer.destinos.map((item) => PRINT_DESTINATION_LABEL[item]).join(" y ")} ·{" "}
          {printer.papel_mm} mm · {printer.copia === "cliente" ? "con precios" : "sin precios"}
        </span>
        <span className={`k-chip ${holder ? "" : "k-chip-alert"}`} role="status">
          {holder
            ? isMe
              ? "Imprime este equipo"
              : `Imprime: ${holder.nombre ?? "otro equipo"}`
            : printer.tipo === "cloudprnt"
              ? cloudPrntStatus(printer)
              : printer.tipo === "sunmi_cloud"
                ? sunmiStatus(printer)
                : "Sin equipo: no sale ticket"}
        </span>
        {printer.tipo === "sunmi_cloud" ? (
          <span className="k-muted k-small">
            Sunmi NT311 · Nº de serie {printer.sunmi_sn}
            {printer.activa && printer.sunmi_estado && printer.sunmi_estado !== "ok"
              ? ` · ${SUNMI_STATE_LABEL[printer.sunmi_estado]}`
              : ""}
          </span>
        ) : null}
        {printer.tipo === "cloudprnt" && printer.cloudprnt_mac ? (
          <span className="k-muted k-small">
            Detectada: {printer.cloudprnt_mac}
            {printer.cloudprnt_estado ? ` · ${printer.cloudprnt_estado}` : ""}
          </span>
        ) : null}
        {!printer.activa ? <span className="k-chip">Desactivada</span> : null}
      </div>
      {props.editable && printer.tipo === "cloudprnt" ? (
        <div className="k-printer-actions">
          <button type="button" className="k-btn k-btn-secondary k-btn-sm" onClick={props.onNewUrl}>
            Nueva URL
          </button>
          <button type="button" className="k-btn k-btn-secondary k-btn-sm" onClick={props.onToggle}>
            {printer.activa ? "Desactivar" : "Activar"}
          </button>
          <button type="button" className="k-btn k-btn-secondary k-btn-sm" onClick={props.onRemove}>
            Eliminar
          </button>
        </div>
      ) : null}
      {props.editable && printer.tipo === "sunmi_cloud" ? (
        <div className="k-printer-actions">
          <button type="button" className="k-btn k-btn-secondary k-btn-sm" onClick={props.onCheck}>
            Comprobar
          </button>
          <button type="button" className="k-btn k-btn-secondary k-btn-sm" onClick={props.onToggle}>
            {printer.activa ? "Desactivar" : "Activar"}
          </button>
          <button type="button" className="k-btn k-btn-secondary k-btn-sm" onClick={props.onRemove}>
            Eliminar
          </button>
        </div>
      ) : null}
      {props.editable && printer.tipo === "navegador" ? (
        <div className="k-printer-actions">
          {isMe ? (
            <button
              type="button"
              className="k-btn k-btn-secondary k-btn-sm"
              onClick={props.onRelease}
            >
              Dejar de imprimir aquí
            </button>
          ) : (
            <button type="button" className="k-btn k-btn-go k-btn-sm" onClick={props.onTake}>
              {holder ? "Tomar el relevo" : "Imprimir en este equipo"}
            </button>
          )}
          <button type="button" className="k-btn k-btn-secondary k-btn-sm" onClick={props.onToggle}>
            {printer.activa ? "Desactivar" : "Activar"}
          </button>
          <button type="button" className="k-btn k-btn-secondary k-btn-sm" onClick={props.onRemove}>
            Eliminar
          </button>
        </div>
      ) : null}
    </li>
  );
}

function cloudPrntStatus(printer: Printer): string {
  if (!printer.activa) return "Impresora en la nube";
  if (printer.cloudprnt_conectada) return "Conectada";
  return printer.cloudprnt_mac ? "Sin señal: revisa la impresora" : "Esperando su primera conexión";
}

/** Qué dice el panel de una Sunmi: lo más urgente primero (papel, tapa, atasco), luego la conexión. */
function sunmiStatus(printer: Printer): string {
  if (!printer.activa) return "Impresora en la nube";
  const bad = printer.sunmi_estado && printer.sunmi_estado !== "ok";
  if (bad && printer.sunmi_estado !== "papel_por_acabar") return "Revisa la impresora";
  if (printer.sunmi_conectada) return "Conectada";
  return printer.sunmi_visto_at
    ? "Sin señal: revisa que esté encendida y con internet"
    : "Esperando su primera conexión";
}

/** La URL secreta de una impresora CloudPRNT: se ve una sola vez. */
function CloudPrntSecret(props: {
  readonly nombre: string;
  readonly url: string;
  readonly onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <section className="k-card k-settings" aria-label="URL de la impresora">
      <h3 className="k-subtitle">URL de «{props.nombre}»</h3>
      <p className="k-muted k-small">
        Cópiala ahora en la configuración CloudPRNT de la impresora (Server URL). No se vuelve a
        mostrar: si la pierdes, genera una nueva. Quien tenga esta URL puede pedir los tickets del
        local.
      </p>
      <input
        readOnly
        value={props.url}
        onFocus={(e) => e.currentTarget.select()}
        aria-label="URL CloudPRNT"
      />
      <div className="k-dialog-actions">
        <button
          type="button"
          className="k-btn k-btn-secondary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(props.url);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? "Copiada" : "Copiar"}
        </button>
        <button type="button" className="k-btn k-btn-go" onClick={props.onClose}>
          Ya la he copiado
        </button>
      </div>
    </section>
  );
}

function AddPrinter(props: {
  readonly state: PrintingState;
  readonly onClose: () => void;
  readonly onSave: (body: unknown) => Promise<boolean>;
}) {
  const [nombre, setNombre] = useState("");
  const [branch, setBranch] = useState<number | null>(props.state.locales[0]?.id ?? null);
  const [destinos, setDestinos] = useState<PrintDestination[]>(["cocina"]);
  const [paper, setPaper] = useState<58 | 80>(80);
  const [copia, setCopia] = useState<"cocina" | "cliente">("cocina");
  const [tipo, setTipo] = useState<"navegador" | "cloudprnt" | "sunmi_cloud">(
    props.state.sunmi_disponible ? "sunmi_cloud" : "navegador",
  );
  const [sn, setSn] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!nombre.trim()) return setError("Ponle un nombre, por ejemplo «Cocina».");
    if (!branch) return setError("Elige el local.");
    if (destinos.length === 0) return setError("Elige al menos un destino.");
    if (tipo === "sunmi_cloud" && !/^[A-Za-z0-9]{6,40}$/.test(sn.trim())) {
      return setError(
        "Escribe el número de serie de la impresora (letras y números, sin espacios ni guiones).",
      );
    }
    setError(null);
    await props.onSave({
      nombre: nombre.trim(),
      tipo,
      ...(tipo === "sunmi_cloud" ? { sunmi_sn: sn.trim() } : {}),
      sucursal_id: branch,
      destinos,
      papel_mm: paper,
      copia,
    });
  }

  return (
    <section className="k-card k-settings">
      <form onSubmit={submit} noValidate className="k-editor">
        <h3 className="k-subtitle">Nueva impresora</h3>
        {error ? <p className="k-alert">{error}</p> : null}
        <label className="k-field">
          <span>Nombre</span>
          <input value={nombre} maxLength={60} onChange={(e) => setNombre(e.target.value)} />
        </label>
        <label className="k-field">
          <span>Conexión</span>
          <select
            value={tipo}
            onChange={(e) =>
              setTipo(
                e.target.value === "cloudprnt"
                  ? "cloudprnt"
                  : e.target.value === "sunmi_cloud"
                    ? "sunmi_cloud"
                    : "navegador",
              )
            }
          >
            <option value="sunmi_cloud" disabled={!props.state.sunmi_disponible}>
              Sunmi NT311 (por internet, recomendada)
              {props.state.sunmi_disponible ? "" : " — aún no activada"}
            </option>
            <option value="cloudprnt">Star con CloudPRNT (por internet)</option>
            <option value="navegador">Impresora de un equipo (navegador)</option>
          </select>
        </label>
        {tipo === "sunmi_cloud" ? (
          <label className="k-field">
            <span>Número de serie (SN)</span>
            <input
              value={sn}
              maxLength={40}
              autoCapitalize="characters"
              autoComplete="off"
              placeholder="Ej. N311A12345678"
              onChange={(e) => setSn(e.target.value)}
            />
            <small className="k-muted">
              Está en la etiqueta de la caja y en la hoja que sale al pulsar dos veces el botón de
              emparejamiento de la impresora.
            </small>
          </label>
        ) : null}
        {props.state.locales.length > 1 ? (
          <label className="k-field">
            <span>Local</span>
            <select value={branch ?? ""} onChange={(e) => setBranch(Number(e.target.value))}>
              {props.state.locales.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.nombre}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <fieldset className="k-fieldset k-fieldset-flat">
          <legend className="k-field-label">Qué imprime</legend>
          {DESTINATIONS.map((item) => (
            <label key={item} className="k-check">
              <input
                type="checkbox"
                checked={destinos.includes(item)}
                onChange={(e) =>
                  setDestinos((current) =>
                    e.target.checked ? [...current, item] : current.filter((d) => d !== item),
                  )
                }
              />
              <span>{PRINT_DESTINATION_LABEL[item]}</span>
            </label>
          ))}
        </fieldset>
        <div className="k-form-grid">
          <label className="k-field">
            <span>Papel</span>
            <select
              value={paper}
              onChange={(e) => setPaper(Number(e.target.value) === 58 ? 58 : 80)}
            >
              <option value={80}>80 mm</option>
              <option value={58}>58 mm</option>
            </select>
          </label>
          <label className="k-field">
            <span>Copia</span>
            <select
              value={copia}
              onChange={(e) => setCopia(e.target.value === "cliente" ? "cliente" : "cocina")}
            >
              <option value="cocina">Cocina (sin precios)</option>
              <option value="cliente">Cliente (con precios)</option>
            </select>
          </label>
        </div>
        <div className="k-dialog-actions">
          <button type="button" className="k-btn k-btn-secondary" onClick={props.onClose}>
            Cancelar
          </button>
          <button type="submit" className="k-btn k-btn-go">
            Guardar
          </button>
        </div>
      </form>
    </section>
  );
}
