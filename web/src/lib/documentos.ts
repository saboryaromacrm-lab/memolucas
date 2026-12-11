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
