import type { JobTicket } from "../repositories/comandas";
import { buildTicketRows, makeWrap, type RowStyle, type TicketText } from "./ticket-rows";

/**
 * Ticket de un trabajo de impresión en ESC/POS, el lenguaje de órdenes que entienden casi todas las
 * impresoras térmicas (Sunmi, Epson, genéricas). Sirve para cualquier transporte que entregue bytes
 * a la impresora (Sunmi Cloud, agente local).
 *
 * Caracteres, según el transporte:
 *  · `cp858` (por defecto): bytes con la página de códigos CP858 (CP850 con «€»), que cubre tildes,
 *    «ñ», «¿», «¡» y «€». Para los transportes que entregan bytes tal cual a la impresora (red local,
 *    agente). Lo que no está en la tabla se descarta.
 *  · `utf8`: texto en UTF-8 y sin `ESC t`. Es lo que espera Sunmi Cloud: la nube de Sunmi trata todo
 *    el contenido como UTF-8 y no le afecta la página de códigos de la impresora.
 * En los dos casos los textos de clientes se limpian de caracteres de control (incluidos ESC y GS)
 * para que nadie pueda inyectar órdenes.
 */

/** Byte CP858 de cada carácter no ASCII admitido. */
const CP858: Readonly<Record<string, number>> = {
  Ç: 0x80,
  ü: 0x81,
  é: 0x82,
  â: 0x83,
  ä: 0x84,
  à: 0x85,
  å: 0x86,
  ç: 0x87,
  ê: 0x88,
  ë: 0x89,
  è: 0x8a,
  ï: 0x8b,
  î: 0x8c,
  ì: 0x8d,
  Ä: 0x8e,
  Å: 0x8f,
  É: 0x90,
  ô: 0x93,
  ö: 0x94,
  ò: 0x95,
  û: 0x96,
  ù: 0x97,
  ÿ: 0x98,
  Ö: 0x99,
  Ü: 0x9a,
  á: 0xa0,
  í: 0xa1,
  ó: 0xa2,
  ú: 0xa3,
  ñ: 0xa4,
  Ñ: 0xa5,
  ª: 0xa6,
  º: 0xa7,
  "¿": 0xa8,
  "¡": 0xad,
  Á: 0xb5,
  Â: 0xb6,
  À: 0xb7,
  ã: 0xc6,
  Ã: 0xc7,
  Ê: 0xd2,
  Ë: 0xd3,
  È: 0xd4,
  "€": 0xd5,
  Í: 0xd6,
  Î: 0xd7,
  Ï: 0xd8,
  Ì: 0xde,
  Ó: 0xe0,
  Ô: 0xe2,
  Ò: 0xe3,
  õ: 0xe4,
  Õ: 0xe5,
  Ú: 0xe9,
  Û: 0xea,
  Ù: 0xeb,
  "·": 0xfa,
};

const ESC = 0x1b;
const GS = 0x1d;
/** ESC t n: selecciona la página de códigos. n = 19 es CP858 en Epson y compatibles (Sunmi). */
const CODE_PAGE_CP858 = 19;

/** Texto de una línea seguro para ESC/POS: sin controles y solo con caracteres de la tabla. */
export function escposClean(value: string): string {
  return (
    value
      .normalize("NFC")
      .replace(/[×✕]/g, "x")
      .replace(/[−–—]/g, "-")
      .replace(/[«»“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/…/g, "...")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: los controles (ESC, GS, saltos) se quitan a propósito.
      .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
      .split("")
      .filter((char) => (char >= " " && char <= "~") || char in CP858)
      .join("")
      .replace(/ {2,}/g, " ")
      .trim()
  );
}

/**
 * Texto de una línea seguro para ESC/POS en UTF-8: sin controles y solo con letras latinas, signos
 * habituales y «€» (los emojis y los alfabetos que la fuente de la impresora no tiene se descartan).
 */
export function escposCleanUtf8(value: string): string {
  return (
    value
      .normalize("NFC")
      .replace(/[×✕]/g, "x")
      .replace(/[−–—]/g, "-")
      .replace(/[«»“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/…/g, "...")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: los controles (ESC, GS, saltos) se quitan a propósito.
      .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
      .split("")
      .filter((char) => {
        const code = char.charCodeAt(0);
        return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0x24f) || code === 0x20ac;
      })
      .join("")
      .replace(/ {2,}/g, " ")
      .trim()
  );
}

const money = (value: number) => `${value.toFixed(2).replace(".", ",")} €`;
const WORDS = { void: "ANULACIÓN", shipping: "Envío" };

const ESCPOS_TEXT: TicketText = {
  clean: escposClean,
  wrap: makeWrap(escposClean),
  money,
  words: WORDS,
};

const ESCPOS_TEXT_UTF8: TicketText = {
  clean: escposCleanUtf8,
  wrap: makeWrap(escposCleanUtf8),
  money,
  words: WORDS,
};

/** Codifica texto limpio a bytes CP858. */
export function encodeCp858(value: string): number[] {
  const bytes: number[] = [];
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) bytes.push(code);
    else bytes.push(CP858[char] ?? 0x3f);
  }
  return bytes;
}

const STYLE_ON: Record<RowStyle, number[]> = {
  center: [ESC, 0x61, 1],
  bold: [ESC, 0x45, 1],
  big: [ESC, 0x61, 1, GS, 0x21, 0x11],
};
const STYLE_OFF: Record<RowStyle, number[]> = {
  center: [ESC, 0x61, 0],
  bold: [ESC, 0x45, 0],
  big: [GS, 0x21, 0x00, ESC, 0x61, 0],
};

export type EscPosOptions = {
  readonly restaurante: string;
  readonly timeZone: string;
  /** Codificación del texto: `cp858` (por defecto) o `utf8` (Sunmi Cloud). */
  readonly encoding?: "cp858" | "utf8";
};

const utf8 = new TextEncoder();

/**
 * Bytes ESC/POS del ticket: inicializa, fija la página de códigos (solo en `cp858`), imprime las
 * filas y corta.
 */
export function renderEscPosTicket(ticket: JobTicket, options: EscPosOptions): Uint8Array {
  const isUtf8 = options.encoding === "utf8";
  const rows = buildTicketRows(ticket, options, isUtf8 ? ESCPOS_TEXT_UTF8 : ESCPOS_TEXT);
  const out: number[] = isUtf8 ? [ESC, 0x40] : [ESC, 0x40, ESC, 0x74, CODE_PAGE_CP858];
  for (const row of rows) {
    if (row.style) out.push(...STYLE_ON[row.style]);
    out.push(...(isUtf8 ? utf8.encode(row.text) : encodeCp858(row.text)));
    if (row.style) out.push(...STYLE_OFF[row.style]);
    out.push(0x0a);
  }
  // Avance y corte parcial (GS V 66 n).
  out.push(0x0a, 0x0a, GS, 0x56, 66, 3);
  return Uint8Array.from(out);
}
