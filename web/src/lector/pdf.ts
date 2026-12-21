import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import type { PosicionLibro, TemaLector } from "../lib/tipos";
import { apariciones, claveDe, extracto, indexarPedazos, type TextoIndexado } from "./buscar";
import { ErrorLibro, type EntradaIndice } from "./fuentes";
import { TOPE_RESULTADOS, type Ajustes, type Encontrado, type Eventos, type MarcaPintada, type Motor } from "./motor";

// El lector de PDF: las páginas como vienen (no se puede cambiar la letra), una o dos según la pantalla, con zoom de
// verdad (pellizcar, doble toque, Ctrl + rueda), «ajustar al ancho» y los temas aplicados a la hoja con filtros.

export class ClavePdf extends Error {
  constructor(public incorrecta: boolean) {
    super(incorrecta ? "La contraseña no es esa. Probá de nuevo." : "Este PDF tiene contraseña.");
  }
}

export type PdfAbierto = {
  doc: PDFDocumentProxy;
  indice: EntradaIndice[];
  titulo: string;
  autor: string;
  cerrar: () => void;
};

async function pdfjs() {
  const p = await import("pdfjs-dist");
  p.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  return p;
}

/** El índice del PDF (sus marcadores), con la página de cada entrada. */
async function indiceDe(doc: PDFDocumentProxy): Promise<EntradaIndice[]> {
  const raiz = await doc.getOutline();
  const r: EntradaIndice[] = [];
  const pagina = async (dest: string | unknown[] | null): Promise<number | null> => {
    const d = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    const ref = d?.[0];
    if (ref === undefined || ref === null) return null;
    return typeof ref === "number" ? ref : doc.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
  };
  const recorrer = async (items: typeof raiz, nivel: number) => {
    for (const it of items ?? []) {
      if (r.length >= 500) return;
      const s = it.dest ? await pagina(it.dest).catch(() => null) : null;
      if (s !== null)
        r.push({
          titulo: it.title.trim() || "—",
          seccion: s,
          ancla: null,
          nivel,
        });
      if (it.items?.length && nivel < 4) await recorrer(it.items, nivel + 1);
    }
  };
  await recorrer(raiz, 0);
  return r;
}

export async function abrirPdf(datos: Uint8Array, clave?: string): Promise<PdfAbierto> {
  const p = await pdfjs();
  // PDF.js se queda con los datos que recibe: cada intento va con su copia.
  const tarea = p.getDocument({
    data: datos.slice(),
    password: clave || undefined,
  });
  let doc: PDFDocumentProxy;
  try {
    doc = await tarea.promise;
  } catch (e) {
    void tarea.destroy();
    if (e instanceof p.PasswordException) throw new ClavePdf(e.code === p.PasswordResponses.INCORRECT_PASSWORD);
    throw new ErrorLibro("No se pudo abrir el PDF: puede estar dañado.");
  }
  const info = (await doc.getMetadata().catch(() => null))?.info as { Title?: unknown; Author?: unknown } | undefined;
  const texto = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    doc,
    indice: await indiceDe(doc).catch(() => []),
    titulo: texto(info?.Title),
    autor: texto(info?.Author),
    cerrar: () => void tarea.destroy(),
  };
}

/** La primera hoja como imagen, para la tapa en la biblioteca. */
export const portadaPdf = (doc: PDFDocumentProxy) => primeraHoja(doc, 600, "image/webp");

/** La primera hoja como imagen de este ancho (la portada, o para copiarla y pegarla en otro lado). */
export async function primeraHoja(doc: PDFDocumentProxy, ancho: number, tipo: "image/webp" | "image/png"): Promise<Blob | null> {
  const pagina = await doc.getPage(1);
  const vista = pagina.getViewport({
    scale: ancho / pagina.getViewport({ scale: 1 }).width,
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(vista.width);
  canvas.height = Math.round(vista.height);
  await pagina.render({ canvas, viewport: vista }).promise;
  return new Promise((r) => canvas.toBlob(r, tipo, 0.85));
}

const OSCUROS: TemaLector[] = ["noche", "pizarra"];
const ZOOM_MAX = 5;
const PIXELES_MAX = 16_000_000;
const SEPARACION = 14;
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

type TextoPagina = { indexado: TextoIndexado<number>; items: TextItem[]; familias: string[] };

let medidor: CanvasRenderingContext2D | null = null;
/** Qué parte del ancho de un pedazo ocupan sus primeras letras (medidas en una letra parecida: no todas miden igual). */
function fraccion(familia: string, texto: string, letras: number): number {
  medidor ??= document.createElement("canvas").getContext("2d");
  if (!medidor) return letras / Math.max(1, texto.length);
  medidor.font = `100px ${familia}`;
  const total = medidor.measureText(texto).width;
  return total ? medidor.measureText(texto.slice(0, letras)).width / total : letras / Math.max(1, texto.length);
}

/** El lomo del libro abierto, entre las dos páginas. Va después de ellas para quedar encima, sin z-index: así los menús
 *  del lector siguen arriba de todo y se mueve con el zoom. */
function lomo(oscuro: boolean): HTMLDivElement {
  const d = document.createElement("div");
  const sombra = `rgba(0,0,0,${oscuro ? 0.45 : 0.13})`;
  Object.assign(d.style, {
    position: "absolute",
    top: "36px",
    bottom: "36px",
    left: "50%",
    width: "64px",
    transform: "translateX(-50%)",
    pointerEvents: "none",
    background: `linear-gradient(90deg, transparent, ${sombra} 48%, ${sombra} 52%, transparent)`,
    mixBlendMode: "multiply",
  });
  return d;
}

export class LectorPdf implements Motor {
  private vista: HTMLDivElement;
  private hoja: HTMLDivElement;
  private n: number;
  private actual = 0;
  private dos = false;
  private ancho = false;
  private zoom = 1;
  private ajustes: Ajustes | null = null;
  private paginas = new Map<number, Promise<PDFPageProxy>>();
  private textos = new Map<number, Promise<TextoPagina>>();
  private listos = new Map<number, TextoPagina>();
  private tareas: RenderTask[] = [];
  private turno = 0;
  private buscado: string | null = null;
  private encontrado: Encontrado | null = null;
  private observador: ResizeObserver;
  private ocupado: Promise<unknown> = Promise.resolve();
  private quitar: (() => void)[] = [];

  constructor(
    private contenedor: HTMLElement,
    private doc: PDFDocumentProxy,
    private ev: Eventos,
  ) {
    this.n = doc.numPages;
    this.vista = document.createElement("div");
    Object.assign(this.vista.style, {
      position: "absolute",
      inset: "0",
      overflow: "auto",
      overscrollBehavior: "contain",
    });
    this.hoja = document.createElement("div");
    this.vista.appendChild(this.hoja);
    contenedor.appendChild(this.vista);
    this.escuchar();
    let espera: ReturnType<typeof setTimeout> | undefined;
    this.observador = new ResizeObserver(() => {
      clearTimeout(espera);
      espera = setTimeout(() => this.ajustes && void this.configurar(this.ajustes), 150);
    });
    this.observador.observe(contenedor);
  }

  private enFila<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.ocupado.then(fn, fn);
    this.ocupado = r.catch(() => {});
    return r;
  }

  private pagina(i: number) {
    if (!this.paginas.has(i)) this.paginas.set(i, this.doc.getPage(i + 1));
    return this.paginas.get(i)!;
  }

  /** El texto de una página, con cada letra ligada a su pedazo (para buscar y resaltar). */
  private texto(i: number): Promise<TextoPagina> {
    if (!this.textos.has(i))
      this.textos.set(
        i,
        this.pagina(i)
          .then((p) => p.getTextContent())
          .then((c) => {
            const items = c.items.filter((it): it is TextItem => "str" in it);
            let renglon = 0;
            const indexado = indexarPedazos(
              items.map((it, j) => ({
                texto: it.str,
                nodo: j,
                bloque: it.hasEOL ? renglon++ : renglon,
              })),
            );
            const familias = items.map((it) => c.styles[it.fontName]?.fontFamily ?? "sans-serif");
            const t = { indexado, items, familias };
            this.listos.set(i, t);
            return t;
          })
          .catch(() => ({ indexado: indexarPedazos<number>([]), items: [], familias: [] })),
      );
    return this.textos.get(i)!;
  }

  /** La primera página del pliego donde está i (con dos páginas, la tapa va sola, como en un libro). */
  private inicio(i: number) {
    if (!this.dos || i === 0) return i;
    return i - ((i - 1) % 2);
  }
  private visibles(): number[] {
    if (!this.dos || this.actual === 0) return [this.actual];
    return [this.actual, this.actual + 1].filter((i) => i < this.n);
  }
  private get zoomado() {
    return this.zoom > 1.01 || this.ancho;
  }

  configurar(a: Ajustes, ir?: PosicionLibro) {
    return this.enFila(async () => {
      this.ajustes = a;
      const caja = this.contenedor.getBoundingClientRect();
      this.dos = a.preferencias.doblePagina && !this.ancho && caja.width > caja.height && caja.width >= 700;
      this.actual = this.inicio(Math.min(this.n - 1, Math.max(0, ir ? ir.s : this.actual)));
      const oscuro = OSCUROS.includes(a.tema);
      // La hoja blanca toma el color del tema (multiplicar); en los oscuros se invierte y se suaviza.
      this.vista.dataset.tema = oscuro ? "oscuro" : "claro";
      await this.dibujar();
    });
  }

  /** Arma las páginas que se ven, en la resolución justa para la pantalla y el zoom. */
  private async dibujar(mantener?: { x: number; y: number; factor: number }) {
    // mantener: el punto de la pantalla (x, y desde la esquina de la vista) que queda quieto al cambiar el zoom.
    const turno = ++this.turno;
    for (const t of this.tareas) t.cancel();
    this.tareas = [];
    const caja = this.contenedor.getBoundingClientRect();
    const lista = this.visibles();
    const paginas = await Promise.all(lista.map((i) => this.pagina(i)));
    if (turno !== this.turno) return;
    const medidas = paginas.map((p) => p.getViewport({ scale: 1 }));
    const margen = caja.width < 640 ? 8 : 24;
    const libreAncho = (caja.width - margen * 2 - SEPARACION * (lista.length - 1)) / lista.length;
    const libreAlto = caja.height - 72;
    const escalaBase = Math.min(...medidas.map((m) => (this.ancho ? libreAncho / m.width : Math.min(libreAncho / m.width, libreAlto / m.height))));
    const escala = escalaBase * this.zoom;
    const oscuro = this.vista.dataset.tema === "oscuro";

    const hoja = document.createElement("div");
    Object.assign(hoja.style, {
      position: "relative",
      display: "flex",
      gap: `${SEPARACION}px`,
      alignItems: "center",
      justifyContent: "center",
      boxSizing: "border-box",
      padding: `36px ${margen}px`,
      minWidth: "100%",
      minHeight: "100%",
      width: "max-content",
    });
    const dibujos: Promise<unknown>[] = [];
    paginas.forEach((p, k) => {
      const v = p.getViewport({ scale: escala });
      const marco = document.createElement("div");
      marco.dataset.pagina = String(lista[k]);
      Object.assign(marco.style, {
        position: "relative",
        width: `${Math.floor(v.width)}px`,
        height: `${Math.floor(v.height)}px`,
        flex: "none",
        boxShadow: oscuro ? "none" : "0 1px 8px rgba(60,40,10,.12)",
      });
      const canvas = document.createElement("canvas");
      const densidad = Math.min(window.devicePixelRatio || 1, Math.sqrt(PIXELES_MAX / (v.width * v.height)));
      canvas.width = Math.floor(v.width * densidad);
      canvas.height = Math.floor(v.height * densidad);
      Object.assign(canvas.style, {
        width: "100%",
        height: "100%",
        display: "block",
        mixBlendMode: oscuro ? "screen" : "multiply",
        filter: oscuro ? "invert(1) hue-rotate(180deg) brightness(.72) contrast(.92)" : "contrast(.92)",
      });
      marco.appendChild(canvas);
      const tarea = p.render({
        canvas,
        viewport: v,
        transform: densidad === 1 ? undefined : [densidad, 0, 0, densidad, 0, 0],
      });
      this.tareas.push(tarea);
      dibujos.push(tarea.promise.catch(() => {}));
      dibujos.push(this.texto(lista[k]));
      hoja.appendChild(marco);
    });
    if (lista.length === 2) hoja.appendChild(lomo(oscuro));
    // Se cambia cuando ya está dibujado (o casi): así no parpadea al pasar de página.
    await Promise.race([Promise.all(dibujos), esperar(400)]);
    if (turno !== this.turno) return;
    const antes = { x: this.vista.scrollLeft, y: this.vista.scrollTop };
    this.hoja.replaceWith(hoja);
    this.hoja = hoja;
    this.vista.style.touchAction = this.zoomado ? "pan-x pan-y" : "none";
    if (mantener) {
      this.vista.scrollLeft = (antes.x + mantener.x) * mantener.factor - mantener.x;
      this.vista.scrollTop = (antes.y + mantener.y) * mantener.factor - mantener.y;
    }
    this.resaltar();
    this.avisar();
    // La siguiente queda lista.
    const siguiente = lista[lista.length - 1] + 1;
    if (siguiente < this.n) void this.pagina(siguiente);
  }

  /** Lo buscado, con un recuadro sobre cada aparición (la elegida, más fuerte). */
  private resaltar() {
    for (const viejo of this.hoja.querySelectorAll(".pdf-encontrado")) viejo.remove();
    const clave = this.buscado ? claveDe(this.buscado) : "";
    if (!clave) return;
    const oscuro = this.vista.dataset.tema === "oscuro";
    for (const caja of this.hoja.querySelectorAll<HTMLElement>("[data-pagina]")) {
      const i = Number(caja.dataset.pagina);
      const t = this.listos.get(i);
      const p = this.paginas.get(i);
      if (!t || !p) continue;
      void p.then((pagina) => {
        const v = pagina.getViewport({
          scale: caja.clientWidth / pagina.getViewport({ scale: 1 }).width,
        });
        apariciones(t.indexado, clave, 300).forEach((a, n) => {
          const actual = this.encontrado?.seccion === i && this.encontrado.n === n;
          for (const r of this.rectangulos(t, a, clave.length, v)) {
            const d = document.createElement("div");
            d.className = "pdf-encontrado";
            Object.assign(d.style, {
              position: "absolute",
              left: `${r.x}px`,
              top: `${r.y}px`,
              width: `${r.w}px`,
              height: `${r.h}px`,
              background: actual ? "rgba(230,130,20,.55)" : "rgba(230,150,40,.3)",
              mixBlendMode: oscuro ? "normal" : "multiply",
              borderRadius: "2px",
              pointerEvents: "none",
            });
            caja.appendChild(d);
            if (actual && this.zoomado) d.scrollIntoView({ block: "center", inline: "center" });
          }
        });
      });
    }
  }

  /** Dónde cae en la página un pedazo del texto (un recuadro por renglón). */
  private rectangulos(t: TextoPagina, a: number, largo: number, v: ReturnType<PDFPageProxy["getViewport"]>) {
    const porItem = new Map<number, { desde: number; hasta: number }>();
    for (let k = a; k < a + largo; k++) {
      const j = t.indexado.nodos[k];
      const o = t.indexado.desde[k];
      const r = porItem.get(j);
      porItem.set(j, r ? { desde: Math.min(r.desde, o), hasta: Math.max(r.hasta, o + 1) } : { desde: o, hasta: o + 1 });
    }
    return [...porItem].map(([j, { desde, hasta }]) => {
      const it = t.items[j];
      const [, , c, d, e, f] = it.transform as number[];
      const alto = it.height || Math.hypot(c, d);
      const [x1, y1] = v.convertToViewportPoint(e + it.width * fraccion(t.familias[j], it.str, desde), f - alto * 0.2) as number[];
      const [x2, y2] = v.convertToViewportPoint(e + it.width * fraccion(t.familias[j], it.str, hasta), f + alto * 0.85) as number[];
      return {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        w: Math.abs(x2 - x1),
        h: Math.abs(y2 - y1),
      };
    });
  }

  private avisar() {
    const ultima = this.visibles().at(-1)!;
    this.ev.alCambiar({
      seccion: this.actual,
      pagina: 0,
      paginas: 1,
      progreso: ultima >= this.n - 1 ? 1 : this.actual / this.n,
      posicion: { s: this.actual, f: 0 },
      paginaLibro: this.actual + 1,
      paginasLibro: this.n,
      minutosCapitulo: null,
      dosPaginas: this.visibles().length === 2,
    });
  }

  private irAPagina(i: number) {
    return this.enFila(async () => {
      const destino = this.inicio(Math.min(this.n - 1, Math.max(0, i)));
      if (destino === this.actual) return;
      this.actual = destino;
      this.vista.scrollTo(0, 0);
      await this.dibujar();
    });
  }

  siguiente() {
    const prox = this.dos ? (this.actual === 0 ? 1 : this.actual + 2) : this.actual + 1;
    return prox < this.n ? this.irAPagina(prox) : Promise.resolve();
  }
  anterior() {
    const prev = this.dos ? (this.actual <= 1 ? 0 : this.actual - 2) : this.actual - 1;
    return this.actual > 0 ? this.irAPagina(prev) : Promise.resolve();
  }
  ir(l: PosicionLibro) {
    return this.irAPagina(l.s);
  }
  irA(seccion: number) {
    return this.irAPagina(seccion);
  }
  irAProgreso(progreso: number) {
    return this.irAPagina(Math.floor(progreso * this.n));
  }

  /** Página entera o ajustada al ancho (con el ancho, una sola página y se baja con el dedo). */
  ajustarAlAncho(si: boolean) {
    this.ancho = si;
    this.zoom = 1;
    if (this.ajustes) void this.configurar(this.ajustes);
  }

  private zoomEn(nuevo: number, x: number, y: number) {
    const z = Math.min(ZOOM_MAX, Math.max(1, nuevo));
    if (Math.abs(z - this.zoom) < 0.01) {
      this.hoja.style.transform = "";
      return;
    }
    const marco = this.vista.getBoundingClientRect();
    const factor = z / this.zoom;
    this.zoom = z;
    void this.enFila(() => this.dibujar({ x: x - marco.left, y: y - marco.top, factor }));
  }

  tecla(e: KeyboardEvent) {
    if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const centro = this.vista.getBoundingClientRect();
    if (["ArrowRight", "PageDown"].includes(e.key) || (e.key === " " && !this.zoomado)) void this.siguiente();
    else if (["ArrowLeft", "PageUp"].includes(e.key)) void this.anterior();
    else if (e.key === "+" || e.key === "=") this.zoomEn(this.zoom * 1.25, centro.width / 2, centro.height / 2);
    else if (e.key === "-") this.zoomEn(this.zoom / 1.25, centro.width / 2, centro.height / 2);
    else if (e.key === "0") this.zoomEn(1, 0, 0);
    else return;
    e.preventDefault();
  }

  /** Toques: bordes pasan de página, el medio muestra los menús y dos toques seguidos acercan o alejan. */
  private escuchar() {
    const v = this.vista;
    const en = <K extends keyof HTMLElementEventMap>(tipo: K, fn: (e: HTMLElementEventMap[K]) => void, op?: AddEventListenerOptions) => {
      v.addEventListener(tipo, fn as EventListener, op);
      this.quitar.push(() => v.removeEventListener(tipo, fn as EventListener));
    };
    let inicio: { x: number; y: number; t: number } | null = null;
    let pellizco: { d: number; x: number; y: number } | null = null;
    let factor = 1;
    let ultimoToque: { x: number; y: number; t: number } | null = null;
    let esperaToque: ReturnType<typeof setTimeout> | undefined;
    const distancia = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    const tocar = (x: number, y: number) => {
      const marco = v.getBoundingClientRect();
      const rel = (x - marco.left) / marco.width;
      const ahora = Date.now();
      if (ultimoToque && ahora - ultimoToque.t < 300 && Math.hypot(x - ultimoToque.x, y - ultimoToque.y) < 40) {
        clearTimeout(esperaToque);
        ultimoToque = null;
        this.zoomEn(this.zoomado ? 1 : 2.5, x, y);
        if (this.ancho) this.ajustarAlAncho(false);
        return;
      }
      ultimoToque = { x, y, t: ahora };
      if (rel < 0.2) void this.anterior();
      else if (rel > 0.8) void this.siguiente();
      else esperaToque = setTimeout(() => this.ev.alTocarCentro(), 280);
    };

    en(
      "touchstart",
      (e) => {
        if (e.touches.length === 2) {
          pellizco = {
            d: distancia(e.touches),
            x: (e.touches[0].clientX + e.touches[1].clientX) / 2,
            y: (e.touches[0].clientY + e.touches[1].clientY) / 2,
          };
          inicio = null;
        } else if (e.touches.length === 1)
          inicio = {
            x: e.touches[0].clientX,
            y: e.touches[0].clientY,
            t: Date.now(),
          };
      },
      { passive: true },
    );
    en(
      "touchmove",
      (e) => {
        if (!pellizco || e.touches.length !== 2) return;
        e.preventDefault();
        factor = distancia(e.touches) / pellizco.d;
        const marco = this.hoja.getBoundingClientRect();
        this.hoja.style.transformOrigin = `${pellizco.x - marco.left}px ${pellizco.y - marco.top}px`;
        this.hoja.style.transform = `scale(${factor})`;
      },
      { passive: false },
    );
    en("touchend", (e) => {
      if (pellizco) {
        if (e.touches.length < 2) {
          const p = pellizco;
          pellizco = null;
          this.zoomEn(this.zoom * factor, p.x, p.y);
          factor = 1;
        }
        return;
      }
      const i = inicio;
      inicio = null;
      if (!i) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - i.x;
      const dy = t.clientY - i.y;
      if (!this.zoomado && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
        void (dx < 0 ? this.siguiente() : this.anterior());
        return;
      }
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && Date.now() - i.t < 350) {
        e.preventDefault();
        tocar(t.clientX, t.clientY);
      }
    });
    en("click", (e) => {
      if ((e as PointerEvent).pointerType === "touch") return;
      tocar(e.clientX, e.clientY);
    });
    let rueda = 0;
    en(
      "wheel",
      (e) => {
        if (e.ctrlKey) {
          e.preventDefault();
          this.zoomEn(this.zoom * (e.deltaY < 0 ? 1.1 : 0.9), e.clientX, e.clientY);
          return;
        }
        // Si la página entra entera, la rueda pasa de página; si no, baja por la página.
        if (v.scrollHeight > v.clientHeight + 2 || v.scrollWidth > v.clientWidth + 2) return;
        e.preventDefault();
        if (Date.now() - rueda < 350 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 8) return;
        rueda = Date.now();
        void ((e.deltaY || e.deltaX) > 0 ? this.siguiente() : this.anterior());
      },
      { passive: false },
    );
  }

  /** En PDF no hay subrayados: solo se pinta lo buscado. */
  pintar(_marcas: MarcaPintada[], buscado: string | null) {
    if (buscado !== this.buscado) this.encontrado = null;
    this.buscado = buscado;
    this.resaltar();
  }

  async buscar(texto: string): Promise<Encontrado[]> {
    const clave = claveDe(texto);
    const r: Encontrado[] = [];
    if (clave.length < 2) return r;
    for (let i = 0; i < this.n && r.length < TOPE_RESULTADOS; i++) {
      const t = (await this.texto(i)).indexado;
      apariciones(t, clave, TOPE_RESULTADOS - r.length).forEach((a, n) => r.push({ seccion: i, n, ...extracto(t, a, clave.length) }));
      if (i % 10 === 9) await esperar(0);
    }
    return r;
  }

  async irAEncontrado(e: Encontrado, buscado: string) {
    this.buscado = buscado;
    this.encontrado = e;
    const destino = this.inicio(e.seccion);
    if (destino !== this.actual) await this.irAPagina(e.seccion);
    else this.resaltar();
  }

  estaEnPagina(l: PosicionLibro) {
    return this.visibles().includes(l.s);
  }

  textoDePagina() {
    const t = this.listos.get(this.actual)?.indexado.original.trim();
    if (!t) return `Página ${this.actual + 1}`;
    return t.length > 140 ? `${t.slice(0, t.lastIndexOf(" ", 140) > 80 ? t.lastIndexOf(" ", 140) : 140)}…` : t;
  }

  limpiarSeleccion() {}

  destruir() {
    this.turno++;
    for (const t of this.tareas) t.cancel();
    for (const q of this.quitar) q();
    this.observador.disconnect();
    this.vista.remove();
  }
}
