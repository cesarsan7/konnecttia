import type { JobTicket } from "../repositories/comandas";

/**
 * Contenido de un ticket de comanda como filas neutras (texto + estilo), sin saber cómo se envía a
 * la impresora. Cada transporte lo codifica a su formato: Star Markup (CloudPRNT), ESC/POS (Sunmi
 * y agente local). Así la comanda es idéntica sea cual sea el transporte de la impresora.
 *
 * Cada transporte decide cómo se limpia el texto del cliente (`TicketText`): nadie puede colar
 * órdenes a la impresora por el nombre de un producto o una nota.
 */

export type RowStyle = "center" | "big" | "bold";
export type Row = { readonly text: string; readonly style?: RowStyle };

export type TicketText = {
  /** Una línea segura: sin caracteres de control ni órdenes del formato destino. */
  readonly clean: (value: string) => string;
  readonly wrap: (text: string, width: number, indent?: string) => string[];
  readonly money: (value: number) => string;
  /** Palabras fijas del ticket (el ESC/POS puede llevar tildes; el markup va en ASCII). */
  readonly words: { readonly void: string; readonly shipping: string };
};

export type TicketOptions = {
  readonly restaurante: string;
  readonly timeZone: string;
};

const TITLE = { cocina: "COCINA", barra: "BARRA" } as const;

/** Columnas por tipo de papel (fuente normal). */
export function columns(paperMm: 58 | 80): number {
  return paperMm === 58 ? 32 : 48;
}

/** Parte un texto en líneas de `width` columnas; `indent` se antepone a las líneas de continuación. */
export function makeWrap(clean: (value: string) => string) {
  return (text: string, width: number, indent = ""): string[] => {
    const out: string[] = [];
    let line = "";
    for (const word of clean(text).split(" ").filter(Boolean)) {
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
  };
}

export function pad(left: string, right: string, width: number): string {
  const space = Math.max(1, width - left.length - right.length);
  return `${left}${" ".repeat(space)}${right}`;
}

export function buildTicketRows(
  ticket: JobTicket,
  options: TicketOptions,
  text: TicketText,
): readonly Row[] {
  const { clean, wrap, money, words } = text;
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
  const title = voided ? words.void : TITLE[ticket.destino];
  const code = clean(ticket.pedido.codigo ?? `#${ticket.pedido.id}`);
  const origin = clean(
    ticket.pedido.mesa
      ? `Mesa ${ticket.pedido.mesa}`
      : (ticket.pedido.canal ?? ticket.pedido.tipoDespacho ?? "").toUpperCase(),
  );

  const rows: Row[] = [];
  const add = (value: string, style?: RowStyle) => rows.push({ text: value, style });
  const shop = [options.restaurante, ticket.pedido.local].filter(Boolean).join(" - ");
  for (const part of wrap(shop, width)) add(part, "center");
  add(title, "big");
  for (const label of ticket.rotulos) add(`** ${clean(label)} **`, "bold");
  add(ticket.ronda ? `${code}  Ronda ${ticket.ronda}` : code, "big");
  if (origin) add(origin, "center");
  add(
    `${when}${ticket.pedido.tiempoEstimado ? ` ${clean(ticket.pedido.tiempoEstimado)}` : ""}`,
    "center",
  );
  if (ticket.pedido.mesero) add(`Atiende: ${clean(ticket.pedido.mesero)}`, "center");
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
    if (ticket.pedido.envio > 0) add(pad(words.shipping, money(ticket.pedido.envio), width));
    add(pad("TOTAL", money(ticket.pedido.total), width), "bold");
  }
  if (ticket.pedido.estadoPago === "pendiente") add("** PENDIENTE DE COBRO **", "bold");
  if (ticket.leyenda) for (const part of wrap(ticket.leyenda, width)) add(part, "center");
  return rows;
}
