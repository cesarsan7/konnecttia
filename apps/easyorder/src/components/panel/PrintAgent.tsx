"use client";

import { useEffect, useRef } from "react";
import { printHtml } from "@/lib/panel/comanda";
import { deviceId, readPrints } from "@/lib/panel/print-device";
import { ticketHtml } from "@/lib/panel/ticket";
import { usePanel } from "./PanelProvider";
import { useAccess } from "./PanelShell";

const POLL_MS = 4_000;
/** Pausa entre tickets: el navegador necesita pintar y abrir cada diálogo de impresión. */
const GAP_MS = 1_800;

/**
 * Cola de impresión del servidor para ESTE navegador. Solo trabaja si el equipo es titular de
 * alguna impresora (Ajustes → Impresoras). Cada consulta renueva su señal de vida y reclama los
 * trabajos que le tocan; el servidor no los entrega dos veces, así que recargar la página o
 * reconectar el tiempo real no reimprime nada.
 */
export function PrintAgent() {
  const { api } = usePanel();
  const { slug, access } = useAccess();
  const busy = useRef(false);

  useEffect(() => {
    let active = true;
    const id = deviceId();

    async function tick() {
      if (!active || busy.current || !readPrints() || document.visibilityState === "hidden") return;
      busy.current = true;
      try {
        const result = await api.printJobs(slug, id);
        if (!active || !result.ok) return;
        for (const ticket of result.data.trabajos) {
          let error: string | undefined;
          try {
            printHtml(
              ticketHtml(ticket, {
                restaurante: access.restaurante.nombre,
                timeZone: access.restaurante.zona_horaria,
              }),
            );
          } catch (cause) {
            error = cause instanceof Error ? cause.message : "No se pudo imprimir";
          }
          await api.printResult(slug, ticket.id, id, error === undefined, error);
          await new Promise((resolve) => setTimeout(resolve, GAP_MS));
        }
      } finally {
        busy.current = false;
      }
    }

    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, slug, access.restaurante.nombre, access.restaurante.zona_horaria]);

  return null;
}
