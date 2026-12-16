import { dueSunmiNotices, markSunmiNotified } from "../repositories/comandas";
import type { Sql } from "./db";
import type { SunmiClient } from "./sunmi";

export type SunmiNotifierOptions = {
  readonly sql: Sql;
  readonly client: SunmiClient;
  readonly intervalMs: number;
  /** Segundos antes de volver a avisar a una impresora que sigue con trabajos pendientes. */
  readonly gapSeconds: number;
  readonly now: () => Date;
  readonly log: (
    level: "info" | "error",
    message: string,
    fields?: Record<string, unknown>,
  ) => void;
};

/**
 * Un recorrido del avisador: a cada impresora Sunmi con trabajos pendientes le avisa a través de la
 * nube de Sunmi («hay pedidos»); ella llama entonces a nuestras rutas a recogerlos. Un fallo con
 * una impresora no impide avisar al resto. Devuelve cuántas se avisaron.
 */
export async function notifySunmiPrinters(options: SunmiNotifierOptions): Promise<number> {
  const due = await dueSunmiNotices(options.sql, options.now(), options.gapSeconds);
  let notified = 0;
  for (const printer of due) {
    try {
      await options.client.notifyNewTicket(printer.sn);
      await markSunmiNotified(options.sql, printer.id);
      notified += 1;
    } catch (error) {
      options.log("error", "sunmi_aviso_fallido", {
        impresora: printer.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return notified;
}

/** Arranca el avisador en segundo plano. Devuelve la función que lo para. */
export function startSunmiNotifier(options: SunmiNotifierOptions): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await notifySunmiPrinters(options);
    } catch (error) {
      options.log("error", "sunmi_avisador_fallido", {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      running = false;
    }
  }, options.intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
