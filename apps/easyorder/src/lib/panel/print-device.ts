/** Identidad de este navegador como equipo de impresión (el servidor decide quién imprime). */

const DEVICE_KEY = "easyorder.panel.equipo";
const PRINTS_KEY = "easyorder.panel.imprime";

function randomId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Id estable de este navegador. Sin almacenamiento, dura la visita. */
let memoryId: string | null = null;
export function deviceId(): string {
  try {
    const stored = localStorage.getItem(DEVICE_KEY);
    if (stored && stored.length >= 8) return stored;
    const created = randomId();
    localStorage.setItem(DEVICE_KEY, created);
    return created;
  } catch {
    memoryId ??= randomId();
    return memoryId;
  }
}

export function deviceName(): string {
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const system = /Android/i.test(agent)
    ? "Android"
    : /iPhone|iPad/i.test(agent)
      ? "iPad/iPhone"
      : /Windows/i.test(agent)
        ? "Windows"
        : /Mac/i.test(agent)
          ? "Mac"
          : "Equipo";
  return `${system} · ${deviceId().slice(0, 4)}`;
}

/** ¿Este navegador es titular de alguna impresora? Solo entonces consulta los trabajos. */
export function readPrints(): boolean {
  try {
    return localStorage.getItem(PRINTS_KEY) === "1";
  } catch {
    return false;
  }
}

export function savePrints(value: boolean): void {
  try {
    if (value) localStorage.setItem(PRINTS_KEY, "1");
    else localStorage.removeItem(PRINTS_KEY);
  } catch {
    // Sin almacenamiento: dura esta visita.
  }
}
