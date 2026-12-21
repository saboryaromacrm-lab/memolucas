import { File as IconoArchivo, FileText, Film, Music } from "lucide-react";
import type { ArchivoDoc, DocumentoVista, TipoArchivoDoc } from "./tipos";

/** La dirección de un archivo (mini: la miniatura; descargar: para bajarlo). */
export const urlArchivo = (id: number, op: { mini?: boolean; descargar?: boolean } = {}) =>
  `/api/documentos/archivos/${id}${op.mini ? "?mini=1" : op.descargar ? "?descargar=1" : ""}`;

/** «840 KB», «12,3 MB», «1,2 GB». */
export function tamano(bytes: number) {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < u.length - 1) (n /= 1024), i++;
  return `${n.toLocaleString("es-AR", { maximumFractionDigits: n < 10 && i > 1 ? 1 : 0 })} ${u[i]}`;
}

export const ICONO_TIPO: Record<TipoArchivoDoc, typeof FileText> = { imagen: IconoArchivo, pdf: FileText, video: Film, audio: Music, otro: IconoArchivo };

/** Se puede mandar archivos con el menú de compartir del celular (o de la compu). */
export const puedeCompartirArchivos = () => typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([], "x.pdf", { type: "application/pdf" })] });

/** Manda los archivos al menú de compartir (WhatsApp, mail…). Cerrar el menú no es un error. */
export async function compartirArchivos(archivos: ArchivoDoc[], titulo: string) {
  const files = await Promise.all(archivos.map(async (x) => new File([await (await fetch(urlArchivo(x.id), { credentials: "same-origin" })).blob()], x.nombre, { type: x.mime })));
  try {
    await navigator.share({ title: titulo, files });
  } catch (e) {
    if (!(e instanceof DOMException && e.name === "AbortError")) throw e;
  }
}

/** Lo que no se puede copiar, con el motivo para mostrarlo tal cual. */
export class NoSeCopia extends Error {}

/**
 * Las fotos se copian enteras y los PDF, su primera hoja como imagen: se pegan donde quieras. Otros archivos no (el
 * navegador no deja copiar archivos).
 */
export const sePuedeCopiar = (a: ArchivoDoc) => (a.tipo === "imagen" || a.tipo === "pdf") && typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write;

/** La foto pasada a PNG, el único formato que aceptan todos los navegadores para copiar. */
async function comoPng(original: Blob): Promise<Blob> {
  if (original.type === "image/png") return original;
  const imagen = await createImageBitmap(original).catch(() => {
    throw new NoSeCopia("Esta foto no se puede copiar: descargala o compartila.");
  });
  const lienzo = document.createElement("canvas");
  lienzo.width = imagen.width;
  lienzo.height = imagen.height;
  lienzo.getContext("2d")!.drawImage(imagen, 0, 0);
  return new Promise<Blob>((ok, mal) => lienzo.toBlob((b) => (b ? ok(b) : mal(new Error("No se pudo copiar."))), "image/png"));
}

/** La primera hoja del PDF, nítida (PDF.js se carga recién acá). */
async function hojaDePdf(original: Blob): Promise<Blob> {
  const { abrirPdf, primeraHoja } = await import("../lector/pdf");
  const pdf = await abrirPdf(new Uint8Array(await original.arrayBuffer())).catch(() => {
    throw new NoSeCopia("Este PDF no se puede copiar (tiene contraseña o está dañado): descargalo o compartilo.");
  });
  try {
    const hoja = await primeraHoja(pdf.doc, 1600, "image/png");
    if (!hoja) throw new Error("No se pudo copiar.");
    return hoja;
  } finally {
    pdf.cerrar();
  }
}

/** Copia la foto o la primera hoja del PDF. */
export async function copiarArchivo(a: ArchivoDoc) {
  const png = (async () => {
    const original = await (await fetch(urlArchivo(a.id), { credentials: "same-origin" })).blob();
    return a.tipo === "pdf" ? hojaDePdf(original) : comoPng(original);
  })();
  // Safari pide armar el ClipboardItem en el mismo toque, con la imagen todavía en camino.
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

/** La portada de un documento: el primer archivo con miniatura. */
export const portada = (d: DocumentoVista): ArchivoDoc | undefined => d.archivos.find((a) => a.conMini);

/** El texto y el color del vencimiento («Vencido», «Vence en 12 días»…). */
export function vencimiento(d: Pick<DocumentoVista, "estadoVence" | "diasParaVencer">): { texto: string; clase: string } | null {
  if (d.estadoVence === null || d.diasParaVencer === null) return null;
  const n = d.diasParaVencer;
  if (n < 0) return { texto: `Venció hace ${-n} ${n === -1 ? "día" : "días"}`, clase: "bg-red-50 text-red-700" };
  const texto = n === 0 ? "Vence hoy" : n === 1 ? "Vence mañana" : `Vence en ${n} días`;
  return { texto, clase: d.estadoVence === "pronto" ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-600" };
}

/** El nombre de un archivo sin la extensión ni guiones («poliza_auto-2026.pdf» → «poliza auto 2026»). */
export const nombreDeArchivo = (nombre: string) =>
  nombre
    .replace(/\.[^.]{1,5}$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "Documento";

/** Lo que mandaron con «Compartir → Memolucas» (lo guarda el service worker): se lee una sola vez. */
export const CACHE_COMPARTIDO = "memolucas-compartido";
export async function leerCompartidos(): Promise<{ archivos: File[]; texto: string }> {
  if (!("caches" in window)) return { archivos: [], texto: "" };
  const cache = await caches.open(CACHE_COMPARTIDO);
  const archivos: File[] = [];
  let texto = "";
  for (const pedido of await cache.keys()) {
    const r = await cache.match(pedido);
    if (!r) continue;
    if (new URL(pedido.url).pathname === "/compartido/texto") texto = await r.text();
    else archivos.push(new File([await r.blob()], decodeURIComponent(r.headers.get("x-nombre") ?? "archivo"), { type: r.headers.get("content-type") ?? "" }));
    await cache.delete(pedido);
  }
  return { archivos, texto };
}
