import type { ColorMarca, PosicionLibro, PreferenciasLector, TemaLector } from "../lib/tipos";

// Lo que la pantalla del lector necesita de cada formato: el de EPUB y TXT (texto que se acomoda) y el de PDF
// (páginas fijas). Así la pantalla, los menús, las marcas y la búsqueda son los mismos para todos.

export type EstadoLectura = {
  seccion: number;
  /** Página (pantalla) dentro del capítulo, desde 0, y cuántas tiene. */
  pagina: number;
  paginas: number;
  /** 0 a 1 en todo el libro. */
  progreso: number;
  posicion: PosicionLibro;
  /** Aproximado en EPUB y TXT, según el tamaño de cada capítulo; exacto en PDF. */
  paginaLibro: number;
  paginasLibro: number;
  minutosCapitulo: number | null;
  dosPaginas: boolean;
};

/** Lo marcado con el dedo o el mouse: la frase donde está (para la IA) y su lugar (para subrayar). */
export type Seleccion = {
  texto: string;
  frase: string;
  posicion: PosicionLibro;
  rect: DOMRect;
};

/** Hasta cuántas apariciones se listan (más, hay que afinar la búsqueda). */
export const TOPE_RESULTADOS = 300;

/** Una aparición de lo buscado: la sección (o página del PDF), cuál dentro de ella y el pedacito alrededor. */
export type Encontrado = {
  seccion: number;
  n: number;
  antes: string;
  texto: string;
  despues: string;
};

/** Un subrayado para pintar. */
export type MarcaPintada = {
  id: number;
  color: ColorMarca;
  posicion: PosicionLibro;
};

export type Eventos = {
  alCambiar: (e: EstadoLectura) => void;
  alTocarCentro: () => void;
  /** Pellizco: factor mientras dura; al soltar, terminado. */
  alPellizcar: (factor: number, terminado: boolean) => void;
  alSeleccionar: (s: Seleccion | null) => void;
  /** Tocó un subrayado (para cambiarle el color, la nota o borrarlo). */
  alTocarMarca: (id: number, rect: DOMRect) => void;
};

export type Ajustes = {
  preferencias: PreferenciasLector;
  tema: TemaLector;
  tamano: number;
};

export interface Motor {
  /** Aplica la letra, el tema y el tamaño (y la medida de la pantalla), sin perder el lugar. */
  configurar(a: Ajustes, ir?: PosicionLibro): Promise<void>;
  siguiente(): Promise<void>;
  anterior(): Promise<void>;
  /** A un lugar guardado (posición, marcador o subrayado). */
  ir(l: PosicionLibro): Promise<void>;
  /** A una entrada del índice. */
  irA(seccion: number, ancla: string | null): Promise<void>;
  /** A una parte del libro (la barra de avance). */
  irAProgreso(progreso: number): Promise<void>;
  tecla(e: KeyboardEvent): void;
  /** Solo en PDF: página entera o ajustada al ancho. */
  ajustarAlAncho?(si: boolean): void;
  /** Los subrayados y lo buscado, pintados en lo que se ve (y en lo que se cargue después). */
  pintar(marcas: MarcaPintada[], buscado: string | null): void;
  buscar(texto: string): Promise<Encontrado[]>;
  irAEncontrado(e: Encontrado, buscado: string): Promise<void>;
  /** Si un lugar guardado cae en la página que se ve (para el marcador). */
  estaEnPagina(l: PosicionLibro): boolean;
  /** El comienzo del texto de la página que se ve (la cita del marcador). */
  textoDePagina(): string;
  limpiarSeleccion(): void;
  destruir(): void;
}
