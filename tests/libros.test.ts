import zlib from "node:zlib";
import type { FastifyInstance } from "fastify";
import type { WAMessage } from "baileys";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Procesador } from "../src/bot/procesador.js";
import { indiceZip, leerZip } from "../src/lib/zip.js";
import { listarLibros, obtenerLibro } from "../src/servicios/libros.js";
import {
  datosDeOpf,
  decodificarTexto,
  estanteAlLeer,
  formatoDe,
  limpiarPreferencias,
  PREFERENCIAS_DEFECTO,
  rutaOpf,
  tituloDeArchivo,
  vaALibros,
} from "../src/servicios/libros-reglas.js";
import { todasLasNotas } from "../src/servicios/notas.js";
import { apariciones, claveDe, extracto, indexarPedazos } from "../web/src/lector/buscar.js";
import { partirTxt } from "../web/src/lector/fuentes.js";
import { baseLimpia, enviadorFalso, panelConSesion } from "./ayuda.js";

/** Un zip armado a mano (el primero sin comprimir, como pide EPUB; los demás comprimidos). */
function zip(archivos: Record<string, string | Buffer>): Buffer {
  const locales: Buffer[] = [];
  const centrales: Buffer[] = [];
  let p = 0;
  for (const [k, [nombre, contenido]] of Object.entries(archivos).entries()) {
    const datos = Buffer.isBuffer(contenido) ? contenido : Buffer.from(contenido);
    const metodo = k === 0 ? 0 : 8;
    const guardado = metodo ? zlib.deflateRawSync(datos) : datos;
    const n = Buffer.from(nombre);
    const crc = zlib.crc32(datos);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(metodo, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(guardado.length, 18);
    local.writeUInt32LE(datos.length, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(metodo, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(guardado.length, 20);
    central.writeUInt32LE(datos.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(p, 42);
    locales.push(local, n, guardado);
    centrales.push(central, n);
    p += 30 + n.length + guardado.length;
  }
  const dir = Buffer.concat(centrales);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(centrales.length / 2, 8);
  fin.writeUInt16LE(centrales.length / 2, 10);
  fin.writeUInt32LE(dir.length, 12);
  fin.writeUInt32LE(p, 16);
  return Buffer.concat([...locales, dir, fin]);
}

const CONTAINER = `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
const OPF = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title>El ingenioso hidalgo &amp; compañía</dc:title><dc:creator>Miguel de Cervantes</dc:creator></metadata>
<manifest><item id="tapa" href="img/tapa%20chica.png" media-type="image/png" properties="cover-image"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine><itemref idref="c1"/></spine></package>`;

async function epub(extra: Record<string, string | Buffer> = {}, opf = OPF) {
  const tapa = await sharp({ create: { width: 40, height: 60, channels: 3, background: "#a33" } })
    .png()
    .toBuffer();
  return zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": CONTAINER,
    "OEBPS/content.opf": opf,
    "OEBPS/c1.xhtml": "<html><body><p>En un lugar de la Mancha…</p></body></html>",
    "OEBPS/img/tapa chica.png": tapa,
    ...extra,
  });
}

describe("Libros: reglas", () => {
  it("reconoce el formato por el contenido", () => {
    expect(formatoDe("x.bin", "", Buffer.from("%PDF-1.7 ..."))).toBe("pdf");
    expect(formatoDe("libro.epub", "", zip({ a: "b" }))).toBe("epub");
    expect(formatoDe("raro.zip", "", zip({ mimetype: "application/epub+zip" }))).toBe("epub");
    expect(formatoDe("fotos.zip", "application/zip", zip({ a: "b" }))).toBeNull();
    expect(formatoDe("cuento.txt", "", Buffer.from("Había una vez"))).toBe("txt");
    expect(formatoDe("x", "text/plain; charset=utf-8", Buffer.from("hola"))).toBe("txt");
    expect(formatoDe("libro.mobi", "", Buffer.from("BOOKMOBI"))).toBeNull();
  });

  it("el título sale del nombre del archivo", () => {
    expect(tituloDeArchivo("el_principito-saint_exupery.epub")).toBe("El principito - saint exupery");
    expect(tituloDeArchivo("-.txt")).toBe("Libro sin título");
  });

  it("cambia de estante solo al empezar y al terminar", () => {
    expect(estanteAlLeer("por_leer", 0.01)).toBe("leyendo");
    expect(estanteAlLeer("leido", 0.3)).toBe("leido");
    expect(estanteAlLeer("leyendo", 0.996)).toBe("leido");
  });

  it("lee el texto en UTF-8 o en Windows-1252", () => {
    expect(decodificarTexto(Buffer.from("\ufeffañoranza", "utf8"))).toBe("añoranza");
    expect(decodificarTexto(Buffer.from([0x61, 0xf1, 0x6f]))).toBe("año");
  });

  it("encuentra el índice, el título, el autor y la portada del EPUB", () => {
    expect(rutaOpf(CONTAINER)).toBe("OEBPS/content.opf");
    expect(datosDeOpf(OPF, "OEBPS/content.opf")).toEqual({ titulo: "El ingenioso hidalgo & compañía", autor: "Miguel de Cervantes", portada: "OEBPS/img/tapa chica.png" });
    // EPUB 2: la portada por <meta name="cover">.
    const viejo = `<metadata><title>Uno</title><meta name="cover" content="p"/></metadata><manifest><item id="p" href="../tapa.jpg" media-type="image/jpeg"/></manifest>`;
    expect(datosDeOpf(viejo, "OPS/x/libro.opf").portada).toBe("OPS/tapa.jpg");
    expect(datosDeOpf("<metadata/>", "content.opf")).toEqual({ titulo: null, autor: null, portada: null });
  });

  it("decide qué va a Libros por WhatsApp", () => {
    expect(vaALibros("quijote.epub", "", null)).toBe(true);
    expect(vaALibros("libro.azw3", "", null)).toBe(true);
    expect(vaALibros("factura.pdf", "application/pdf", null)).toBe(false);
    expect(vaALibros("manual.pdf", "application/pdf", "un libro para leer")).toBe(true);
    expect(vaALibros("cuentos.txt", "text/plain", "Libros")).toBe(true);
    expect(vaALibros("manual.pdf", "application/pdf", "libreta")).toBe(false);
  });

  it("deja las preferencias dentro de los límites", () => {
    expect(limpiarPreferencias({})).toEqual(PREFERENCIAS_DEFECTO);
    const p = limpiarPreferencias({ tema: "rojo", brillo: 5, tamanoCelular: 90, interlineado: 1.63, nocheDesde: "25:00", justificado: false, letra: "dislexia" });
    expect(p).toMatchObject({ tema: "sepia", brillo: 30, tamanoCelular: 44, interlineado: 1.65, nocheDesde: "21:00", justificado: false, letra: "dislexia" });
  });
});

describe("Libros: zip", () => {
  it("lee archivos guardados y comprimidos, y rechaza lo que no es zip", () => {
    const z = zip({ a: "sin comprimir", "b/c.txt": "comprimido ".repeat(50) });
    const i = indiceZip(z)!;
    expect([...i.keys()]).toEqual(["a", "b/c.txt"]);
    expect(leerZip(z, i.get("a")!)!.toString()).toBe("sin comprimir");
    expect(leerZip(z, i.get("b/c.txt")!)!.toString()).toBe("comprimido ".repeat(50));
    expect(indiceZip(Buffer.from("no soy un zip, soy un texto cualquiera"))).toBeNull();
  });
});

describe("Libros: buscar y partir el texto", () => {
  it("busca sin mayúsculas, tildes ni saltos, y vuelve al pedazo de cada letra", () => {
    const t = indexarPedazos([
      { texto: "Capítulo\u00ad primero", nodo: "h", bloque: 1 },
      { texto: "En un  LUGAR de la", nodo: "p1", bloque: 2 },
      { texto: "\nMancha, de cuyo nombre", nodo: "p2", bloque: 2 },
    ]);
    expect(t.clave).toBe("capitulo primero en un lugar de la mancha, de cuyo nombre");
    expect(t.clave.length).toBe(t.nodos.length);
    const [i] = apariciones(t, claveDe("la  Mancha"));
    expect([t.nodos[i], t.nodos[i + 3], t.nodos[i + 4]]).toEqual(["p1", "p2", "p2"]);
    expect(t.desde[i + 3]).toBe(1); // la «M» de «\nMancha»
    expect(apariciones(t, claveDe("CAPITULO"))).toEqual([0]);
    expect(apariciones(t, "de", 1)).toHaveLength(1);
    expect(extracto(t, i, 9).texto).toBe("la Mancha");
  });

  it("parte un TXT por capítulos o, si no tiene, en pedazos", () => {
    const conCapitulos = partirTxt("Unas palabras antes.\n\nCapítulo 1\n\nUno.\n\nDos.\n\nCapítulo 2\n\nTres.");
    expect(conCapitulos.secciones.map((s) => [s.titulo, s.parrafos])).toEqual([
      [null, ["Unas palabras antes."]],
      ["Capítulo 1", ["Uno.", "Dos."]],
      ["Capítulo 2", ["Tres."]],
    ]);
    const largo = Array.from({ length: 30 }, () => "palabra ".repeat(400)).join("\n\n");
    const pedazos = partirTxt(largo).secciones;
    expect(pedazos.length).toBeGreaterThan(1);
    expect(pedazos.every((s) => s.titulo === null)).toBe(true);
    expect(partirTxt("").secciones).toEqual([{ titulo: null, parrafos: [] }]);
  });
});

/** Un formulario con un archivo, como lo manda el navegador. */
function formulario(nombre: string, datos: Buffer, tipo: string, campos: Record<string, string> = {}) {
  const borde = "----prueba" + Math.random().toString(16).slice(2);
  const extra = Object.entries(campos)
    .map(([k, v]) => `--${borde}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
    .join("");
  const cabeza = `${extra}--${borde}\r\nContent-Disposition: form-data; name="archivo"; filename="${nombre}"\r\nContent-Type: ${tipo}\r\n\r\n`;
  return { payload: Buffer.concat([Buffer.from(cabeza), datos, Buffer.from(`\r\n--${borde}--\r\n`)]), tipo: `multipart/form-data; boundary=${borde}` };
}

describe("Libros: panel", () => {
  let app: FastifyInstance;
  let headers: Record<string, string>;
  const api = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) => {
    const r = await app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });
    expect(r.statusCode, r.body).toBe(200);
    return r.json();
  };
  const subir = (url: string, nombre: string, datos: Buffer, tipo: string, campos?: Record<string, string>) => {
    const f = formulario(nombre, datos, tipo, campos);
    return app.inject({ method: "POST", url: `/api/${url}`, headers: { ...headers, "content-type": f.tipo }, payload: f.payload });
  };

  beforeEach(async () => {
    await baseLimpia();
    ({ app, headers } = await panelConSesion());
  });
  afterEach(() => app.close());

  it("sube un EPUB con sus datos y su portada, y no lo guarda dos veces", async () => {
    const datos = await epub();
    const r = await subir("libros", "quijote.epub", datos, "application/epub+zip");
    expect(r.statusCode, r.body).toBe(200);
    const { libro, repetido } = r.json();
    expect(repetido).toBe(false);
    expect(libro).toMatchObject({ formato: "epub", titulo: "El ingenioso hidalgo & compañía", autor: "Miguel de Cervantes", conPortada: true, estante: "por_leer", progreso: 0 });

    const archivo = await app.inject({ method: "GET", url: `/api/libros/${libro.id}/archivo`, headers });
    expect(archivo.headers["content-type"]).toBe("application/epub+zip");
    expect(archivo.rawPayload.equals(datos)).toBe(true);
    const portada = await app.inject({ method: "GET", url: `/api/libros/${libro.id}/portada`, headers });
    expect((await sharp(portada.rawPayload).metadata()).format).toBe("webp");

    const otra = (await subir("libros", "copia.epub", datos, "application/epub+zip")).json();
    expect(otra).toMatchObject({ repetido: true, libro: { id: libro.id } });
    expect(await listarLibros()).toHaveLength(1);
  });

  it("explica por qué no abre los libros con DRM, los de Kindle y los archivos rotos", async () => {
    const conDerechos = await subir("libros", "comprado.epub", await epub({ "META-INF/rights.xml": "<rights/>" }), "application/epub+zip");
    expect(conDerechos.statusCode).toBe(400);
    expect(conDerechos.json().error).toContain("protección (DRM)");
    const cifrado = `<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></EncryptedData></encryption>`;
    expect((await subir("libros", "adobe.epub", await epub({ "META-INF/encryption.xml": cifrado }), "application/epub+zip")).json().error).toContain("DRM");
    // Las letras ofuscadas no son protección.
    const letras = `<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/></EncryptedData></encryption>`;
    expect((await subir("libros", "con-letras.epub", await epub({ "META-INF/encryption.xml": letras }), "application/epub+zip")).statusCode).toBe(200);
    expect((await subir("libros", "kindle.azw3", Buffer.from("TPZ0 datos de kindle"), "application/octet-stream")).json().error).toContain("Kindle");
    expect((await subir("libros", "roto.epub", zip({ mimetype: "application/epub+zip" }), "application/epub+zip")).json().error).toContain("dañado");
  });

  it("guarda la posición, cambia de estante y sigue los marcadores y subrayados", async () => {
    const { libro } = (await subir("libros", "cuentos_cortos.txt", Buffer.from("Capítulo 1\n\nHabía una vez."), "text/plain")).json();
    expect(libro).toMatchObject({ formato: "txt", titulo: "Cuentos cortos", conPortada: false });

    const leyendo = await api("PUT", `libros/${libro.id}/posicion`, { posicion: { s: 0, c: "1/0", o: 4, f: 0.4 }, progreso: 0.4, dispositivo: "celu" });
    expect(leyendo).toMatchObject({ estante: "leyendo", progreso: 0.4, posicion: { s: 0, c: "1/0", o: 4, f: 0.4 } });
    expect(leyendo.abiertoEn).not.toBeNull();
    expect((await api("PUT", `libros/${libro.id}/posicion`, { posicion: { s: 0, f: 1 }, progreso: 1, dispositivo: "celu" })).estante).toBe("leido");

    const sub = await api("POST", `libros/${libro.id}/marcas`, { tipo: "subrayado", color: "verde", posicion: { s: 0, c: "1/0", o: 0, f: 0.3, hasta: { c: "1/0", o: 9 } }, progreso: 0.3, cita: " Había una " });
    await api("POST", `libros/${libro.id}/marcas`, { tipo: "marcador", color: "rosa", posicion: { s: 0, f: 0.1 }, progreso: 0.1, cita: "Capítulo 1" });
    expect(sub).toMatchObject({ tipo: "subrayado", color: "verde", cita: "Había una", nota: "" });
    expect((await api("PUT", `libros/marcas/${sub.id}`, { color: "azul", nota: "Me gusta" })).nota).toBe("Me gusta");

    const visto = await obtenerLibro(libro.id);
    expect(visto.marcas.map((m) => [m.tipo, m.color])).toEqual([
      ["marcador", null],
      ["subrayado", "azul"],
    ]);

    await api("POST", `libros/${libro.id}/a-notas`);
    const [nota] = await todasLasNotas();
    expect(nota).toMatchObject({ titulo: "📖 Cuentos cortos", contenido: "«Había una»\n   ✏️ Me gusta" });

    await api("DELETE", `libros/marcas/${sub.id}`);
    const sinSubrayados = await app.inject({ method: "POST", url: `/api/libros/${libro.id}/a-notas`, headers });
    expect(sinSubrayados.json().error).toContain("todavía no tiene subrayados");

    await api("PUT", `libros/${libro.id}`, { titulo: "Cuentos", estante: "por_leer" });
    expect((await obtenerLibro(libro.id)).terminadoEn).toBeNull();
    await api("DELETE", `libros/${libro.id}`);
    expect(await listarLibros()).toHaveLength(0);
  });

  it("guarda la portada del PDF que arma el navegador, una sola vez", async () => {
    const { libro } = (await subir("libros", "manual.pdf", Buffer.from("%PDF-1.4\n%%EOF"), "application/pdf")).json();
    const tapa = await sharp({ create: { width: 30, height: 40, channels: 3, background: "#3a3" } })
      .png()
      .toBuffer();
    const r = await subir(`libros/${libro.id}/portada`, "portada.png", tapa, "image/png", { titulo: "Manual del jardinero", autor: "Ana" });
    expect(r.json()).toMatchObject({ conPortada: true, titulo: "Manual del jardinero", autor: "Ana" });
    const otra = await subir(`libros/${libro.id}/portada`, "portada.png", tapa, "image/png", { titulo: "Otro" });
    expect(otra.json().titulo).toBe("Manual del jardinero");
  });

  it("recuerda cómo se lee", async () => {
    const p = await api("PUT", "libros/preferencias", { tema: "noche", tamanoGrande: 28 });
    expect(p).toMatchObject({ tema: "noche", tamanoGrande: 28, letra: "literata" });
    expect((await api("GET", "libros")).preferencias).toMatchObject({ tema: "noche", tamanoGrande: 28 });
  });
});

describe("Libros: WhatsApp", () => {
  const YO = "5491112345678@s.whatsapp.net";
  const respuestas: string[] = [];
  let archivo = Buffer.alloc(0);
  const bot = new Procesador({
    responder: async (t: string) => (respuestas.push(t), `OUT${respuestas.length}`),
    responderImagen: async () => "OUT",
    responderEncuesta: async () => ({ id: "E", secreto: "x" }),
    descifrarVoto: () => [],
    reaccionar: async () => {},
    descargarMedia: async () => archivo,
  });
  const documento = (id: string, fileName: string, mimetype: string, caption?: string): WAMessage => ({ key: { id, remoteJid: YO }, message: { documentMessage: { fileName, mimetype, caption } } });

  beforeEach(async () => {
    await baseLimpia();
    enviadorFalso();
    respuestas.length = 0;
  });

  it("un EPUB queda en Libros y, mandado de nuevo, avisa que ya estaba", async () => {
    archivo = await epub();
    await bot.procesar(documento("L1", "quijote.epub", "application/epub+zip"));
    await bot.procesar(documento("L2", "quijote.epub", "application/epub+zip"));
    expect(respuestas).toEqual([
      "📚 Guardé *El ingenioso hidalgo & compañía* de Miguel de Cervantes en Libros (Por leer). Lo abrís desde el panel, en Libros.",
      "📚 *El ingenioso hidalgo & compañía* de Miguel de Cervantes ya estaba en Libros.",
    ]);
  });

  it("un PDF con «libro» en el mensaje va a Libros; uno de Kindle se explica", async () => {
    archivo = Buffer.from("%PDF-1.4\n%%EOF");
    await bot.procesar(documento("L3", "huerta_en_casa.pdf", "application/pdf", "este libro para leer"));
    archivo = Buffer.from("BOOKMOBI");
    await bot.procesar(documento("L4", "novela.mobi", "application/x-mobipocket-ebook"));
    expect(respuestas[0]).toBe("📚 Guardé *Huerta en casa* en Libros (Por leer). Lo abrís desde el panel, en Libros.");
    expect(respuestas[1]).toMatch(/^🤔 Los libros de Kindle/);
    expect((await listarLibros()).map((l) => l.formato)).toEqual(["pdf"]);
  });
});
