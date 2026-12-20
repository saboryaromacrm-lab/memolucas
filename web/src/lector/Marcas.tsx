import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Bookmark, Copy, Highlighter, NotebookPen, Pencil, Sparkles, StickyNote, Trash2, X } from "lucide-react";
import type { ColorMarca, MarcaLibro } from "../lib/tipos";
import { BotonLector } from "./BotonLector";
import { COLORES_MARCA } from "./estilo";
import type { Seleccion } from "./motor";

// Lo que se hace con el texto: subrayar en 4 colores, anotar, preguntar qué significa una palabra y copiar; y la
// lista de marcadores y subrayados del libro.

const COLORES = Object.keys(COLORES_MARCA) as ColorMarca[];
const tactil = () => window.matchMedia("(pointer: coarse)").matches;

/** Una caja junto a un pedazo de texto: arriba (abajo en el celular, donde arriba va el menú del sistema). */
function Flotante({ rect, children, ancho }: { rect: DOMRect; children: ReactNode; ancho?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [lugar, setLugar] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const caja = ref.current?.getBoundingClientRect();
    if (!caja) return;
    const margen = 8;
    const arriba = rect.top - caja.height - 10;
    const abajo = rect.bottom + 10;
    const top = !tactil() && arriba > 56 ? arriba : abajo + caja.height < window.innerHeight - margen ? abajo : Math.max(margen, arriba);
    const left = Math.min(window.innerWidth - caja.width - margen, Math.max(margen, rect.left + rect.width / 2 - caja.width / 2));
    setLugar({ left, top });
  }, [rect]);
  return (
    <div
      ref={ref}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-20 rounded-xl border border-[var(--l-borde)] shadow-xl"
      style={{
        background: "var(--l-fondo)",
        left: lugar?.left ?? -9999,
        top: lugar?.top ?? 0,
        width: ancho,
      }}
    >
      {children}
    </div>
  );
}

function PuntoColor({ color, activo, onClick }: { color: ColorMarca; activo?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={`Subrayar en ${COLORES_MARCA[color].nombre.toLowerCase()}`}
      aria-label={`Subrayar en ${COLORES_MARCA[color].nombre.toLowerCase()}`}
      onClick={onClick}
      className={`grid size-11 place-items-center rounded-full ${activo ? "ring-2 ring-[var(--l-texto)] ring-inset" : ""}`}
    >
      <span className="size-6 rounded-full border border-black/10" style={{ background: `rgb(${COLORES_MARCA[color].rgb})` }} />
    </button>
  );
}

/** Al marcar texto: los colores, nota, «¿Qué significa?» (hasta 3 palabras) y copiar. */
export function BarraSeleccion({ sel, subrayar, definir, copiar }: { sel: Seleccion; subrayar: (color: ColorMarca, conNota: boolean) => void; definir: (() => void) | null; copiar: () => void }) {
  return (
    <Flotante rect={sel.rect}>
      <div className="flex items-center px-1">
        {COLORES.map((c) => (
          <PuntoColor key={c} color={c} onClick={() => subrayar(c, false)} />
        ))}
        <span className="mx-1 h-6 w-px bg-[var(--l-borde)]" />
        <BotonLector titulo="Subrayar con una nota" onClick={() => subrayar("amarillo", true)}>
          <StickyNote className="size-5" />
        </BotonLector>
        {definir && (
          <BotonLector titulo="¿Qué significa? (con IA)" onClick={definir}>
            <Sparkles className="size-5" />
          </BotonLector>
        )}
        <BotonLector titulo="Copiar" onClick={copiar}>
          <Copy className="size-5" />
        </BotonLector>
      </div>
    </Flotante>
  );
}

export type Definicion = {
  palabra: string;
  tipo: string;
  definicion: string;
  otras: string;
};

/** Lo que contesta la IA sobre una palabra. */
export function CajaDefinicion({ sel, resultado, error, cerrar }: { sel: Seleccion; resultado: Definicion | null; error: string | null; cerrar: () => void }) {
  return (
    <Flotante rect={sel.rect} ancho="min(22rem, calc(100vw - 16px))">
      <div className="space-y-2 p-4 text-sm leading-relaxed">
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 font-serif text-lg">
            {resultado?.palabra ?? sel.texto}
            {resultado?.tipo && <span className="ml-2 font-sans text-xs text-[var(--l-suave)] italic">{resultado.tipo}</span>}
          </p>
          <button type="button" aria-label="Cerrar" onClick={cerrar} className="-m-2 grid size-10 place-items-center rounded-full">
            <X className="size-4" />
          </button>
        </div>
        {error ? (
          <p>{error}</p>
        ) : !resultado ? (
          <p className="animate-pulse text-[var(--l-suave)]">Buscando qué quiere decir acá…</p>
        ) : (
          <>
            <p>{resultado.definicion}</p>
            {resultado.otras && <p className="text-[var(--l-suave)]">También: {resultado.otras}</p>}
          </>
        )}
        <p className="text-[11px] text-[var(--l-suave)]">Lo explica la IA según la frase donde está.</p>
      </div>
    </Flotante>
  );
}

/** Cambiar el color o la nota de un subrayado, o borrarlo. Abajo en el celular, al costado de la página en la compu. */
export function EditorMarca({
  marca,
  conNota,
  cambiar,
  borrar,
  cerrar,
}: {
  marca: MarcaLibro;
  conNota: boolean;
  cambiar: (c: { color?: ColorMarca; nota?: string }) => void;
  borrar: () => void;
  cerrar: () => void;
}) {
  const [nota, setNota] = useState(marca.nota);
  const listo = () => {
    if (nota.trim() !== marca.nota) cambiar({ nota: nota.trim() });
    cerrar();
  };
  return (
    <div className="absolute inset-0 z-20 bg-black/25" onClick={listo}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-x-0 bottom-0 space-y-3 rounded-t-2xl border-t border-[var(--l-borde)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:inset-x-auto sm:top-1/2 sm:left-1/2 sm:bottom-auto sm:w-[26rem] sm:-translate-1/2 sm:rounded-2xl sm:border"
        style={{ background: "var(--l-fondo)" }}
      >
        {marca.cita && (
          <p
            className="line-clamp-4 border-l-4 pl-3 font-serif text-sm leading-relaxed"
            style={{
              borderColor: marca.color ? `rgb(${COLORES_MARCA[marca.color].rgb})` : "var(--l-borde)",
            }}
          >
            {marca.cita}
          </p>
        )}
        {marca.tipo === "subrayado" && (
          <div className="flex items-center">
            {COLORES.map((c) => (
              <PuntoColor key={c} color={c} activo={marca.color === c} onClick={() => cambiar({ color: c })} />
            ))}
          </div>
        )}
        <textarea
          autoFocus={conNota}
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          maxLength={4000}
          rows={3}
          placeholder="Tu nota (opcional)"
          className="w-full resize-none rounded-lg border border-[var(--l-borde)] bg-transparent p-3 text-sm outline-none focus:border-[var(--l-suave)]"
        />
        <div className="flex gap-2">
          <button type="button" onClick={borrar} className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm text-[var(--l-suave)]">
            <Trash2 className="size-4" /> Borrar
          </button>
          <button type="button" onClick={listo} className="ml-auto min-h-11 rounded-lg border border-[var(--l-texto)] px-5 text-sm font-semibold">
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}

/** Los marcadores o los subrayados del libro, en el orden del libro. */
export function ListaMarcas({
  marcas,
  tipo,
  capituloDe,
  ir,
  editar,
  borrar,
  aNotas,
}: {
  marcas: MarcaLibro[];
  tipo: MarcaLibro["tipo"];
  capituloDe: (m: MarcaLibro) => string | null;
  ir: (m: MarcaLibro) => void;
  editar: (m: MarcaLibro) => void;
  borrar: (m: MarcaLibro) => void;
  aNotas: () => void;
}) {
  const lista = marcas.filter((m) => m.tipo === tipo);
  if (!lista.length)
    return (
      <p className="flex gap-2 px-2 py-2 text-sm leading-relaxed text-[var(--l-suave)]">
        {tipo === "marcador" ? <Bookmark className="size-4 shrink-0 translate-y-0.5" /> : <Highlighter className="size-4 shrink-0 translate-y-0.5" />}
        {tipo === "marcador"
          ? "Todavía no marcaste páginas. Tocá el marcador de arriba para guardar la que estás leyendo."
          : "Todavía no subrayaste nada. Marcá un pedazo de texto con el dedo o el mouse y elegí un color."}
      </p>
    );
  return (
    <div className="space-y-1">
      {lista.map((m) => (
        <div key={m.id} className="group flex items-start gap-1 rounded-lg hover:bg-black/5">
          <button type="button" onClick={() => ir(m)} className="min-w-0 flex-1 space-y-1 px-2 py-2.5 text-left">
            <p className="flex gap-2 text-xs text-[var(--l-suave)]">
              <span className="truncate">{capituloDe(m) ?? "Sin capítulo"}</span>
              <span className="shrink-0 tabular-nums">· {Math.round(m.progreso * 100)} %</span>
            </p>
            {m.cita && (
              <p
                className="line-clamp-3 border-l-4 pl-2 font-serif text-sm leading-snug"
                style={{
                  borderColor: m.color ? `rgb(${COLORES_MARCA[m.color].rgb})` : "var(--l-borde)",
                }}
              >
                {m.cita}
              </p>
            )}
            {m.nota && <p className="text-sm leading-snug">✏️ {m.nota}</p>}
          </button>
          {tipo === "subrayado" && (
            <BotonLector titulo="Color y nota" onClick={() => editar(m)}>
              <Pencil className="size-4" />
            </BotonLector>
          )}
          <BotonLector titulo="Borrar" onClick={() => borrar(m)}>
            <Trash2 className="size-4" />
          </BotonLector>
        </div>
      ))}
      {tipo === "subrayado" && (
        <button type="button" onClick={aNotas} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-[var(--l-borde)] text-sm">
          <NotebookPen className="size-4" /> Mandar los subrayados a Notas
        </button>
      )}
    </div>
  );
}
