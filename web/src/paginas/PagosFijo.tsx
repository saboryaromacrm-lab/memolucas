import { useState } from "react";
import { Link } from "react-router";
import { FolderOpen } from "lucide-react";
import { ElegirForma } from "../componentes/FormasPago";
import { Boton, Interruptor, Modal, useAccion } from "../componentes/ui";
import { post, put } from "../lib/api";
import { aCampo, aNumero, plata } from "../lib/numeros";
import { diasDelMes, FRECUENCIAS_PAGO, nombreMes, periodoActual, soloMes, sumarMeses } from "../lib/pagos";
import type { AlcanceDe, AlcancePago, CategoriaPago, ConfigPagos, DocumentoVista, FijoPago, FijoPropuesto, FrecuenciaPago, LugarPago, Moneda, TipoLugar } from "../lib/tipos";
import { useDatos } from "../lib/vivo";

/** Elegido en «Un lugar»: un lugar nuevo (se crea al guardar). */
const NUEVO = "nuevo";
/** Elegido en «Categoría»: una nueva (se suma sola a la lista al guardar). */
const NUEVA = "__nueva";

/** Elegir la categoría de tu lista, o escribir una nueva (se suma sola a la lista al guardar). */
export function ElegirCategoria({ categorias, valor, onCambio }: { categorias: CategoriaPago[]; valor: string; onCambio: (categoria: string) => void }) {
  // Una que no está en la lista (la propuso la IA, por ejemplo) se muestra como nueva.
  const [nueva, setNueva] = useState(() => !!valor && !categorias.some((c) => c.nombre === valor));
  return (
    <>
      <select className="campo" value={nueva ? NUEVA : valor} onChange={(e) => (e.target.value === NUEVA ? (setNueva(true), onCambio("")) : (setNueva(false), onCambio(e.target.value)))} aria-label="Categoría">
        {categorias.map((c) => (
          <option key={c.id} value={c.nombre}>
            {c.nombre}
          </option>
        ))}
        <option value={NUEVA}>+ Nueva categoría…</option>
      </select>
      {nueva && <input className="campo mt-2" autoFocus placeholder="Nombre de la categoría nueva" value={valor} onChange={(e) => onCambio(e.target.value)} aria-label="Nombre de la categoría nueva" />}
    </>
  );
}

/** La observación (hasta 500 letras, en varias líneas). ayuda: a qué se aplica. */
export function CampoObservacion({ valor, onCambio, ayuda }: { valor: string; onCambio: (v: string) => void; ayuda: string }) {
  return (
    <label className="col-span-2 block">
      <span className="etiqueta">Observación (opcional)</span>
      <textarea className="campo min-h-16" maxLength={500} value={valor} onChange={(e) => onCambio(e.target.value)} />
      <span className="mt-1 block text-[11px] text-slate-400">{ayuda}</span>
    </label>
  );
}

/** «A qué corresponde» mientras se edita. lugarId: el id elegido, o NUEVO (un lugar nuevo, se crea al guardar). */
export type EstadoAlcance = {
  alcance: AlcancePago;
  lugarId: string;
  lugarNuevo: { nombre: string; tipo: TipoLugar };
  tipoGeneral: TipoLugar;
  /** Entre qué lugares se reparte: lugarId → porcentaje escrito (solo con porcentajes). */
  reparto: Record<number, string>;
  conPorcentajes: boolean;
};

/** Para empezar a editar: lo que tenía, o el alcance y el lugar de entrada. */
export function estadoAlcance(base: AlcanceDe | null, alcance: AlcancePago, lugarId: string, lugarNuevo: { nombre: string; tipo: TipoLugar } = { nombre: "", tipo: "negocio" }): EstadoAlcance {
  return {
    alcance: base?.alcance ?? alcance,
    lugarId,
    lugarNuevo,
    tipoGeneral: base?.tipo ?? "personal",
    reparto: Object.fromEntries((base?.reparto ?? []).map((r) => [r.lugarId, r.porcentaje === null ? "" : aCampo(r.porcentaje)])),
    conPorcentajes: !!base?.reparto?.length && base.reparto.every((r) => r.porcentaje !== null),
  };
}

/** Lo elegido, listo para guardar: si es válido, el alcance y el lugar nuevo a crear (si se eligió uno). */
export function armarAlcance(e: EstadoAlcance) {
  const elegidos = Object.keys(e.reparto).map(Number);
  const suma = elegidos.reduce((s, id) => s + (aNumero(e.reparto[id]) ?? 0), 0);
  const repartoValido = elegidos.length >= 2 && (!e.conPorcentajes || Math.abs(suma - 100) < 0.01);
  const conLugarNuevo = e.alcance === "lugar" && e.lugarId === NUEVO;
  const alcance: AlcanceDe = {
    alcance: e.alcance,
    lugarId: e.alcance === "lugar" && !conLugarNuevo && e.lugarId ? Number(e.lugarId) : null,
    tipo: e.alcance === "general" ? e.tipoGeneral : null,
    reparto: e.alcance === "repartido" ? elegidos.map((id) => ({ lugarId: id, porcentaje: e.conPorcentajes ? (aNumero(e.reparto[id]) ?? 0) : null })) : null,
  };
  return {
    valido: e.alcance === "lugar" ? !!e.lugarId && (!conLugarNuevo || !!e.lugarNuevo.nombre.trim()) : e.alcance === "repartido" ? repartoValido : true,
    elegidos,
    suma,
    repartoValido,
    alcance,
    lugarNuevo: conLugarNuevo ? { nombre: e.lugarNuevo.nombre.trim(), tipo: e.lugarNuevo.tipo } : undefined,
  };
}

/** Un lugar, repartido entre lugares o general (de negocio o personal). conLugarNuevo: deja crear un lugar al guardar. */
export function ElegirAlcance({ e, onCambio, config, conLugarNuevo, monto, moneda }: { e: EstadoAlcance; onCambio: (e: EstadoAlcance) => void; config: Pick<ConfigPagos, "lugares">; conLugarNuevo?: boolean; monto: number; moneda: Moneda }) {
  const { elegidos, suma, repartoValido } = armarAlcance(e);
  const cambiar = (c: Partial<EstadoAlcance>) => onCambio({ ...e, ...c });
  const alternar = (id: number) => cambiar({ reparto: id in e.reparto ? Object.fromEntries(Object.entries(e.reparto).filter(([k]) => Number(k) !== id)) : { ...e.reparto, [id]: "" } });
  return (
    <>
      <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
        {(
          [
            ["lugar", "Un lugar"],
            ["repartido", "Repartido"],
            ["general", "General"],
          ] as const
        ).map(([a, texto]) => (
          <button
            key={a}
            type="button"
            // Un lugar sin elegir toma el primero.
            onClick={() => cambiar({ alcance: a, ...(a === "lugar" && !e.lugarId ? { lugarId: String(config.lugares[0]?.id ?? "") } : {}) })}
            className={`min-h-9 rounded-md text-sm font-medium ${e.alcance === a ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
          >
            {texto}
          </button>
        ))}
      </div>
      {e.alcance === "lugar" && (
        <>
          <select className="campo mt-2" value={e.lugarId} onChange={(x) => cambiar({ lugarId: x.target.value })} aria-label="Lugar">
            {config.lugares.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nombre}
              </option>
            ))}
            {conLugarNuevo && <option value={NUEVO}>+ Lugar nuevo…</option>}
          </select>
          {e.lugarId === NUEVO && (
            <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
              <input className="campo" placeholder="Nombre del lugar nuevo" value={e.lugarNuevo.nombre} onChange={(x) => cambiar({ lugarNuevo: { ...e.lugarNuevo, nombre: x.target.value } })} aria-label="Nombre del lugar nuevo" />
              <select className="campo w-auto" value={e.lugarNuevo.tipo} onChange={(x) => cambiar({ lugarNuevo: { ...e.lugarNuevo, tipo: x.target.value as TipoLugar } })} aria-label="Tipo del lugar nuevo">
                <option value="negocio">Negocio</option>
                <option value="personal">Personal</option>
              </select>
            </div>
          )}
        </>
      )}
      {e.alcance === "general" && (
        <div className="mt-2">
          <p className="mb-1.5 text-xs text-slate-500">Sin lugar físico (la tarjeta, la cuota del auto, el celular…). Igual cuenta como negocio o personal.</p>
          <select className="campo" value={e.tipoGeneral} onChange={(x) => cambiar({ tipoGeneral: x.target.value as TipoLugar })} aria-label="De negocio o personal">
            <option value="personal">Personal</option>
            <option value="negocio">Del negocio</option>
          </select>
        </div>
      )}
      {e.alcance === "repartido" && (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-slate-500">Se paga una vez, y cada lugar suma su parte en el resumen (el contador, el abogado…).</p>
          <div className="flex flex-wrap gap-2">
            <Boton chico type="button" onClick={() => cambiar({ reparto: Object.fromEntries(config.lugares.filter((l) => l.tipo === "negocio").map((l) => [l.id, e.reparto[l.id] ?? ""])) })}>
              Todos los negocios
            </Boton>
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input type="checkbox" className="size-4 accent-marca-oscuro" checked={e.conPorcentajes} onChange={(x) => cambiar({ conPorcentajes: x.target.checked })} />
              Con porcentajes (si no, partes iguales)
            </label>
          </div>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {config.lugares.map((l) => (
              <li key={l.id} className="flex items-center gap-2 px-3 py-1.5">
                <label className="flex flex-1 items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" className="size-4 accent-marca-oscuro" checked={l.id in e.reparto} onChange={() => alternar(l.id)} />
                  {l.nombre}
                </label>
                {e.conPorcentajes && l.id in e.reparto && (
                  <span className="flex items-center gap-1 text-sm text-slate-500">
                    <input className="campo w-20 py-1 text-right" inputMode="decimal" value={e.reparto[l.id]} onChange={(x) => cambiar({ reparto: { ...e.reparto, [l.id]: x.target.value } })} aria-label={`Porcentaje de ${l.nombre}`} />%
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className={`text-xs ${repartoValido ? "text-slate-500" : "text-red-600"}`}>
            {elegidos.length < 2
              ? "Elegí al menos 2 lugares."
              : e.conPorcentajes
                ? `Suma ${Math.round(suma * 100) / 100} %${Math.abs(suma - 100) < 0.01 ? "" : " (tiene que dar 100 %)"}`
                : `${elegidos.length} lugares en partes iguales${monto ? `: ${plata(monto / elegidos.length, moneda)} cada uno` : ""}.`}
          </p>
        </div>
      )}
    </>
  );
}

/**
 * El formulario de un pago fijo, con todos sus datos. Sin onPropuesta guarda en el servidor (nuevo o editado); con
 * onPropuesta es para revisar lo que propuso la IA: devuelve el pago armado y no guarda nada (el mes lo elige la
 * revisión, por eso no muestra «Desde»).
 */
/** «Lo de octubre se paga en noviembre (vence el 10/11).», con el mes pasado como ejemplo. */
function ejemploDePago(desfase: number, dia: number | null) {
  const corresponde = sumarMeses(periodoActual(), -1);
  const pago = sumarMeses(corresponde, desfase);
  const vence = dia && dia >= 1 && dia <= 31 ? ` (vence el ${Math.min(dia, diasDelMes(pago))}/${Number(pago.slice(5))})` : "";
  return `Lo de ${soloMes(corresponde)} se paga en ${soloMes(pago)}${vence}.`;
}

export function ModalFijo({
  fijo,
  inicial,
  lugarInicial,
  desdeInicial,
  config,
  onCerrar,
  onPropuesta,
  onGuardado,
}: {
  fijo: FijoPago | null;
  /** Lo que propuso la IA (para revisarlo). */
  inicial?: FijoPropuesto;
  lugarInicial?: number;
  /** El primer mes al que corresponde, para uno nuevo (el que propuso el chat de Pagos). */
  desdeInicial?: string;
  config: ConfigPagos;
  onCerrar: () => void;
  onPropuesta?: (f: FijoPropuesto) => void;
  /** Ya se creó (uno nuevo): el chat de Pagos lo deja asentado. */
  onGuardado?: (f: FijoPropuesto & { id: number; desde: string }) => void;
}) {
  const base: FijoPropuesto | FijoPago | null = fijo ?? inicial ?? null;
  const [f, setF] = useState({
    nombre: base?.nombre ?? "",
    categoria: base?.categoria ?? config.categorias[0]?.nombre ?? "Otros",
    monto: aCampo(base?.monto ?? 0, true),
    variable: base?.variable ?? false,
    moneda: (base?.moneda ?? "ARS") as Moneda,
    dia: String(base?.dia ?? 10),
    /** De entrada sin vencimiento: muchos pagos no tienen fecha. */
    conVencimiento: base ? base.dia !== null : false,
    frecuencia: (base?.frecuencia ?? "mensual") as FrecuenciaPago,
    desde: fijo?.desde ?? desdeInicial ?? periodoActual(),
    desfase: String(base?.desfase ?? 0),
    cuenta: base?.cuenta ?? "",
    aviso: base?.avisoDias === null || base?.avisoDias === undefined ? "" : String(base.avisoDias),
    nota: base?.nota ?? "",
  });
  const [formaId, setFormaId] = useState<number | null>(base?.formaId ?? null);
  const [donde, setDonde] = useState(() => estadoAlcance(base, "lugar", inicial?.lugarNuevo ? NUEVO : String(base?.lugarId ?? lugarInicial ?? config.lugares[0]?.id ?? ""), inicial?.lugarNuevo));
  const accion = useAccion();
  const campo = (k: keyof typeof f) => ({ value: String(f[k]), onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const monto = aNumero(f.monto) ?? 0;
  const armadoDonde = armarAlcance(donde);
  const valido = f.nombre.trim() && f.categoria.trim() && (!f.conVencimiento || (Number(f.dia) >= 1 && Number(f.dia) <= 31)) && armadoDonde.valido;
  const guardar = async () => {
    const armado: FijoPropuesto = {
      ...armadoDonde.alcance,
      nombre: f.nombre,
      categoria: f.categoria,
      monto,
      variable: f.variable,
      moneda: f.moneda,
      dia: f.conVencimiento ? Number(f.dia) : null,
      frecuencia: f.frecuencia,
      desfase: Number(f.desfase),
      formaId,
      cuenta: f.cuenta,
      avisoDias: f.aviso === "" ? null : Number(f.aviso),
      nota: f.nota,
      ...(armadoDonde.lugarNuevo ? { lugarNuevo: armadoDonde.lugarNuevo } : {}),
      ...(inicial?.original ? { original: inicial.original } : {}),
    };
    if (onPropuesta) return (onPropuesta(armado), onCerrar());
    const ok = await accion(async () => {
      // El lugar nuevo se crea primero.
      const lugarId = armado.lugarNuevo ? (await post<LugarPago>("/api/pagos/lugares", armado.lugarNuevo)).id : armado.lugarId;
      const cuerpo = { ...armado, lugarId, desde: f.desde };
      if (fijo) return put(`/api/pagos/fijos/${fijo.id}`, cuerpo);
      const { id } = await post<{ id: number }>("/api/pagos/fijos", cuerpo);
      onGuardado?.({ ...cuerpo, id });
      return { id };
    }, fijo ? "Guardado" : "Pago agregado");
    if (ok) onCerrar();
  };
  return (
    <Modal
      abierto
      onCerrar={onCerrar}
      titulo={onPropuesta ? (inicial ? `Revisar ${inicial.nombre}` : "Agregar un pago") : fijo ? `Editar ${fijo.nombre}` : "Nuevo pago"}
      ancho="max-w-lg"
      pie={
        <>
          <Boton onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="primario" disabled={!valido} onClick={() => void guardar()}>
            Guardar
          </Boton>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="col-span-2 block">
          <span className="etiqueta">Qué pagás</span>
          <input className="campo" autoFocus placeholder="Alquiler, luz, ABL, sueldos…" {...campo("nombre")} />
        </label>
        <div className="col-span-2">
          <span className="etiqueta">A qué corresponde</span>
          <ElegirAlcance e={donde} onCambio={setDonde} config={config} conLugarNuevo monto={monto} moneda={f.moneda} />
        </div>
        <div className="col-span-2">
          <span className="etiqueta">Categoría</span>
          <ElegirCategoria categorias={config.categorias} valor={f.categoria} onCambio={(categoria) => setF({ ...f, categoria })} />
        </div>
        <div className="col-span-2">
          <span className="etiqueta">Monto</span>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1" role="radiogroup" aria-label="Fijo o variable">
            {(
              [
                [false, "Fijo"],
                [true, "Variable"],
              ] as const
            ).map(([variable, texto]) => (
              <button
                key={texto}
                type="button"
                role="radio"
                aria-checked={f.variable === variable}
                onClick={() => setF({ ...f, variable })}
                className={`min-h-9 rounded-md text-sm font-medium ${f.variable === variable ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
              >
                {texto}
              </button>
            ))}
          </div>
          <span className="mt-1 block text-[11px] text-slate-500">
            {f.variable ? "Cambia mes a mes (luz, gas, agua): poné un monto aproximado; después sugiere el promedio de lo que pagaste." : "Siempre el mismo monto (alquiler, cuota, abono)."}
          </span>
        </div>
        <label className="block">
          <span className="etiqueta">{f.variable ? "Monto aproximado" : "Monto"}</span>
          <input className="campo" inputMode="decimal" placeholder="0,00" {...campo("monto")} />
        </label>
        <label className="block">
          <span className="etiqueta">Moneda</span>
          <select className="campo" {...campo("moneda")}>
            <option value="ARS">Pesos ($)</option>
            <option value="USD">Dólares (US$)</option>
          </select>
        </label>
        <div className="col-span-2">
          <Interruptor
            activo={f.conVencimiento}
            onChange={(v) => setF({ ...f, conVencimiento: v })}
            etiqueta="Tiene vencimiento"
            ayuda={f.conVencimiento ? "Te aviso antes y, si pasa la fecha sin pagarlo, queda como vencido." : "Sin fecha: aparece en el mes para pagar, sin avisos de vencimiento."}
          />
        </div>
        {f.conVencimiento && (
          <label className="block">
            <span className="etiqueta">Vence el día</span>
            <input className="campo" type="number" min={1} max={31} {...campo("dia")} />
          </label>
        )}
        <label className={f.conVencimiento ? "block" : "col-span-2 block"}>
          <span className="etiqueta">Cada cuánto</span>
          <select className="campo" {...campo("frecuencia")}>
            {Object.entries(FRECUENCIAS_PAGO).map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        {!onPropuesta && (
          <label className="block">
            <span className="etiqueta">Primer mes al que corresponde</span>
            <input className="campo" type="month" {...campo("desde")} />
            <span className="mt-0.5 block text-[11px] text-slate-400">{nombreMes(f.desde || periodoActual())}</span>
          </label>
        )}
        <label className="col-span-2 block">
          <span className="etiqueta">¿Cuándo se paga?</span>
          <select className="campo" {...campo("desfase")}>
            <option value="0">El mismo mes al que corresponde</option>
            <option value="1">El mes siguiente (mes vencido)</option>
          </select>
          <span className="mt-0.5 block text-[11px] text-slate-400">{ejemploDePago(Number(f.desfase), f.conVencimiento ? Number(f.dia) : null)}</span>
        </label>
        <label className={onPropuesta ? "col-span-2 block" : "block"}>
          <span className="etiqueta">N.º de cliente o cuenta</span>
          <input className="campo" placeholder="Opcional" {...campo("cuenta")} />
        </label>
        <label className={f.conVencimiento ? "block" : "hidden"}>
          <span className="etiqueta">Aviso por WhatsApp</span>
          <select className="campo" {...campo("aviso")}>
            <option value="">Como en Configuración ({config.diasAviso} días antes)</option>
            <option value="0">Solo el día que vence</option>
            {[1, 2, 3, 5, 7, 10].map((d) => (
              <option key={d} value={d}>
                {d} {d === 1 ? "día" : "días"} antes
              </option>
            ))}
            <option value="-1">No avisar</option>
          </select>
        </label>
        <div className="col-span-2">
          <span className="etiqueta">Con qué lo pagás</span>
          <ElegirForma formas={config.formas} valor={formaId} onCambio={setFormaId} ninguna="Sin forma fija" />
          <span className="mt-1 block text-[11px] text-slate-400">Aparece marcada al tocar «Pagado». Sin forma fija, aparece la última que usaste.</span>
        </div>
        <CampoObservacion valor={f.nota} onCambio={(nota) => setF({ ...f, nota })} ayuda="Vale para todos los meses (el número de plan, de cliente…): se ve en cada pago." />
        {fijo && !onPropuesta && <DocumentosVinculados fijoId={fijo.id} />}
      </div>
    </Modal>
  );
}

/** Los documentos vinculados a este pago (el contrato, la póliza…), con el enlace para verlos. */
function DocumentosVinculados({ fijoId }: { fijoId: number }) {
  const { datos } = useDatos<DocumentoVista[]>(`/api/documentos?fijo=${fijoId}`, ["documentos"]);
  if (!datos?.length) return null;
  return (
    <Link to={`/documentos?fijo=${fijoId}`} className="col-span-2 flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700 hover:bg-slate-100">
      <FolderOpen className="size-4 text-marca-oscuro" />
      {datos.length === 1 ? `Documento: ${datos[0].nombre}` : `${datos.length} documentos vinculados`}
      <span className="ml-auto text-xs font-medium text-marca-oscuro">Ver</span>
    </Link>
  );
}
