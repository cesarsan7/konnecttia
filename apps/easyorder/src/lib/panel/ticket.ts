import type { PrintTicket } from "./rounds";

const esc = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const money = (value: number) =>
  `${value.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

const DESTINATION_TITLE = { barra: "BARRA", cocina: "COCINA" } as const;

export type TicketOptions = {
  readonly restaurante: string;
  readonly timeZone: string;
};

function origin(ticket: PrintTicket): string {
  const channel = ticket.pedido.canal;
  if (channel === "web") return "WEB";
  if (channel === "whatsapp") return "WHATSAPP";
  if (channel === "qr") return "QR EN MESA";
  if (ticket.pedido.mesa) return ticket.pedido.mesa.toUpperCase();
  return (ticket.pedido.tipoDespacho ?? "").toUpperCase();
}

/**
 * HTML del ticket de un trabajo de impresión del servidor (comanda por destino, anulación o copia).
 * Todo el texto del pedido se escapa. Los rótulos («PEDIDO DIGITAL», «COPIA», «ANULACIÓN») y la
 * leyenda vienen ya decididos por la API; aquí solo se pintan.
 */
export function ticketHtml(ticket: PrintTicket, options: TicketOptions): string {
  const paper = ticket.impresora.papelMm;
  const width = paper === 58 ? 48 : 72;
  const customer = ticket.impresora.copia === "cliente";
  const date = new Intl.DateTimeFormat("es-ES", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: options.timeZone,
  }).format(new Date(ticket.pedido.creadoAt));
  const voided = ticket.tipo === "anulacion";

  const lines = ticket.lineas
    .map(
      (line) => `
      <div class="line${line.anulada || voided ? " void" : ""}">
        <div class="row"><span class="qty">${voided ? "−" : ""}${line.cantidad}×</span><span class="name">${esc(line.nombre)}${
          line.variante ? ` <span class="variant">(${esc(line.variante)})</span>` : ""
        }</span></div>
        ${line.extras.length > 0 ? `<div class="extra">+ ${line.extras.map(esc).join(", ")}</div>` : ""}
        ${line.nota ? `<div class="note">» ${esc(line.nota)}</div>` : ""}
        ${line.tiempo ? `<div class="extra">Tiempo ${line.tiempo}</div>` : ""}
      </div>`,
    )
    .join("");

  const badges = ticket.rotulos.map((label) => `<div class="badge">${esc(label)}</div>`).join("");
  const title = voided ? "ANULACIÓN" : DESTINATION_TITLE[ticket.destino];

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<title>${esc(title)} ${esc(ticket.pedido.codigo ?? ticket.pedido.id)}</title>
<style>
  @page { size: ${paper}mm auto; margin: 0; }
  * { box-sizing: border-box; }
  body { width: ${width}mm; margin: 0 auto; padding: 3mm 2mm; font: ${customer ? "9.5pt" : "11pt"}/1.3 ui-monospace, "Courier New", monospace; color: #000; background: #fff; }
  .center { text-align: center; }
  .shop { font-weight: 700; }
  .dest { font-size: 1.6em; font-weight: 800; letter-spacing: .04em; }
  .code { font-size: 1.5em; font-weight: 800; margin: 1mm 0; }
  .badge { font-weight: 800; border: 1.5pt solid #000; padding: .6mm 2mm; margin: 1mm auto; display: block; width: fit-content; text-align: center; }
  .sep { border: 0; border-top: 1pt dashed #000; margin: 2mm 0; }
  .row { display: flex; gap: 2mm; justify-content: space-between; }
  .qty { font-weight: 800; min-width: 8mm; }
  .name { flex: 1; font-weight: 700; word-break: break-word; }
  .variant { font-weight: 400; }
  .line { margin: 1.2mm 0; }
  .void .name { text-decoration: line-through; }
  .extra, .note { padding-left: 9mm; font-size: .92em; }
  .note { font-weight: 700; }
  .small { font-size: .85em; }
  .total { font-size: 1.15em; font-weight: 800; }
  .legend { font-size: .8em; text-align: center; margin-top: 3mm; }
</style></head>
<body>
  <div class="center shop">${esc(options.restaurante)}${ticket.pedido.local ? ` · ${esc(ticket.pedido.local)}` : ""}</div>
  <div class="center dest">${esc(title)}</div>
  ${badges}
  <div class="center code">${esc(ticket.pedido.codigo ?? `#${ticket.pedido.id}`)}${ticket.ronda ? ` · Ronda ${ticket.ronda}` : ""}</div>
  <div class="center"><strong>${esc(origin(ticket))}</strong></div>
  <div class="center small">${esc(date)}${ticket.pedido.tiempoEstimado ? ` · ${esc(ticket.pedido.tiempoEstimado)}` : ""}</div>
  ${ticket.pedido.mesero ? `<div class="center small">Atiende: ${esc(ticket.pedido.mesero)}</div>` : ""}
  <hr class="sep">
  ${ticket.pedido.nombre || ticket.pedido.telefono ? `<div class="row"><strong>${esc(ticket.pedido.nombre ?? "")}</strong><span>${esc(ticket.pedido.telefono ?? "")}</span></div>` : ""}
  ${ticket.pedido.tipoDespacho === "delivery" && ticket.pedido.direccion ? `<div>${esc(ticket.pedido.direccion)}</div>` : ""}
  ${lines || '<div class="center small">(sin detalle)</div>'}
  <hr class="sep">
  ${
    customer
      ? `${ticket.pedido.envio > 0 ? `<div class="row"><span>Envío</span><span>${money(ticket.pedido.envio)}</span></div>` : ""}
  <div class="row total"><span>TOTAL</span><span>${money(ticket.pedido.total)}</span></div>`
      : ""
  }
  ${ticket.pedido.estadoPago === "pendiente" ? '<div class="badge">PENDIENTE DE COBRO</div>' : ""}
  ${ticket.leyenda ? `<div class="legend">${esc(ticket.leyenda)}</div>` : ""}
</body></html>`;
}
