import { normalizar } from "../lib/textos.js";

// Lo que se le suma a un recordatorio al responderle («también comprar pan»): un renglón «➕ …» en su descripción,
// así sale en el aviso y se ve (y se edita) en el panel.

const MARCA = "➕ ";
export const conMayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Lo sumado, en orden. */
export const sumadosDe = (descripcion: string | null) =>
  (descripcion ?? "")
    .split("\n")
    .filter((l) => l.startsWith(MARCA))
    .map((l) => l.slice(MARCA.length));

/** La descripción con lo nuevo al final (si ya estaba, queda igual). */
export function sumarA(descripcion: string | null, item: string): string {
  const nuevo = conMayuscula(item.trim());
  if (sumadosDe(descripcion).some((s) => normalizar(s) === normalizar(nuevo))) return descripcion ?? "";
  return [descripcion?.trim(), MARCA + nuevo].filter(Boolean).join("\n");
}

const VACIAS = new Set(["del", "las", "los", "que", "eso", "esto", "sumado", "ya"]);
/** La descripción sin lo sumado que tiene todas las palabras de lo que dijo («lo de Noe»); null si no hay ninguno. */
export function quitarDe(descripcion: string | null, item: string): { descripcion: string; quitado: string } | null {
  const palabras = normalizar(item)
    .split(" ")
    .filter((p) => p.length > 2 && !VACIAS.has(p));
  const lineas = (descripcion ?? "").split("\n");
  const k = palabras.length ? lineas.findIndex((l) => l.startsWith(MARCA) && palabras.every((p) => normalizar(l).includes(p))) : -1;
  if (k < 0) return null;
  return { descripcion: lineas.filter((_, j) => j !== k).join("\n").trim(), quitado: lineas[k].slice(MARCA.length) };
}

/** El recordatorio aparte que se arma para la próxima vez de uno que se repite: dice con cuál va. */
export const vaCon = (titulo: string) => `Va con: ${titulo}`;
