import type { PosicionLibro } from "../lib/tipos";

// Leer sin conexión: «Guardar en este dispositivo» deja el archivo, la tapa y los datos del libro en el navegador
// (el service worker los sirve cuando no hay internet). Lo que se lee sin conexión se manda cuando vuelve.

/** El mismo nombre que usa sw.js. */
const CACHE = "memolucas-libros";
const rutas = (id: number) => [`/api/libros/${id}/archivo`, `/api/libros/${id}`, `/api/libros/${id}/portada`];

export const sePuedeGuardar = () => typeof caches !== "undefined";

/** Los libros guardados en este dispositivo. */
export async function guardados(): Promise<Set<number>> {
  if (!sePuedeGuardar()) return new Set();
  const c = await caches.open(CACHE);
  return new Set((await c.keys()).flatMap((r) => new URL(r.url).pathname.match(/^\/api\/libros\/(\d+)\/archivo$/)?.slice(1).map(Number) ?? []));
}

export async function guardarEnDispositivo(id: number, conPortada: boolean) {
  const c = await caches.open(CACHE);
  const [archivo, datos, portada] = rutas(id);
  await c.addAll(conPortada ? [archivo, datos, portada] : [archivo, datos]);
  // Que el navegador no lo borre solo cuando le falta lugar.
  await navigator.storage?.persist?.().catch(() => false);
}

export async function quitarDelDispositivo(id: number) {
  if (!sePuedeGuardar()) return;
  const c = await caches.open(CACHE);
  await Promise.all(rutas(id).map((r) => c.delete(r)));
}

// ── Dónde quedaste, mientras no hay conexión ──
/** en: cuándo se leyó (para no pisar lo que se leyó después en otro dispositivo). */
export type Pendiente = { posicion: PosicionLibro; progreso: number; en: number };
const clave = (id: number) => `memolucas-libro-posicion-${id}`;

export function posicionPendiente(id: number): Pendiente | null {
  try {
    const t = localStorage.getItem(clave(id));
    return t ? (JSON.parse(t) as Pendiente) : null;
  } catch {
    return null;
  }
}
export function anotarPendiente(id: number, p: Pendiente | null) {
  try {
    if (p) localStorage.setItem(clave(id), JSON.stringify(p));
    else localStorage.removeItem(clave(id));
  } catch {
    /* sin almacenamiento (modo privado): queda solo en memoria */
  }
}
