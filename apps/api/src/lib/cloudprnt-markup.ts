import type { JobTicket } from "../repositories/comandas";
import { buildTicketRows, columns, makeWrap, type TicketText } from "./ticket-rows";

export { columns };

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

export const wrap = makeWrap(ascii);

export type CloudPrntTicketOptions = {
  readonly restaurante: string;
  readonly timeZone: string;
};

export type RenderedTicket = { readonly markup: string; readonly plain: string };

const MARKUP_TEXT: TicketText = {
  clean: ascii,
  wrap,
  money: (value) => `${value.toFixed(2).replace(".", ",")} EUR`,
  words: { void: "ANULACION", shipping: "Envio" },
};

export function renderCloudPrntTicket(
  ticket: JobTicket,
  options: CloudPrntTicketOptions,
): RenderedTicket {
  const rows = buildTicketRows(ticket, options, MARKUP_TEXT);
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
