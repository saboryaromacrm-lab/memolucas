import crypto from "node:crypto";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { libro, libroMarca } from "../db/schema.js";
import { abrir, sellar } from "../lib/cifrado.js";
import { bus } from "../lib/eventos.js";
import { indiceZip, leerZip } from "../lib/zip.js";
import { almacenCifrado, comoWebp } from "./archivos-cifrados.js";
import { actualizarConfig, obtenerConfig } from "./configuracion.js";
import { datosDeOpf, estanteAlLeer, formatoDe, limpiarPreferencias, rutaOpf, tituloDeArchivo, type Estante, type Formato, type Posicion, type PreferenciasLector } from "./libros-reglas.js";
import { crearNota } from "./notas.js";
import { ErrorUsuario } from "./recordatorios.js";

// Libros: la biblioteca (EPUB, PDF y TXT, cifrados), dónde quedó cada uno, los marcadores y subrayados, y cómo se lee.
// El libro se abre en el navegador: acá solo se guarda, se saca la portada y se anota la posición.

export const LIBRO_MAX_BYTES = 100 * 1024 * 1024;
const archivos = almacenCifrado("libros");
const nombrePortada = (archivo: string) => `${archivo}-portada`;
const PORTADA = { ancho: 600, alto: 900 };

type DatosLibro = { titulo: string; autor: string; nombre: string };
const abrirLibro = (c: string): DatosLibro => ({ titulo: "(no se puede leer)", autor: "", nombre: "libro", ...abrir<Partial<DatosLibro>>(c, {}) });

export type LibroVista = {
  id: number;
  formato: Formato;
  titulo: string;
  autor: string;
  nombre: string;
  bytes: number;
  conPortada: boolean;
  estante: Estante;
  posicion: Posicion | null;
  progreso: number;
  abiertoEn: Date | null;
  terminadoEn: Date | null;
  creadoEn: Date;
};
export type ColorMarca = "amarillo" | "verde" | "azul" | "rosa";
export type MarcaVista = { id: number; tipo: "marcador" | "subrayado"; color: ColorMarca | null; posicion: Posicion; progreso: number; cita: string; nota: string; creadoEn: Date };

type FilaLibro = typeof libro.$inferSelect;
const aVista = (f: FilaLibro): LibroVista => {
  const d = abrirLibro(f.datosCifrados);
  return {
    id: f.id,
    formato: f.formato,
    titulo: d.titulo,
    autor: d.autor,
    nombre: d.nombre,
    bytes: f.bytes,
    conPortada: f.conPortada,
    estante: f.estante,
    posicion: f.posicion,
    progreso: f.progreso,
    abiertoEn: f.abiertoEn,
    terminadoEn: f.terminadoEn,
    creadoEn: f.creadoEn,
  };
};
const aMarca = (m: typeof libroMarca.$inferSelect): MarcaVista => {
  const d = abrir<{ cita?: string; nota?: string }>(m.datosCifrados, {});
  return { id: m.id, tipo: m.tipo, color: m.color, posicion: m.posicion, progreso: m.progreso, cita: d.cita ?? "", nota: d.nota ?? "", creadoEn: m.creadoEn };
};

async function fila(id: number): Promise<FilaLibro> {
  const [f] = await db.select().from(libro).where(eq(libro.id, id));
  if (!f) throw new ErrorUsuario("Ese libro ya no está.");
  return f;
}

/** Los libros, los últimos abiertos primero y después los recién subidos. */
export async function listarLibros(): Promise<LibroVista[]> {
  const filas = await db.select().from(libro).orderBy(sql`${libro.abiertoEn} desc nulls last`, desc(libro.creadoEn));
  return filas.map(aVista);
}

export async function obtenerLibro(id: number): Promise<LibroVista & { marcas: MarcaVista[] }> {
  const [f, marcas] = await Promise.all([fila(id), db.select().from(libroMarca).where(eq(libroMarca.libroId, id)).orderBy(asc(libroMarca.progreso), asc(libroMarca.id))]);
  return { ...aVista(f), marcas: marcas.map(aMarca) };
}

/**
 * El EPUB con protección (DRM) no se puede abrir: trae los textos cifrados. Las letras ofuscadas (algo común y
 * permitido) no cuentan.
 */
function conProteccion(datos: Buffer, indice: ReturnType<typeof indiceZip>): boolean {
  if (!indice) return false;
  if (indice.has("META-INF/rights.xml")) return true;
  const enc = indice.get("META-INF/encryption.xml");
  const xml = enc ? (leerZip(datos, enc)?.toString("utf8") ?? "") : "";
  const algoritmos = [...xml.matchAll(/<(?:\w+:)?EncryptionMethod\b[^>]*Algorithm\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
  return algoritmos.some((a) => !/idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/.test(a));
}

/** Título, autor y portada de un EPUB (lo que no se encuentre queda vacío). */
async function datosEpub(datos: Buffer): Promise<{ titulo: string | null; autor: string | null; portada: Buffer | null }> {
  const indice = indiceZip(datos);
  if (!indice) throw new ErrorUsuario("El EPUB está dañado: no se puede abrir.");
  if (conProteccion(datos, indice)) throw new ErrorUsuario("Ese libro tiene protección (DRM) de la tienda donde lo compraste: no se puede abrir fuera de su app.");
  const container = indice.get("META-INF/container.xml");
  const ruta = container ? rutaOpf(leerZip(datos, container)?.toString("utf8") ?? "") : null;
  const opf = ruta ? indice.get(ruta) : null;
  if (!ruta || !opf) throw new ErrorUsuario("El EPUB está dañado: no tiene su índice.");
  const d = datosDeOpf(leerZip(datos, opf)?.toString("utf8") ?? "", ruta);
  const imagen = d.portada ? indice.get(d.portada) : null;
  const crudo = imagen ? leerZip(datos, imagen) : null;
  const portada = crudo ? ((await comoWebp(crudo, PORTADA).catch(() => null))?.data ?? null) : null;
  return { titulo: d.titulo, autor: d.autor, portada };
}

/** Kindle y otros formatos que no se abren acá: el motivo, para explicarlo. */
function noSeAbre(nombre: string): string {
  if (/\.(mobi|azw\d?|kfx|prc)$/i.test(nombre)) return "Los libros de Kindle (MOBI, AZW) no se pueden abrir acá. Si no tiene protección, pasalo a EPUB (por ejemplo con Calibre) y subilo de nuevo.";
  return "Ese archivo no es un libro que se pueda abrir: acepto EPUB, PDF y TXT.";
}

/** Guarda un libro. Si ya estaba (mismo archivo), devuelve ese con repetido: true. */
export async function subirLibro(datos: Buffer, nombre: string, mime: string): Promise<{ libro: LibroVista; repetido: boolean }> {
  if (!datos.length) throw new ErrorUsuario("El archivo está vacío.");
  if (datos.length > LIBRO_MAX_BYTES) throw new ErrorUsuario(`El libro pesa más de ${LIBRO_MAX_BYTES / 1024 ** 2} MB.`);
  const formato = formatoDe(nombre, mime, datos);
  if (!formato) throw new ErrorUsuario(noSeAbre(nombre));
  const huella = crypto.createHash("sha256").update(datos).digest("hex");
  const [ya] = await db.select().from(libro).where(eq(libro.huella, huella));
  if (ya) return { libro: aVista(ya), repetido: true };

  const meta = formato === "epub" ? await datosEpub(datos) : { titulo: null, autor: null, portada: null };
  const archivo = archivos.nuevoNombre();
  await archivos.guardar(archivo, datos);
  if (meta.portada) await archivos.guardar(nombrePortada(archivo), meta.portada);
  const [f] = await db
    .insert(libro)
    .values({
      formato,
      archivo,
      huella,
      bytes: datos.length,
      conPortada: !!meta.portada,
      datosCifrados: sellar({ titulo: meta.titulo ?? tituloDeArchivo(nombre), autor: meta.autor ?? "", nombre } satisfies DatosLibro),
    })
    .returning();
  bus.avisar("libros");
  return { libro: aVista(f), repetido: false };
}

const MIME: Record<Formato, string> = { epub: "application/epub+zip", pdf: "application/pdf", txt: "text/plain; charset=utf-8" };

export async function leerArchivoLibro(id: number): Promise<{ datos: Buffer; mime: string; nombre: string }> {
  const f = await fila(id);
  const datos = await archivos.leer(f.archivo);
  if (!datos) throw new ErrorUsuario("No se pudo abrir el archivo del libro.");
  return { datos, mime: MIME[f.formato], nombre: abrirLibro(f.datosCifrados).nombre };
}

export async function leerPortada(id: number): Promise<Buffer> {
  const f = await fila(id);
  const datos = f.conPortada ? await archivos.leer(nombrePortada(f.archivo)) : null;
  if (!datos) throw new ErrorUsuario("Este libro no tiene portada.");
  return datos;
}

/**
 * La portada que arma el navegador la primera vez que abre un PDF (la primera hoja), con el título y el autor que
 * trae el PDF adentro, si los tiene. Solo si todavía no tiene portada.
 */
export async function guardarPortada(id: number, imagen: Buffer, d: { titulo?: string; autor?: string }): Promise<LibroVista> {
  const f = await fila(id);
  if (f.conPortada) return aVista(f);
  const portada = await comoWebp(imagen, PORTADA).catch(() => {
    throw new ErrorUsuario("La portada no es una imagen.");
  });
  await archivos.guardar(nombrePortada(f.archivo), portada.data);
  const actual = abrirLibro(f.datosCifrados);
  const datos: DatosLibro = { ...actual, titulo: d.titulo?.trim() || actual.titulo, autor: actual.autor || d.autor?.trim() || "" };
  const [n] = await db.update(libro).set({ conPortada: true, datosCifrados: sellar(datos) }).where(eq(libro.id, id)).returning();
  bus.avisar("libros");
  return aVista(n);
}

export async function actualizarLibro(id: number, c: { titulo?: string; autor?: string; estante?: Estante }): Promise<LibroVista> {
  const f = await fila(id);
  const actual = abrirLibro(f.datosCifrados);
  const titulo = c.titulo === undefined ? actual.titulo : c.titulo.trim();
  if (!titulo) throw new ErrorUsuario("El título no puede quedar vacío.");
  const [n] = await db
    .update(libro)
    .set({
      datosCifrados: sellar({ ...actual, titulo, autor: c.autor === undefined ? actual.autor : c.autor.trim() }),
      ...(c.estante && c.estante !== f.estante ? { estante: c.estante, terminadoEn: c.estante === "leido" ? new Date() : null } : {}),
    })
    .where(eq(libro.id, id))
    .returning();
  bus.avisar("libros");
  return aVista(n);
}

/**
 * Dónde quedó: sigue igual en los otros dispositivos (los que tengan el libro abierto se mueven solos; dispositivo
 * dice cuál lo movió, para que ese no salte). Cambia de estante solo al empezar y al terminar.
 */
export async function guardarPosicion(id: number, posicion: Posicion, progreso: number, dispositivo: string): Promise<LibroVista> {
  const f = await fila(id);
  const estante = estanteAlLeer(f.estante, progreso);
  const [n] = await db
    .update(libro)
    .set({ posicion, progreso, abiertoEn: new Date(), estante, ...(estante === "leido" && f.estante !== "leido" ? { terminadoEn: new Date() } : {}) })
    .where(eq(libro.id, id))
    .returning();
  bus.avisar("libros", { id, posicion, progreso, dispositivo });
  return aVista(n);
}

export async function borrarLibro(id: number) {
  const f = await fila(id);
  await db.delete(libro).where(eq(libro.id, id));
  await archivos.borrar([f.archivo, nombrePortada(f.archivo)]);
  bus.avisar("libros");
}

// ── Marcadores y subrayados ──

export type DatosMarca = { tipo: "marcador" | "subrayado"; color: MarcaVista["color"]; posicion: Posicion; progreso: number; cita: string; nota: string };

export async function crearMarca(libroId: number, d: DatosMarca): Promise<MarcaVista> {
  await fila(libroId);
  const [m] = await db
    .insert(libroMarca)
    .values({
      libroId,
      tipo: d.tipo,
      color: d.tipo === "subrayado" ? (d.color ?? "amarillo") : null,
      posicion: d.posicion,
      progreso: d.progreso,
      datosCifrados: sellar({ cita: d.cita.trim(), nota: d.nota.trim() }),
    })
    .returning();
  bus.avisar("libros", { id: libroId });
  return aMarca(m);
}

export async function actualizarMarca(id: number, c: { color?: ColorMarca; nota?: string }): Promise<MarcaVista> {
  const [m] = await db.select().from(libroMarca).where(eq(libroMarca.id, id));
  if (!m) throw new ErrorUsuario("Esa marca ya no está.");
  const actual = abrir<{ cita?: string; nota?: string }>(m.datosCifrados, {});
  const [n] = await db
    .update(libroMarca)
    .set({ ...(c.color && m.tipo === "subrayado" ? { color: c.color } : {}), datosCifrados: sellar({ ...actual, nota: c.nota === undefined ? (actual.nota ?? "") : c.nota.trim() }) })
    .where(eq(libroMarca.id, id))
    .returning();
  bus.avisar("libros", { id: m.libroId });
  return aMarca(n);
}

export async function borrarMarca(id: number) {
  const [m] = await db.delete(libroMarca).where(eq(libroMarca.id, id)).returning();
  if (m) bus.avisar("libros", { id: m.libroId });
}

/** Los subrayados (con sus notas) a una nota nueva en Notas, en el orden del libro. */
export async function subrayadosANotas(libroId: number) {
  const l = await obtenerLibro(libroId);
  const subrayados = l.marcas.filter((m) => m.tipo === "subrayado");
  if (!subrayados.length) throw new ErrorUsuario("Este libro todavía no tiene subrayados.");
  const contenido = subrayados.map((m) => `«${m.cita}»${m.nota ? `\n   ✏️ ${m.nota}` : ""}`).join("\n\n");
  return crearNota({ titulo: `📖 ${l.titulo}${l.autor ? ` · ${l.autor}` : ""}`, contenido, categoria: "ideas" });
}

// ── Cómo se lee ──

export async function obtenerPreferencias(): Promise<PreferenciasLector> {
  return limpiarPreferencias((await obtenerConfig()).lector);
}

export async function guardarPreferencias(cambios: Partial<PreferenciasLector>): Promise<PreferenciasLector> {
  const p = limpiarPreferencias({ ...(await obtenerPreferencias()), ...cambios });
  await actualizarConfig({ lector: p });
  bus.avisar("libros", { preferencias: true });
  return p;
}
