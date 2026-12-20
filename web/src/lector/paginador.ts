import type { PosicionLibro } from "../lib/tipos";
import { apariciones, claveDe, extracto, indexar, rangoDe } from "./buscar";
import { cssPagina, margenes, type Medidas } from "./estilo";
import type { FuenteLibro } from "./fuentes";
import { TOPE_RESULTADOS, type Ajustes, type Encontrado, type Eventos, type MarcaPintada, type Motor, type Seleccion } from "./motor";

// El lector de EPUB y TXT: cada capítulo en una página aparte (un iframe sin acceso a nada), armado en columnas del
// alto de la pantalla. Pasar de página es correr el texto de costado; con la pantalla acostada van dos columnas.

const PALABRAS_POR_MINUTO = 200;
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** El camino desde el cuerpo hasta un nodo: el número de hijo en cada nivel («4/2/1»). */
function caminoDe(cuerpo: Node, nodo: Node): string | null {
  const pasos: number[] = [];
  for (let n: Node | null = nodo; n && n !== cuerpo; n = n.parentNode) {
    const padre = n.parentNode;
    if (!padre) return null;
    pasos.unshift(Array.prototype.indexOf.call(padre.childNodes, n));
  }
  return pasos.join("/");
}
function nodoDe(cuerpo: Node, camino: string): Node | null {
  let n: Node | null = cuerpo;
  for (const p of camino.split("/").filter(Boolean)) n = n?.childNodes[Number(p)] ?? null;
  return n;
}

export class Paginador implements Motor {
  private iframe: HTMLIFrameElement;
  private listo: Promise<void>;
  private fuente: FuenteLibro;
  private ev: Eventos;
  private ajustes: Ajustes | null = null;
  private medidas: Medidas = { ancho: 0, alto: 0, columnas: 1, separacion: 0 };
  private seccion = -1;
  private pagina = 0;
  private paginas = 1;
  private palabras = new Map<number, number>();
  private observador: ResizeObserver;
  private ocupado: Promise<unknown> = Promise.resolve();
  private total: number;
  private antes: number[];
  private marcas: MarcaPintada[] = [];
  private buscado: string | null = null;
  private actual: Encontrado | null = null;
  private rangosMarca: { id: number; rango: Range }[] = [];

  constructor(
    private contenedor: HTMLElement,
    fuente: FuenteLibro,
    ev: Eventos,
  ) {
    this.fuente = fuente;
    this.ev = ev;
    this.total = fuente.secciones.reduce((s, x) => s + x.tamano, 0);
    let acumulado = 0;
    this.antes = fuente.secciones.map((x) => {
      const a = acumulado;
      acumulado += x.tamano;
      return a;
    });
    this.iframe = document.createElement("iframe");
    // Sin acceso a la sesión ni a nada de afuera: el libro se limpia al abrir y la política del panel bloquea código.
    this.iframe.setAttribute("sandbox", "allow-same-origin allow-scripts");
    this.iframe.setAttribute("title", "Página del libro");
    Object.assign(this.iframe.style, {
      position: "absolute",
      border: "0",
      background: "transparent",
      opacity: "0",
      transition: "opacity .18s",
    });
    this.listo = new Promise((r) => this.iframe.addEventListener("load", () => r(), { once: true }));
    this.iframe.srcdoc = '<!doctype html><html><head><meta charset="utf-8"><style id="libro"></style><style id="base"></style></head><body></body></html>';
    contenedor.appendChild(this.iframe);
    void this.listo.then(() => this.escuchar());
    let espera: ReturnType<typeof setTimeout> | undefined;
    this.observador = new ResizeObserver(() => {
      clearTimeout(espera);
      espera = setTimeout(() => this.ajustes && void this.configurar(this.ajustes), 150);
    });
    this.observador.observe(contenedor);
    // Tocar los márgenes (fuera de la página) también pasa de página.
    contenedor.addEventListener("click", this.alTocarMargen);
  }

  private alTocarMargen = (e: MouseEvent) => {
    if (e.target === this.contenedor) this.tocar(e.clientX - this.iframe.getBoundingClientRect().left);
  };

  private get doc() {
    return this.iframe.contentDocument!;
  }
  private get paso() {
    return this.medidas.ancho + this.medidas.separacion;
  }

  /** Uno a la vez: cambiar de letra mientras se pasa de capítulo no se pisa. */
  private enFila<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.ocupado.then(fn, fn);
    this.ocupado = r.catch(() => {});
    return r;
  }

  /** Aplica la letra, el tema y el tamaño (y la medida de la pantalla), sin perder el lugar. */
  configurar(a: Ajustes, ir?: PosicionLibro) {
    return this.enFila(async () => {
      await this.listo;
      const lugar = ir ?? (this.seccion >= 0 ? this.lugarActual() : null);
      this.ajustes = a;
      const caja = this.contenedor.getBoundingClientRect();
      const m = margenes(a.preferencias, caja.width);
      const dos = a.preferencias.doblePagina && caja.width > caja.height && caja.width >= 700;
      const ancho = Math.max(200, Math.floor(caja.width - m.lados * 2));
      const alto = Math.max(200, Math.floor(caja.height - m.arriba - m.abajo));
      this.medidas = {
        ancho,
        alto,
        columnas: dos ? 2 : 1,
        separacion: dos ? m.lados * 2 : m.lados * 2,
      };
      Object.assign(this.iframe.style, {
        left: `${m.lados}px`,
        top: `${m.arriba}px`,
        width: `${ancho}px`,
        height: `${alto}px`,
      });
      this.doc.getElementById("base")!.textContent = cssPagina(a.preferencias, a.tema, a.tamano, this.medidas);
      if (lugar) {
        if (lugar.s !== this.seccion) await this.cargar(lugar.s);
        else await this.acomodar();
        this.irAlLugar(lugar);
      }
      this.avisar();
    });
  }

  /** Arma un capítulo en la página. */
  private async cargar(i: number) {
    const s = await this.fuente.seccion(i);
    const doc = this.doc;
    doc.getElementById("libro")!.textContent = s.estilos.join("\n");
    doc.documentElement.lang = s.idioma ?? this.fuente.idioma ?? "es";
    doc.body.className = s.claseCuerpo;
    const fin = doc.createElement("span");
    fin.className = "fin-de-seccion";
    doc.body.replaceChildren(...s.cuerpo.map((n) => doc.importNode(n, true)), fin);
    this.seccion = i;
    await this.acomodar();
    this.repintar();
    this.iframe.style.opacity = "1";
    // El siguiente queda listo para pasar sin espera.
    if (i + 1 < this.fuente.secciones.length) void this.fuente.seccion(i + 1);
  }

  /** Espera letras e imágenes (cambian el largo) y cuenta las páginas. */
  private async acomodar() {
    const doc = this.doc;
    const imagenes = [...doc.images].filter((im) => !im.complete);
    await Promise.race([Promise.all([doc.fonts.ready, ...imagenes.map((im) => new Promise((r) => (im.onload = im.onerror = r)))]), esperar(1500)]);
    this.mover(this.pagina, false);
    const fin = doc.querySelector(".fin-de-seccion");
    const x = fin ? fin.getBoundingClientRect().left + this.pagina * this.paso : 0;
    const columna = (this.medidas.ancho - (this.medidas.columnas - 1) * this.medidas.separacion) / this.medidas.columnas + this.medidas.separacion;
    const columnas = Math.floor((x + 1) / columna) + 1;
    this.paginas = Math.max(1, Math.ceil(columnas / this.medidas.columnas));
    this.pagina = Math.min(this.pagina, this.paginas - 1);
  }

  private mover(pagina: number, animado: boolean, extra = 0) {
    const b = this.doc.body;
    b.style.transition = animado ? "transform .24s cubic-bezier(.2,.7,.3,1)" : "none";
    b.style.transform = `translateX(${-pagina * this.paso + extra}px)`;
  }

  /** El lugar donde empieza la página que se ve (el primer texto arriba a la izquierda). */
  private lugarActual(): PosicionLibro {
    const f = this.paginas > 1 ? this.pagina / this.paginas : 0;
    const doc = this.doc;
    for (let y = 4; y < Math.min(this.medidas.alto, 400); y += 18)
      for (let x = 4; x < Math.min(this.medidas.ancho, 300); x += 24) {
        const r = this.rangoEn(x, y);
        if (!r || r.startContainer.nodeType !== Node.TEXT_NODE || !doc.body.contains(r.startContainer)) continue;
        const c = caminoDe(doc.body, r.startContainer);
        if (c) return { s: this.seccion, c, o: r.startOffset, f };
      }
    return { s: this.seccion, f };
  }

  private rangoEn(x: number, y: number): Range | null {
    const doc = this.doc as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    if (doc.caretPositionFromPoint) {
      const p = doc.caretPositionFromPoint(x, y);
      if (!p) return null;
      const r = doc.createRange();
      r.setStart(p.offsetNode, p.offset);
      return r;
    }
    return doc.caretRangeFromPoint?.(x, y) ?? null;
  }

  /** La página donde está un nodo (o el texto dentro de él). */
  private paginaDe(nodo: Node, desplazamiento = 0): number | null {
    const doc = this.doc;
    let rect: DOMRect | undefined;
    if (nodo.nodeType === Node.TEXT_NODE) {
      const r = doc.createRange();
      const o = Math.min(desplazamiento, (nodo.textContent ?? "").length);
      r.setStart(nodo, o);
      r.setEnd(nodo, Math.min(o + 1, (nodo.textContent ?? "").length));
      rect = r.getClientRects()[0];
    }
    rect ??= (nodo.nodeType === Node.ELEMENT_NODE ? (nodo as Element) : nodo.parentElement)?.getBoundingClientRect();
    if (!rect) return null;
    const x = rect.left + this.pagina * this.paso;
    return Math.min(this.paginas - 1, Math.max(0, Math.floor((x + 2) / this.paso)));
  }

  private irAlLugar(l: PosicionLibro) {
    const nodo = l.c ? nodoDe(this.doc.body, l.c) : null;
    const p = nodo ? this.paginaDe(nodo, l.o ?? 0) : null;
    this.pagina = p ?? Math.min(this.paginas - 1, Math.floor(l.f * this.paginas));
    this.mover(this.pagina, false);
  }

  private avisar() {
    if (this.seccion < 0) return;
    const s = this.seccion;
    const tam = this.fuente.secciones[s].tamano;
    // Lo leído hasta el comienzo de la página que se ve; la última página del libro es el 100 %.
    const ultima = s === this.fuente.secciones.length - 1 && this.pagina === this.paginas - 1;
    const frac = ultima ? 1 : this.pagina / this.paginas;
    const porPagina = tam / this.paginas;
    const palabras = this.palabras.get(s);
    if (palabras === undefined) void this.fuente.texto(s).then((t) => this.palabras.set(s, t ? t.split(" ").length : 0));
    this.ev.alCambiar({
      seccion: s,
      pagina: this.pagina,
      paginas: this.paginas,
      progreso: Math.min(1, (this.antes[s] + frac * tam) / this.total),
      posicion: this.lugarActual(),
      paginaLibro: Math.round(this.antes[s] / porPagina) + this.pagina + 1,
      paginasLibro: Math.max(1, Math.round(this.total / porPagina)),
      minutosCapitulo: palabras === undefined ? null : Math.ceil((palabras * (1 - (this.pagina + 1) / this.paginas)) / PALABRAS_POR_MINUTO),
      dosPaginas: this.medidas.columnas === 2,
    });
  }

  siguiente() {
    return this.enFila(async () => {
      if (this.pagina < this.paginas - 1) {
        this.pagina++;
        this.mover(this.pagina, true);
      } else if (this.seccion < this.fuente.secciones.length - 1) {
        this.pagina = 0;
        await this.cargar(this.seccion + 1);
        this.mover(0, false);
      } else {
        this.mover(this.pagina, true);
        return;
      }
      this.avisar();
    });
  }

  anterior() {
    return this.enFila(async () => {
      if (this.pagina > 0) {
        this.pagina--;
        this.mover(this.pagina, true);
      } else if (this.seccion > 0) {
        this.pagina = 0;
        await this.cargar(this.seccion - 1);
        this.pagina = this.paginas - 1;
        this.mover(this.pagina, false);
      } else {
        this.mover(0, true);
        return;
      }
      this.avisar();
    });
  }

  /** A un lugar guardado (posición, marcador o subrayado). */
  ir(l: PosicionLibro) {
    return this.enFila(async () => {
      if (l.s !== this.seccion) {
        this.pagina = 0;
        await this.cargar(Math.min(l.s, this.fuente.secciones.length - 1));
      }
      this.irAlLugar(l);
      this.avisar();
    });
  }

  /** A un capítulo del índice (y a la parte marcada, si tiene). */
  irA(seccion: number, ancla: string | null) {
    return this.enFila(async () => {
      this.pagina = 0;
      if (seccion !== this.seccion) await this.cargar(seccion);
      const destino = ancla ? this.doc.getElementById(ancla) : null;
      this.pagina = destino ? (this.paginaDe(destino) ?? 0) : 0;
      this.mover(this.pagina, false);
      this.avisar();
    });
  }

  /** A una parte del libro (la barra de avance). */
  irAProgreso(progreso: number) {
    const objetivo = progreso * this.total;
    let s = this.antes.findIndex((a, i) => objetivo < a + this.fuente.secciones[i].tamano);
    if (s < 0) s = this.fuente.secciones.length - 1;
    return this.ir({
      s,
      f: Math.min(0.999, Math.max(0, (objetivo - this.antes[s]) / this.fuente.secciones[s].tamano)),
    });
  }

  /** Sacarse de encima los eventos (toques, deslizar, pellizcar, teclas, enlaces y lo que se marca). */
  private escuchar() {
    const doc = this.doc;
    let inicio: { x: number; y: number; t: number } | null = null;
    let arrastre = 0;
    let pellizco: number | null = null;
    let factor = 1;
    const distancia = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const haySeleccion = () => !!doc.getSelection()?.toString().trim();

    doc.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length === 2) {
          pellizco = distancia(e.touches);
          inicio = null;
          return;
        }
        if (e.touches.length === 1)
          inicio = {
            x: e.touches[0].clientX,
            y: e.touches[0].clientY,
            t: Date.now(),
          };
        arrastre = 0;
      },
      { passive: true },
    );
    doc.addEventListener(
      "touchmove",
      (e) => {
        if (pellizco && e.touches.length === 2) {
          factor = distancia(e.touches) / pellizco;
          this.ev.alPellizcar(factor, false);
          e.preventDefault();
          return;
        }
        if (!inicio || haySeleccion()) return;
        const dx = e.touches[0].clientX - inicio.x;
        if (Math.abs(dx) > Math.abs(e.touches[0].clientY - inicio.y)) {
          arrastre = dx;
          this.mover(this.pagina, false, dx);
        }
      },
      { passive: false },
    );
    doc.addEventListener("touchend", (e) => {
      if (pellizco) {
        if (e.touches.length < 2) {
          this.ev.alPellizcar(factor, true);
          pellizco = null;
          factor = 1;
        }
        return;
      }
      const i = inicio;
      inicio = null;
      if (!i) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - i.x;
      if (Math.abs(arrastre) > 40) {
        arrastre = 0;
        void (dx < 0 ? this.siguiente() : this.anterior());
        return;
      }
      if (arrastre) this.mover(this.pagina, true);
      arrastre = 0;
      if (Math.abs(dx) < 10 && Math.abs(t.clientY - i.y) < 10 && Date.now() - i.t < 350 && !haySeleccion() && !this.enlace(e.target)) {
        e.preventDefault();
        if (!this.tocarMarca(t.clientX, t.clientY)) this.tocar(t.clientX);
      }
    });
    doc.addEventListener("click", (e) => {
      if (this.enlace(e.target) || haySeleccion()) return;
      // En el celular el toque ya se atendió en touchend.
      if ((e as PointerEvent).pointerType === "touch") return;
      if (!this.tocarMarca(e.clientX, e.clientY)) this.tocar(e.clientX);
    });
    let rueda = 0;
    doc.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        if (e.ctrlKey) {
          this.ev.alPellizcar(e.deltaY < 0 ? 1.08 : 0.93, true);
          return;
        }
        if (Date.now() - rueda < 350 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 8) return;
        rueda = Date.now();
        void ((e.deltaY || e.deltaX) > 0 ? this.siguiente() : this.anterior());
      },
      { passive: false },
    );
    doc.addEventListener("keydown", (e) => this.tecla(e));
    let espera: ReturnType<typeof setTimeout> | undefined;
    doc.addEventListener("selectionchange", () => {
      clearTimeout(espera);
      espera = setTimeout(() => this.ev.alSeleccionar(this.seleccion()), 250);
    });
  }

  /** Teclas: flechas, Re Pág / Av Pág y espacio. */
  tecla(e: KeyboardEvent) {
    if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (["ArrowRight", "PageDown", " "].includes(e.key)) void this.siguiente();
    else if (["ArrowLeft", "PageUp"].includes(e.key)) void this.anterior();
    else return;
    e.preventDefault();
  }

  /** Borde izquierdo: atrás; derecho: adelante; el medio muestra u oculta los menús (x desde el borde de la página). */
  private tocar(x: number) {
    const ancho = this.medidas.ancho;
    if (x < ancho * 0.25) void this.anterior();
    else if (x > ancho * 0.75) void this.siguiente();
    else this.ev.alTocarCentro();
  }

  /** Si el toque cae en un subrayado, avisa cuál (con su lugar en la pantalla). */
  private tocarMarca(x: number, y: number): boolean {
    const marco = this.iframe.getBoundingClientRect();
    for (const { id, rango } of this.rangosMarca)
      for (const c of rango.getClientRects())
        if (x >= c.left && x <= c.right && y >= c.top - 2 && y <= c.bottom + 2) {
          const caja = rango.getBoundingClientRect();
          this.ev.alTocarMarca(id, new DOMRect(caja.left + marco.left, caja.top + marco.top, caja.width, caja.height));
          return true;
        }
    return false;
  }

  private enlace(destino: EventTarget | null): boolean {
    // El nodo viene de otra ventana (el iframe): instanceof Element no sirve.
    const e = destino && (destino as Node).nodeType === Node.ELEMENT_NODE ? (destino as Element) : ((destino as Node | null)?.parentElement ?? null);
    const a = e?.closest("[data-ir], [data-afuera]");
    if (!a) return false;
    const afuera = a.getAttribute("data-afuera");
    if (afuera) window.open(afuera, "_blank", "noopener");
    else {
      const [s, ancla] = (a.getAttribute("data-ir") ?? "").split("#");
      void this.irA(Number(s), ancla || null);
    }
    return true;
  }

  /** Lo marcado con el dedo o el mouse, con la frase donde está (para la IA) y su lugar (para subrayar). */
  private seleccion(): Seleccion | null {
    const sel = this.doc.getSelection();
    const texto = sel?.toString().trim() ?? "";
    if (!sel || !texto || !sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    const desde = caminoDe(this.doc.body, r.startContainer);
    const hasta = caminoDe(this.doc.body, r.endContainer);
    if (!desde || !hasta) return null;
    const bloque = (r.startContainer.parentElement?.closest("p, li, blockquote, div, h1, h2, h3, h4, td") ?? r.startContainer.parentElement)?.textContent ?? texto;
    const frase = bloque.replace(/\s+/g, " ").trim().slice(0, 600);
    const caja = r.getBoundingClientRect();
    const marco = this.iframe.getBoundingClientRect();
    return {
      texto: texto.slice(0, 4000),
      frase,
      posicion: {
        s: this.seccion,
        c: desde,
        o: r.startOffset,
        f: this.paginas > 1 ? this.pagina / this.paginas : 0,
        hasta: { c: hasta, o: r.endOffset },
      },
      rect: new DOMRect(caja.left + marco.left, caja.top + marco.top, caja.width, caja.height),
    };
  }

  limpiarSeleccion() {
    this.doc.getSelection()?.removeAllRanges();
  }

  pintar(marcas: MarcaPintada[], buscado: string | null) {
    this.marcas = marcas;
    if (buscado !== this.buscado) this.actual = null;
    this.buscado = buscado;
    void this.enFila(async () => this.repintar());
  }

  /** Pinta los subrayados y lo buscado en el capítulo que se ve (sin tocar el texto: los lugares guardados no cambian). */
  private repintar() {
    const win = this.iframe.contentWindow as (Window & { CSS: typeof CSS; Highlight?: typeof Highlight }) | null;
    this.rangosMarca = [];
    if (!win?.CSS?.highlights || !win.Highlight || this.seccion < 0) return;
    win.CSS.highlights.clear();
    const porColor = new Map<string, Range[]>();
    for (const m of this.marcas) {
      const p = m.posicion;
      if (p.s !== this.seccion || !p.c || !p.hasta) continue;
      const a = nodoDe(this.doc.body, p.c);
      const b = nodoDe(this.doc.body, p.hasta.c);
      if (!a || !b) continue;
      try {
        const r = this.doc.createRange();
        r.setStart(a, Math.min(p.o ?? 0, (a.textContent ?? "").length));
        r.setEnd(b, Math.min(p.hasta.o, (b.textContent ?? "").length));
        porColor.set(m.color, [...(porColor.get(m.color) ?? []), r]);
        this.rangosMarca.push({ id: m.id, rango: r });
      } catch {
        /* un lugar que ya no existe (libro cambiado): no se pinta */
      }
    }
    for (const [color, rangos] of porColor) win.CSS.highlights.set(`sub-${color}`, new win.Highlight(...rangos));
    const clave = this.buscado ? claveDe(this.buscado) : "";
    if (!clave) return;
    const t = indexar(this.doc.body.childNodes);
    const rangos = apariciones(t, clave, 500).map((i) => rangoDe(this.doc, t, i, clave.length));
    if (rangos.length) win.CSS.highlights.set("encontrado", new win.Highlight(...rangos));
    const actual = this.actual?.seccion === this.seccion ? rangos[this.actual.n] : undefined;
    if (actual) win.CSS.highlights.set("encontrado-actual", new win.Highlight(actual));
  }

  /** Lo buscado en todo el libro, capítulo por capítulo (sin trabar la pantalla). */
  async buscar(texto: string): Promise<Encontrado[]> {
    const clave = claveDe(texto);
    const r: Encontrado[] = [];
    if (clave.length < 2) return r;
    for (let i = 0; i < this.fuente.secciones.length && r.length < TOPE_RESULTADOS; i++) {
      const t = indexar((await this.fuente.seccion(i)).cuerpo);
      apariciones(t, clave, TOPE_RESULTADOS - r.length).forEach((a, n) => r.push({ seccion: i, n, ...extracto(t, a, clave.length) }));
      await esperar(0);
    }
    return r;
  }

  /** La página con esa aparición de lo buscado, resaltada más fuerte. */
  irAEncontrado(e: Encontrado, buscado: string) {
    this.buscado = buscado;
    this.actual = e;
    return this.enFila(async () => {
      if (e.seccion !== this.seccion) {
        this.pagina = 0;
        await this.cargar(e.seccion);
      }
      const clave = claveDe(buscado);
      const t = indexar(this.doc.body.childNodes);
      const i = apariciones(t, clave, e.n + 1)[e.n];
      const p = i === undefined ? null : this.paginaDe(t.nodos[i], t.desde[i]);
      if (p !== null) this.pagina = p;
      this.mover(this.pagina, false);
      this.repintar();
      this.avisar();
    });
  }

  estaEnPagina(l: PosicionLibro): boolean {
    if (l.s !== this.seccion) return false;
    const nodo = l.c ? nodoDe(this.doc.body, l.c) : null;
    const p = nodo ? this.paginaDe(nodo, l.o ?? 0) : Math.floor(l.f * this.paginas);
    return p === this.pagina;
  }

  textoDePagina(): string {
    const l = this.lugarActual();
    const inicio = l.c ? nodoDe(this.doc.body, l.c) : null;
    const w = this.doc.createTreeWalker(this.doc.body, NodeFilter.SHOW_TEXT);
    let texto = "";
    let n: Node | null = inicio ?? w.nextNode();
    if (inicio) {
      w.currentNode = inicio;
      texto = (inicio.textContent ?? "").slice(l.o ?? 0);
      n = w.nextNode();
    }
    for (; n && texto.length < 300; n = w.nextNode()) texto += ` ${n.textContent ?? ""}`;
    const limpio = texto.replace(/\s+/g, " ").trim();
    return limpio.length > 140 ? `${limpio.slice(0, limpio.lastIndexOf(" ", 140) > 80 ? limpio.lastIndexOf(" ", 140) : 140)}…` : limpio;
  }

  destruir() {
    this.contenedor.removeEventListener("click", this.alTocarMargen);
    this.observador.disconnect();
    this.iframe.remove();
  }
}
