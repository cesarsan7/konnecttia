import { type CashClose, type CashSummary, isDigital, METHOD_LABEL, SERVICE_LABEL } from "./cash";

const esc = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const money = (cents: number | null | undefined) =>
  `${((cents ?? 0) / 100).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

export type CashTicketOptions = {
  readonly restaurante: string;
  readonly local: string;
  readonly timeZone: string;
  readonly paper: 58 | 80;
};

/**
 * Ticket del cierre (tipo Z, SIN valor fiscal). La leyenda va arriba y abajo, con la numeración
 * propia del cierre: nunca lleva serie fiscal ni se parece a una factura.
 */
export function cashCloseHtml(close: CashClose, options: CashTicketOptions): string {
  const width = options.paper === 58 ? 48 : 72;
  const when = (iso: string) =>
    new Intl.DateTimeFormat("es-ES", {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: options.timeZone,
    }).format(new Date(iso));
  const summary = close.resumen;
  const legend = summary.leyenda;
  const head = `
  <div class="center shop">${esc(options.restaurante)}${options.local ? ` · ${esc(options.local)}` : ""}</div>
  <div class="box">${esc(legend)}</div>
  <div class="center code">${esc(close.etiqueta)}</div>
  <div class="center small">${esc(close.tipo === "dia" ? "Cierre del día" : close.tipo === "digital" ? "Cierre de pedidos digitales" : "Cierre de turno")} · ${esc(close.fecha)}</div>
  <div class="center small">${esc(when(close.desde))} → ${esc(when(close.hasta))}</div>
  <div class="center small">Cerrado por ${esc(close.cerrado_por.slice(0, 8))}</div>
  <hr class="sep">`;

  let body: string;
  if (isDigital(summary)) {
    body = `
  <div class="row"><span>Pedidos digitales</span><span>${summary.pedidos.length - summary.cancelados}</span></div>
  <div class="row total"><span>TOTAL</span><span>${money(summary.total_centimos)}</span></div>
  <hr class="sep">
  ${summary.por_metodo.map((item) => `<div class="row"><span>${esc(METHOD_LABEL[item.metodo] ?? item.metodo)} (${item.operaciones})</span><span>${money(item.centimos)}</span></div>`).join("")}
  <hr class="sep">
  <div class="row"><span>Pasados al TPV</span><span>${summary.pasados}</span></div>
  <div class="row"><strong>Pendientes de pasar</strong><strong>${summary.pendientes_tpv} · ${money(summary.pendientes_centimos)}</strong></div>
  ${summary.cancelados > 0 ? `<div class="small">Cancelados: ${summary.cancelados}</div>` : ""}`;
  } else {
    const s: CashSummary = summary;
    const list = (
      title: string,
      items: readonly { nombre: string; centimos: number }[],
      map?: (name: string) => string,
    ) =>
      items.length === 0
        ? ""
        : `<hr class="sep"><div class="small"><strong>${esc(title)}</strong></div>${items
            .map(
              (item) =>
                `<div class="row"><span>${esc(map ? map(item.nombre) : item.nombre)}</span><span>${money(item.centimos)}</span></div>`,
            )
            .join("")}`;
    body = `
  ${s.apertura ? `<div class="row"><span>Fondo</span><span>${money(s.apertura.fondo_centimos)}</span></div><div class="row"><span>Fianza</span><span>${money(s.apertura.fianza_centimos)}</span></div>` : ""}
  <div class="row"><span>Entradas</span><span>${money(s.movimientos.entradas_centimos)}</span></div>
  <div class="row"><span>Salidas</span><span>${money(s.movimientos.salidas_centimos)}</span></div>
  <hr class="sep">
  <div class="row total"><span>VENTAS</span><span>${money(s.ventas.total_centimos)}</span></div>
  <div class="small">${s.ventas.pedidos} pedidos</div>
  ${s.ventas.por_metodo.map((item) => `<div class="row"><span>${esc(METHOD_LABEL[item.metodo] ?? item.metodo)} (${item.operaciones})</span><span>${money(item.centimos)}</span></div>`).join("")}
  ${s.impuesto ? `<hr class="sep"><div class="row"><span>Base</span><span>${money(s.impuesto.base_centimos)}</span></div><div class="row"><span>${esc(s.impuesto.nombre)} ${esc(s.impuesto.porcentaje)}%</span><span>${money(s.impuesto.cuota_centimos)}</span></div>` : ""}
  ${list("Por tipo", s.ventas.por_tipo, (name) => SERVICE_LABEL[name] ?? name)}
  ${list("Por mesero", s.ventas.por_mesero)}
  ${list("Por categoría", s.ventas.por_categoria)}
  <hr class="sep">
  <div class="row"><span>Anuladas (${s.anulaciones.lineas})</span><span>${money(s.anulaciones.lineas_centimos)}</span></div>
  <div class="row"><span>Devoluciones (${s.anulaciones.devoluciones})</span><span>${money(s.anulaciones.devoluciones_centimos)}</span></div>
  <div class="row"><span>Descuentos</span><span>${money(s.descuentos_centimos)}</span></div>
  <div class="row"><span>Envíos</span><span>${money(s.recargos.envio_centimos)}</span></div>
  ${
    s.efectivo
      ? `<hr class="sep"><div class="row"><span>Efectivo esperado</span><span>${money(s.efectivo.esperado_centimos)}</span></div>
  <div class="row"><span>Efectivo declarado</span><span>${money(s.efectivo.declarado_centimos)}</span></div>
  <div class="row total"><span>DESCUADRE</span><span>${money(s.efectivo.descuadre_centimos)}</span></div>`
      : ""
  }`;
  }

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<title>${esc(close.etiqueta)}</title>
<style>
  @page { size: ${options.paper}mm auto; margin: 0; }
  * { box-sizing: border-box; }
  body { width: ${width}mm; margin: 0 auto; padding: 3mm 2mm; font: 9.5pt/1.3 ui-monospace, "Courier New", monospace; color: #000; background: #fff; }
  .center { text-align: center; }
  .shop { font-weight: 700; }
  .code { font-size: 1.5em; font-weight: 800; margin: 1mm 0; }
  .box { font-weight: 800; border: 1.5pt solid #000; padding: 1mm; text-align: center; margin: 1.5mm 0; }
  .sep { border: 0; border-top: 1pt dashed #000; margin: 2mm 0; }
  .row { display: flex; gap: 2mm; justify-content: space-between; }
  .small { font-size: .85em; }
  .total { font-size: 1.15em; font-weight: 800; }
</style></head>
<body>
  ${head}
  ${body}
  <hr class="sep">
  <div class="box">${esc(legend)}</div>
</body></html>`;
}
