import type { JobTicket } from "../repositories/comandas";

/**
 * Ticket de un trabajo de impresión en «Star Document Markup» (tipo `text/vnd.star.markup`), el
 * formato de texto con estilos que entienden las impresoras Star con CloudPRNT. Si la impresora no
 * lo acepta se sirve `text/plain` con el mismo contenido sin estilos.
 *
 * Los textos del pedido llegan de clientes: se limpian de caracteres de control y de los corchetes
 * que el formato usa como etiquetas, para que nadie pueda inyectar órdenes a la impresora.
 * La impresora no recibe acentos ni «€»: se transliteran a ASCII (página de códigos desconocida).
 */

export const STAR_MARKUP = "text/vnd.star.markup";
export const PLAIN_TEXT = "text/plain";
export const CLOUDPRNT_MEDIA_TYPES = [STAR_MARKUP, PLAIN_TEXT] as const;

const TITLE = { cocina: "COCINA", barra: "BARRA" } as const;

/** Columnas por tipo de papel (fuente normal). */
export function columns(paperMm: 58 | 80): number {
  return paperMm === 58 ? 32 : 48;
}

export function ascii(value: string): string {
  return (
    value
      .replace(/€/g, "EUR")
      .replace(/[×✕]/g, "x")
      .replace(/[−–—]/g, "-")
      .replace(/[«»“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/…/g, "...")
      .normalize("NFD")
      // biome-ignore lint/suspicious/noMisleadingCharacterClass: marcas de acento tras NFD.
      .replace(/[̀-ͯ]/g, "")
      .replace(/[\r\n\t]+/g, " ")
      // Corchetes y barras: el markup los usa como etiquetas; no se permiten en datos.
      .replace(/[[\]\\]/g, "")
      .replace(/[^\x20-\x7e]/g, "")
      .replace(/ {2,}/g, " ")
      .trim()
  );
}

export function wrap(text: string, width: number, indent = ""): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of ascii(text).split(" ").filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if ((indent && out.length > 0 ? indent.length : 0) + candidate.length <= width) {
      line = candidate;
      continue;
    }
    if (line) out.push(line);
    line = word;
    while (line.length > width) {
      out.push(line.slice(0, width));
      line = line.slice(width);
    }
  }
  if (line) out.push(line);
  return out.map((row, index) => (index > 0 ? indent + row : row));
}

export type CloudPrntTicketOptions = {
  readonly restaurante: string;
  readonly timeZone: string;
};

export type RenderedTicket = { readonly markup: string; readonly plain: string };

export function renderCloudPrntTicket(
  ticket: JobTicket,
  options: CloudPrntTicketOptions,
): RenderedTicket {
  const width = columns(ticket.impresora.papelMm);
  const voided = ticket.tipo === "anulacion";
  const customer = ticket.impresora.copia === "cliente";
  const when = new Intl.DateTimeFormat("es-ES", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: options.timeZone,
  }).format(new Date(ticket.pedido.creadoAt));
  const rule = "-".repeat(width);
  const title = voided ? "ANULACION" : TITLE[ticket.destino];
  const code = ascii(ticket.pedido.codigo ?? `#${ticket.pedido.id}`);
  const origin = ascii(
    ticket.pedido.mesa
      ? `Mesa ${ticket.pedido.mesa}`
      : (ticket.pedido.canal ?? ticket.pedido.tipoDespacho ?? "").toUpperCase(),
  );

  type Row = { text: string; style?: "center" | "big" | "bold" };
  const rows: Row[] = [];
  const add = (text: string, style?: Row["style"]) => rows.push({ text, style });
  const shop = [options.restaurante, ticket.pedido.local].filter(Boolean).join(" - ");
  for (const part of wrap(shop, width)) add(part, "center");
  add(title, "big");
  for (const label of ticket.rotulos) add(`** ${ascii(label)} **`, "bold");
  add(ticket.ronda ? `${code}  Ronda ${ticket.ronda}` : code, "big");
  if (origin) add(origin, "center");
  add(
    `${when}${ticket.pedido.tiempoEstimado ? ` ${ascii(ticket.pedido.tiempoEstimado)}` : ""}`,
    "center",
  );
  if (ticket.pedido.mesero) add(`Atiende: ${ascii(ticket.pedido.mesero)}`, "center");
  add(rule);
  const who = [ticket.pedido.nombre, ticket.pedido.telefono].filter(Boolean).join("  ");
  if (who) for (const part of wrap(who, width)) add(part);
  if (ticket.pedido.tipoDespacho === "delivery" && ticket.pedido.direccion) {
    for (const part of wrap(ticket.pedido.direccion, width)) add(part);
  }
  if (ticket.lineas.length === 0) add("(sin detalle)", "center");
  for (const line of ticket.lineas) {
    const sign = voided ? "-" : "";
    const label = `${sign}${line.cantidad}x ${line.nombre}${line.variante ? ` (${line.variante})` : ""}`;
    const lines = wrap(line.anulada && !voided ? `[ANULADA] ${label}` : label, width, "    ");
    for (const part of lines) add(part, "bold");
    if (line.extras.length > 0) {
      for (const part of wrap(`+ ${line.extras.join(", ")}`, width, "    ")) add(`  ${part}`);
    }
    if (line.nota)
      for (const part of wrap(`> ${line.nota}`, width, "    ")) add(`  ${part}`, "bold");
    if (line.tiempo) add(`  Tiempo ${line.tiempo}`);
  }
  add(rule);
  if (customer) {
    if (ticket.pedido.envio > 0) add(pad("Envio", money(ticket.pedido.envio), width));
    add(pad("TOTAL", money(ticket.pedido.total), width), "bold");
  }
  if (ticket.pedido.estadoPago === "pendiente") add("** PENDIENTE DE COBRO **", "bold");
  if (ticket.leyenda) for (const part of wrap(ticket.leyenda, width)) add(part, "center");

  const markup = [
    ...rows.map((row) => {
      const text = row.text;
      if (row.style === "big") {
        return `[align: centre][magnify: width 2; height 2]${text}[magnify][align: left]`;
      }
      if (row.style === "center") return `[align: centre]${text}[align: left]`;
      if (row.style === "bold") return `[bold: on]${text}[bold]`;
      return text;
    }),
    "",
    "[cut: feed; partial]",
  ].join("\n");
  const plain = `${rows.map((row) => row.text).join("\n")}\n\n\n`;
  return { markup, plain };
}

function money(value: number): string {
  return `${value.toFixed(2).replace(".", ",")} EUR`;
}

function pad(left: string, right: string, width: number): string {
  const space = Math.max(1, width - left.length - right.length);
  return `${left}${" ".repeat(space)}${right}`;
}
