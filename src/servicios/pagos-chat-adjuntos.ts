import type Anthropic from "@anthropic-ai/sdk";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "../db/index.js";
import { mensaje } from "../db/schema.js";
import { almacenCifrado, comoWebp } from "./archivos-cifrados.js";
import { prepararArchivo } from "./documentos-archivos.js";
import { guardarComprobante } from "./pagos.js";
import { ErrorUsuario } from "./recordatorios.js";

// Las fotos y los PDF que pegás o adjuntás en el chat de Pagos: se guardan cifrados con el mensaje, la IA los lee con
// lo que escribiste y, si era el comprobante de un pago, se copian al pago al confirmar.

export const ADJUNTOS_POR_MENSAJE = 5;
export const ADJUNTO_MAX_BYTES = 15 * 1024 * 1024;
/** Lo que se le manda a la IA en un mensaje (las fotos achicadas; los PDF, como vinieron). */
const MAX_BYTES_IA = 20 * 1024 * 1024;

/** Un adjunto de un mensaje: el archivo guardado y su miniatura. */
export type AdjuntoChat = { archivo: string; mini: string | null; mime: string; nombre: string };

const almacen = almacenCifrado("pagos-chat");
/** Lo que lee la IA: fotos (no SVG) y PDF. */
const seLee = (mime: string) => mime === "application/pdf" || (mime.startsWith("image/") && mime !== "image/svg+xml");

/** Guarda lo adjuntado (las fotos giradas y en WebP, los HEIC convertidos). Solo fotos y PDF. */
export async function guardarAdjuntos(archivos: { datos: Buffer; nombre: string; mime: string }[]): Promise<AdjuntoChat[]> {
  if (archivos.length > ADJUNTOS_POR_MENSAJE) throw new ErrorUsuario(`Mandá hasta ${ADJUNTOS_POR_MENSAJE} archivos por mensaje.`);
  const preparados = [];
  for (const a of archivos) {
    if (a.datos.length > ADJUNTO_MAX_BYTES) throw new ErrorUsuario(`«${a.nombre}» pesa más de ${ADJUNTO_MAX_BYTES / 1024 ** 2} MB.`);
    const p = await prepararArchivo(a.datos, a.nombre, a.mime);
    if (!seLee(p.mime)) throw new ErrorUsuario(`«${a.nombre}»: el chat lee fotos y PDF. Para guardarlo, usá Documentos.`);
    if (p.mime === "application/pdf" && !p.datos.subarray(0, 5).toString("latin1").startsWith("%PDF")) throw new ErrorUsuario(`«${a.nombre}» no es un PDF.`);
    if (p.mime.startsWith("image/") && !p.mini) throw new ErrorUsuario(`No pude abrir la foto «${a.nombre}»: mandá una captura o un JPG.`);
    preparados.push(p);
  }
  const guardados: AdjuntoChat[] = [];
  for (const p of preparados) {
    const archivo = almacen.nuevoNombre();
    await almacen.guardar(archivo, p.datos);
    const mini = p.mini ? `${archivo}-mini` : null;
    if (mini) await almacen.guardar(mini, p.mini!);
    guardados.push({ archivo, mini, mime: p.mime, nombre: p.nombre });
  }
  return guardados;
}

async function adjuntoDe(mensajeId: number, indice: number) {
  const [m] = await db.select({ datos: mensaje.datos }).from(mensaje).where(and(eq(mensaje.id, mensajeId), eq(mensaje.canal, "pagos")));
  const a = m?.datos?.adjuntos?.[indice];
  if (!a) throw new ErrorUsuario("Ese archivo ya no está en el chat.");
  return a;
}

/** Un adjunto para mostrar (mini: su miniatura; un PDF sin miniatura vuelve entero). */
export async function leerAdjunto(mensajeId: number, indice: number, mini = false) {
  const a = await adjuntoDe(mensajeId, indice);
  const conMini = mini && a.mini;
  const datos = await almacen.leer(conMini ? a.mini! : a.archivo);
  if (!datos) throw new ErrorUsuario("Ese archivo ya no está en el chat.");
  return { datos, mime: conMini ? "image/webp" : a.mime, nombre: a.nombre };
}

/** Lo adjuntado, como lo lee la IA (las fotos achicadas: alcanza para leerlas y cuestan menos). */
export async function bloquesParaIa(adjuntos: AdjuntoChat[]): Promise<Anthropic.Beta.BetaContentBlockParam[]> {
  const bloques: Anthropic.Beta.BetaContentBlockParam[] = [];
  let bytes = 0;
  for (const a of adjuntos) {
    const datos = await almacen.leer(a.archivo);
    if (!datos) continue;
    const data = a.mime === "application/pdf" ? datos : (await comoWebp(datos, { ancho: 1600, alto: 1600 }, 85)).data;
    bytes += data.length;
    if (bytes > MAX_BYTES_IA) throw new ErrorUsuario("Lo que adjuntaste pesa demasiado para leerlo junto: mandalo en dos mensajes.");
    bloques.push(
      a.mime === "application/pdf"
        ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: data.toString("base64") } }
        : { type: "image", source: { type: "base64", media_type: "image/webp", data: data.toString("base64") } },
    );
  }
  return bloques;
}

/** El adjunto queda como comprobante del pago (al confirmar «pagar» desde el chat). */
export async function comprobanteDesdeChat(pagoId: number, mensajeId: number, indice: number) {
  const a = await adjuntoDe(mensajeId, indice);
  const datos = await almacen.leer(a.archivo);
  if (!datos) throw new ErrorUsuario("Ese archivo ya no está en el chat.");
  await guardarComprobante(pagoId, datos, a.mime);
}

const nombresEn = (filas: { datos: (typeof mensaje.$inferSelect)["datos"] }[]) => filas.flatMap((f) => (f.datos?.adjuntos ?? []).flatMap((a) => [a.archivo, ...(a.mini ? [a.mini] : [])]));

/** «Nueva conversación»: los archivos se van con ella. */
export async function borrarAdjuntosDelChat() {
  await almacen.borrar(nombresEn(await db.select({ datos: mensaje.datos }).from(mensaje).where(and(eq(mensaje.canal, "pagos"), isNotNull(mensaje.datos)))));
}

/** Los archivos que quedaron sin mensaje (una subida que falló a medias): se borran pasada una hora. */
export async function purgarAdjuntosChat() {
  const usados = new Set(nombresEn(await db.select({ datos: mensaje.datos }).from(mensaje).where(and(eq(mensaje.canal, "pagos"), isNotNull(mensaje.datos)))));
  const hace1h = Date.now() - 3_600_000;
  await almacen.borrar((await almacen.nombres()).filter((n) => !usados.has(n) && Number(n.split("-")[0]) < hace1h));
}
