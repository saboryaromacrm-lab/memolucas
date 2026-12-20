import { abrirZip, type Zip } from "./zip";

// Un libro de texto (EPUB o TXT) listo para el lector: sus secciones (capítulos), el índice y cada sección como un
// documento limpio (sin código, con sus imágenes y estilos adentro) para mostrar en la página.

export type EntradaIndice = {
  titulo: string;
  seccion: number;
  ancla: string | null;
  nivel: number;
};
export type SeccionLista = {
  cuerpo: Node[];
  estilos: string[];
  claseCuerpo: string;
  idioma: string | null;
};

export type FuenteLibro = {
  secciones: { tamano: number }[];
  indice: EntradaIndice[];
  idioma: string | null;
  /** La sección armada (las siguientes veces sale de lo guardado). */
  seccion: (i: number) => Promise<SeccionLista>;
  /** El texto de una sección (para buscar y para el tiempo que queda). */
  texto: (i: number) => Promise<string>;
  cerrar: () => void;
};

export class ErrorLibro extends Error {}

const XHTML = "http://www.w3.org/1999/xhtml";
const PROHIBIDOS = "script, iframe, frame, frameset, object, embed, applet, form, base, meta, noscript, audio, video";

/** «OEBPS/Text/cap1.xhtml» + «../Images/a.jpg» → «OEBPS/Images/a.jpg». */
export function resolver(base: string, relativo: string): string {
  try {
    return decodeURIComponent(new URL(relativo, `http://libro/${base}`).pathname.slice(1));
  } catch {
    return relativo;
  }
}
const sinAncla = (href: string) => href.split("#")[0];
const anclaDe = (href: string) => (href.includes("#") ? decodeURIComponent(href.slice(href.indexOf("#") + 1)) : null);

function parsear(texto: string, tipo: DOMParserSupportedType): Document | null {
  const doc = new DOMParser().parseFromString(texto, tipo);
  return doc.getElementsByTagName("parsererror").length ? null : doc;
}
/** XHTML como XML; si está mal armado (pasa seguido), como HTML, que perdona. */
const parsearPagina = (texto: string) => parsear(texto, "application/xhtml+xml") ?? new DOMParser().parseFromString(texto, "text/html");

/** Texto de un archivo que puede venir en UTF-8 o en Windows-1252 (los TXT viejos). */
export function decodificar(datos: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(datos);
  } catch {
    return new TextDecoder("windows-1252").decode(datos);
  }
}

/** Saca todo lo que podría ejecutar código o salir de la página: el libro solo se lee. */
function limpiar(raiz: Element) {
  raiz.querySelectorAll(PROHIBIDOS).forEach((e) => e.remove());
  for (const e of raiz.querySelectorAll("*")) for (const a of [...e.attributes]) if (/^on/i.test(a.name) || /^\s*(javascript|data:text\/html)/i.test(a.value)) e.removeAttribute(a.name);
}

// ── EPUB ──

export async function abrirEpub(datos: Uint8Array): Promise<FuenteLibro> {
  const zip = abrirZip(datos);
  if (!zip) throw new ErrorLibro("El EPUB está dañado: no se puede abrir.");
  const container = parsear((await zip.texto("META-INF/container.xml")) ?? "", "application/xml");
  const rutaOpf = container?.querySelector("rootfile")?.getAttribute("full-path");
  const opf = rutaOpf ? parsear((await zip.texto(rutaOpf)) ?? "", "application/xml") : null;
  if (!rutaOpf || !opf) throw new ErrorLibro("El EPUB está dañado: no tiene su índice.");

  const items = new Map<string, { href: string; tipo: string; propiedades: string[] }>();
  for (const it of opf.querySelectorAll("manifest > item"))
    items.set(it.getAttribute("id") ?? "", {
      href: resolver(rutaOpf, it.getAttribute("href") ?? ""),
      tipo: it.getAttribute("media-type") ?? "",
      propiedades: (it.getAttribute("properties") ?? "").split(/\s+/),
    });
  const hrefs = [...opf.querySelectorAll("spine > itemref")]
    .map((r) => items.get(r.getAttribute("idref") ?? ""))
    .filter((i): i is NonNullable<typeof i> => !!i && /html/.test(i.tipo))
    .map((i) => i.href);
  if (!hrefs.length) throw new ErrorLibro("El EPUB no tiene páginas para leer.");
  const numero = new Map(hrefs.map((h, i) => [h, i]));
  const idioma = opf.getElementsByTagNameNS("*", "language")[0]?.textContent?.trim() || null;

  const indice = await indiceEpub(zip, opf, items, numero);
  return fuenteDeZip(zip, hrefs, numero, indice, idioma);
}

/** El índice del EPUB 3 (nav) o, si no tiene, el del EPUB 2 (ncx). */
async function indiceEpub(zip: Zip, opf: Document, items: Map<string, { href: string; tipo: string; propiedades: string[] }>, numero: Map<string, number>): Promise<EntradaIndice[]> {
  const entrada = (titulo: string, href: string, nivel: number): EntradaIndice | null => {
    const s = numero.get(sinAncla(href));
    return s === undefined || !titulo.trim()
      ? null
      : {
          titulo: titulo.replace(/\s+/g, " ").trim(),
          seccion: s,
          ancla: anclaDe(href),
          nivel,
        };
  };
  const nav = [...items.values()].find((i) => i.propiedades.includes("nav"));
  if (nav) {
    const doc = parsearPagina((await zip.texto(nav.href)) ?? "");
    const lista = [...doc.querySelectorAll("nav")].find((n) => /toc/.test(n.getAttributeNS("http://www.idpf.org/2007/ops", "type") ?? n.getAttribute("epub:type") ?? "")) ?? doc.querySelector("nav");
    const r: EntradaIndice[] = [];
    const recorrer = (ol: Element, nivel: number) => {
      for (const li of ol.children) {
        if (li.localName !== "li") continue;
        const a = [...li.children].find((c) => c.localName === "a" || c.localName === "span");
        const e = a ? entrada(a.textContent ?? "", a.getAttribute("href") ? resolver(nav.href, a.getAttribute("href")!) : "", nivel) : null;
        if (e) r.push(e);
        const sub = [...li.children].find((c) => c.localName === "ol");
        if (sub) recorrer(sub, nivel + 1);
      }
    };
    const ol = lista?.querySelector("ol");
    if (ol) recorrer(ol, 0);
    if (r.length) return r;
  }
  const idNcx = opf.querySelector("spine")?.getAttribute("toc");
  const ncxItem = (idNcx && items.get(idNcx)) || [...items.values()].find((i) => i.tipo === "application/x-dtbncx+xml");
  const ncx = ncxItem ? parsear((await zip.texto(ncxItem.href)) ?? "", "application/xml") : null;
  if (!ncxItem || !ncx) return [];
  const r: EntradaIndice[] = [];
  const recorrer = (padre: Element, nivel: number) => {
    for (const p of padre.children) {
      if (p.localName !== "navPoint") continue;
      const titulo = p.querySelector("navLabel > text")?.textContent ?? "";
      const src = p.querySelector("content")?.getAttribute("src");
      const e = src ? entrada(titulo, resolver(ncxItem.href, src), nivel) : null;
      if (e) r.push(e);
      recorrer(p, nivel + 1);
    }
  };
  const mapa = ncx.querySelector("navMap");
  if (mapa) recorrer(mapa, 0);
  return r;
}

const TIPOS: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  css: "text/css",
};

function fuenteDeZip(zip: Zip, hrefs: string[], numero: Map<string, number>, indice: EntradaIndice[], idioma: string | null): FuenteLibro {
  const urls = new Map<string, Promise<string | null>>();
  const recurso = (ruta: string) => {
    if (!urls.has(ruta))
      urls.set(
        ruta,
        zip.bytes(ruta).then((b) => {
          const tipo = TIPOS[ruta.split(".").pop()?.toLowerCase() ?? ""];
          // Un SVG suelto podría traer código: se muestra solo como imagen (que no lo ejecuta).
          return b && tipo ? URL.createObjectURL(new Blob([b as BlobPart], { type: tipo })) : null;
        }),
      );
    return urls.get(ruta)!;
  };
  /** Las url(...) de una hoja de estilos, a sus archivos dentro del libro. */
  const estilo = async (css: string, base: string) => {
    const sinImport = css.replace(/@import[^;]+;/g, "");
    const partes = await Promise.all(
      [...sinImport.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)].map(async (m) => [m[0], /^(data|https?):/.test(m[2]) ? null : await recurso(resolver(base, m[2]))] as const),
    );
    let r = sinImport;
    for (const [original, url] of partes) r = r.split(original).join(url ? `url("${url}")` : "none");
    return r;
  };
  const listas = new Map<number, Promise<SeccionLista>>();
  const documentos = new Map<number, Promise<Document>>();
  const documento = (i: number) => {
    if (!documentos.has(i))
      documentos.set(
        i,
        zip.texto(hrefs[i]).then((t) => parsearPagina(t ?? "")),
      );
    return documentos.get(i)!;
  };

  const armar = async (i: number): Promise<SeccionLista> => {
    const href = hrefs[i];
    const doc = await documento(i);
    const cuerpo = doc.body ?? doc.getElementsByTagNameNS(XHTML, "body")[0] ?? doc.documentElement;
    const estilos: string[] = [];
    for (const e of doc.querySelectorAll("link, style")) {
      if (e.localName === "style") estilos.push(await estilo(e.textContent ?? "", href));
      else if (/stylesheet/i.test(e.getAttribute("rel") ?? "") && e.getAttribute("href")) {
        const ruta = resolver(href, e.getAttribute("href")!);
        const css = await zip.texto(ruta);
        if (css) estilos.push(await estilo(css, ruta));
      }
    }
    limpiar(cuerpo);
    for (const img of cuerpo.querySelectorAll("img[src], source[src]")) {
      const url = await recurso(resolver(href, img.getAttribute("src")!));
      if (url) img.setAttribute("src", url);
      else img.removeAttribute("src");
      img.removeAttribute("srcset");
    }
    for (const img of cuerpo.querySelectorAll("image")) {
      const original = img.getAttribute("href") ?? img.getAttributeNS("http://www.w3.org/1999/xlink", "href");
      const url = original ? await recurso(resolver(href, original)) : null;
      img.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
      if (url) img.setAttribute("href", url);
    }
    // Los enlaces no navegan dentro de la página: los maneja el lector (a otra parte del libro o afuera).
    for (const a of cuerpo.querySelectorAll("a[href]")) {
      const h = a.getAttribute("href")!;
      a.removeAttribute("href");
      if (/^(https?:|mailto:)/i.test(h)) a.setAttribute("data-afuera", h);
      else {
        const destino = h.startsWith("#") ? href + h : resolver(href, h);
        const s = numero.get(sinAncla(destino));
        if (s !== undefined) a.setAttribute("data-ir", `${s}#${anclaDe(destino) ?? ""}`);
      }
    }
    return {
      cuerpo: [...cuerpo.childNodes],
      estilos,
      claseCuerpo: cuerpo.getAttribute("class") ?? "",
      idioma: doc.documentElement.getAttribute("xml:lang") ?? doc.documentElement.getAttribute("lang"),
    };
  };

  return {
    secciones: hrefs.map((h) => ({ tamano: Math.max(1, zip.tamano(h)) })),
    indice,
    idioma,
    seccion: (i) => {
      if (!listas.has(i)) listas.set(i, armar(i));
      return listas.get(i)!;
    },
    texto: async (i) => ((await documento(i)).body?.textContent ?? "").replace(/\s+/g, " ").trim(),
    cerrar: () => {
      for (const p of urls.values()) void p.then((u) => u && URL.revokeObjectURL(u));
      urls.clear();
    },
  };
}

// ── TXT ──

const CAPITULO = /^\s*((cap[ií]tulo|chapter|parte|libro|pr[oó]logo|ep[ií]logo|introducci[oó]n)\b.{0,70}|[IVXLC]{1,7}\.?)\s*$/i;
/** Sin capítulos, el texto se parte en pedazos de este tamaño para que cada página cargue rápido. */
const PEDAZO = 40_000;

/** Los párrafos: separados por un renglón en blanco o, si el texto no los usa, uno por renglón. */
function parrafos(texto: string): string[] {
  const t = texto.replace(/\r\n?/g, "\n");
  const enBlanco = (t.match(/\n\s*\n/g) ?? []).length;
  const renglones = t.split("\n").length;
  const partes = enBlanco > renglones / 12 ? t.split(/\n\s*\n/) : t.split("\n");
  return partes.map((p) => p.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
}

export type PartesTxt = {
  secciones: { titulo: string | null; parrafos: string[] }[];
};

/** Un TXT en capítulos (si los tiene marcados) o en pedazos parejos. */
export function partirTxt(texto: string): PartesTxt {
  const ps = parrafos(texto);
  const marcas = ps.map((p, i) => (CAPITULO.test(p) ? i : -1)).filter((i) => i >= 0);
  if (marcas.length >= 2) {
    const secciones: PartesTxt["secciones"] = [];
    if (marcas[0] > 0) secciones.push({ titulo: null, parrafos: ps.slice(0, marcas[0]) });
    marcas.forEach((m, k) =>
      secciones.push({
        titulo: ps[m],
        parrafos: ps.slice(m + 1, marcas[k + 1] ?? ps.length),
      }),
    );
    return { secciones };
  }
  const secciones: PartesTxt["secciones"] = [];
  let actual: string[] = [];
  let largo = 0;
  for (const p of ps) {
    actual.push(p);
    largo += p.length;
    if (largo >= PEDAZO) {
      secciones.push({ titulo: null, parrafos: actual });
      actual = [];
      largo = 0;
    }
  }
  if (actual.length || !secciones.length) secciones.push({ titulo: null, parrafos: actual });
  return { secciones };
}

export function abrirTxt(datos: Uint8Array): FuenteLibro {
  const { secciones } = partirTxt(decodificar(datos));
  const indice: EntradaIndice[] = secciones.flatMap((s, i) => (s.titulo ? [{ titulo: s.titulo, seccion: i, ancla: null, nivel: 0 }] : []));
  const doc = document.implementation.createHTMLDocument("");
  return {
    secciones: secciones.map((s) => ({
      tamano: Math.max(
        1,
        s.parrafos.reduce((n, p) => n + p.length, s.titulo?.length ?? 0),
      ),
    })),
    indice,
    idioma: null,
    seccion: async (i) => {
      const s = secciones[i];
      const nodos: Node[] = [];
      if (s.titulo) nodos.push(Object.assign(doc.createElement("h2"), { textContent: s.titulo }));
      for (const p of s.parrafos) nodos.push(Object.assign(doc.createElement("p"), { textContent: p }));
      return { cuerpo: nodos, estilos: [], claseCuerpo: "", idioma: null };
    },
    texto: async (i) => [secciones[i].titulo ?? "", ...secciones[i].parrafos].join(" ").trim(),
    cerrar: () => {},
  };
}
