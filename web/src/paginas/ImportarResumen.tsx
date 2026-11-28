import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, FileText, X } from "lucide-react";
import { Boton, Modal, useAccion, useAviso } from "../componentes/ui";
import { post, put } from "../lib/api";
import { aCampo, aNumero, plata } from "../lib/numeros";
import { leerPdf } from "../lib/pdf";
import { useRecordado } from "../lib/recordado";
import { useSuscripciones } from "../lib/suscripciones";
import type { ConfigPagos, PasadasAPagos, SuscripcionDelResumen, TipoLugar } from "../lib/tipos";
import { useDatos } from "../lib/vivo";
import { ElegirCategoria } from "./PagosFijo";

type Cuota = { comercio: string; fechaCompra: string | null; cuotaActual: number; cuotaTotal: number; montoCuota: number };
type Lectura = {
  cierre: string;
  vencimiento: string;
  saldo: number;
  pagoMinimo: number;
  limiteCompra: number;
  limiteCuotas: number;
  disponibleCompra: number;
  disponibleCuotas: number;
  ultimos4: string;
  cuotas: Cuota[];
  consumos: { nombre: string; monto: number }[];
  cargos: { descripcion: string; monto: number }[];
  /** Las que van a Pagos, con la tuya que les corresponde y dónde van. */
  suscripciones: SuscripcionDelResumen[];
  faltan: string[];
};
type Resultado = { masNuevo: boolean; cuotasNuevas: number; cuotasActualizadas: number; consumos: number; suscripciones: PasadasAPagos };

const CAMPOS = [
  ["cierre", "Cierre", "fecha"],
  ["vencimiento", "Vencimiento", "fecha"],
  ["saldo", "Saldo actual", "plata"],
  ["pagoMinimo", "Pago mínimo", "plata"],
  ["limiteCompra", "Límite de compra", "plata"],
  ["limiteCuotas", "Límite en cuotas", "plata"],
  ["disponibleCompra", "Disponible para compras", "plata"],
  ["disponibleCuotas", "Disponible en cuotas", "plata"],
] as const;
type Clave = (typeof CAMPOS)[number][0];

const ERRORES_PDF = {
  clave: "El PDF tiene contraseña: escribila y se lee solo.",
  "clave-incorrecta": "La contraseña no es correcta: corregila y se vuelve a leer solo.",
  ilegible: "No se pudo leer ese PDF. Probá copiando el texto y pegándolo abajo.",
};

/** Importar un resumen: el PDF se lee en el navegador (o se pega el texto), Claude lo ordena y se revisa antes de guardar. */
export function ImportarResumen({ tarjetaId, onCerrar }: { tarjetaId: number; onCerrar: () => void }) {
  const [texto, setTexto] = useState("");
  const [pdf, setPdf] = useRecordado("tarjetas-pdf", { clave: "" });
  const [errorPdf, setErrorPdf] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [lectura, setLectura] = useState<Lectura | null>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const accion = useAccion();

  // El PDF se lee al elegirlo y otra vez cada vez que cambia la contraseña (sin tener que elegirlo de nuevo).
  const vez = useRef(0);
  useEffect(() => {
    if (!archivo) return;
    const esta = ++vez.current;
    const espera = setTimeout(async () => {
      setErrorPdf(null);
      setLeyendo(true);
      const r = await leerPdf(archivo, pdf.clave);
      if (esta !== vez.current) return; // Ya hay una lectura más nueva.
      setLeyendo(false);
      if ("error" in r) setErrorPdf(ERRORES_PDF[r.error]);
      else setTexto(r.texto);
    }, 400);
    return () => clearTimeout(espera);
  }, [archivo, pdf.clave]);
  const leer = async () => {
    setLeyendo(true);
    const r = await accion(() => post<Lectura>(`/api/tarjetas/${tarjetaId}/leer-resumen`, { texto }));
    setLeyendo(false);
    if (r) setLectura(r);
  };

  if (lectura) return <Revisar tarjetaId={tarjetaId} lectura={lectura} onVolver={() => setLectura(null)} onCerrar={onCerrar} />;
  return (
    <Modal
      abierto
      onCerrar={onCerrar}
      titulo="Importar resumen · 1 de 2"
      pie={
        <>
          <Boton onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="primario" cargando={leyendo} disabled={texto.trim().length < 50} onClick={() => void leer()}>
            Leer resumen
          </Boton>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
          <label className="block">
            <span className="etiqueta">PDF del resumen</span>
            <span className="campo flex cursor-pointer items-center gap-2">
              <FileText className="size-4 shrink-0 text-slate-400" />
              <span className={`truncate ${archivo ? "" : "text-slate-400"}`}>{archivo ? archivo.name : "Elegir el PDF…"}</span>
            </span>
            <input
              type="file"
              accept="application/pdf"
              className="sr-only"
              onChange={(e) => {
                // Se vacía para poder volver a elegir el mismo archivo.
                setArchivo(e.target.files?.[0] ?? null);
                e.target.value = "";
              }}
            />
          </label>
          <label className="block">
            <span className="etiqueta">Contraseña (si tiene)</span>
            <input type="password" className="campo" autoComplete="new-password" value={pdf.clave} onChange={(e) => setPdf({ clave: e.target.value })} />
          </label>
        </div>
        {errorPdf && <p className="text-sm text-red-600">{errorPdf}</p>}
        <p className="text-xs text-slate-500">El PDF se lee en este navegador: no se sube a ningún lado. La contraseña se recuerda solo acá.</p>
        <label className="block">
          <span className="etiqueta">Texto del resumen (o pegalo acá)</span>
          <textarea className="campo min-h-48 font-mono text-xs" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="CIERRE ACTUAL 16 Nov 26 · VENCIMIENTO 25 Nov 26 · SALDO ACTUAL $ …" />
        </label>
        {leyendo && texto && <p className="text-sm text-slate-500">Leyendo el resumen con IA… (puede tardar unos segundos)</p>}
      </div>
    </Modal>
  );
}

function Tabla({ titulo, columnas, filas, onQuitar }: { titulo: string; columnas: string[]; filas: ReactNode[][]; onQuitar: (i: number) => void }) {
  if (!filas.length) return null;
  return (
    <div>
      <div className="etiqueta">
        {titulo} ({filas.length})
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              {columnas.map((c, i) => (
                <th key={c} className={`px-3 py-1.5 font-medium ${i ? "text-right" : ""}`}>
                  {c}
                </th>
              ))}
              <th className="w-8" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filas.map((f, i) => (
              <tr key={i}>
                {f.map((celda, j) => (
                  <td key={j} className={`px-3 py-1.5 ${j ? "text-right tabular-nums" : ""}`}>
                    {celda}
                  </td>
                ))}
                <td className="pr-1 text-right">
                  <button onClick={() => onQuitar(i)} aria-label="Quitar" title="No es correcto: quitarlo" className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600">
                    <X className="size-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Revisar({ tarjetaId, lectura, onVolver, onCerrar }: { tarjetaId: number; lectura: Lectura; onVolver: () => void; onCerrar: () => void }) {
  const [campos, setCampos] = useState<Record<Clave, string>>(
    () => Object.fromEntries(CAMPOS.map(([k, , tipo]) => [k, tipo === "fecha" ? lectura[k] : lectura.faltan.includes(k) ? "" : aCampo(lectura[k] as number)])) as Record<Clave, string>,
  );
  const [cuotas, setCuotas] = useState(lectura.cuotas);
  const [consumos, setConsumos] = useState(lectura.consumos);
  const [cargos, setCargos] = useState(lectura.cargos);
  const [suscripciones, setSuscripciones] = useState(lectura.suscripciones);
  const [guardando, setGuardando] = useState(false);
  const accion = useAccion();
  const avisar = useAviso();
  const faltan = CAMPOS.filter(([k]) => !campos[k].trim()).map(([, nombre]) => nombre);
  const quitar = <T,>(lista: T[], set: (l: T[]) => void) => (i: number) => set(lista.filter((_, j) => j !== i));

  const guardar = async () => {
    setGuardando(true);
    const numero = (k: Clave) => aNumero(campos[k]) ?? 0;
    const datos = {
      cierre: campos.cierre,
      vencimiento: campos.vencimiento || null,
      saldo: numero("saldo"),
      pagoMinimo: numero("pagoMinimo"),
      // Un límite que no figura queda como estaba.
      limiteCompra: aNumero(campos.limiteCompra),
      limiteCuotas: aNumero(campos.limiteCuotas),
      disponibleCompra: numero("disponibleCompra"),
      disponibleCuotas: numero("disponibleCuotas"),
      ultimos4: lectura.ultimos4,
      cuotas,
      consumos,
      cargos,
      suscripciones: aPagos(suscripciones),
    };
    const r = await accion(() => post<Resultado>(`/api/tarjetas/${tarjetaId}/resumenes`, datos));
    setGuardando(false);
    if (!r) return;
    avisar(
      [
        r.masNuevo
          ? `Resumen guardado: ${r.cuotasNuevas} ${r.cuotasNuevas === 1 ? "compra nueva" : "compras nuevas"} en cuotas y ${r.cuotasActualizadas} ${r.cuotasActualizadas === 1 ? "actualizada" : "actualizadas"}`
          : "Era un resumen anterior: quedó en el historial sin cambiar los datos actuales",
        textoPasadas(r.suscripciones),
      ]
        .filter(Boolean)
        .join(" · "),
    );
    onCerrar();
  };

  return (
    <Modal
      abierto
      onCerrar={onCerrar}
      titulo="Importar resumen · 2 de 2"
      ancho="max-w-3xl"
      pie={
        <>
          <Boton className="mr-auto" onClick={onVolver}>
            Volver
          </Boton>
          <Boton onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="primario" cargando={guardando} disabled={!campos.cierre || !listasParaPagos(suscripciones)} onClick={() => void guardar()}>
            Guardar resumen
          </Boton>
        </>
      }
    >
      <div className="space-y-4">
        {faltan.length ? (
          <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> No encontré: {faltan.join(", ")}. Completalo a mano{!campos.cierre && " (el cierre es obligatorio)"}; un límite vacío queda como estaba.
          </p>
        ) : (
          <p className="flex items-center gap-2 rounded-lg bg-marca-suave px-3 py-2 text-sm text-marca-profundo">
            <CheckCircle2 className="size-4 shrink-0" /> Encontré todos los datos. Revisalos y guardá.
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {CAMPOS.map(([k, nombre, tipo]) => (
            <label key={k} className="block">
              <span className="etiqueta">{nombre}</span>
              <input
                className="campo"
                type={tipo === "fecha" ? "date" : "text"}
                inputMode={tipo === "plata" ? "decimal" : undefined}
                value={campos[k]}
                onChange={(e) => setCampos({ ...campos, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <Tabla
          titulo="Compras en cuotas"
          columnas={["Comercio", "Cuota", "Monto"]}
          filas={cuotas.map((c) => [c.comercio, `${c.cuotaActual}/${c.cuotaTotal}`, plata(c.montoCuota)])}
          onQuitar={quitar(cuotas, setCuotas)}
        />
        <Tabla titulo="Consumos que se repiten cada mes" columnas={["Consumo", "Monto"]} filas={consumos.map((c) => [c.nombre, plata(c.monto)])} onQuitar={quitar(consumos, setConsumos)} />
        <Tabla titulo="Cargos del banco" columnas={["Cargo", "Monto"]} filas={cargos.map((c) => [c.descripcion, plata(c.monto)])} onQuitar={quitar(cargos, setCargos)} />
        <SuscripcionesAPagos lista={suscripciones} onCambio={setSuscripciones} />
        {!cuotas.length && !consumos.length && !cargos.length && !suscripciones.length && (
          <p className="flex items-center gap-2 text-sm text-slate-500">
            <FileText className="size-4" /> No encontré cuotas, consumos que se repiten ni cargos.
          </p>
        )}
      </div>
    </Modal>
  );
}

// ───────────── Suscripciones → Pagos ─────────────

/** Elegido en «Es»: una suscripción nueva (se crea al guardar). */
const NUEVA = "nueva";

/** Lo que se manda de cada una tildada: sin «incluir» ni el aviso. */
export const aPagos = (lista: SuscripcionDelResumen[]) => lista.filter((x) => x.incluir).map(({ incluir: _i, aviso: _a, ...x }) => x);

/** Que se pueda guardar: las nuevas con nombre y todas con categoría. */
export const listasParaPagos = (lista: SuscripcionDelResumen[]) => lista.every((x) => !x.incluir || ((x.suscripcionId !== null || !!x.nombre.trim()) && !!x.categoria.trim()));

/** «Dónde va» en una sola lista: general (negocio o personal), un lugar, o repartida como estaba. */
const valorDonde = (x: SuscripcionDelResumen) => (x.alcance === "general" ? `general-${x.tipo ?? "personal"}` : x.alcance === "repartido" ? "repartido" : String(x.lugarId));

/**
 * Las suscripciones de un resumen que van a Pagos: cada una con la tuya que le corresponde (o una nueva) y dónde va.
 * Lo que elijas queda en la suscripción para los meses que vienen.
 */
export function SuscripcionesAPagos({ lista, onCambio }: { lista: SuscripcionDelResumen[]; onCambio: (l: SuscripcionDelResumen[]) => void }) {
  const config = useDatos<ConfigPagos>("/api/pagos/config", ["pagos", "tarjetas"]).datos;
  const suscripciones = useSuscripciones().datos?.suscripciones ?? [];
  if (!lista.length) return null;
  const cambiar = (k: number, c: Partial<SuscripcionDelResumen>) => onCambio(lista.map((x, j) => (j === k ? { ...x, ...c } : x)));
  // Elegir otra de tus suscripciones trae dónde va esa.
  const elegir = (k: number, valor: string) => {
    const s = suscripciones.find((x) => String(x.id) === valor);
    if (!s) return cambiar(k, { suscripcionId: null, nombre: lista[k].comoFigura });
    cambiar(k, { suscripcionId: s.id, nombre: s.nombre, alcance: s.alcance, lugarId: s.lugarId, tipo: s.alcance === "general" ? (s.negocio ? "negocio" : "personal") : null, reparto: s.reparto, categoria: s.categoria });
  };
  const ubicar = (k: number, valor: string) =>
    valor === "repartido"
      ? cambiar(k, { alcance: "repartido" })
      : valor.startsWith("general-")
        ? cambiar(k, { alcance: "general", tipo: valor.slice(8) as TipoLugar, lugarId: null })
        : cambiar(k, { alcance: "lugar", lugarId: Number(valor), tipo: null });
  const tildadas = lista.filter((x) => x.incluir).length;
  return (
    <div>
      <div className="etiqueta">
        Suscripciones → Pagos ({tildadas} de {lista.length})
      </div>
      <p className="mb-2 text-xs text-slate-500">Quedan pagadas con esta tarjeta, con el monto del resumen. Dónde va y la categoría quedan para los meses que vienen.</p>
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {lista.map((x, k) => (
          <li key={`${x.comoFigura}-${k}`} className={`space-y-2 px-3 py-2.5 ${x.incluir ? "" : "opacity-60"}`}>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-marca-oscuro" checked={x.incluir} onChange={(e) => cambiar(k, { incluir: e.target.checked })} />
              <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{x.comoFigura}</span>
              {x.fecha && <span className="text-xs text-slate-400">{x.fecha.split("-").reverse().slice(0, 2).join("/")}</span>}
              <span className="font-semibold tabular-nums text-slate-900">{plata(x.monto, x.moneda)}</span>
            </label>
            {x.incluir && config && (
              <div className="grid gap-2 sm:grid-cols-3">
                <div>
                  <span className="text-[11px] text-slate-500">Es</span>
                  <select className="campo" value={x.suscripcionId ?? NUEVA} onChange={(e) => elegir(k, e.target.value)} aria-label={`Suscripción de ${x.comoFigura}`}>
                    <option value={NUEVA}>+ Nueva suscripción</option>
                    {suscripciones.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nombre}
                      </option>
                    ))}
                  </select>
                  {x.suscripcionId === null && <input className="campo mt-1" value={x.nombre} onChange={(e) => cambiar(k, { nombre: e.target.value })} placeholder="Nombre" aria-label="Nombre de la suscripción nueva" />}
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">A qué corresponde</span>
                  <select className="campo" value={valorDonde(x)} onChange={(e) => ubicar(k, e.target.value)} aria-label={`Dónde va ${x.comoFigura}`}>
                    <option value="general-personal">General · personal</option>
                    <option value="general-negocio">General · negocio</option>
                    {config.lugares.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.nombre}
                      </option>
                    ))}
                    {x.reparto?.length ? <option value="repartido">Repartida, como está</option> : null}
                  </select>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Categoría</span>
                  <ElegirCategoria key={`${k}-${x.suscripcionId}`} categorias={config.categorias} valor={x.categoria} onCambio={(categoria) => cambiar(k, { categoria })} />
                </div>
              </div>
            )}
            {x.incluir && x.aviso && (
              <p className="flex items-start gap-1.5 text-xs text-amber-700">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {x.aviso}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** «Pasaron N suscripciones a Pagos» y las que no se tocaron. */
export const textoPasadas = (r: PasadasAPagos) =>
  [r.pasadas ? `${r.pasadas} ${r.pasadas === 1 ? "suscripción pasó" : "suscripciones pasaron"} a Pagos` : "", ...r.avisos].filter(Boolean).join(" · ");

type ResumenConSuscripciones = { resumenId: number; cierre: string; vencimiento: string | null; suscripciones: SuscripcionDelResumen[] };

/** Las suscripciones de los resúmenes ya importados (desde que usás Pagos): elegís el resumen, revisás y pasan. */
export function PasarSuscripciones({ tarjetaId, onCerrar }: { tarjetaId: number; onCerrar: () => void }) {
  const resumenes = useDatos<ResumenConSuscripciones[]>(`/api/tarjetas/${tarjetaId}/suscripciones`, ["tarjetas", "pagos", "suscripciones"]).datos;
  const [elegido, setElegido] = useState<number | null>(null);
  const r = resumenes?.find((x) => x.resumenId === elegido) ?? resumenes?.[0];
  return (
    <Modal abierto onCerrar={onCerrar} titulo="Pasar suscripciones a Pagos" ancho="max-w-3xl">
      {!resumenes ? (
        <p className="text-sm text-slate-500">Buscando los resúmenes…</p>
      ) : !r ? (
        <p className="text-sm text-slate-500">No hay resúmenes importados desde que usás Pagos.</p>
      ) : (
        <div className="space-y-3">
          <label className="block">
            <span className="etiqueta">Resumen</span>
            <select className="campo" value={r.resumenId} onChange={(e) => setElegido(Number(e.target.value))}>
              {resumenes.map((x) => (
                <option key={x.resumenId} value={x.resumenId}>
                  Cierre {x.cierre.split("-").reverse().join("/")}
                  {x.vencimiento ? ` · vence ${x.vencimiento.split("-").reverse().join("/")}` : ""}
                </option>
              ))}
            </select>
          </label>
          <RevisarDelResumen key={r.resumenId} r={r} onListo={onCerrar} />
        </div>
      )}
    </Modal>
  );
}

function RevisarDelResumen({ r, onListo }: { r: ResumenConSuscripciones; onListo: () => void }) {
  const [lista, setLista] = useState(r.suscripciones);
  const [guardando, setGuardando] = useState(false);
  const accion = useAccion();
  const avisar = useAviso();
  const pasar = async () => {
    setGuardando(true);
    const hecho = await accion(() => put<PasadasAPagos>(`/api/tarjetas/resumenes/${r.resumenId}/suscripciones`, aPagos(lista)));
    setGuardando(false);
    if (!hecho) return;
    avisar(textoPasadas(hecho) || "Listo: en Pagos no quedó ninguna de este resumen");
    onListo();
  };
  return (
    <>
      {lista.length ? (
        <SuscripcionesAPagos lista={lista} onCambio={setLista} />
      ) : (
        <p className="text-sm text-slate-500">En este resumen no hay débitos que se repitan: si tenía suscripciones, reimportalo y la IA las encuentra.</p>
      )}
      <p className="text-xs text-slate-500">Lo que no tildes y ya había pasado de este resumen vuelve a como estaba.</p>
      <div className="flex justify-end">
        <Boton variante="primario" cargando={guardando} disabled={!listasParaPagos(lista)} onClick={() => void pasar()}>
          Pasar a Pagos
        </Boton>
      </div>
    </>
  );
}
