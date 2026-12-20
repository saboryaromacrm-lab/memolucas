// Lee los archivos de un .zip (un EPUB es un zip) en el navegador, con lo que trae el navegador para descomprimir:
// sin bibliotecas. Solo lo que hace falta para un libro: archivos guardados o comprimidos, sin cifrar.

type Entrada = {
  metodo: number;
  comprimido: number;
  tamano: number;
  desde: number;
};

export type Zip = {
  nombres: () => string[];
  tamano: (nombre: string) => number;
  bytes: (nombre: string) => Promise<Uint8Array | null>;
  texto: (nombre: string) => Promise<string | null>;
};

async function inflar(crudo: Uint8Array): Promise<Uint8Array> {
  const flujo = new Blob([crudo as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(flujo).arrayBuffer());
}

/** El índice del zip, o null si no es un zip. */
export function abrirZip(datos: Uint8Array): Zip | null {
  const v = new DataView(datos.buffer, datos.byteOffset, datos.byteLength);
  let fin = -1;
  for (let i = datos.length - 22; i >= Math.max(0, datos.length - 22 - 0xffff); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      fin = i;
      break;
    }
  if (fin < 0) return null;
  const entradas = new Map<string, Entrada>();
  const utf8 = new TextDecoder();
  let p = v.getUint32(fin + 16, true);
  for (let n = v.getUint16(fin + 10, true); n > 0 && p + 46 <= datos.length; n--) {
    if (v.getUint32(p, true) !== 0x02014b50) return null;
    const largo = v.getUint16(p + 28, true);
    const nombre = utf8.decode(datos.subarray(p + 46, p + 46 + largo));
    entradas.set(nombre, {
      metodo: v.getUint16(p + 10, true),
      comprimido: v.getUint32(p + 20, true),
      tamano: v.getUint32(p + 24, true),
      desde: v.getUint32(p + 42, true),
    });
    p += 46 + largo + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }

  const bytes = async (nombre: string) => {
    const e = entradas.get(nombre);
    if (!e || v.getUint32(e.desde, true) !== 0x04034b50) return null;
    const inicio = e.desde + 30 + v.getUint16(e.desde + 26, true) + v.getUint16(e.desde + 28, true);
    const crudo = datos.subarray(inicio, inicio + e.comprimido);
    if (e.metodo === 0) return crudo;
    if (e.metodo !== 8) return null;
    return inflar(crudo).catch(() => null);
  };
  return {
    nombres: () => [...entradas.keys()],
    tamano: (nombre) => entradas.get(nombre)?.tamano ?? 0,
    bytes,
    texto: async (nombre) => {
      const b = await bytes(nombre);
      return b ? utf8.decode(b) : null;
    },
  };
}
