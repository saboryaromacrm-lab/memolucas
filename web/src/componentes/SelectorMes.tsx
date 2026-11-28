import { ChevronLeft, ChevronRight } from "lucide-react";
import { nombreMes, periodoActual, sumarMeses } from "../lib/pagos";
import { useRecordado } from "../lib/recordado";
import type { PorMes } from "../lib/tipos";
import { Boton } from "./ui";

/** El mes que se está mirando, con las flechas para ir al anterior o al siguiente; tocando el nombre vuelve a este mes. */
export function SelectorMes({ periodo, onPeriodo }: { periodo: string; onPeriodo: (p: string) => void }) {
  return (
    <div className="flex items-center gap-1">
      <Boton chico aria-label="Mes anterior" onClick={() => onPeriodo(sumarMeses(periodo, -1))}>
        <ChevronLeft className="size-4" />
      </Boton>
      <button onClick={() => onPeriodo(periodoActual())} title="Volver a este mes" className="min-w-36 px-2 text-center text-sm font-semibold text-slate-900">
        {nombreMes(periodo)}
      </button>
      <Boton chico aria-label="Mes siguiente" onClick={() => onPeriodo(sumarMeses(periodo, 1))}>
        <ChevronRight className="size-4" />
      </Boton>
    </div>
  );
}

/** Ver cada pago en el mes al que corresponde (el gasto) o en el que se paga: lo comparten «Este mes» y «Resumen». */
export function usePorMes() {
  return useRecordado<{ v: PorMes }>("pagos-por", { v: "corresponde" });
}

export function SelectorPor({ por, onPor }: { por: PorMes; onPor: (p: PorMes) => void }) {
  return (
    <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs" role="radiogroup" aria-label="Ver por">
      {(
        [
          ["corresponde", "Lo que corresponde al mes"],
          ["pago", "Lo que se paga en el mes"],
        ] as const
      ).map(([v, texto]) => (
        <button key={v} role="radio" aria-checked={por === v} onClick={() => onPor(v)} className={`min-h-8 rounded-md px-2.5 font-medium ${por === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>
          {texto}
        </button>
      ))}
    </div>
  );
}
