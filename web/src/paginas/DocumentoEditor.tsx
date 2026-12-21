import { useEffect, useRef, useState } from "react";
import { Loader2, Paperclip, Sparkles, Trash2, X } from "lucide-react";
import { Boton, Insignia, Modal, useAccion, useAviso } from "../componentes/ui";
import { api, del, post, put } from "../lib/api";
import { ICONO_TIPO, nombreDeArchivo, tamano, urlArchivo } from "../lib/documentos";
import type { ArchivoDoc, CatalogoDocumentos, DocumentoVista, PropuestaDocumento } from "../lib/tipos";

/** Cuántos días antes avisar por WhatsApp. */
const AVISOS = [0, 3, 7, 15, 30, 60, 90];
const NUEVA_CARPETA = "nueva";

type Campos = { nombre: string; carpeta: string; etiquetas: string[]; vence: string; avisoDias: number; fijo: string; anotacion: string; resumen: string };
const desdeDoc = (d: DocumentoVista | null, carpetaInicial?: number): Campos => ({
  nombre: d?.nombre ?? "",
  carpeta: String(d?.carpetaId ?? carpetaInicial ?? ""),
  etiquetas: d?.etiquetas ?? [],
  vence: d?.vence ?? "",
  avisoDias: d?.avisoDias ?? 15,
  fijo: String(d?.fijoId ?? ""),
  anotacion: d?.anotacion ?? "",
  resumen: d?.resumen ?? "",
});

/** La IA lee fotos y PDF. */
const seLee = (a: ArchivoDoc) => a.tipo === "imagen" || a.tipo === "pdf";

/**
 * Crear o editar un documento. Con archivos nuevos (subir o «Compartir»): crea el documento (o se los suma al que ya
 * existía), sube los archivos uno por uno, la IA los lee y completa lo que no tocaste; revisás y guardás. Si cancelás
 * uno nuevo, no queda nada.
 */
export function EditorDocumento({
  doc: inicial,
  archivosNuevos,
  pista = "",
  carpetaInicial,
  catalogo,
  onCerrar,
  onGuardado,
}: {
  doc: DocumentoVista | null;
  archivosNuevos?: File[];
  /** Un texto que vino con lo compartido: va a la anotación. */
  pista?: string;
  carpetaInicial?: number;
  catalogo: CatalogoDocumentos;
  onCerrar: () => void;
  onGuardado: (d: DocumentoVista) => void;
}) {
  const accion = useAccion();
  const avisar = useAviso();
  const [doc, setDoc] = useState<DocumentoVista | null>(inicial);
  const [c, setC] = useState<Campos>(() => ({ ...desdeDoc(inicial, carpetaInicial), anotacion: inicial?.anotacion ?? pista }));
  /** Lo que tocaste: la IA no lo pisa. */
  const tocados = useRef(new Set<keyof Campos>());
  const [subiendo, setSubiendo] = useState<{ hechos: number; total: number } | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [errorIa, setErrorIa] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [carpetaNueva, setCarpetaNueva] = useState("");
  const [etiqueta, setEtiqueta] = useState("");
  const entrada = useRef<HTMLInputElement>(null);
  const esNuevo = !inicial;
  const guardado = useRef(false);

  const set = <K extends keyof Campos>(k: K, v: Campos[K]) => {
    tocados.current.add(k);
    setC((x) => ({ ...x, [k]: v }));
  };

  /** Lo que propuso la IA va en lo que no tocaste (en uno que ya existía, solo en lo que estaba vacío). */
  const aplicar = (p: PropuestaDocumento) =>
    setC((x) => {
      const libre = (k: keyof Campos, vacio: boolean) => !tocados.current.has(k) && (esNuevo || vacio);
      return {
        ...x,
        nombre: libre("nombre", !x.nombre.trim()) && p.nombre ? p.nombre : x.nombre,
        carpeta: libre("carpeta", !x.carpeta) && p.carpetaId ? String(p.carpetaId) : x.carpeta,
        etiquetas: tocados.current.has("etiquetas") ? x.etiquetas : [...new Set([...x.etiquetas, ...p.etiquetas])],
        vence: libre("vence", !x.vence) && p.vence ? p.vence : x.vence,
        fijo: libre("fijo", !x.fijo) && p.fijoId ? String(p.fijoId) : x.fijo,
        resumen: tocados.current.has("resumen") ? x.resumen : p.resumen || x.resumen,
      };
    });

  const leerConIa = async (id: number) => {
    setLeyendo(true);
    setErrorIa(null);
    try {
      aplicar(await post<PropuestaDocumento>(`/api/documentos/${id}/leer`));
    } catch (e) {
      setErrorIa(e instanceof Error ? e.message : "La IA no pudo leerlo.");
    }
    setLeyendo(false);
  };

  /** Sube los archivos (de a uno: hasta 50 MB cada uno) y, si hay fotos o PDF, los lee la IA. */
  const subir = async (d: DocumentoVista, archivos: File[]) => {
    const grandes = archivos.filter((f) => f.size > catalogo.archivoMaxBytes);
    if (grandes.length) avisar(`${grandes.map((f) => f.name).join(", ")}: pesa${grandes.length > 1 ? "n" : ""} más de ${tamano(catalogo.archivoMaxBytes)}.`, "error");
    const van = archivos.filter((f) => f.size <= catalogo.archivoMaxBytes);
    if (!van.length) return;
    setSubiendo({ hechos: 0, total: van.length });
    const subidos: ArchivoDoc[] = [];
    for (const f of van) {
      const fd = new FormData();
      fd.append("archivo", f, f.name);
      const a = await accion(() => api<ArchivoDoc>(`/api/documentos/${d.id}/archivos`, { formulario: fd }));
      if (a) subidos.push(a);
      setSubiendo((s) => s && { ...s, hechos: s.hechos + 1 });
    }
    setSubiendo(null);
    if (!subidos.length) return;
    setDoc((x) => (x ? { ...x, archivos: [...x.archivos, ...subidos], bytes: x.bytes + subidos.reduce((s, a) => s + a.bytes, 0) } : x));
    if (subidos.some(seLee)) await leerConIa(d.id);
  };

  // Uno nuevo: se crea con el nombre del primer archivo y se suben. Uno que ya existía: se le suman.
  const arrancado = useRef(false);
  useEffect(() => {
    if (arrancado.current || !archivosNuevos?.length) return;
    arrancado.current = true;
    if (inicial) return void subir(inicial, archivosNuevos.slice(0, 20));
    void (async () => {
      const nombre = nombreDeArchivo(archivosNuevos[0].name);
      setC((x) => ({ ...x, nombre }));
      const d = await accion(() => post<DocumentoVista>("/api/documentos", { nombre, carpetaId: carpetaInicial ?? null }));
      if (!d) return onCerrar();
      setDoc(d);
      await subir(d, archivosNuevos.slice(0, 20));
    })();
  }, []);

  const cancelar = async () => {
    // Uno nuevo que no guardaste: no queda nada (ni en la papelera).
    if (esNuevo && doc && !guardado.current) await del(`/api/documentos/${doc.id}`).then(() => del(`/api/documentos/${doc.id}/definitivo`)).catch(() => {});
    onCerrar();
  };

  const guardar = async () => {
    if (!doc) return;
    setGuardando(true);
    const r = await accion(async () => {
      const carpetaId = c.carpeta === NUEVA_CARPETA ? (await post<{ id: number }>("/api/documentos/carpetas", { nombre: carpetaNueva })).id : c.carpeta ? Number(c.carpeta) : null;
      return put<DocumentoVista>(`/api/documentos/${doc.id}`, {
        nombre: c.nombre.trim() || "Documento",
        carpetaId,
        etiquetas: c.etiquetas,
        vence: c.vence || null,
        avisoDias: c.avisoDias,
        fijoId: c.fijo ? Number(c.fijo) : null,
        anotacion: c.anotacion,
        resumen: c.resumen,
      });
    }, esNuevo ? "Documento guardado" : "Guardado");
    setGuardando(false);
    if (r) {
      guardado.current = true;
      onGuardado(r);
    }
  };

  const sacarArchivo = async (a: ArchivoDoc) => {
    if (!confirm(`¿Sacar «${a.nombre}» del documento?`)) return;
    if (await accion(() => del(`/api/documentos/archivos/${a.id}`))) setDoc((x) => x && { ...x, archivos: x.archivos.filter((y) => y.id !== a.id), bytes: x.bytes - a.bytes });
  };

  const sumarEtiqueta = (texto: string) => {
    const e = texto.trim().toLowerCase();
    if (e && !c.etiquetas.includes(e)) set("etiquetas", [...c.etiquetas, e]);
    setEtiqueta("");
  };

  const ocupado = !!subiendo || leyendo;
  const sugeridas = catalogo.etiquetas.map((e) => e.nombre).filter((e) => !c.etiquetas.includes(e));

  return (
    <Modal
      abierto
      onCerrar={() => void cancelar()}
      titulo={esNuevo ? "Nuevo documento" : `Editar ${inicial.nombre}`}
      ancho="max-w-3xl"
      pie={
        <>
          <Boton variante="fantasma" onClick={() => void cancelar()}>
            Cancelar
          </Boton>
          <Boton variante="primario" cargando={guardando} disabled={!doc || !!subiendo || (c.carpeta === NUEVA_CARPETA && !carpetaNueva.trim())} onClick={() => void guardar()}>
            Guardar
          </Boton>
        </>
      }
    >
      <div className="space-y-4">
        {/* Archivos */}
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="etiqueta mb-0">Archivos</span>
            <div className="flex gap-1.5">
              {doc && doc.archivos.some(seLee) && (
                <Boton chico variante="fantasma" icono={<Sparkles className="size-3.5" />} disabled={ocupado} onClick={() => void leerConIa(doc.id)}>
                  Leer con IA
                </Boton>
              )}
              <Boton chico icono={<Paperclip className="size-3.5" />} disabled={!doc || ocupado || doc.archivos.length >= 20} onClick={() => entrada.current?.click()}>
                Agregar
              </Boton>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {doc?.archivos.map((a) => {
              const Icono = ICONO_TIPO[a.tipo];
              return (
                <div key={a.id} className="group relative w-24">
                  <div className="flex size-24 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                    {a.conMini ? <img src={urlArchivo(a.id, { mini: true })} alt="" className="size-full object-cover object-top" /> : <Icono className="size-8 text-slate-400" />}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-slate-500" title={a.nombre}>
                    {a.nombre}
                  </p>
                  <button
                    onClick={() => void sacarArchivo(a)}
                    aria-label={`Sacar ${a.nombre}`}
                    className="absolute right-1 top-1 flex size-7 items-center justify-center rounded-md bg-white/90 text-slate-600 shadow-sm hover:text-red-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              );
            })}
            {subiendo &&
              Array.from({ length: subiendo.total - subiendo.hechos }, (_, k) => (
                <div key={`sube-${k}`} className="flex size-24 items-center justify-center rounded-lg border border-dashed border-slate-300 text-slate-400">
                  <Loader2 className="size-5 animate-spin" />
                </div>
              ))}
            {!subiendo && !doc?.archivos.length && <p className="text-sm text-slate-400">Sin archivos: podés guardarlo solo con la anotación.</p>}
          </div>
          {(subiendo || leyendo) && (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-marca-oscuro">
              <Loader2 className="size-4 animate-spin" />
              {subiendo ? `Subiendo ${Math.min(subiendo.hechos + 1, subiendo.total)} de ${subiendo.total}…` : "La IA está leyendo el documento…"}
            </p>
          )}
          {errorIa && <p className="mt-2 text-sm text-amber-700">{errorIa} Completalo a mano.</p>}
          <input
            ref={entrada}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const archivos = [...(e.target.files ?? [])];
              e.target.value = "";
              if (doc && archivos.length) void subir(doc, archivos.slice(0, 20 - doc.archivos.length));
            }}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className="etiqueta">Nombre</span>
            <input className="campo" value={c.nombre} placeholder="DNI, póliza del auto, contrato de alquiler…" onChange={(e) => set("nombre", e.target.value)} />
          </label>
          <label className="block">
            <span className="etiqueta">Carpeta</span>
            <select className="campo" value={c.carpeta} onChange={(e) => set("carpeta", e.target.value)}>
              <option value="">Sin carpeta</option>
              {catalogo.carpetas.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.nombre}
                </option>
              ))}
              <option value={NUEVA_CARPETA}>+ Nueva carpeta…</option>
            </select>
            {c.carpeta === NUEVA_CARPETA && <input className="campo mt-1.5" autoFocus placeholder="Nombre de la carpeta" value={carpetaNueva} onChange={(e) => setCarpetaNueva(e.target.value)} />}
          </label>
          <label className="block">
            <span className="etiqueta">Vinculado a un pago</span>
            <select className="campo" value={c.fijo} onChange={(e) => set("fijo", e.target.value)}>
              <option value="">Ninguno</option>
              {catalogo.conceptos.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.nombre}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="etiqueta">Vence</span>
            <div className="flex gap-1.5">
              <input type="date" className="campo" value={c.vence} onChange={(e) => set("vence", e.target.value)} />
              {c.vence && (
                <button onClick={() => set("vence", "")} className="flex size-10 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100" aria-label="Sin vencimiento">
                  <X className="size-4" />
                </button>
              )}
            </div>
          </label>
          <label className={`block ${c.vence ? "" : "opacity-50"}`}>
            <span className="etiqueta">Aviso por WhatsApp</span>
            <select className="campo" disabled={!c.vence} value={c.avisoDias} onChange={(e) => set("avisoDias", Number(e.target.value))}>
              {[...new Set([...AVISOS, c.avisoDias])]
                .sort((a, b) => a - b)
                .map((d) => (
                  <option key={d} value={d}>
                    {d === 0 ? "El día que vence" : `${d} días antes`}
                  </option>
                ))}
            </select>
          </label>
          <div className="sm:col-span-2">
            <span className="etiqueta">Etiquetas</span>
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1.5 focus-within:border-marca-oscuro focus-within:ring-2 focus-within:ring-marca/25">
              {c.etiquetas.map((e) => (
                <Insignia key={e} className="bg-marca-suave text-marca-profundo">
                  {e}
                  <button onClick={() => set("etiquetas", c.etiquetas.filter((x) => x !== e))} aria-label={`Sacar ${e}`} className="-mr-0.5 rounded hover:text-red-600">
                    <X className="size-3" />
                  </button>
                </Insignia>
              ))}
              <input
                className="min-w-32 flex-1 py-0.5 text-sm outline-none"
                list="etiquetas-documentos"
                placeholder={c.etiquetas.length ? "" : "Ej. seguro, auto, 2026"}
                value={etiqueta}
                onChange={(e) => (sugeridas.includes(e.target.value) ? sumarEtiqueta(e.target.value) : setEtiqueta(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    sumarEtiqueta(etiqueta);
                  } else if (e.key === "Backspace" && !etiqueta && c.etiquetas.length) set("etiquetas", c.etiquetas.slice(0, -1));
                }}
                onBlur={() => sumarEtiqueta(etiqueta)}
              />
              <datalist id="etiquetas-documentos">
                {sugeridas.map((e) => (
                  <option key={e} value={e} />
                ))}
              </datalist>
            </div>
          </div>
          <label className="block sm:col-span-2">
            <span className="etiqueta">Anotación</span>
            <textarea
              className="campo min-h-28"
              value={c.anotacion}
              placeholder="Lo que quieras recordar: número de póliza, dónde está el original, a quién llamar… (*negrita* y _cursiva_ como en WhatsApp)"
              onChange={(e) => set("anotacion", e.target.value)}
            />
          </label>
          {(c.resumen || doc?.leidoIa) && (
            <label className="block sm:col-span-2">
              <span className="etiqueta">Resumen (lo que leyó la IA)</span>
              <textarea className="campo min-h-16 text-slate-600" value={c.resumen} onChange={(e) => set("resumen", e.target.value)} />
            </label>
          )}
        </div>
      </div>
    </Modal>
  );
}
