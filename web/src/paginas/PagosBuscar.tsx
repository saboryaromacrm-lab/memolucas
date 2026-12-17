import { useEffect, useState } from "react";
import { Check, Download, FileText, Paperclip, Search, Undo2, Wallet } from "lucide-react";
import { Cargando, MenuAcciones, Vacio, useAccion } from "../componentes/ui";
import { post } from "../lib/api";
import { plata } from "../lib/numeros";
import { diaMes, mesCorto, nombreMes, porcentaje, soloMes } from "../lib/pagos";
import type { BusquedaPagos, ConceptoBuscado, ConfigPagos, ItemPago } from "../lib/tipos";
import { useDatos } from "../lib/vivo";
import { DebajoDelMonto, ModalPago } from "./PagosMes";

type Filtros = { estado: "" | "pagado" | "porPagar"; lugar: string; anio: string };
const SIN_FILTROS: Filtros = { estado: "", lugar: "", anio: "" };

/** Lo que se escribe espera un momento antes de buscar (para no buscar letra por letra). */
function useDemorado(texto: string, ms = 300) {
  const [demorado, setDemorado] = useState(texto);
  useEffect(() => {
    const t = setTimeout(() => setDemorado(texto), ms);
    return () => clearTimeout(t);
  }, [texto, ms]);
  return demorado;
}

/**
 * Buscar en Pagos: todos los meses de lo que coincide (de cualquier pestaña), agrupado por concepto, del más nuevo al
 * más viejo. Tocar un mes lo muestra en Este mes, resaltado; el ⋮ marca, corrige o desmarca sin salir de acá.
 */
export function PagosBuscar({ texto, onVer }: { texto: string; onVer: (i: ItemPago) => void }) {
  const q = useDemorado(texto.trim());
  const [filtros, setFiltros] = useState(SIN_FILTROS);
  const parametros = new URLSearchParams({ q, ...Object.fromEntries(Object.entries(filtros).filter(([, v]) => v)) }).toString();
  const { datos, error } = useDatos<BusquedaPagos>(q.length >= 2 ? `/api/pagos/buscar?${parametros}` : null, ["pagos", "suscripciones", "tarjetas"]);
  const config = useDatos<ConfigPagos>("/api/pagos/config", ["pagos", "tarjetas"]).datos;
  const [pago, setPago] = useState<{ i: ItemPago; corregir: boolean } | null>(null);
  const accion = useAccion();

  const filtro = (campo: keyof Filtros, valor: string) => setFiltros((f) => ({ ...f, [campo]: valor }));
  const meses = datos?.conceptos.reduce((n, c) => n + c.meses.length, 0) ?? 0;
  const acciones = (i: ItemPago) => [
    (i.estado === "pendiente" || i.estado === "parcial") && { texto: "Pagado", icono: <Check />, onClick: () => setPago({ i, corregir: false }) },
    (i.estado === "pagado" || i.estado === "parcial") && { texto: "Editar pago (forma, fecha o monto)", icono: <Wallet />, onClick: () => setPago({ i, corregir: true }) },
    (i.estado === "pagado" || i.estado === "parcial") && { texto: "Desmarcar el pago", icono: <Undo2 />, onClick: () => void accion(() => post(`/api/pagos/${i.id}/desmarcar`), "Desmarcado") },
    !!i.comprobante && { texto: "Ver comprobante", icono: <FileText />, onClick: () => void window.open(`/api/pagos/${i.id}/comprobante`, "_blank") },
    { texto: "Ver en el mes", icono: <Search />, onClick: () => onVer(i) },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Elegir etiqueta="Estado" valor={filtros.estado} onCambio={(v) => filtro("estado", v)} opciones={[["", "Todos"], ["pagado", "Pagado"], ["porPagar", "Por pagar"]]} />
        <Elegir
          etiqueta="Lugar"
          valor={filtros.lugar}
          onCambio={(v) => filtro("lugar", v)}
          opciones={[["", "Todos los lugares"], ...(config?.lugares ?? []).map((l): [string, string] => [String(l.id), l.nombre]), ["general", "General"]]}
        />
        <Elegir etiqueta="Año" valor={filtros.anio} onCambio={(v) => filtro("anio", v)} opciones={[["", "Todos los años"], ...(datos?.anios ?? []).map((a): [string, string] => [a, a])]} />
        <a
          href={`/api/pagos/buscar/exportar?${parametros}`}
          className={`ml-auto inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 ${meses ? "" : "pointer-events-none opacity-50"}`}
        >
          <Download className="size-4" /> Exportar
        </a>
      </div>

      {error ? (
        <p className="text-sm text-red-600">{error}</p>
      ) : !datos || q.length < 2 ? (
        <Cargando texto="Buscando…" />
      ) : !datos.conceptos.length ? (
        <Vacio icono={<Search />} titulo={`No encontré nada con «${q}»`} texto={!Object.values(filtros).some(Boolean) ? "Probá con otra palabra, el lugar, la cuenta o el monto." : "Probá sacando algún filtro."} />
      ) : (
        <>
          <p className="text-xs text-slate-500">
            {datos.conceptos.length} {datos.conceptos.length === 1 ? "concepto" : "conceptos"} · {meses} {meses === 1 ? "mes" : "meses"}
            {datos.mas > 0 && ` · y ${datos.mas} más: escribí algo más preciso para verlos`}
          </p>
          {datos.conceptos.map((c) => (
            <Concepto key={c.clave} c={c} onVer={onVer} acciones={acciones} />
          ))}
        </>
      )}

      {pago && config && <ModalPago {...pago} formas={config.formas} onCerrar={() => setPago(null)} />}
    </div>
  );
}

function Elegir({ etiqueta, valor, onCambio, opciones }: { etiqueta: string; valor: string; onCambio: (v: string) => void; opciones: [string, string][] }) {
  return (
    <select aria-label={etiqueta} value={valor} onChange={(e) => onCambio(e.target.value)} className="min-h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-700">
      {opciones.map(([v, texto]) => (
        <option key={v} value={v}>
          {texto}
        </option>
      ))}
    </select>
  );
}

function Concepto({ c, onVer, acciones }: { c: ConceptoBuscado; onVer: (i: ItemPago) => void; acciones: (i: ItemPago) => Parameters<typeof MenuAcciones>[0]["acciones"] }) {
  const v = c.enElAnio?.variacion;
  return (
    <section className="@container overflow-hidden rounded-xl border border-slate-200 bg-white">
      <header className="flex items-start gap-3 px-4 pt-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-slate-900">
            {c.nombre} <span className="font-normal text-slate-500">· {c.lugar}</span>
          </h3>
          <div className="text-xs text-slate-500">{c.categoria}</div>
        </div>
        <Linea serie={c.serie} moneda={c.moneda} />
      </header>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 text-sm @xl:grid-cols-4">
        <Dato titulo="Total pagado" valor={plata(c.totalPagado, c.moneda)} />
        <Dato titulo="Promedio" valor={c.promedio === null ? "—" : plata(c.promedio, c.moneda)} />
        <Dato titulo="Último" valor={c.ultimo ? plata(c.ultimo.monto, c.moneda) : "—"} detalle={c.ultimo ? nombreMes(c.ultimo.periodo).toLowerCase() : undefined} />
        <Dato
          titulo="En el año"
          valor={v === null || v === undefined ? "—" : porcentaje(v)}
          color={v ? (v > 0 ? "text-red-600" : "text-emerald-600") : undefined}
          detalle={c.enElAnio ? `desde ${mesCorto(c.enElAnio.desde)} ${c.enElAnio.desde.slice(0, 4)}` : undefined}
        />
      </dl>
      <ul className="divide-y divide-slate-100 border-t border-slate-100">
        {c.meses.map((i) => (
          <Mes key={i.id} i={i} onVer={() => onVer(i)} acciones={acciones(i)} />
        ))}
      </ul>
    </section>
  );
}

function Dato({ titulo, valor, detalle, color = "text-slate-900" }: { titulo: string; valor: string; detalle?: string; color?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] uppercase tracking-wide text-slate-400">{titulo}</dt>
      <dd className={`truncate font-semibold tabular-nums ${color}`}>{valor}</dd>
      {detalle && <dd className="truncate text-[11px] text-slate-400">{detalle}</dd>}
    </div>
  );
}

const ESTADO: Record<ItemPago["estado"], [string, string]> = {
  pagado: ["Pagado", "bg-marca-suave text-marca-profundo"],
  parcial: ["En parte", "bg-amber-100 text-amber-800"],
  pendiente: ["Por pagar", "bg-slate-100 text-slate-600"],
  omitido: ["No va", "bg-slate-100 text-slate-400"],
};

/** Un mes: de qué mes es y cuándo se paga, el estado (con la fecha y la forma), el monto con su variación y el comprobante. */
function Mes({ i, onVer, acciones }: { i: ItemPago; onVer: () => void; acciones: Parameters<typeof MenuAcciones>[0]["acciones"] }) {
  const [estado, color] = i.vencido ? ["Vencido", "bg-red-100 text-red-700"] : ESTADO[i.estado];
  return (
    <li
      role="button"
      tabIndex={0}
      onClick={onVer}
      onKeyDown={(e) => e.key === "Enter" && onVer()}
      title="Ver en el mes"
      className="grid cursor-pointer grid-cols-[1fr_auto_auto] items-center gap-x-3 gap-y-1 px-4 py-2.5 hover:bg-slate-50 @xl:grid-cols-[11rem_1fr_9rem_auto]"
    >
      <div className="min-w-0">
        <div className="font-medium text-slate-800">{nombreMes(i.periodo)}</div>
        <div className="text-[11px] text-slate-400">
          {[i.periodo !== i.mesPago && `se paga en ${soloMes(i.mesPago)}`, i.vence ? `vence ${diaMes(i.vence)}` : "sin vto."].filter(Boolean).join(" · ")}
        </div>
      </div>
      <div className="col-span-3 row-start-2 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-slate-500 @xl:col-span-1 @xl:col-start-2 @xl:row-start-1">
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${color}`}>{estado}</span>
        {i.pagadoEn && <span>el {diaMes(i.pagadoEn)}</span>}
        {i.pagado > 0 && i.forma && <span className="text-slate-400">· {i.forma}</span>}
        {i.comprobante && (
          <a href={`/api/pagos/${i.id}/comprobante`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="text-slate-400 hover:text-marca-oscuro" aria-label="Ver comprobante">
            <Paperclip className="size-3.5" />
          </a>
        )}
      </div>
      <div className="text-right">
        <div className="font-semibold tabular-nums text-slate-900">{plata(i.resumen?.total ?? i.monto, i.moneda)}</div>
        <DebajoDelMonto i={i} />
      </div>
      {/* El menú no lleva al mes. */}
      <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <MenuAcciones etiqueta={`Acciones de ${i.nombre} de ${soloMes(i.periodo)}`} acciones={acciones} />
      </div>
    </li>
  );
}

/** Lo pagado mes a mes, en una línea chiquita (desde dos pagos). */
function Linea({ serie, moneda }: { serie: ConceptoBuscado["serie"]; moneda: ConceptoBuscado["moneda"] }) {
  if (serie.length < 2) return null;
  const [ancho, alto, borde] = [120, 36, 3];
  const montos = serie.map((s) => s.monto);
  const [min, max] = [Math.min(...montos), Math.max(...montos)];
  const puntos = serie.map((s, k) => [borde + (k * (ancho - 2 * borde)) / (serie.length - 1), max === min ? alto / 2 : alto - borde - ((s.monto - min) / (max - min)) * (alto - 2 * borde)]);
  const [ultimoX, ultimoY] = puntos.at(-1)!;
  const desc = `De ${plata(serie[0].monto, moneda)} en ${mesCorto(serie[0].periodo)} ${serie[0].periodo.slice(0, 4)} a ${plata(montos.at(-1)!, moneda)} en ${mesCorto(serie.at(-1)!.periodo)} ${serie.at(-1)!.periodo.slice(0, 4)}`;
  return (
    <svg viewBox={`0 0 ${ancho} ${alto}`} className="h-9 w-28 shrink-0 text-marca-oscuro" role="img" aria-label={desc}>
      <title>{desc}</title>
      <polyline points={puntos.map((p) => p.join(",")).join(" ")} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={ultimoX} cy={ultimoY} r="3" fill="currentColor" />
    </svg>
  );
}
