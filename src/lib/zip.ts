import zlib from "node:zlib";

// Lee archivos sueltos de un .zip (un EPUB es un zip): el índice del final y cada archivo guardado o comprimido.
// No arma zips ni lee zips partidos o cifrados (un EPUB nunca lo es).

export type EntradaZip = { nombre: string; metodo: number; comprimido: number; tamano: number; desde: number };

/** Los archivos del zip, o null si no es un zip. */
export function indiceZip(datos: Buffer): Map<string, EntradaZip> | null {
  // El final («fin del directorio central») está en los últimos 22 bytes más un comentario de hasta 64 KB.
  let fin = -1;
  for (let i = datos.length - 22; i >= Math.max(0, datos.length - 22 - 0xffff); i--)
    if (datos.readUInt32LE(i) === 0x06054b50) {
      fin = i;
      break;
    }
  if (fin < 0) return null;
  const cantidad = datos.readUInt16LE(fin + 10);
  let p = datos.readUInt32LE(fin + 16);
  const entradas = new Map<string, EntradaZip>();
  for (let n = 0; n < cantidad && p + 46 <= datos.length; n++) {
    if (datos.readUInt32LE(p) !== 0x02014b50) return null;
    const largoNombre = datos.readUInt16LE(p + 28);
    const largoExtra = datos.readUInt16LE(p + 30);
    const largoComentario = datos.readUInt16LE(p + 32);
    const nombre = datos.subarray(p + 46, p + 46 + largoNombre).toString("utf8");
    entradas.set(nombre, {
      nombre,
      metodo: datos.readUInt16LE(p + 10),
      comprimido: datos.readUInt32LE(p + 20),
      tamano: datos.readUInt32LE(p + 24),
      desde: datos.readUInt32LE(p + 42),
    });
    p += 46 + largoNombre + largoExtra + largoComentario;
  }
  return entradas;
}

/** El contenido de un archivo del zip (null si está dañado o usa una compresión que no se lee). */
export function leerZip(datos: Buffer, e: EntradaZip): Buffer | null {
  if (datos.readUInt32LE(e.desde) !== 0x04034b50) return null;
  const inicio = e.desde + 30 + datos.readUInt16LE(e.desde + 26) + datos.readUInt16LE(e.desde + 28);
  const crudo = datos.subarray(inicio, inicio + e.comprimido);
  try {
    if (e.metodo === 0) return crudo;
    if (e.metodo === 8) return zlib.inflateRawSync(crudo, { maxOutputLength: Math.max(e.tamano, 1) * 2 + 1024 });
  } catch {
    return null;
  }
  return null;
}
