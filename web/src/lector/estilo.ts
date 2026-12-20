import type { ColorMarca, PreferenciasLector, TemaLector } from "../lib/tipos";

// Cómo se ve la página: temas tenues (nunca blanco ni negro puros), la letra y el armado en columnas.

export type ColoresTema = {
  nombre: string;
  fondo: string;
  texto: string;
  suave: string;
  borde: string;
  lomo: string;
  enlace: string;
};

export const TEMAS_LECTOR: Record<TemaLector, ColoresTema> = {
  sepia: {
    nombre: "Sepia",
    fondo: "#f3e9d2",
    texto: "#4d3d2a",
    suave: "#8c7656",
    borde: "#e2d3b3",
    lomo: "rgba(110,80,40,.16)",
    enlace: "#8a5a2b",
  },
  crema: {
    nombre: "Crema",
    fondo: "#f8f3e8",
    texto: "#3d3830",
    suave: "#8a8174",
    borde: "#e8e0cf",
    lomo: "rgba(90,70,40,.12)",
    enlace: "#7a5a32",
  },
  blanco: {
    nombre: "Blanco suave",
    fondo: "#f7f7f4",
    texto: "#33332f",
    suave: "#85857d",
    borde: "#e3e3dc",
    lomo: "rgba(0,0,0,.08)",
    enlace: "#45618a",
  },
  pizarra: {
    nombre: "Gris pizarra",
    fondo: "#3a3f45",
    texto: "#d6d1c6",
    suave: "#9a968d",
    borde: "#4b5158",
    lomo: "rgba(0,0,0,.28)",
    enlace: "#c9b483",
  },
  noche: {
    nombre: "Noche",
    fondo: "#16130f",
    texto: "#b3a996",
    suave: "#7a7163",
    borde: "#2a251e",
    lomo: "rgba(0,0,0,.5)",
    enlace: "#c2a170",
  },
};

/** Los colores de los subrayados (iguales en todos los temas). */
export const COLORES_MARCA: Record<ColorMarca, { nombre: string; rgb: string }> = {
  amarillo: { nombre: "Amarillo", rgb: "230,190,60" },
  verde: { nombre: "Verde", rgb: "110,180,90" },
  azul: { nombre: "Azul", rgb: "90,150,220" },
  rosa: { nombre: "Rosa", rgb: "225,110,150" },
};

export const LETRAS_LECTOR: Record<PreferenciasLector["letra"], { nombre: string; familia: string }> = {
  literata: { nombre: "Literata", familia: "'Literata', Georgia, serif" },
  atkinson: {
    nombre: "Sans",
    familia: "'Atkinson Hyperlegible', system-ui, sans-serif",
  },
  dislexia: {
    nombre: "Para dislexia",
    familia: "'OpenDyslexic', 'Atkinson Hyperlegible', sans-serif",
  },
};

const FUENTES = `
@font-face { font-family: 'Literata'; font-style: normal; font-weight: 400 700; font-display: block; src: url(/fuentes/literata.woff2) format('woff2'); }
@font-face { font-family: 'Literata'; font-style: italic; font-weight: 400 700; font-display: block; src: url(/fuentes/literata-cursiva.woff2) format('woff2'); }
@font-face { font-family: 'Atkinson Hyperlegible'; font-weight: 400; font-display: block; src: url(/fuentes/atkinson.woff2) format('woff2'); }
@font-face { font-family: 'Atkinson Hyperlegible'; font-weight: 700; font-display: block; src: url(/fuentes/atkinson-negrita.woff2) format('woff2'); }
@font-face { font-family: 'Atkinson Hyperlegible'; font-style: italic; font-display: block; src: url(/fuentes/atkinson-cursiva.woff2) format('woff2'); }
@font-face { font-family: 'OpenDyslexic'; font-weight: 400; font-display: block; src: url(/fuentes/opendyslexic.woff2) format('woff2'); }
@font-face { font-family: 'OpenDyslexic'; font-weight: 700; font-display: block; src: url(/fuentes/opendyslexic-negrita.woff2) format('woff2'); }`;

/** El tema que toca ahora: con «Noche automático», entre esas horas va Noche. */
export function temaDeAhora(p: PreferenciasLector, ahora = new Date()): TemaLector {
  if (!p.nocheAuto) return p.tema;
  const min = ahora.getHours() * 60 + ahora.getMinutes();
  const [d, h] = [p.nocheDesde, p.nocheHasta].map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
  const deNoche = d <= h ? min >= d && min < h : min >= d || min < h;
  return deNoche ? "noche" : p.tema;
}

export type Medidas = {
  ancho: number;
  alto: number;
  columnas: number;
  separacion: number;
};

/**
 * La hoja de estilos de la página: el libro en columnas del alto de la pantalla (cada columna, una página). Las
 * reglas del libro siguen (cursivas, sangrías, centrados) pero el color, la letra y el interlineado los pone el lector.
 */
export function cssPagina(p: PreferenciasLector, tema: TemaLector, tamano: number, m: Medidas): string {
  const c = TEMAS_LECTOR[tema];
  const columna = (m.ancho - (m.columnas - 1) * m.separacion) / m.columnas;
  return `${FUENTES}
html { margin: 0; padding: 0; height: ${m.alto}px; overflow: hidden; background: transparent; -webkit-text-size-adjust: 100%; touch-action: none; }
body {
  margin: 0 !important; padding: 0 !important; height: ${m.alto}px !important; width: ${m.ancho}px !important; max-width: none !important;
  column-width: ${columna}px; column-gap: ${m.separacion}px; column-fill: auto;
  background: transparent !important; color: ${c.texto} !important;
  font-family: ${LETRAS_LECTOR[p.letra].familia} !important; font-size: ${tamano}px !important; line-height: ${p.interlineado} !important;
  overflow-wrap: break-word; text-rendering: optimizeLegibility; -webkit-font-smoothing: antialiased;
  will-change: transform;
}
body * { color: inherit !important; background-color: transparent !important; font-family: inherit !important; border-color: ${c.borde} !important; }
p, li, blockquote, dd { line-height: ${p.interlineado} !important; ${p.justificado ? "text-align: justify; hyphens: auto; -webkit-hyphens: auto;" : ""} }
p { margin-top: 0; margin-bottom: 0.25em; orphans: 2; widows: 2; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25 !important; break-after: avoid; text-align: center; font-weight: 600; margin: 1.2em 0 0.8em; }
h1 { font-size: 1.5em; } h2 { font-size: 1.3em; } h3 { font-size: 1.15em; }
img, svg, video { max-width: 100% !important; max-height: ${m.alto - 8}px !important; height: auto; object-fit: contain; break-inside: avoid; ${tema === "noche" || tema === "pizarra" ? "opacity: .85;" : ""} }
a, [data-ir], [data-afuera] { color: ${c.enlace} !important; text-decoration: none; cursor: pointer; }
pre, code { white-space: pre-wrap; font-size: .9em; }
table { max-width: 100%; border-collapse: collapse; }
::selection { background: ${tema === "noche" || tema === "pizarra" ? "rgba(194,161,112,.35)" : "rgba(140,100,40,.22)"}; }
${Object.entries(COLORES_MARCA)
  .map(([color, { rgb }]) => `::highlight(sub-${color}) { background-color: rgba(${rgb},.36); }`)
  .join("\n")}
::highlight(encontrado) { background-color: rgba(230,150,40,.35); }
::highlight(encontrado-actual) { background-color: rgba(230,130,20,.7); }
.fin-de-seccion { display: block; height: 0; margin: 0; padding: 0; }`;
}

/** Los márgenes de la página según la preferencia (más chicos en el celular). */
export function margenes(p: PreferenciasLector, anchoPantalla: number): { lados: number; arriba: number; abajo: number } {
  const factor = { chicos: 0.6, medios: 1, grandes: 1.6 }[p.margenes];
  const base = anchoPantalla < 640 ? 18 : anchoPantalla < 1100 ? 36 : 56;
  return { lados: Math.round(base * factor), arriba: 40, abajo: 40 };
}
