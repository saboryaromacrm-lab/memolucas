import { useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";
import { usePorMes } from "../componentes/SelectorMes";
import { Encabezado } from "../componentes/ui";
import { periodoActual } from "../lib/pagos";
import { useRecordado } from "../lib/recordado";
import type { ItemPago } from "../lib/tipos";
import { PagosCargas } from "./PagosCargas";
import { PagosChat } from "./PagosChat";
import { PagosConfig } from "./PagosConfig";
import { PagosCuentas } from "./PagosCuentas";
import { PagosIa } from "./PagosIa";
import { PagosMes, type Foco } from "./PagosMes";
import { PagosResumen } from "./PagosResumen";

type Vista = "mes" | "resumen" | "cuentas" | "config" | "cargas";
const VISTAS: [Vista, string][] = [
  ["mes", "Este mes"],
  ["resumen", "Resumen"],
  ["cuentas", "Cuentas"],
  ["config", "Configuración"],
  ["cargas", "Cargas con IA"],
];

/** ¿Pantalla de compu? El chat va al costado; en el celular, en una hoja desde abajo. */
const COMPU = "(min-width: 1280px)";
function useCompu() {
  const [es, setEs] = useState(() => matchMedia(COMPU).matches);
  useEffect(() => {
    const m = matchMedia(COMPU);
    const cambio = () => setEs(m.matches);
    m.addEventListener("change", cambio);
    return () => m.removeEventListener("change", cambio);
  }, []);
  return es;
}

/**
 * Pagos: todo lo que pagás mes a mes en tus locales, tu casa y tus cosas. Arriba de todo, la IA para cargar lo que sea;
 * al costado (en el celular, con el botón de abajo), el chat que busca, muestra y propone.
 */
export function Pagos() {
  const [vista, setVista] = useRecordado<{ v: Vista }>("pagos-vista", { v: "mes" });
  const [periodo, setPeriodo] = useState(periodoActual);
  const [por, setPor] = usePorMes();
  const [foco, setFoco] = useState<Foco | null>(null);
  const [chatAbierto, setChatAbierto] = useState(false);
  const compu = useCompu();

  /** «Ver en la lista» (desde el chat): Este mes, en el mes donde aparece, con la fila resaltada. */
  const ver = (i: ItemPago) => {
    setVista({ v: "mes" });
    setPeriodo(por.v === "pago" ? i.mesPago : i.periodo);
    setFoco({ id: i.id, n: Date.now() });
    setChatAbierto(false);
  };
  const chat = <PagosChat periodo={periodo} por={por.v} onVer={ver} onCerrar={compu ? undefined : () => setChatAbierto(false)} />;

  return (
    <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_360px] xl:gap-6">
      <div className="min-w-0">
        <Encabezado titulo="Pagos" subtitulo="Todo lo que pagás, mes a mes. Se arma solo con lo que cargaste en Configuración." />
        <PagosIa />
        <div className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200">
          {VISTAS.map(([v, texto]) => (
            <button
              key={v}
              onClick={() => setVista({ v })}
              className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium ${vista.v === v ? "border-marca-oscuro text-marca-oscuro" : "border-transparent text-slate-500 hover:text-slate-800"}`}
            >
              {texto}
            </button>
          ))}
        </div>
        {vista.v === "mes" && <PagosMes periodo={periodo} onPeriodo={setPeriodo} por={por.v} onPor={(v) => setPor({ v })} foco={foco} onConfigurar={() => setVista({ v: "config" })} />}
        {vista.v === "resumen" && <PagosResumen periodo={periodo} onPeriodo={setPeriodo} por={por.v} onPor={(v) => setPor({ v })} />}
        {vista.v === "cuentas" && <PagosCuentas />}
        {vista.v === "config" && <PagosConfig />}
        {vista.v === "cargas" && <PagosCargas />}
      </div>

      {compu ? (
        <aside>
          <div className="sticky top-6 h-[calc(100dvh-8rem)]">{chat}</div>
        </aside>
      ) : (
        <>
          <button
            onClick={() => setChatAbierto(true)}
            aria-label="Abrir el chat de Pagos"
            className="fixed bottom-24 right-4 z-30 flex size-14 items-center justify-center rounded-full bg-marca-oscuro text-white shadow-lg hover:bg-marca-profundo"
          >
            <MessageCircle className="size-6" />
          </button>
          {chatAbierto && (
            <div className="fixed inset-0 z-50 bg-black/30" onClick={() => setChatAbierto(false)}>
              <div className="absolute inset-x-0 bottom-0 h-[88dvh] p-2" onClick={(e) => e.stopPropagation()}>
                {chat}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
