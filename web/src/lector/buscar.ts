// Buscar dentro de un capítulo: el texto de todos sus nodos unido (sin importar mayúsculas, tildes ni saltos de
// renglón), con el lugar de cada letra para volver al nodo. Lo mismo sirve para listar resultados (sobre el capítulo
// sin mostrar) y para pintarlos o ir a uno (sobre la página): como se recorre igual, la aparición n es la misma.

export type TextoIndexado<N = Node> = {
  /** Minúscula y sin tildes, con los espacios juntados: donde se busca. */
  clave: string;
  /** El mismo texto como está (con los espacios juntados): para mostrar el pedacito. */
  original: string;
  /** De qué pedazo (nodo del capítulo o renglón del PDF) sale cada letra, y desde dónde. */
  nodos: N[];
  desde: number[];
};

/** Un pedazo de texto; entre pedazos de bloques distintos (párrafos, renglones) va un espacio. */
export type Pedazo<N> = { texto: string; nodo: N; bloque: unknown };

const BLOQUE = /^(P|DIV|LI|H[1-6]|BLOCKQUOTE|TD|TH|TR|SECTION|ARTICLE|HEADER|FOOTER|ASIDE|DT|DD|PRE|FIGCAPTION|BODY)$/;
const SIN_TEXTO = /^(STYLE|SCRIPT|TITLE)$/;
const ESPACIO = /\s/;
const MARCAS = /[\u0300-\u036f]/g;

const letras = new Map<string, string>();
/** Una letra en minúscula y sin tilde, siempre del mismo largo (así las posiciones coinciden). */
function letra(c: string): string {
  let l = letras.get(c);
  if (l === undefined) {
    const n = c.toLowerCase().normalize("NFD").replace(MARCAS, "");
    l = n.length === 1 ? n : c;
    letras.set(c, l);
  }
  return l;
}

/** Lo que se escribe para buscar, llevado a la misma forma que la clave. */
export function claveDe(texto: string): string {
  return [...texto.replace(/\s+/g, " ").trim()].map((c) => (c.length === 1 ? letra(c) : c)).join("");
}

function bloqueDe(n: Node): Element | null {
  for (let e = n.parentElement; e; e = e.parentElement) if (BLOQUE.test(e.tagName.toUpperCase())) return e;
  return null;
}

function* textos(raiz: Node): Generator<Node> {
  if (raiz.nodeType === Node.TEXT_NODE) {
    yield raiz;
    return;
  }
  if (!raiz.ownerDocument) return;
  const w = raiz.ownerDocument.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) yield n;
}

export function indexarPedazos<N>(pedazos: Iterable<Pedazo<N>>): TextoIndexado<N> {
  const clave: string[] = [];
  const original: string[] = [];
  const nodos: N[] = [];
  const desde: number[] = [];
  const sumar = (k: string, o: string, n: N, i: number) => {
    clave.push(k);
    original.push(o);
    nodos.push(n);
    desde.push(i);
  };
  let bloque: unknown;
  for (const { texto: t, nodo: n, bloque: b } of pedazos) {
    // Entre párrafos va un espacio aunque el libro no lo tenga («fin.</p><p>Empieza»).
    if (b !== bloque && clave.length && clave[clave.length - 1] !== " ") sumar(" ", " ", n, 0);
    bloque = b;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (c === "\u00ad") continue; // guion invisible de corte
      if (ESPACIO.test(c)) {
        if (clave.length && clave[clave.length - 1] !== " ") sumar(" ", " ", n, i);
      } else sumar(letra(c), c, n, i);
    }
  }
  return { clave: clave.join(""), original: original.join(""), nodos, desde };
}

/** El texto de un capítulo (sus nodos, en orden). */
export function indexar(raices: Iterable<Node>): TextoIndexado {
  return indexarPedazos(
    (function* () {
      for (const raiz of raices)
        for (const n of textos(raiz)) if (!(n.parentElement && SIN_TEXTO.test(n.parentElement.tagName.toUpperCase()))) yield { texto: n.textContent ?? "", nodo: n, bloque: bloqueDe(n) };
    })(),
  );
}

/** Dónde empieza cada aparición (hasta un tope). */
export function apariciones<N>(t: TextoIndexado<N>, clave: string, tope = Infinity): number[] {
  const r: number[] = [];
  if (!clave) return r;
  for (let i = t.clave.indexOf(clave); i >= 0 && r.length < tope; i = t.clave.indexOf(clave, i + clave.length)) r.push(i);
  return r;
}

/** El pedacito alrededor, cortado en palabras enteras. */
export function extracto<N>(t: TextoIndexado<N>, i: number, largo: number) {
  let a = Math.max(0, i - 45);
  let b = Math.min(t.original.length, i + largo + 70);
  if (a > 0) a = t.original.indexOf(" ", a) + 1 || a;
  if (b < t.original.length) b = t.original.lastIndexOf(" ", b) > i + largo ? t.original.lastIndexOf(" ", b) : b;
  return {
    antes: (a > 0 ? "…" : "") + t.original.slice(a, i),
    texto: t.original.slice(i, i + largo),
    despues: t.original.slice(i + largo, b) + (b < t.original.length ? "…" : ""),
  };
}

export function rangoDe(doc: Document, t: TextoIndexado, i: number, largo: number): Range {
  const r = doc.createRange();
  r.setStart(t.nodos[i], t.desde[i]);
  const fin = i + largo - 1;
  r.setEnd(t.nodos[fin], t.desde[fin] + 1);
  return r;
}
