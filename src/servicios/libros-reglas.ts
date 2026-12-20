import path from "node:path";

// Reglas de Libros sin base de datos: qué formato es, el título que sale del nombre, los datos de un EPUB, cuándo
// cambia de estante y las preferencias del lector.

export type Formato = "epub" | "pdf" | "txt";
export type Estante = "por_leer" | "leyendo" | "leido";
export const ESTANTES: Estante[] = ["leyendo", "por_leer", "leido"];

/**
 * Un lugar del libro. En EPUB y TXT: la sección (s), el camino hasta el texto (c, «4/2/1»: hijos desde el cuerpo), la
 * letra dentro (o) y la fracción de la sección (f, por si el camino no se encuentra). En PDF: la página (s, desde 0).
 * hasta: el final de un subrayado.
 */
export type Posicion = { s: number; c?: string; o?: number; f: number; hasta?: { c: string; o: number } };

/** Sin pasar por la casilla de «Leído», al llegar acá se da por terminado. */
export const PROGRESO_TERMINADO = 0.995;

/** El estante al moverse en el libro: al empezar pasa a «Leyendo» y al llegar al final, a «Leído». */
export function estanteAlLeer(actual: Estante, progreso: number): Estante {
  if (progreso >= PROGRESO_TERMINADO) return "leido";
  if (actual === "por_leer") return "leyendo";
  return actual;
}

const EXTENSION: Record<string, Formato> = { epub: "epub", pdf: "pdf", txt: "txt" };

/** El formato por el contenido (un EPUB es un zip; un PDF empieza con %PDF) y, para el texto, por la extensión. */
export function formatoDe(nombre: string, mime: string, datos: Buffer): Formato | null {
  const inicio = datos.subarray(0, 64).toString("latin1");
  if (inicio.startsWith("%PDF")) return "pdf";
  if (inicio.startsWith("PK\x03\x04")) return inicio.includes("mimetypeapplication/epub+zip") || EXTENSION[ext(nombre)] === "epub" || mime === "application/epub+zip" ? "epub" : null;
  if (EXTENSION[ext(nombre)] === "txt" || mime.startsWith("text/plain")) return "txt";
  return null;
}
const ext = (nombre: string) => path.extname(nombre).slice(1).toLowerCase();

/** «el-principito_saint-exupery.epub» → «El principito saint exupery». */
/**
 * Lo que llega por WhatsApp y va a Libros: un EPUB (o uno de Kindle, para explicar por qué no se puede), o un PDF o
 * un TXT si el mensaje dice «libro».
 */
export function vaALibros(nombre: string, mime: string, epigrafe: string | null): boolean {
  if (/\.(epub|mobi|azw3?|kfx)$/i.test(nombre) || mime === "application/epub+zip") return true;
  const pdfOTxt = /\.(pdf|txt)$/i.test(nombre) || mime === "application/pdf" || mime.startsWith("text/plain");
  return pdfOTxt && !!epigrafe && /\blibros?\b/i.test(epigrafe);
}

export function tituloDeArchivo(nombre: string): string {
  const base = path.basename(nombre, path.extname(nombre)).replace(/[_]+/g, " ").replace(/\s*-\s*/g, " - ").replace(/\s+/g, " ").trim();
  const limpio = base.replace(/^-|-$/g, "").trim() || "Libro sin título";
  return limpio.charAt(0).toUpperCase() + limpio.slice(1);
}

/** Un texto que viene en UTF-8 o, si no lo es (archivos viejos de Windows), en Windows-1252. */
export function decodificarTexto(datos: Buffer): string {
  const sinMarca = datos[0] === 0xef && datos[1] === 0xbb && datos[2] === 0xbf ? datos.subarray(3) : datos;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(sinMarca);
  } catch {
    return new TextDecoder("windows-1252").decode(sinMarca);
  }
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const desarmar = (t: string) =>
  t
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
      e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTIDADES[e.toLowerCase()] ?? m),
    )
    .replace(/\s+/g, " ")
    .trim();

/** Los valores de un atributo de una etiqueta («<item id="x" href="y"/>» → { id, href }). */
function atributos(etiqueta: string): Record<string, string> {
  const r: Record<string, string> = {};
  for (const m of etiqueta.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) r[m[1].toLowerCase()] = desarmar(m[3] ?? m[4] ?? "");
  return r;
}

/** Dónde está el OPF (el índice del EPUB), según META-INF/container.xml. */
export function rutaOpf(container: string): string | null {
  const m = /<rootfile\b[^>]*>/i.exec(container);
  return m ? (atributos(m[0])["full-path"] ?? null) : null;
}

export type DatosEpub = { titulo: string | null; autor: string | null; portada: string | null };

/**
 * Título, autor y la imagen de portada (su ruta dentro del zip) desde el OPF. La portada: la marcada «cover-image»
 * (EPUB 3), la de <meta name="cover"> (EPUB 2) o un archivo de imagen que se llame «cover» o «portada».
 */
export function datosDeOpf(opf: string, rutaDelOpf: string): DatosEpub {
  const texto = (etiqueta: string) => {
    const m = new RegExp(`<(?:dc:)?${etiqueta}\\b[^>]*>([\\s\\S]*?)</(?:dc:)?${etiqueta}>`, "i").exec(opf);
    return m ? desarmar(m[1]) || null : null;
  };
  const items = [...opf.matchAll(/<item\b[^>]*>/gi)].map((m) => atributos(m[0]));
  const idCover = [...opf.matchAll(/<meta\b[^>]*>/gi)].map((m) => atributos(m[0])).find((a) => a.name === "cover")?.content;
  const imagen = (i: Record<string, string>) => /^image\//.test(i["media-type"] ?? "");
  const portada =
    items.find((i) => imagen(i) && (i.properties ?? "").split(/\s+/).includes("cover-image")) ??
    items.find((i) => imagen(i) && idCover && i.id === idCover) ??
    items.find((i) => imagen(i) && /cover|portada/i.test(`${i.id} ${i.href}`));
  const base = path.posix.dirname(rutaDelOpf);
  return {
    titulo: texto("title"),
    autor: texto("creator"),
    portada: portada?.href ? path.posix.normalize(path.posix.join(base === "." ? "" : base, decodeURIComponent(portada.href))) : null,
  };
}

// ── Preferencias del lector ──

export const TEMAS = ["sepia", "crema", "blanco", "pizarra", "noche"] as const;
export const LETRAS = ["literata", "atkinson", "dislexia"] as const;
export const MARGENES = ["chicos", "medios", "grandes"] as const;

export type PreferenciasLector = {
  tema: (typeof TEMAS)[number];
  /** Pasar solo a Noche entre estas horas (HH:MM). */
  nocheAuto: boolean;
  nocheDesde: string;
  nocheHasta: string;
  /** 30 a 100: lo que se ve de brillo (oscurece la página más que el mínimo del celular). */
  brillo: number;
  letra: (typeof LETRAS)[number];
  /** Tamaño de la letra en píxeles: en el celular y en pantallas grandes van por separado. */
  tamanoCelular: number;
  tamanoGrande: number;
  interlineado: number;
  margenes: (typeof MARGENES)[number];
  justificado: boolean;
  /** Con la pantalla acostada y ancha, dos páginas como un libro de papel. */
  doblePagina: boolean;
};

export const PREFERENCIAS_DEFECTO: PreferenciasLector = {
  tema: "sepia",
  nocheAuto: false,
  nocheDesde: "21:00",
  nocheHasta: "07:00",
  brillo: 100,
  letra: "literata",
  tamanoCelular: 19,
  tamanoGrande: 21,
  interlineado: 1.6,
  margenes: "medios",
  justificado: true,
  doblePagina: true,
};

export const TAMANO_MIN = 12;
export const TAMANO_MAX = 44;

const entre = (v: unknown, min: number, max: number, defecto: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : defecto);
const hora = (v: unknown, defecto: string) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : defecto);
const de = <T extends string>(lista: readonly T[], v: unknown, defecto: T): T => (lista.includes(v as T) ? (v as T) : defecto);

/** Las preferencias completas y dentro de los límites (lo que falta o no vale, el de entrada). */
export function limpiarPreferencias(p: Partial<Record<keyof PreferenciasLector, unknown>>): PreferenciasLector {
  const d = PREFERENCIAS_DEFECTO;
  return {
    tema: de(TEMAS, p.tema, d.tema),
    nocheAuto: typeof p.nocheAuto === "boolean" ? p.nocheAuto : d.nocheAuto,
    nocheDesde: hora(p.nocheDesde, d.nocheDesde),
    nocheHasta: hora(p.nocheHasta, d.nocheHasta),
    brillo: Math.round(entre(p.brillo, 30, 100, d.brillo)),
    letra: de(LETRAS, p.letra, d.letra),
    tamanoCelular: Math.round(entre(p.tamanoCelular, TAMANO_MIN, TAMANO_MAX, d.tamanoCelular)),
    tamanoGrande: Math.round(entre(p.tamanoGrande, TAMANO_MIN, TAMANO_MAX, d.tamanoGrande)),
    interlineado: Math.round(entre(p.interlineado, 1.2, 2.2, d.interlineado) * 20) / 20,
    margenes: de(MARGENES, p.margenes, d.margenes),
    justificado: typeof p.justificado === "boolean" ? p.justificado : d.justificado,
    doblePagina: typeof p.doblePagina === "boolean" ? p.doblePagina : d.doblePagina,
  };
}
