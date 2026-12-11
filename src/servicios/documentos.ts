import fs from "node:fs/promises";
import sharp from "sharp";
import { and, asc, count, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { docArchivo, docCarpeta, documento, pagoFijo, pagoLugar } from "../db/schema.js";
import { rutas } from "../entorno.js";
import { abrir, sellar } from "../lib/cifrado.js";
import { bus } from "../lib/eventos.js";
import { registrar } from "../lib/log.js";
import { normalizar } from "../lib/textos.js";
import { almacenCifrado } from "./archivos-cifrados.js";
import { obtenerConfig } from "./configuracion.js";
import { enFila } from "./disparador.js";
import { prepararArchivo, tipoDe, type TipoArchivo } from "./documentos-archivos.js";
import { enviador } from "./enviador.js";
import { registrarMensaje } from "./mensajes.js";
import { abrirFijo } from "./pagos.js";
import { ErrorUsuario } from "./recordatorios.js";
import { cuandoVence, diasParaVencer, momentoAviso, sePuedeAvisar } from "./vencimientos.js";

// Documentos: carpetas, documentos (nombre, etiquetas, anotación, vencimiento, el concepto de Pagos) y sus archivos,
// todo cifrado. Lo borrado va a la papelera por 30 días. Antes de vencer, avisa por WhatsApp.

export const ARCHIVO_MAX_BYTES = 50 * 1024 * 1024;
export const ARCHIVOS_POR_DOCUMENTO = 20;
export const DIAS_PAPELERA_DOCUMENTOS = 30;
/** Con menos lugar libre en el disco se avisa. */
const DISCO_POCO = 2 * 1024 ** 3;

const archivos = almacenCifrado("documentos");
const nombreMini = (archivo: string) => `${archivo}-mini`;

type DatosDoc = { nombre: string; etiquetas: string[]; anotacion: string; resumen: string; texto: string };
const VACIO: DatosDoc = { nombre: "(no se puede leer)", etiquetas: [], anotacion: "", resumen: "", texto: "" };
const abrirDoc = (c: string): DatosDoc => ({ ...VACIO, ...abrir<Partial<DatosDoc>>(c, VACIO) });

export type ArchivoDoc = { id: number; nombre: string; mime: string; tipo: TipoArchivo; bytes: number; ancho: number | null; alto: number | null; conMini: boolean };
export type EstadoVence = "vencido" | "pronto" | "al_dia";
export type DocumentoVista = {
  id: number;
  nombre: string;
  etiquetas: string[];
  anotacion: string;
  resumen: string;
  carpetaId: number | null;
  carpeta: string | null;
  fijoId: number | null;
  fijo: string | null;
  vence: string | null;
  avisoDias: number;
  /** Con vencimiento: vencido, vence pronto (dentro de los días del aviso) o al día. */
  estadoVence: EstadoVence | null;
  diasParaVencer: number | null;
  leidoIa: boolean;
  archivos: ArchivoDoc[];
  bytes: number;
  creadoEn: Date;
  actualizadoEn: Date;
  borradoEn: Date | null;
};

/** Etiquetas sin repetir, en minúscula y sin espacios de más. */
export const limpiarEtiquetas = (etiquetas: string[]) => [...new Set(etiquetas.map((e) => e.trim().replace(/\s+/g, " ").toLowerCase()).filter(Boolean))].slice(0, 20);

/** El nombre de cada concepto de Pagos («Alquiler · Express 1»), para mostrar con qué está vinculado. */
export async function nombresDeConceptos() {
  const [fijos, lugares] = await Promise.all([db.select().from(pagoFijo), db.select().from(pagoLugar)]);
  const lugar = new Map(lugares.map((l) => [l.id, l.nombre]));
  return new Map(fijos.map((f) => [f.id, `${abrirFijo(f.datosCifrados).nombre} · ${f.lugarId ? (lugar.get(f.lugarId) ?? "") : f.alcance === "repartido" ? "Repartido" : "General"}`]));
}

const estadoDe = (vence: string | null, avisoDias: number): { estadoVence: EstadoVence | null; diasParaVencer: number | null } => {
  if (!vence) return { estadoVence: null, diasParaVencer: null };
  const dias = diasParaVencer(vence);
  return { estadoVence: dias < 0 ? "vencido" : dias <= avisoDias ? "pronto" : "al_dia", diasParaVencer: dias };
};

type FilaDoc = typeof documento.$inferSelect;
type FilaArchivo = typeof docArchivo.$inferSelect;

const aArchivo = (a: FilaArchivo): ArchivoDoc => ({
  id: a.id,
  nombre: abrir<{ nombre: string }>(a.datosCifrados, { nombre: "archivo" }).nombre,
  mime: a.mime,
  tipo: tipoDe(a.mime),
  bytes: a.bytes,
  ancho: a.ancho,
  alto: a.alto,
  conMini: a.conMini,
});

/** Los documentos como se muestran (con su texto leído, para buscar). */
async function vistas(filas: FilaDoc[]): Promise<(DocumentoVista & { texto: string })[]> {
  if (!filas.length) return [];
  const [arch, carpetas, conceptos] = await Promise.all([
    db
      .select()
      .from(docArchivo)
      .where(
        inArray(
          docArchivo.documentoId,
          filas.map((f) => f.id),
        ),
      )
      .orderBy(asc(docArchivo.orden), asc(docArchivo.id)),
    db.select().from(docCarpeta),
    nombresDeConceptos(),
  ]);
  const carpeta = new Map(carpetas.map((c) => [c.id, c.nombre]));
  return filas.map((f) => {
    const d = abrirDoc(f.datosCifrados);
    const propios = arch.filter((a) => a.documentoId === f.id).map(aArchivo);
    return {
      id: f.id,
      nombre: d.nombre,
      etiquetas: d.etiquetas,
      anotacion: d.anotacion,
      resumen: d.resumen,
      texto: d.texto,
      carpetaId: f.carpetaId,
      carpeta: f.carpetaId ? (carpeta.get(f.carpetaId) ?? null) : null,
      fijoId: f.fijoId,
      fijo: f.fijoId ? (conceptos.get(f.fijoId) ?? null) : null,
      vence: f.vence,
      avisoDias: f.avisoDias,
      ...estadoDe(f.vence, f.avisoDias),
      leidoIa: f.leidoIa,
      archivos: propios,
      bytes: propios.reduce((s, a) => s + a.bytes, 0),
      creadoEn: f.creadoEn,
      actualizadoEn: f.actualizadoEn,
      borradoEn: f.borradoEn,
    };
  });
}

const sinTexto = ({ texto: _texto, ...d }: DocumentoVista & { texto: string }): DocumentoVista => d;

export type FiltroDocumentos = {
  q?: string;
  /** Una carpeta, o "sin" (los que no tienen). */
  carpeta?: number | "sin";
  etiqueta?: string;
  vence?: "pronto" | "vencidos" | "con";
  fijoId?: number;
  papelera?: boolean;
};

/** Palabras que no sirven para buscar. */
const VACIAS = new Set(["de", "del", "la", "el", "los", "las", "en", "y", "a", "mi", "mis", "un", "una", "con", "que"]);

/**
 * Los documentos que cumplen el filtro, los más nuevos primero. Buscando, entra todo lo que dice (nombre, etiquetas,
 * anotación, carpeta, nombres de los archivos y lo que leyó la IA adentro) y van primero los que lo tienen en el nombre.
 */
export async function listarDocumentos(f: FiltroDocumentos = {}): Promise<DocumentoVista[]> {
  const filas = await db
    .select()
    .from(documento)
    .where(f.papelera ? isNotNull(documento.borradoEn) : isNull(documento.borradoEn))
    .orderBy(sql`${documento.actualizadoEn} desc`, sql`${documento.id} desc`);
  const palabras = normalizar(f.q ?? "")
    .split(/\s+/)
    .filter((p) => p.length > 1 && !VACIAS.has(p));
  const etiqueta = f.etiqueta?.trim().toLowerCase();
  const todos = await vistas(filas);
  const elegidos = todos.filter(
    (d) =>
      (f.carpeta === undefined || (f.carpeta === "sin" ? d.carpetaId === null : d.carpetaId === f.carpeta)) &&
      (!etiqueta || d.etiquetas.includes(etiqueta)) &&
      (!f.fijoId || d.fijoId === f.fijoId) &&
      (!f.vence || (f.vence === "con" ? !!d.vence : f.vence === "vencidos" ? d.estadoVence === "vencido" : d.estadoVence === "pronto" || d.estadoVence === "vencido")),
  );
  if (!palabras.length) return elegidos.map(sinTexto);
  const enNombre = (d: DocumentoVista) => palabras.every((p) => normalizar(d.nombre).includes(p));
  return elegidos
    .filter((d) => {
      const todo = normalizar([d.nombre, d.etiquetas.join(" "), d.anotacion, d.resumen, d.texto, d.carpeta ?? "", d.fijo ?? "", d.archivos.map((a) => a.nombre).join(" ")].join(" "));
      return palabras.every((p) => todo.includes(p));
    })
    .sort((a, b) => Number(enNombre(b)) - Number(enNombre(a)))
    .map(sinTexto);
}

async function filaDe(id: number) {
  const [f] = await db.select().from(documento).where(eq(documento.id, id));
  if (!f) throw new ErrorUsuario("Ese documento ya no existe.");
  return f;
}

export async function obtenerDocumento(id: number): Promise<DocumentoVista> {
  const [d] = await vistas([await filaDe(id)]);
  return sinTexto(d);
}

/** Lo que leyó la IA adentro (para el asistente). */
export async function textoDeDocumento(id: number) {
  return abrirDoc((await filaDe(id)).datosCifrados).texto;
}

export type CambiosDocumento = Partial<{
  nombre: string;
  etiquetas: string[];
  anotacion: string;
  resumen: string;
  carpetaId: number | null;
  fijoId: number | null;
  vence: string | null;
  avisoDias: number;
}>;

async function validarVinculos(c: CambiosDocumento) {
  if (c.carpetaId) {
    const [x] = await db.select({ id: docCarpeta.id }).from(docCarpeta).where(eq(docCarpeta.id, c.carpetaId));
    if (!x) throw new ErrorUsuario("Esa carpeta ya no existe.");
  }
  if (c.fijoId) {
    const [x] = await db.select({ id: pagoFijo.id }).from(pagoFijo).where(eq(pagoFijo.id, c.fijoId));
    if (!x) throw new ErrorUsuario("Ese concepto de Pagos ya no existe.");
  }
}

const conDatos = (d: DatosDoc, c: CambiosDocumento): DatosDoc => ({
  nombre: c.nombre !== undefined ? c.nombre.trim() || d.nombre : d.nombre,
  etiquetas: c.etiquetas !== undefined ? limpiarEtiquetas(c.etiquetas) : d.etiquetas,
  anotacion: c.anotacion ?? d.anotacion,
  resumen: c.resumen ?? d.resumen,
  texto: d.texto,
});

export async function crearDocumento(c: CambiosDocumento & { nombre: string }): Promise<DocumentoVista> {
  if (!c.nombre.trim()) throw new ErrorUsuario("Falta el nombre del documento.");
  await validarVinculos(c);
  const datos = conDatos({ ...VACIO, nombre: "" }, c);
  const [f] = await db
    .insert(documento)
    .values({ datosCifrados: sellar(datos), carpetaId: c.carpetaId ?? null, fijoId: c.fijoId ?? null, vence: c.vence ?? null, ...(c.avisoDias !== undefined ? { avisoDias: c.avisoDias } : {}) })
    .returning();
  bus.avisar("documentos");
  return sinTexto((await vistas([f]))[0]);
}

export async function actualizarDocumento(id: number, c: CambiosDocumento): Promise<DocumentoVista> {
  const f = await filaDe(id);
  await validarVinculos(c);
  const [nueva] = await db
    .update(documento)
    .set({
      datosCifrados: sellar(conDatos(abrirDoc(f.datosCifrados), c)),
      ...(c.carpetaId !== undefined ? { carpetaId: c.carpetaId } : {}),
      ...(c.fijoId !== undefined ? { fijoId: c.fijoId } : {}),
      ...(c.vence !== undefined ? { vence: c.vence } : {}),
      ...(c.avisoDias !== undefined ? { avisoDias: c.avisoDias } : {}),
      actualizadoEn: new Date(),
    })
    .where(eq(documento.id, id))
    .returning();
  bus.avisar("documentos");
  return sinTexto((await vistas([nueva]))[0]);
}

/** Lo que leyó la IA: el texto de adentro (para buscar) y que ya se leyó. */
export async function guardarLectura(id: number, texto: string) {
  const f = await filaDe(id);
  await db
    .update(documento)
    .set({ datosCifrados: sellar({ ...abrirDoc(f.datosCifrados), texto: texto.slice(0, 50_000) }), leidoIa: true })
    .where(eq(documento.id, id));
}

// ───────────── Archivos ─────────────

/** Suma un archivo al documento (hasta 20 y 50 MB cada uno). */
export async function agregarArchivo(documentoId: number, datos: Buffer, nombre: string, mime?: string): Promise<ArchivoDoc> {
  const f = await filaDe(documentoId);
  if (f.borradoEn) throw new ErrorUsuario("Ese documento está en la papelera.");
  if (!datos.length) throw new ErrorUsuario("El archivo está vacío.");
  if (datos.length > ARCHIVO_MAX_BYTES) throw new ErrorUsuario(`El archivo pesa más de ${ARCHIVO_MAX_BYTES / 1024 ** 2} MB.`);
  const [{ n }] = await db.select({ n: count() }).from(docArchivo).where(eq(docArchivo.documentoId, documentoId));
  if (n >= ARCHIVOS_POR_DOCUMENTO) throw new ErrorUsuario(`Un documento puede tener hasta ${ARCHIVOS_POR_DOCUMENTO} archivos.`);
  const p = await prepararArchivo(datos, nombre.trim().slice(0, 200) || "archivo", mime);
  const archivo = archivos.nuevoNombre();
  await archivos.guardar(archivo, p.datos);
  if (p.mini) await archivos.guardar(nombreMini(archivo), p.mini);
  const [a] = await db
    .insert(docArchivo)
    .values({ documentoId, archivo, datosCifrados: sellar({ nombre: p.nombre }), mime: p.mime, bytes: p.datos.length, ancho: p.ancho, alto: p.alto, conMini: !!p.mini, orden: n })
    .returning();
  await db.update(documento).set({ actualizadoEn: new Date() }).where(eq(documento.id, documentoId));
  bus.avisar("documentos");
  return aArchivo(a);
}

async function archivoDe(id: number) {
  const [a] = await db.select().from(docArchivo).where(eq(docArchivo.id, id));
  if (!a) throw new ErrorUsuario("Ese archivo ya no existe.");
  return a;
}

/** El archivo descifrado (o su miniatura, en WebP). */
export async function leerArchivo(id: number, mini = false) {
  const a = await archivoDe(id);
  if (mini && !a.conMini) throw new ErrorUsuario("Ese archivo no tiene miniatura.");
  const datos = await archivos.leer(mini ? nombreMini(a.archivo) : a.archivo);
  if (!datos) throw new ErrorUsuario("No se pudo abrir ese archivo.");
  return { datos, mime: mini ? "image/webp" : a.mime, nombre: aArchivo(a).nombre, documentoId: a.documentoId };
}

/** Los archivos de un documento, descifrados (para la IA o para mandarlos por WhatsApp). */
export async function archivosDe(documentoId: number) {
  const filas = await db.select().from(docArchivo).where(eq(docArchivo.documentoId, documentoId)).orderBy(asc(docArchivo.orden), asc(docArchivo.id));
  const salida: { datos: Buffer; mime: string; nombre: string }[] = [];
  for (const a of filas) {
    const datos = await archivos.leer(a.archivo);
    if (datos) salida.push({ datos, mime: a.mime, nombre: aArchivo(a).nombre });
  }
  return salida;
}

const borrarGuardados = (filas: Pick<FilaArchivo, "archivo">[]) => archivos.borrar(filas.flatMap((a) => [a.archivo, nombreMini(a.archivo)]));

export async function borrarArchivo(id: number) {
  const a = await archivoDe(id);
  await db.delete(docArchivo).where(eq(docArchivo.id, id));
  await borrarGuardados([a]);
  await db.update(documento).set({ actualizadoEn: new Date() }).where(eq(documento.id, a.documentoId));
  bus.avisar("documentos");
}

/** Manda los archivos del documento a tu WhatsApp (las fotos como foto; el resto como documento con su nombre). */
export async function mandarPorWhatsapp(id: number) {
  const doc = await obtenerDocumento(id);
  if (doc.borradoEn) throw new ErrorUsuario("Ese documento está en la papelera.");
  const lista = (await archivosDe(id)).slice(0, 10);
  if (!lista.length) throw new ErrorUsuario("Ese documento no tiene archivos.");
  if (!enviador().conectado()) throw new ErrorUsuario("WhatsApp no está conectado.");
  for (const [k, a] of lista.entries()) {
    const foto = a.mime.startsWith("image/") && a.mime !== "image/gif" ? await sharp(a.datos).jpeg({ quality: 88 }).toBuffer().catch(() => null) : null;
    const epigrafe = k === 0 ? `📁 ${doc.nombre}` : "";
    const waId = await enFila(() => (foto ? enviador().enviarArchivo(foto, "image/jpeg", a.nombre, epigrafe) : enviador().enviarArchivo(a.datos, a.mime, a.nombre, epigrafe)));
    await registrarMensaje({ direccion: "saliente", texto: `${epigrafe ? `${epigrafe} · ` : ""}📎 ${a.nombre}`, waMessageId: waId, chat: null, intencionDetectada: "documento_enviado" });
  }
  return { nombre: doc.nombre, archivos: lista.length };
}

// ───────────── Papelera ─────────────

export async function borrarDocumento(id: number) {
  await filaDe(id);
  await db.update(documento).set({ borradoEn: new Date() }).where(eq(documento.id, id));
  bus.avisar("documentos");
}

export async function restaurarDocumento(id: number) {
  await filaDe(id);
  await db.update(documento).set({ borradoEn: null }).where(eq(documento.id, id));
  bus.avisar("documentos");
}

async function eliminar(ids: number[]) {
  if (!ids.length) return;
  const filas = await db.select({ archivo: docArchivo.archivo }).from(docArchivo).where(inArray(docArchivo.documentoId, ids));
  await db.delete(documento).where(inArray(documento.id, ids));
  await borrarGuardados(filas);
}

/** Borrar del todo (solo lo que está en la papelera). */
export async function borrarDefinitivo(id: number) {
  const f = await filaDe(id);
  if (!f.borradoEn) throw new ErrorUsuario("Primero mandalo a la papelera.");
  await eliminar([id]);
  bus.avisar("documentos");
}

export async function vaciarPapelera() {
  const filas = await db.select({ id: documento.id }).from(documento).where(isNotNull(documento.borradoEn));
  await eliminar(filas.map((f) => f.id));
  bus.avisar("documentos");
}

/**
 * Mantenimiento: lo que lleva más de 30 días en la papelera y los archivos guardados que quedaron sin documento (de
 * más de una hora, para no tocar una subida en curso).
 */
export async function purgarDocumentos() {
  const viejos = await db
    .select({ id: documento.id })
    .from(documento)
    .where(lt(documento.borradoEn, new Date(Date.now() - DIAS_PAPELERA_DOCUMENTOS * 86_400_000)));
  await eliminar(viejos.map((f) => f.id));
  const usados = new Set((await db.select({ archivo: docArchivo.archivo }).from(docArchivo)).flatMap((a) => [a.archivo, nombreMini(a.archivo)]));
  const hace1h = Date.now() - 3_600_000;
  await archivos.borrar((await archivos.nombres()).filter((n) => !usados.has(n) && Number(n.split("-")[0]) < hace1h));
}

// ───────────── Carpetas ─────────────

export async function listarCarpetas() {
  const [carpetas, cantidades] = await Promise.all([
    db.select().from(docCarpeta).orderBy(asc(docCarpeta.orden), asc(docCarpeta.id)),
    db.select({ carpetaId: documento.carpetaId, n: count() }).from(documento).where(isNull(documento.borradoEn)).groupBy(documento.carpetaId),
  ]);
  const n = new Map(cantidades.map((c) => [c.carpetaId, c.n]));
  return { carpetas: carpetas.map((c) => ({ id: c.id, nombre: c.nombre, cantidad: n.get(c.id) ?? 0 })), sinCarpeta: n.get(null) ?? 0 };
}

async function nombreLibre(nombre: string, salvo?: number) {
  const limpio = nombre.trim().replace(/\s+/g, " ");
  if (!limpio) throw new ErrorUsuario("Falta el nombre de la carpeta.");
  const repetida = (await db.select().from(docCarpeta)).find((c) => c.id !== salvo && normalizar(c.nombre) === normalizar(limpio));
  if (repetida) throw new ErrorUsuario(`Ya tenés la carpeta «${repetida.nombre}».`);
  return limpio.slice(0, 60);
}

export async function crearCarpeta(nombre: string) {
  const limpio = await nombreLibre(nombre);
  const [{ n }] = await db.select({ n: count() }).from(docCarpeta);
  const [c] = await db.insert(docCarpeta).values({ nombre: limpio, orden: n + 1 }).returning();
  bus.avisar("documentos");
  return c;
}

export async function renombrarCarpeta(id: number, nombre: string) {
  const limpio = await nombreLibre(nombre, id);
  const [c] = await db.update(docCarpeta).set({ nombre: limpio }).where(eq(docCarpeta.id, id)).returning();
  if (!c) throw new ErrorUsuario("Esa carpeta ya no existe.");
  bus.avisar("documentos");
  return c;
}

/** Sus documentos quedan sin carpeta (no se borran). */
export async function borrarCarpeta(id: number) {
  await db.delete(docCarpeta).where(eq(docCarpeta.id, id));
  bus.avisar("documentos");
}

export async function ordenarCarpetas(ids: number[]) {
  await db.transaction(async (tx) => {
    for (const [k, id] of ids.entries()) await tx.update(docCarpeta).set({ orden: k + 1 }).where(eq(docCarpeta.id, id));
  });
  bus.avisar("documentos");
}

/** Para elegir la carpeta por el nombre (la IA o WhatsApp): la que se llama así o null. */
export async function carpetaPorNombre(nombre: string) {
  const buscado = normalizar(nombre.trim());
  if (!buscado) return null;
  return (await db.select().from(docCarpeta)).find((c) => normalizar(c.nombre) === buscado) ?? null;
}

// ───────────── Etiquetas y espacio ─────────────

/** Las etiquetas que usás (de los documentos fuera de la papelera), las más usadas primero. */
export async function listarEtiquetas() {
  const filas = await db.select({ datosCifrados: documento.datosCifrados }).from(documento).where(isNull(documento.borradoEn));
  const cuenta = new Map<string, number>();
  for (const f of filas) for (const e of abrirDoc(f.datosCifrados).etiquetas) cuenta.set(e, (cuenta.get(e) ?? 0) + 1);
  return [...cuenta].map(([nombre, cantidad]) => ({ nombre, cantidad })).sort((a, b) => b.cantidad - a.cantidad || a.nombre.localeCompare(b.nombre));
}

/** Lo que ocupan los documentos y lo que queda libre en el disco (alerta: queda poco). */
export async function espacioDocumentos() {
  const [[{ bytes, archivos: n }], [{ documentos }], disco] = await Promise.all([
    db.select({ bytes: sql<number>`coalesce(sum(${docArchivo.bytes}), 0)::bigint`.mapWith(Number), archivos: count() }).from(docArchivo),
    db.select({ documentos: count() }).from(documento).where(isNull(documento.borradoEn)),
    fs
      .mkdir(rutas.media, { recursive: true })
      .then(() => fs.statfs(rutas.media))
      .catch(() => null),
  ]);
  const libre = disco ? disco.bavail * disco.bsize : null;
  const total = disco ? disco.blocks * disco.bsize : null;
  return { bytes, archivos: n, documentos, discoLibre: libre, discoTotal: total, alerta: libre !== null && total !== null && (libre < DISCO_POCO || libre < total * 0.1) };
}

// ───────────── Avisos de vencimiento ─────────────

/** Antes de que venza un documento (los días de su aviso), un mensaje por WhatsApp. Lo ya vencido no se avisa. */
export async function avisarDocumentos(): Promise<void> {
  const cfg = await obtenerConfig();
  if (!sePuedeAvisar(cfg)) return;
  const ya = new Date();
  const filas = await db
    .select()
    .from(documento)
    .where(and(isNull(documento.borradoEn), isNotNull(documento.vence), sql`${documento.avisoPara} is distinct from ${documento.vence}`));
  if (!filas.length) return;
  const { carpetas } = await listarCarpetas();
  for (const f of filas) {
    const vence = f.vence!;
    if (momentoAviso(vence, f.avisoDias, cfg) > ya) continue;
    if (diasParaVencer(vence) >= 0) {
      const d = abrirDoc(f.datosCifrados);
      const carpeta = carpetas.find((c) => c.id === f.carpetaId)?.nombre;
      const texto = `📁 *${d.nombre}* ${cuandoVence(vence)}.\nEstá en Documentos${carpeta ? ` › ${carpeta}` : ""}. Si querés, pedime «mandame ${d.nombre}».`;
      try {
        const waId = await enFila(() => enviador().enviarTexto(texto));
        await registrarMensaje({ direccion: "saliente", texto, waMessageId: waId, chat: null, intencionDetectada: "aviso_documento" });
      } catch (err) {
        await registrar("error", "documentos", `No se pudo avisar el vencimiento de "${d.nombre}"`, err);
        continue;
      }
    }
    await db.update(documento).set({ avisoPara: vence }).where(eq(documento.id, f.id));
  }
}
