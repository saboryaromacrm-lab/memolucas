import { useEffect, useRef } from "react";
import { Search } from "lucide-react";
import { TOPE_RESULTADOS, type Encontrado } from "./motor";

// Buscar en todo el libro: se escribe y aparece la lista, con el capítulo y el pedacito de cada aparición.

export type Busqueda = {
  texto: string;
  resultados: Encontrado[] | null;
  actual: number | null;
};

export function PanelBuscar({
  busqueda,
  escribir,
  elegir,
  capituloDe,
}: {
  busqueda: Busqueda;
  escribir: (texto: string) => void;
  elegir: (n: number) => void;
  capituloDe: (seccion: number) => string | null;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  useEffect(() => entrada.current?.focus(), []);
  const r = busqueda.resultados;
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 rounded-lg border border-[var(--l-borde)] px-3">
        <Search className="size-4 shrink-0 text-[var(--l-suave)]" />
        <input
          ref={entrada}
          type="search"
          value={busqueda.texto}
          onChange={(e) => escribir(e.target.value)}
          placeholder="Una palabra o una frase"
          className="min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none"
          aria-label="Buscar en el libro"
        />
      </label>
      {busqueda.texto.trim().length >= 2 && (
        <p className="px-1 text-xs text-[var(--l-suave)]">
          {r === null
            ? "Buscando…"
            : r.length === 0
              ? "No aparece en el libro (sin importar mayúsculas ni tildes)."
              : r.length >= TOPE_RESULTADOS
                ? `Más de ${TOPE_RESULTADOS}: agregá otra palabra para afinar.`
                : `${r.length} ${r.length === 1 ? "vez" : "veces"}`}
        </p>
      )}
      <div className="-mx-2 space-y-0.5">
        {r?.map((e, i) => {
          const capitulo = capituloDe(e.seccion);
          const anterior = i > 0 ? capituloDe(r[i - 1].seccion) : undefined;
          return (
            <div key={i}>
              {capitulo !== anterior && <p className="px-2 pt-3 pb-1 text-xs font-semibold text-[var(--l-suave)]">{capitulo ?? `Parte ${e.seccion + 1}`}</p>}
              <button
                type="button"
                onClick={() => elegir(i)}
                className={`block w-full rounded-lg px-2 py-2 text-left font-serif text-sm leading-snug ${busqueda.actual === i ? "bg-black/10" : "hover:bg-black/5"}`}
              >
                {e.antes}
                <mark className="rounded bg-[rgba(230,130,20,.35)] px-0.5 text-inherit">{e.texto}</mark>
                {e.despues}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
