import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { binarios } from "../entorno.js";
import { comoWebp } from "./archivos-cifrados.js";

// Cómo queda cada archivo de Documentos: las fotos giradas según el celular y achicadas en WebP (las del iPhone,
// convertidas antes); el resto tal cual. Las fotos, los PDF (la primera hoja) y los videos (un cuadro) tienen miniatura.
// Si falta un programa (heif-convert, pdftoppm, ffmpeg), el archivo se guarda igual: solo para descargar.

const ejecutar = promisify(execFile);

export type TipoArchivo = "imagen" | "pdf" | "video" | "audio" | "otro";

/** Lado más largo de una foto guardada: alcanza para leer un documento con zoom. */
const LADO_FOTO = 2400;
/** Lado más largo de una miniatura. */
const LADO_MINI = 480;

const EXTENSIONES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  avif: "image/avif",
  tif: "image/tiff",
  tiff: "image/tiff",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  wav: "audio/wav",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  csv: "text/csv",
  zip: "application/zip",
};

/** El tipo del archivo: el que dice el navegador o, si no dice nada útil, el de la extensión. */
export function mimeDe(nombre: string, mime: string | undefined): string {
  const limpio = (mime ?? "").split(";")[0].trim().toLowerCase();
  if (limpio && limpio !== "application/octet-stream") return limpio;
  return EXTENSIONES[path.extname(nombre).slice(1).toLowerCase()] ?? "application/octet-stream";
}

export function tipoDe(mime: string): TipoArchivo {
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("image/")) return "imagen";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "otro";
}

const esHeic = (mime: string, datos: Buffer) => mime === "image/heic" || mime === "image/heif" || /^ftyp(heic|heix|hevc|mif1|msf1)/.test(datos.subarray(4, 12).toString("latin1"));

/** Corre un programa sobre el archivo en una carpeta temporal y devuelve lo que dejó (o null si falló o no está). */
async function conTemporal(datos: Buffer, entrada: string, correr: (dir: string, archivo: string) => Promise<string>): Promise<Buffer | null> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doc-"));
  try {
    const archivo = path.join(dir, entrada);
    await fs.writeFile(archivo, datos);
    return await fs.readFile(await correr(dir, archivo));
  } catch {
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const OPCIONES = { timeout: 60_000, maxBuffer: 1024 * 1024 };

/** HEIC a JPEG: con heif-convert y, si no está, con ffmpeg. */
const deHeic = async (datos: Buffer) =>
  (await conTemporal(datos, "foto.heic", async (dir, archivo) => {
    const salida = path.join(dir, "foto.jpg");
    await ejecutar(binarios.heifConvert, ["-q", "92", archivo, salida], OPCIONES);
    return salida;
  })) ??
  (await conTemporal(datos, "foto.heic", async (dir, archivo) => {
    const salida = path.join(dir, "foto.png");
    await ejecutar(binarios.ffmpeg, ["-v", "error", "-i", archivo, "-frames:v", "1", salida], OPCIONES);
    return salida;
  }));

/** La primera hoja de un PDF o un cuadro de un video, como imagen. */
const vistaPrevia = (datos: Buffer, tipo: "pdf" | "video") =>
  conTemporal(datos, tipo === "pdf" ? "doc.pdf" : "video", async (dir, archivo) => {
    if (tipo === "pdf") {
      await ejecutar(binarios.pdftoppm, ["-f", "1", "-l", "1", "-png", "-singlefile", "-scale-to", String(LADO_MINI * 2), archivo, path.join(dir, "hoja")], OPCIONES);
      return path.join(dir, "hoja.png");
    }
    const salida = path.join(dir, "cuadro.png");
    await ejecutar(binarios.ffmpeg, ["-v", "error", "-ss", "1", "-i", archivo, "-frames:v", "1", salida], OPCIONES).catch(() =>
      ejecutar(binarios.ffmpeg, ["-v", "error", "-i", archivo, "-frames:v", "1", salida], OPCIONES),
    );
    return salida;
  });

const miniDe = async (imagen: Buffer) => (await comoWebp(imagen, { ancho: LADO_MINI, alto: LADO_MINI }, 72)).data;

export type ArchivoPreparado = { datos: Buffer; mime: string; nombre: string; ancho: number | null; alto: number | null; mini: Buffer | null };

/**
 * Cómo se guarda: las fotos en WebP (las GIF, tal cual, por si se mueven); el resto, como vino. Una foto que no se
 * puede abrir (por ejemplo un HEIC sin el programa) queda como vino, sin miniatura.
 */
export async function prepararArchivo(datos: Buffer, nombre: string, mimeNavegador: string | undefined): Promise<ArchivoPreparado> {
  const mime = mimeDe(nombre, mimeNavegador);
  const tipo = tipoDe(mime);
  const tal = { datos, mime, nombre, ancho: null, alto: null, mini: null };
  if (tipo === "imagen") {
    const fuente = esHeic(mime, datos) ? await deHeic(datos) : datos;
    if (!fuente) return tal;
    try {
      if (mime === "image/gif") {
        const m = await sharp(datos).metadata();
        return { ...tal, ancho: m.width ?? null, alto: m.height ?? null, mini: await miniDe(datos) };
      }
      const foto = await comoWebp(fuente, { ancho: LADO_FOTO, alto: LADO_FOTO }, 84);
      const base = path.basename(nombre, path.extname(nombre)) || "foto";
      return { datos: foto.data, mime: "image/webp", nombre: `${base}.webp`, ancho: foto.info.width, alto: foto.info.height, mini: await miniDe(foto.data) };
    } catch {
      return tal;
    }
  }
  if (tipo === "pdf" || tipo === "video") {
    const vista = await vistaPrevia(datos, tipo);
    return { ...tal, mini: vista ? await miniDe(vista).catch(() => null) : null };
  }
  return tal;
}
