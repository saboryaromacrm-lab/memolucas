import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { AlertTriangle, Ban, Check, FileText, MapPin, Paperclip, Pencil, Plus, RotateCcw, Sparkles, Trash2, Undo2, Wallet } from "lucide-react";
import { ElegirForma } from "../componentes/FormasPago";
import { SelectorMes, SelectorPor } from "../componentes/SelectorMes";
import { Boton, Cargando, Deslizable, MenuAcciones, Modal, Vacio, useAccion } from "../componentes/ui";
import { api, del, post, put } from "../lib/api";
import { ahora } from "../lib/fechas";
import { aCampo, aNumero, plata } from "../lib/numeros";
import { diaMes, nombreMes, plataTotales, soloMes, variacionDe } from "../lib/pagos";
import { useSuscripciones } from "../lib/suscripciones";
import type { ConfigPagos, FormaPago, ItemPago, MesPagos, PartePago, PorMes, SueltoChat } from "../lib/tipos";
import { CampoObservacion, ElegirCategoria } from "./PagosFijo";
import { ModalDondeVa } from "./Suscripciones";
import { useDatos } from "../lib/vivo";

type Filtro = { tipo: "todos" } | { tipo: "negocio" | "personal" } | { tipo: "lugar"; lugar: string };

const GRUPOS: { titulo: string; de: (i: ItemPago) => boolean; color?: string }[] = [
  { titulo: "Vencido", de: (i) => i.vencido, color: "text-red-600" },
  { titulo: "Por pagar", de: (i) => !i.vencido && (i.estado === "pendiente" || i.estado === "parcial") },
  { titulo: "Pagado", de: (i) => i.estado === "pagado" },
  { titulo: "No se paga este mes", de: (i) => i.estado === "omitido" },
];
const ETIQUETA_ORIGEN: Partial<Record<ItemPago["origen"], string>> = { suscripcion: "De Suscripciones", tarjeta: "De Tarjetas" };

/** Un pago para traer a la vista (desde el chat): se resalta su fila. n: cambia en cada pedido (aunque sea el mismo). */
export type Foco = { id: number; n: number };

/**
 * El mes (lo que corresponde al mes o lo que se paga en el mes): el mes y «+ Pago» arriba, los totales, las alertas y
 * la lista con sus filtros. foco: el pago a resaltar (sin filtros, para que se vea).
 */
export function PagosMes({ periodo, onPeriodo, por, onPor, foco, onConfigurar }: { periodo: string; onPeriodo: (p: string) => void; por: PorMes; onPor: (p: PorMes) => void; foco: Foco | null; onConfigurar: () => void }) {
  const { datos } = useDatos<MesPagos>(`/api/pagos/mes?periodo=${periodo}&por=${por}`, ["pagos", "suscripciones", "tarjetas"]);
  const config = useDatos<ConfigPagos>("/api/pagos/config", ["pagos", "tarjetas"]).datos;
  const [filtro, setFiltro] = useState<Filtro>({ tipo: "todos" });
  /** Con qué se pagó (solo lo pagado). */
  const [conForma, setConForma] = useState<number | null>(null);
  const [categoria, setCategoria] = useState<string | null>(null);
  /** Marcar pagado o corregir un pago ya hecho. */
  const [pago, setPago] = useState<{ i: ItemPago; corregir: boolean } | null>(null);
  const [editando, setEditando] = useState<ItemPago | null>(null);
  /** La suscripción a la que se le cambia dónde va. */
  const [dondeVa, setDondeVa] = useState<number | null>(null);
  const [analizando, setAnalizando] = useState(false);
  const [nuevo, setNuevo] = useState(false);
  const comprobante = useRef<HTMLInputElement>(null);
  const [resaltado, setResaltado] = useState<number | null>(null);
  // El pago que pidió el chat: sin filtros, se lleva a la vista y se resalta unos segundos.
  const fila = foco && datos?.items.some((i) => i.id === foco.id) ? foco : null;
  useEffect(() => {
    if (!fila) return;
    setFiltro({ tipo: "todos" });
    setCategoria(null);
    setConForma(null);
    setResaltado(fila.id);
    requestAnimationFrame(() => document.getElementById(`pago-${fila.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
    const t = setTimeout(() => setResaltado(null), 4000);
    return () => clearTimeout(t);
  }, [fila?.id, fila?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const [paraComprobante, setParaComprobante] = useState<ItemPago | null>(null);
  const accion = useAccion();

  if (!datos) return <Cargando />;
  const ordenCategoria = (nombre: string) => {
    const k = config?.categorias.findIndex((c) => c.nombre === nombre) ?? -1;
    return k < 0 ? 999 : k;
  };
  // Un repartido aparece en cada uno de sus lugares (con su parte) y en Negocio o Personal según sus partes.
  const pasa = (i: ItemPago) =>
    (filtro.tipo === "todos" || i.partes.some((p) => (filtro.tipo === "lugar" ? p.lugar === filtro.lugar : p.tipo === filtro.tipo))) &&
    (conForma === null || (i.pagado > 0 && i.formaId === conForma)) &&
    (categoria === null || i.categoria === categoria);
  const items = datos.items.filter(pasa);
  const lugares = [...new Set(datos.items.flatMap((i) => i.partes.map((p) => p.lugar)))];
  // Las formas con que ya se pagó algo este mes (para el filtro).
  // Las categorías de los pagos del mes, en tu orden.
  const categorias = [...new Set(datos.items.map((i) => i.categoria))].sort((a, b) => ordenCategoria(a) - ordenCategoria(b) || a.localeCompare(b));
  const formasUsadas = [...new Map(datos.items.filter((i) => i.pagado > 0 && i.formaId && i.forma).map((i) => [i.formaId!, i.forma!])).entries()];
  const parteDe = (i: ItemPago) => (filtro.tipo === "lugar" && i.partes.length > 1 ? i.partes.find((p) => p.lugar === filtro.lugar) : undefined);
  const analizar = async () => {
    setAnalizando(true);
    await accion(() => post("/api/pagos/ia/analizar", { periodo }), "Listo el análisis");
    setAnalizando(false);
  };
  const subirComprobante = async (archivo: File | undefined) => {
    const i = paraComprobante;
    if (!archivo || !i) return;
    await accion(() => api(`/api/pagos/${i.id}/comprobante`, { metodo: "PUT", archivo }), "Comprobante guardado");
  };
  const t = datos.totales;
  const avance = t.total.ARS ? Math.min(100, (t.pagado.ARS / t.total.ARS) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SelectorMes periodo={periodo} onPeriodo={onPeriodo} />
        <SelectorPor por={por} onPor={onPor} />
        {datos.items.length > 0 && (
          <Boton chico icono={<Sparkles className="size-3.5" />} cargando={analizando} onClick={() => void analizar()} title="Usa la IA: cuesta unos centavos de dólar">
            {datos.analisis ? "Actualizar análisis" : "Pedir análisis"}
          </Boton>
        )}
        <Boton variante="primario" className="ml-auto" icono={<Plus className="size-4" />} onClick={() => setNuevo(true)}>
          Pago
        </Boton>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Cifra titulo="Total del mes" valor={plataTotales(t.total)} detalle={`${t.cantidad} ${t.cantidad === 1 ? "pago" : "pagos"}`} />
        <Cifra titulo="Pagado" valor={plataTotales(t.pagado)} color="text-marca-oscuro">
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200">
            <div className="h-full rounded-full bg-marca-oscuro" style={{ width: `${avance}%` }} />
          </div>
        </Cifra>
        <Cifra titulo="Falta pagar" valor={plataTotales(t.falta)} detalle={t.pendientes ? `${t.pendientes} ${t.pendientes === 1 ? "pago" : "pagos"}` : "Nada 🙌"} />
        <Cifra titulo="Vencidos" valor={String(t.vencidos)} color={t.vencidos ? "text-red-600" : undefined} detalle={t.vencidos ? "Mirá arriba de la lista" : "Ninguno"} />
      </div>

      {(datos.alertas.length > 0 || datos.analisis) && (
        <section className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-2.5 text-sm text-slate-700">
          {datos.alertas.length > 0 && (
            <ul className="space-y-1">
              {datos.alertas.map((a) => (
                <li key={a} className="flex gap-1.5">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" /> {a}
                </li>
              ))}
            </ul>
          )}
          {datos.analisis && (
            <p className={`whitespace-pre-line leading-relaxed ${datos.alertas.length ? "mt-2 border-t border-amber-200 pt-2" : ""}`}>
              <Sparkles className="mr-1 inline size-4 text-marca-oscuro" />
              {datos.analisis.texto}
            </p>
          )}
        </section>
      )}

      {datos.items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Deslizable className="min-w-0 flex-1 gap-1.5">
            {[
              { f: { tipo: "todos" } as Filtro, texto: "Todos" },
              { f: { tipo: "negocio" } as Filtro, texto: "Negocio" },
              { f: { tipo: "personal" } as Filtro, texto: "Personal" },
              ...lugares.map((l) => ({ f: { tipo: "lugar", lugar: l } as Filtro, texto: l })),
            ].map(({ f, texto }) => {
              const activo = JSON.stringify(f) === JSON.stringify(filtro);
              return (
                <button
                  key={texto + f.tipo}
                  onClick={() => setFiltro(f)}
                  className={`h-9 shrink-0 rounded-full border px-3.5 text-sm ${activo ? "border-marca-oscuro bg-marca-oscuro text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`}
                >
                  {texto}
                </button>
              );
            })}
          </Deslizable>
          {categorias.length > 1 && (
            <select className="campo h-9 w-auto py-0 text-sm" value={categoria ?? ""} onChange={(e) => setCategoria(e.target.value || null)} aria-label="Categoría">
              <option value="">Categoría: todas</option>
              {categorias.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
          {formasUsadas.length > 0 && (
            <select className="campo h-9 w-auto py-0 text-sm" value={conForma ?? ""} onChange={(e) => setConForma(e.target.value ? Number(e.target.value) : null)} aria-label="Pagado con">
              <option value="">Pagado con: todas</option>
              {formasUsadas.map(([id, nombre]) => (
                <option key={id} value={id}>
                  Pagado con {nombre}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {!datos.items.length ? (
        <div className="tarjeta">
          <Vacio
            icono={<Wallet className="size-10" />}
            titulo="Todavía no hay pagos este mes"
            texto="Cargá en Configuración lo que pagás siempre (alquiler, luz, impuestos, sueldos…) y la lista se arma sola cada mes."
            accion={
              <Boton variante="primario" onClick={onConfigurar}>
                Ir a Configuración
              </Boton>
            }
          />
        </div>
      ) : (
        <div className="tarjeta overflow-hidden">
          {GRUPOS.map((g) => {
            const delGrupo = items.filter(g.de);
            if (!delGrupo.length) return null;
            return (
              <div key={g.titulo}>
                <h3 className={`px-4 pb-1.5 pt-3 text-xs font-semibold uppercase tracking-wide ${g.color ?? "text-slate-500"}`}>{g.titulo}</h3>
                <ul className="@container divide-y divide-slate-100 border-t border-slate-100">
                  {delGrupo.map((i) => (
                    <Fila
                      key={i.id}
                      i={i}
                      por={datos.por}
                      resaltado={resaltado === i.id}
                      parte={parteDe(i)}
                      onPagar={() => setPago({ i, corregir: false })}
                      acciones={[
                        (i.estado === "pagado" || i.estado === "parcial") && { texto: "Editar pago (forma, fecha o monto)", icono: <Wallet />, onClick: () => setPago({ i, corregir: true }) },
                        { texto: "Monto, vencimiento u observación del mes", icono: <Pencil />, onClick: () => setEditando(i) },
                        !!i.suscripcionId && { texto: "Dónde va (lugar y categoría)", icono: <MapPin />, onClick: () => setDondeVa(i.suscripcionId) },
                        { texto: i.comprobante ? "Cambiar el comprobante" : "Adjuntar comprobante", icono: <Paperclip />, onClick: () => (setParaComprobante(i), comprobante.current?.click()) },
                        !!i.comprobante && { texto: "Ver comprobante", icono: <FileText />, onClick: () => void window.open(`/api/pagos/${i.id}/comprobante`, "_blank") },
                        !!i.comprobante && { texto: "Quitar comprobante", icono: <Trash2 />, onClick: () => void accion(() => del(`/api/pagos/${i.id}/comprobante`), "Comprobante quitado") },
                        (i.estado === "pagado" || i.estado === "parcial") && { texto: "Desmarcar el pago", icono: <Undo2 />, onClick: () => void accion(() => post(`/api/pagos/${i.id}/desmarcar`), "Desmarcado") },
                        i.estado === "omitido"
                          ? { texto: "Volver a la lista del mes", icono: <RotateCcw />, onClick: () => void accion(() => post(`/api/pagos/${i.id}/omitir`, { omitido: false })) }
                          : i.estado !== "pagado" && { texto: "No se paga este mes", icono: <Ban />, onClick: () => void accion(() => post(`/api/pagos/${i.id}/omitir`, { omitido: true })) },
                        i.origen === "suelto" && { texto: "Borrar", icono: <Trash2 />, peligro: true, onClick: () => confirm(`¿Borrar ${i.nombre}?`) && void accion(() => del(`/api/pagos/${i.id}`), "Pago borrado") },
                      ]}
                    />
                  ))}
                </ul>
              </div>
            );
          })}
          {!items.length && <p className="px-4 py-6 text-center text-sm text-slate-500">No hay pagos con ese filtro.</p>}
        </div>
      )}

      <input ref={comprobante} type="file" accept="image/*,application/pdf" hidden onChange={(e) => (void subirComprobante(e.target.files?.[0]), (e.target.value = ""))} />
      {pago && config && <ModalPago {...pago} formas={config.formas} onCerrar={() => setPago(null)} />}
      {editando && <ModalDelMes i={editando} onCerrar={() => setEditando(null)} />}
      {dondeVa !== null && <DondeVaDe id={dondeVa} onCerrar={() => setDondeVa(null)} />}
      {nuevo && config && <ModalSuelto config={config} periodo={periodo} onCerrar={() => setNuevo(false)} />}
    </div>
  );
}

function Cifra({ titulo, valor, detalle, color, children }: { titulo: string; valor: string; detalle?: string; color?: string; children?: ReactNode }) {
  return (
    <div className="tarjeta p-4">
      <div className="text-xs font-medium text-slate-500">{titulo}</div>
      <div className={`mt-1 text-lg font-semibold tracking-tight sm:text-xl ${color ?? "text-slate-900"}`}>{valor}</div>
      {detalle && <div className="text-xs text-slate-400">{detalle}</div>}
      {children}
    </div>
  );
}

/** Lo que falta pagarle: del resumen de una tarjeta, el total (aunque el mes no cuente lo que ya está en Suscripciones). */
export const faltaDe = (i: ItemPago) => (i.resumen ? Math.max(0, i.resumen.total - i.resumen.pagado) : i.falta);

/** Debajo del monto: de cuánto es la parte, lo que falta, lo que se le pagó al resumen, o cuánto varió contra la última vez. */
export function DebajoDelMonto({ i, parte }: { i: ItemPago; parte?: PartePago }) {
  const v = i.estado === "pagado" && !parte ? variacionDe(i, i.resumen?.total ?? i.monto) : null;
  const texto = parte
    ? `de ${plata(i.monto, i.moneda)}`
    : i.estado === "parcial"
      ? `falta ${plata(faltaDe(i), i.moneda)}`
      : i.estado === "pagado" && i.resumen && i.resumen.pagado + 0.5 < i.resumen.total
        ? `pagaste ${plata(i.resumen.pagado, i.moneda)}`
        : (v?.corto ?? (i.boleta !== null ? "de la boleta" : ""));
  const color = texto === v?.corto && v.dif ? (v.dif > 0 ? "text-red-600" : "text-emerald-600") : "text-slate-400";
  return (
    <div className={`text-[11px] ${color}`} title={texto === v?.corto ? v.texto : undefined}>
      {texto}
    </div>
  );
}

/** La suscripción de un pago, para cambiar dónde va. */
function DondeVaDe({ id, onCerrar }: { id: number; onCerrar: () => void }) {
  const s = useSuscripciones().datos?.suscripciones.find((x) => x.id === id);
  return s ? <ModalDondeVa s={s} onCerrar={onCerrar} /> : null;
}

/** parte: con el filtro de un lugar, lo que le toca a ese lugar de un pago repartido. */
/** por: si el mes muestra lo que corresponde (lo de mes vencido dice cuándo se paga) o lo que se paga (de qué mes es). */
function Fila({ i, por, resaltado, parte, onPagar, acciones }: { i: ItemPago; por: PorMes; resaltado: boolean; parte?: PartePago; onPagar: () => void; acciones: Parameters<typeof MenuAcciones>[0]["acciones"] }) {
  const etiqueta = i.boleta !== null ? "Boleta" : ETIQUETA_ORIGEN[i.origen];
  const pendiente = i.estado === "pendiente" || i.estado === "parcial";
  return (
    // Según el ancho de la lista (no de la pantalla: con el chat al costado es angosta). Angosta: nombre y monto arriba;
    // fecha, lugar y el botón abajo. Mediana: la fecha a la izquierda, arriba nombre y monto, abajo lugar y botón.
    // Ancha: todo en una fila.
    <li
      id={`pago-${i.id}`}
      className={`grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 transition-colors @lg:grid-cols-[3.5rem_1fr_auto] @4xl:grid-cols-[3.5rem_1fr_9rem_9rem_11.5rem] ${resaltado ? "bg-amber-100 ring-2 ring-inset ring-amber-400" : i.vencido ? "bg-red-50/60" : ""}`}
    >
      <div className={`hidden text-sm font-semibold @lg:col-start-1 @lg:row-start-1 @lg:block ${i.vencido ? "text-red-600" : i.vence ? "text-slate-700" : "text-slate-400"}`}>{i.vence ? diaMes(i.vence) : "Sin vto."}</div>
      <div className="min-w-0 @lg:col-start-2 @lg:row-start-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-slate-900">{i.nombre}</span>
          {etiqueta && <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${i.boleta !== null ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800"}`}>{etiqueta}</span>}
          {i.periodo !== i.mesPago && (
            <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-violet-800" title={`Corresponde a ${nombreMes(i.periodo).toLowerCase()}: se paga en ${nombreMes(i.mesPago).toLowerCase()}`}>
              {por === "corresponde" ? `Se paga en ${soloMes(i.mesPago)}` : `De ${soloMes(i.periodo)}`}
            </span>
          )}
          {i.comprobante && <Paperclip className="size-3.5 text-slate-400" aria-label="Con comprobante" />}
        </div>
        <div className="truncate text-xs text-slate-500">{[i.categoria, i.cuenta].filter(Boolean).join(" · ")}</div>
        {(i.notaConcepto || i.nota) && <div className="whitespace-pre-line break-words text-xs text-slate-500">{[i.notaConcepto, i.nota].filter(Boolean).join(" · ")}</div>}
        {i.extraido && (
          <Link to={`/tarjetas#tarjeta-${i.extraido.tarjetaId}`} className="block text-[11px] leading-snug text-slate-400 hover:text-marca-oscuro hover:underline">
            Extraído de Tarjetas · {i.extraido.tarjeta} · resumen del {diaMes(i.extraido.cierre)}
          </Link>
        )}
        {!!i.resumen?.enSuscripciones && (
          <div className="text-[11px] leading-snug text-slate-400">
            <span title={`El total del mes cuenta ${plata(i.monto)}: lo demás ya está en sus suscripciones.`}>{plata(i.resumen.enSuscripciones)} ya está en Suscripciones</span>
          </div>
        )}
      </div>
      <div className="text-right @lg:col-start-3 @lg:row-start-1 @4xl:col-start-4">
        {/* El resumen de una tarjeta muestra lo que hay que pagarle (el total). */}
        <div className="font-semibold tabular-nums text-slate-900">{plata(parte?.monto ?? i.resumen?.total ?? i.monto, i.moneda)}</div>
        <DebajoDelMonto i={i} parte={parte} />
      </div>
      <div className="flex min-w-0 items-center gap-2 text-xs text-slate-500 @lg:col-start-2 @lg:row-start-2 @4xl:col-start-3 @4xl:row-start-1">
        <span className={`@lg:hidden ${i.vencido ? "font-medium text-red-600" : ""}`}>{i.vence ? diaMes(i.vence) : "Sin vto."} ·</span>
        <span
          title={i.partes.length > 1 ? i.partes.map((p) => `${p.lugar}: ${plata(p.monto, i.moneda)}`).join(" · ") : undefined}
          className={`truncate rounded-md px-2 py-0.5 ${i.alcance === "repartido" ? "bg-amber-50 text-amber-800" : i.tipo === "negocio" ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-600"}`}
        >
          {i.alcance === "general" ? `General · ${i.tipo}` : i.lugar}
        </span>
      </div>
      <div className="col-start-2 row-start-2 flex items-center justify-end gap-1 @lg:col-start-3 @4xl:col-start-5 @4xl:row-start-1">
        {pendiente ? (
          <Boton chico variante="primario" icono={<Check className="size-3.5" />} onClick={onPagar}>
            Pagado
          </Boton>
        ) : i.estado === "pagado" ? (
          <div className="text-right text-xs font-semibold text-marca-oscuro">
            ✓ Pagado{i.pagadoEn ? ` el ${diaMes(i.pagadoEn)}` : ""}
            {i.forma && <div className="font-normal text-slate-400">{i.forma}</div>}
          </div>
        ) : (
          <span className="text-xs text-slate-400">No va</span>
        )}
        <MenuAcciones etiqueta={`Acciones de ${i.nombre}`} acciones={acciones} />
      </div>
    </li>
  );
}

/**
 * Marcar pagado: con qué (la de siempre o la última, ya marcada), cuándo (hoy, se puede cambiar) y cuánto (lo que
 * falta). Lo que pagás es el pago completo: el monto del mes pasa a ser ese; con «Es un pago parcial» queda en parte.
 * corregir: un pago ya hecho, sin desmarcarlo (cambia la última parte).
 */
export function ModalPago({
  i,
  corregir,
  formas,
  onCerrar,
  onGuardado,
}: {
  i: ItemPago;
  corregir: boolean;
  formas: FormaPago[];
  onCerrar: () => void;
  /** Ya se guardó (el chat de Pagos lo deja asentado). */
  onGuardado?: (p: { monto: number; formaId: number; parte: boolean }) => void;
}) {
  const hoy = ahora().toISODate()!;
  const ayer = ahora().minus({ days: 1 }).toISODate()!;
  const ultima = i.pagos.at(-1);
  const [formaId, setFormaId] = useState(i.formaId && formas.some((f) => f.id === i.formaId && (corregir || !f.archivada)) ? i.formaId : null);
  const [fecha, setFecha] = useState(corregir ? (ultima?.fecha ?? hoy) : hoy);
  const falta = faltaDe(i);
  const [monto, setMonto] = useState(aCampo(corregir ? (ultima?.monto ?? i.pagado) : falta, true));
  const accion = useAccion();
  const n = aNumero(monto);
  const [parcial, setParcial] = useState(corregir && i.estado === "parcial");
  const listo = n !== null && n > 0 && formaId !== null && !!fecha;
  // Lo cargado (la boleta o lo estimado; del resumen de una tarjeta, su total) y lo pagado con este monto.
  const cargado = i.resumen?.total ?? i.boleta ?? i.esperado;
  const pagadoAl = n === null ? null : (i.resumen?.pagado ?? i.pagado) - (corregir ? (ultima?.monto ?? 0) : 0) + n;
  const queda = parcial && pagadoAl !== null && pagadoAl + 0.5 < cargado;
  // Completo: el monto del mes pasa a ser lo pagado (el resumen de una tarjeta no cambia: lo que falta pasa al próximo).
  const variacion = pagadoAl !== null && !queda ? variacionDe(i, i.resumen ? i.resumen.total : pagadoAl) : null;
  const guardar = async () => {
    if (!listo) return;
    const ok = corregir
      ? await accion(() => put(`/api/pagos/${i.id}/pago`, { monto: n, fecha, formaId, parcial }), "Pago corregido")
      : await accion(() => post(`/api/pagos/${i.id}/pagar`, { monto: n, fecha, formaId, parcial }), queda ? "Anotado: pagado en parte" : `${i.nombre} · ${i.lugar}: pagado`);
    if (!ok) return;
    onGuardado?.({ monto: n, formaId, parte: queda });
    onCerrar();
  };
  const atajo = (valor: string, texto: string) => (
    <button type="button" onClick={() => setFecha(valor)} className={`h-9 rounded-full border px-3 text-sm ${fecha === valor ? "border-marca-oscuro bg-marca-oscuro text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`}>
      {texto}
    </button>
  );
  return (
    <Modal
      abierto
      onCerrar={onCerrar}
      titulo={`${corregir ? "Editar el pago de" : "Pagar"} ${i.nombre} · ${i.lugar}`}
      ancho="max-w-md"
      pie={
        <>
          <Boton onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="primario" disabled={!listo} onClick={() => void guardar()}>
            {corregir ? "Guardar" : "Confirmar"}
          </Boton>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <span className="etiqueta">¿Con qué pagaste?</span>
          <ElegirForma formas={formas} valor={formaId} onCambio={setFormaId} />
        </div>
        <div>
          <span className="etiqueta">¿Cuándo?</span>
          <div className="flex flex-wrap items-center gap-2">
            {atajo(hoy, "Hoy")}
            {atajo(ayer, "Ayer")}
            <input className="campo w-auto flex-1" type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} aria-label="Fecha del pago" />
          </div>
        </div>
        <label className="block">
          <span className="etiqueta">¿Cuánto?</span>
          <input className="campo" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
          <span className="mt-1 block text-xs text-slate-500">
            {corregir && i.pagos.length > 1 && `Se pagó en ${i.pagos.length} partes: esto corrige la última. `}
            {pagadoAl === null
              ? ""
              : queda
                ? `Queda en parte: faltan ${plata(cargado - pagadoAl, i.moneda)}.`
                : i.resumen
                  ? pagadoAl + 0.5 < cargado
                    ? `Queda pagado: lo que falta del resumen (${plata(cargado - pagadoAl, i.moneda)}) pasa al próximo.`
                    : (variacion?.texto ?? "")
                  : `Es el pago completo: el monto del mes pasa a ${plata(pagadoAl, i.moneda)}.`}
          </span>
          {variacion && !i.resumen && (
            <span className={`mt-0.5 block text-xs font-medium ${variacion.dif > 0 ? "text-red-600" : variacion.dif < 0 ? "text-emerald-600" : "text-slate-500"}`}>{variacion.texto}</span>
          )}
        </label>
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-0.5 size-4 accent-marca-oscuro" checked={parcial} onChange={(e) => setParcial(e.target.checked)} />
          <span>
            Es un pago parcial
            <span className="block text-xs text-slate-500">Queda en parte y después sumás el resto.</span>
          </span>
        </label>
      </div>
    </Modal>
  );
}

export type CambiosDelMes = { monto?: number; vence?: string | null; nota?: string };
/** Lo de este mes. onGuardado: ya se guardó, con lo que cambió (el chat de Pagos lo deja asentado). */
export function ModalDelMes({ i, onCerrar, onGuardado }: { i: ItemPago; onCerrar: () => void; onGuardado?: (c: CambiosDelMes) => void }) {
  const total = i.resumen?.total ?? i.monto;
  const [monto, setMonto] = useState(aCampo(total, true));
  const [vence, setVence] = useState(i.vence ?? "");
  const [nota, setNota] = useState(i.nota);
  const accion = useAccion();
  const n = aNumero(monto);
  const guardar = async () => {
    const cambios: CambiosDelMes = { ...(n !== null && n !== total ? { monto: n } : {}), ...(vence !== (i.vence ?? "") ? { vence: vence || null } : {}), ...(nota !== i.nota ? { nota } : {}) };
    if (!(await accion(() => put(`/api/pagos/${i.id}`, cambios), "Guardado"))) return;
    onGuardado?.(cambios);
    onCerrar();
  };
  return (
    <Modal
      abierto
      onCerrar={onCerrar}
      titulo={`${i.nombre} · ${i.lugar}`}
      ancho="max-w-md"
      pie={
        <>
          <Boton onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="primario" onClick={() => void guardar()}>
            Guardar
          </Boton>
        </>
      }
    >
      <p className="mb-3 text-sm text-slate-500">Solo para este mes (por ejemplo, lo que vino en la boleta). Lo de todos los meses se cambia en Configuración.</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="etiqueta">Monto de este mes</span>
          <input className="campo" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
        </label>
        <label className="block">
          <span className="etiqueta">Vence (opcional)</span>
          <input className="campo" type="date" value={vence} onChange={(e) => setVence(e.target.value)} />
        </label>
        <CampoObservacion valor={nota} onCambio={setNota} ayuda="Solo de este pago (por ejemplo, «Cuota 67»). La de todos los meses va en el concepto." />
      </div>
    </Modal>
  );
}

/** Anotar un pago de una vez. inicial: lo que propuso el chat de Pagos (para revisarlo y guardar). */
export function ModalSuelto({
  config,
  periodo,
  inicial,
  onCerrar,
  onGuardado,
}: {
  config: ConfigPagos;
  periodo: string;
  inicial?: SueltoChat;
  onCerrar: () => void;
  /** Ya se guardó: el pago anotado (el chat de Pagos lo deja asentado). */
  onGuardado?: (i: ItemPago) => void;
}) {
  const hoy = ahora().toISODate()!;
  const [f, setF] = useState(() =>
    inicial
      ? { ...inicial, lugarId: inicial.lugarId ? String(inicial.lugarId) : `general-${inicial.tipo}`, monto: aCampo(inicial.monto, true) }
      : { nombre: "", lugarId: "general-personal", categoria: config.categorias.some((c) => c.nombre === "Otros") ? "Otros" : (config.categorias[0]?.nombre ?? "Otros"), monto: "", moneda: "ARS", fecha: hoy.startsWith(periodo) ? hoy : `${periodo}-01`, nota: "", pagado: true },
  );
  const [formaId, setFormaId] = useState<number | null>(inicial?.formaId ?? null);
  const accion = useAccion();
  const campo = (k: keyof typeof f) => ({ value: String(f[k]), onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const n = aNumero(f.monto);
  const guardar = async () => {
    if (n === null) return;
    // "general-personal" / "general-negocio": sin lugar físico.
    const general = f.lugarId.startsWith("general-");
    const ok = await accion(
      () => post<ItemPago>("/api/pagos", { ...f, monto: n, formaId, lugarId: general ? null : Number(f.lugarId), tipo: general ? f.lugarId.slice(8) : undefined }),
      "Pago anotado",
    );
    if (!ok) return;
    onGuardado?.(ok);
    onCerrar();
  };
  return (
    <Modal
      abierto
      onCerrar={onCerrar}
      titulo="Anotar un pago"
      ancho="max-w-lg"
      pie={
        <>
          <Boton onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="primario" disabled={!f.nombre.trim() || n === null || (f.pagado && formaId === null)} onClick={() => void guardar()}>
            Guardar
          </Boton>
        </>
      }
    >
      <p className="mb-3 text-sm text-slate-500">Para algo que no pagás siempre (un arreglo, una multa, una compra). Lo de todos los meses se carga en Configuración.</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="col-span-2 block">
          <span className="etiqueta">Qué pagaste</span>
          <input className="campo" autoFocus placeholder="Arreglo de la heladera" {...campo("nombre")} />
        </label>
        <label className="block">
          <span className="etiqueta">A qué corresponde</span>
          <select className="campo" {...campo("lugarId")}>
            {config.lugares.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nombre}
              </option>
            ))}
            <option value="general-personal">General · personal</option>
            <option value="general-negocio">General · negocio</option>
          </select>
        </label>
        <div className="block">
          <span className="etiqueta">Categoría</span>
          <ElegirCategoria categorias={config.categorias} valor={f.categoria} onCambio={(categoria) => setF({ ...f, categoria })} />
        </div>
        <label className="block">
          <span className="etiqueta">Monto</span>
          <input className="campo" inputMode="decimal" placeholder="0,00" {...campo("monto")} />
        </label>
        <label className="block">
          <span className="etiqueta">Moneda</span>
          <select className="campo" {...campo("moneda")}>
            <option value="ARS">Pesos ($)</option>
            <option value="USD">Dólares (US$)</option>
          </select>
        </label>
        <label className="block">
          <span className="etiqueta">Fecha</span>
          <input className="campo" type="date" {...campo("fecha")} />
        </label>
        <CampoObservacion valor={f.nota} onCambio={(nota) => setF({ ...f, nota })} ayuda="Lo que quieras dejar anotado de este pago." />
        <label className="col-span-2 flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="size-4 accent-marca-oscuro" checked={f.pagado} onChange={(e) => setF({ ...f, pagado: e.target.checked })} />
          Ya está pagado (si no, queda para pagar en esa fecha)
        </label>
        <div className="col-span-2">
          <span className="etiqueta">{f.pagado ? "¿Con qué pagaste?" : "¿Con qué lo vas a pagar? (opcional)"}</span>
          <ElegirForma formas={config.formas} valor={formaId} onCambio={setFormaId} ninguna={f.pagado ? undefined : "Todavía no sé"} />
        </div>
      </div>
    </Modal>
  );
}
