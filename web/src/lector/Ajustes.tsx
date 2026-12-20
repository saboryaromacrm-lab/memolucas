import { AlignJustify, AlignLeft, Minus, Moon, Plus, Sun } from "lucide-react";
import type { ReactNode } from "react";
import type { PreferenciasLector, TemaLector } from "../lib/tipos";
import { LETRAS_LECTOR, TEMAS_LECTOR } from "./estilo";

// El panel «Aa»: tema, brillo, letra, tamaño, interlineado, márgenes, justificado, doble página y Noche automático.

const TAMANO_MIN = 12;
const TAMANO_MAX = 44;

function Fila({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold tracking-wide text-[var(--l-suave)] uppercase">{titulo}</p>
      {children}
    </div>
  );
}

function Opcion({ activa, onClick, children, titulo }: { activa: boolean; onClick: () => void; children: ReactNode; titulo?: string }) {
  return (
    <button
      type="button"
      title={titulo}
      onClick={onClick}
      className={`min-h-10 flex-1 rounded-lg border px-2 text-sm transition ${activa ? "border-[var(--l-texto)] font-semibold" : "border-[var(--l-borde)] text-[var(--l-suave)]"}`}
    >
      {children}
    </button>
  );
}

/** pdf: la letra viene fija en el archivo, así que solo van el tema, el brillo y las dos páginas. */
export function Ajustes({
  p,
  tamano,
  cambiar,
  cambiarTamano,
  pdf,
}: {
  p: PreferenciasLector;
  tamano: number;
  cambiar: (c: Partial<PreferenciasLector>) => void;
  cambiarTamano: (t: number) => void;
  pdf?: boolean;
}) {
  return (
    <div className="space-y-5">
      <Fila titulo="Tema">
        <div className="flex justify-between gap-2">
          {(Object.keys(TEMAS_LECTOR) as TemaLector[]).map((t) => (
            <button key={t} type="button" onClick={() => cambiar({ tema: t })} className="flex flex-col items-center gap-1 text-[11px] text-[var(--l-suave)]" aria-pressed={p.tema === t}>
              <span
                className={`grid size-11 place-items-center rounded-full border-2 font-serif text-base ${p.tema === t ? "border-[var(--l-texto)]" : "border-[var(--l-borde)]"}`}
                style={{
                  background: TEMAS_LECTOR[t].fondo,
                  color: TEMAS_LECTOR[t].texto,
                }}
              >
                Aa
              </span>
              {TEMAS_LECTOR[t].nombre}
            </button>
          ))}
        </div>
      </Fila>

      <Fila titulo="Brillo">
        <div className="flex items-center gap-3">
          <Moon className="size-4 shrink-0 text-[var(--l-suave)]" />
          <input type="range" min={30} max={100} value={p.brillo} onChange={(e) => cambiar({ brillo: Number(e.target.value) })} className="w-full accent-[var(--l-texto)]" aria-label="Brillo" />
          <Sun className="size-4 shrink-0 text-[var(--l-suave)]" />
        </div>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Noche automático</span>
          <input type="checkbox" checked={p.nocheAuto} onChange={(e) => cambiar({ nocheAuto: e.target.checked })} className="size-5 accent-[var(--l-texto)]" />
        </label>
        {p.nocheAuto && (
          <div className="flex items-center gap-2 text-sm text-[var(--l-suave)]">
            de
            <input
              type="time"
              value={p.nocheDesde}
              onChange={(e) => e.target.value && cambiar({ nocheDesde: e.target.value })}
              className="rounded border border-[var(--l-borde)] bg-transparent px-2 py-1 text-[var(--l-texto)]"
            />
            a
            <input
              type="time"
              value={p.nocheHasta}
              onChange={(e) => e.target.value && cambiar({ nocheHasta: e.target.value })}
              className="rounded border border-[var(--l-borde)] bg-transparent px-2 py-1 text-[var(--l-texto)]"
            />
          </div>
        )}
      </Fila>

      {pdf ? (
        <p className="text-sm leading-relaxed text-[var(--l-suave)]">
          En un PDF la letra viene fija. Para verla más grande, pellizcá o tocá dos veces donde quieras acercarte (en la compu, Ctrl + rueda), o usá «Ajustar al ancho» arriba.
        </p>
      ) : (
        <>
          <Fila titulo="Letra">
            <div className="flex gap-2">
              {(Object.keys(LETRAS_LECTOR) as PreferenciasLector["letra"][]).map((l) => (
                <Opcion key={l} activa={p.letra === l} onClick={() => cambiar({ letra: l })}>
                  <span style={{ fontFamily: LETRAS_LECTOR[l].familia }}>{LETRAS_LECTOR[l].nombre}</span>
                </Opcion>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="grid size-11 place-items-center rounded-lg border border-[var(--l-borde)]"
                onClick={() => cambiarTamano(Math.max(TAMANO_MIN, tamano - 1))}
                aria-label="Letra más chica"
              >
                <Minus className="size-4" />
              </button>
              <span className="flex-1 text-center text-sm">
                <span className="font-serif text-lg">Aa</span> · {tamano} px <span className="text-[var(--l-suave)]">(también pellizcando)</span>
              </span>
              <button
                type="button"
                className="grid size-11 place-items-center rounded-lg border border-[var(--l-borde)]"
                onClick={() => cambiarTamano(Math.min(TAMANO_MAX, tamano + 1))}
                aria-label="Letra más grande"
              >
                <Plus className="size-4" />
              </button>
            </div>
          </Fila>

          <Fila titulo={`Interlineado · ${p.interlineado.toFixed(2).replace(/0$/, "").replace(".", ",")}`}>
            <input
              type="range"
              min={1.2}
              max={2.2}
              step={0.05}
              value={p.interlineado}
              onChange={(e) => cambiar({ interlineado: Number(e.target.value) })}
              className="w-full accent-[var(--l-texto)]"
              aria-label="Interlineado"
            />
          </Fila>

          <Fila titulo="Márgenes">
            <div className="flex gap-2">
              {(["chicos", "medios", "grandes"] as const).map((m) => (
                <Opcion key={m} activa={p.margenes === m} onClick={() => cambiar({ margenes: m })}>
                  {m[0].toUpperCase() + m.slice(1)}
                </Opcion>
              ))}
            </div>
          </Fila>
        </>
      )}

      <Fila titulo="Página">
        {!pdf && (
          <div className="flex gap-2">
            <Opcion activa={p.justificado} onClick={() => cambiar({ justificado: true })} titulo="Justificado">
              <AlignJustify className="mx-auto size-4" />
            </Opcion>
            <Opcion activa={!p.justificado} onClick={() => cambiar({ justificado: false })} titulo="A la izquierda">
              <AlignLeft className="mx-auto size-4" />
            </Opcion>
          </div>
        )}
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            Dos páginas con la pantalla acostada
            <span className="block text-xs text-[var(--l-suave)]">Como un libro de papel (en pantallas anchas)</span>
          </span>
          <input type="checkbox" checked={p.doblePagina} onChange={(e) => cambiar({ doblePagina: e.target.checked })} className="size-5 shrink-0 accent-[var(--l-texto)]" />
        </label>
      </Fila>
    </div>
  );
}
