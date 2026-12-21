import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type TouchEvent } from "react";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileUp,
  Folder,
  Grid2x2,
  Grid3x3,
  Link2,
  Pencil,
  Plus,
  Search,
  Share2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { TextoWhatsapp } from "../componentes/Editor";
import { Boton, Cargando, Insignia, MenuAcciones, useAccion, useAviso } from "../componentes/ui";
import { del } from "../lib/api";
import { compartirArchivos, copiarArchivo, ICONO_TIPO, NoSeCopia, puedeCompartirArchivos, sePuedeCopiar, tamano, urlArchivo, vencimiento } from "../lib/documentos";
import { fechaHora } from "../lib/fechas";
import { useRecordado } from "../lib/recordado";
import { sinTildes } from "../lib/textos";
import type { ArchivoDoc, DocumentoVista } from "../lib/tipos";
import { useDatos } from "../lib/vivo";

const enCelular = () => window.matchMedia("(max-width: 767px)").matches;
/** Con más archivos que esto aparece el buscador. */
const CON_BUSCADOR = 12;
const descargar = (a: ArchivoDoc) => window.location.assign(urlArchivo(a.id, { descargar: true }));

/**
 * Un archivo como se ve: foto con zoom, PDF (en la compu, adentro; en el celular, la primera página y «Abrir»), video,
 * audio o descargar. lleno: ocupa todo el alto que le dan (en la vista grande, con fondo oscuro).
 */
function VistaArchivo({ a, lleno }: { a: ArchivoDoc; lleno?: boolean }) {
  const [zoom, setZoom] = useState(false);
  const url = urlArchivo(a.id);
  const alto = lleno ? "h-full" : "max-h-[75vh]";
  if (a.tipo === "imagen")
    return (
      <div
        data-zoom={zoom ? "1" : undefined}
        className={`${alto} w-full overflow-auto rounded-lg ${lleno ? "flex items-center" : "border border-slate-200 bg-slate-50"} ${zoom ? "cursor-zoom-out" : "cursor-zoom-in"}`}
        onClick={() => setZoom(!zoom)}
      >
        <img src={url} alt={a.nombre} className={zoom ? "w-[200%] max-w-none" : `mx-auto ${lleno ? "max-h-full" : "max-h-[75vh]"} w-auto max-w-full`} />
      </div>
    );
  if (a.tipo === "pdf" && !enCelular()) return <iframe src={url} title={a.nombre} className={`${lleno ? "h-full" : "h-[75vh]"} w-full rounded-lg border border-slate-200 bg-white`} />;
  if (a.tipo === "video") return <video src={url} controls playsInline className={`${lleno ? "max-h-full" : "max-h-[75vh]"} mx-auto w-full rounded-lg bg-black`} />;
  if (a.tipo === "audio")
    return (
      <div className="w-full rounded-lg border border-slate-200 bg-slate-50 p-6">
        <audio src={url} controls className="w-full" />
      </div>
    );
  const Icono = ICONO_TIPO[a.tipo];
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-6 text-center">
      {a.conMini ? <img src={urlArchivo(a.id, { mini: true })} alt="" className="max-h-80 rounded border border-slate-200 bg-white" /> : <Icono className="size-14 text-slate-300" />}
      <p className="text-sm text-slate-600">
        {a.nombre} · {tamano(a.bytes)}
      </p>
      <a
        href={a.tipo === "pdf" ? url : urlArchivo(a.id, { descargar: true })}
        target={a.tipo === "pdf" ? "_blank" : undefined}
        rel="noreferrer"
        className="inline-flex items-center gap-1.5 rounded-lg bg-marca-oscuro px-3.5 py-2 text-sm font-medium text-white hover:bg-marca-profundo"
      >
        {a.tipo === "pdf" ? (
          <>
            <ExternalLink className="size-4" /> Abrir PDF
          </>
        ) : (
          <>
            <Download className="size-4" /> Descargar
          </>
        )}
      </a>
    </div>
  );
}

/** Qué copia el botón: la foto, o la primera hoja del PDF como imagen. */
const queCopia = (a: ArchivoDoc) => (a.tipo === "pdf" ? "Copiar la 1.ª hoja como imagen" : "Copiar la foto");

/** Copiar una foto o la hoja de un PDF, con el tilde un ratito para que se vea que salió. */
function useCopiar() {
  const avisar = useAviso();
  const [copiado, setCopiado] = useState<number | null>(null);
  const copiar = useCallback(
    async (a: ArchivoDoc) => {
      try {
        await copiarArchivo(a);
        setCopiado(a.id);
        setTimeout(() => setCopiado((c) => (c === a.id ? null : c)), 1800);
        avisar(`${a.tipo === "pdf" ? "Primera hoja copiada" : "Foto copiada"}: pegala donde quieras`);
      } catch (e) {
        avisar(e instanceof NoSeCopia ? e.message : "No se pudo copiar. Probá con Compartir o Descargar.", "error");
      }
    },
    [avisar],
  );
  return { copiado, copiar };
}

/** Las acciones de un archivo (Copiar va aparte, a la vista). */
function accionesDe(a: ArchivoDoc, quitar: (a: ArchivoDoc) => void, compartir: (a: ArchivoDoc[]) => void) {
  return [
    { texto: "Descargar", icono: <Download />, onClick: () => descargar(a) },
    puedeCompartirArchivos() && { texto: "Compartir", icono: <Share2 />, onClick: () => compartir([a]) },
    { texto: "Quitar del documento", icono: <Trash2 />, peligro: true, onClick: () => quitar(a) },
  ];
}

/** Ver un documento en su pantalla: los datos arriba y todos sus archivos en cuadrícula (si tiene uno solo, grande). */
export function VisorDocumento({ id, onEditar, onAgregar, onCerrar }: { id: number; onEditar: (d: DocumentoVista) => void; onAgregar: (d: DocumentoVista, archivos: File[]) => void; onCerrar: () => void }) {
  const { datos: d, error } = useDatos<DocumentoVista>(`/api/documentos/${id}`, ["documentos"]);
  const [{ chicas, datos: verDatos }, setVista] = useRecordado("documento-vista", { chicas: false, datos: !enCelular() });
  const [buscar, setBuscar] = useState("");
  const [grande, setGrande] = useState<number | null>(null);
  const [compartiendo, setCompartiendo] = useState(false);
  const [arrastrando, setArrastrando] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);
  const accion = useAccion();
  const { copiado, copiar } = useCopiar();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [id]);

  const visibles = useMemo(() => {
    const q = sinTildes(buscar.trim());
    return !d ? [] : q ? d.archivos.filter((a) => sinTildes(a.nombre).includes(q)) : d.archivos;
  }, [d, buscar]);

  if (!d) return error ? <p className="py-10 text-center text-sm text-red-600">{error}</p> : <Cargando />;

  const v = vencimiento(d);
  const compartir = async (archivos: ArchivoDoc[]) => {
    setCompartiendo(true);
    await accion(() => compartirArchivos(archivos, d.nombre));
    setCompartiendo(false);
  };
  const quitar = (a: ArchivoDoc) => confirm(`¿Quitar «${a.nombre}» del documento?`) && void accion(() => del(`/api/documentos/archivos/${a.id}`), "Archivo quitado");
  const aLaPapelera = async () => {
    if (confirm(`¿Mandar «${d.nombre}» a la papelera? Queda 30 días por si te arrepentís.`) && (await accion(() => del(`/api/documentos/${d.id}`), "Mandado a la papelera"))) onCerrar();
  };
  const soltar = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setArrastrando(false);
    if (e.dataTransfer.files.length) onAgregar(d, [...e.dataTransfer.files]);
  };
  const unico = d.archivos.length === 1 ? d.archivos[0] : null;
  const tieneDatos = !!(d.carpeta || d.etiquetas.length || v || d.fijo || d.anotacion || d.resumen);

  return (
    <div
      className="relative min-h-[60vh]"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.stopPropagation();
        setArrastrando(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setArrastrando(false)}
      onDrop={soltar}
    >
      {/* Cabeza */}
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <button onClick={onCerrar} className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 shadow-sm hover:bg-slate-50" aria-label="Volver a Documentos">
          <ArrowLeft className="size-5" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-slate-500">
            Documentos{d.carpeta ? ` › ${d.carpeta}` : ""}
          </p>
          <h1 className="break-words text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">{d.nombre}</h1>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <Boton variante="primario" icono={<Plus className="size-4" />} onClick={() => entrada.current?.click()}>
            Agregar archivos
          </Boton>
          <Boton icono={<Pencil className="size-4" />} onClick={() => onEditar(d)}>
            Editar
          </Boton>
          {d.archivos.length > 1 && puedeCompartirArchivos() && (
            <Boton icono={<Share2 className="size-4" />} cargando={compartiendo} onClick={() => void compartir(d.archivos)}>
              Compartir todo
            </Boton>
          )}
          <MenuAcciones acciones={[{ texto: "A la papelera", icono: <Trash2 />, peligro: true, onClick: () => void aLaPapelera() }]} />
        </div>
        <input
          ref={entrada}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const archivos = [...(e.target.files ?? [])];
            e.target.value = "";
            if (archivos.length) onAgregar(d, archivos);
          }}
        />
      </div>

      {/* Los datos: se pliegan para dejarle lugar a los archivos */}
      {tieneDatos && (
        <div className="tarjeta mb-4 text-sm">
          <button onClick={() => setVista({ chicas, datos: !verDatos })} className="flex w-full items-center gap-2 px-4 py-3 text-left" aria-expanded={verDatos}>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              {d.carpeta && (
                <Insignia>
                  <Folder className="size-3" /> {d.carpeta}
                </Insignia>
              )}
              {v && <Insignia className={v.clase}>{v.texto}</Insignia>}
              {d.etiquetas.map((e) => (
                <Insignia key={e} className="bg-marca-suave text-marca-profundo">
                  {e}
                </Insignia>
              ))}
              {!verDatos && (d.anotacion || d.resumen) && <span className="truncate text-xs text-slate-400">· Anotación y resumen</span>}
            </div>
            <ChevronDown className={`size-4 shrink-0 text-slate-400 transition ${verDatos ? "rotate-180" : ""}`} />
          </button>
          {verDatos && (
            <div className="grid gap-4 border-t border-slate-100 px-4 py-3 md:grid-cols-2">
              {v && (
                <div className={`flex items-start gap-2 self-start rounded-lg px-3 py-2 ${v.clase}`}>
                  <CalendarClock className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <p className="font-medium">
                      {v.texto} ({d.vence!.split("-").reverse().join("/")})
                    </p>
                    {d.estadoVence !== "vencido" && <p className="text-xs opacity-80">Te aviso por WhatsApp {d.avisoDias ? `${d.avisoDias} días antes` : "el día que vence"}.</p>}
                  </div>
                </div>
              )}
              {d.fijo && (
                <p className="flex items-center gap-1.5 text-slate-600">
                  <Link2 className="size-4 text-slate-400" /> Pago: {d.fijo}
                </p>
              )}
              <div>
                <p className="etiqueta">Anotación</p>
                {d.anotacion ? (
                  <p className="whitespace-pre-wrap text-slate-700">
                    <TextoWhatsapp texto={d.anotacion} />
                  </p>
                ) : (
                  <button onClick={() => onEditar(d)} className="text-slate-400 hover:text-marca-oscuro">
                    Sin anotación. Tocá para agregar una.
                  </button>
                )}
              </div>
              {d.resumen && (
                <div>
                  <p className="etiqueta flex items-center gap-1">
                    <Sparkles className="size-3" /> Resumen
                  </p>
                  <p className="whitespace-pre-wrap text-slate-600">{d.resumen}</p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Los archivos */}
      {!d.archivos.length ? (
        <button
          onClick={() => entrada.current?.click()}
          className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 p-10 text-sm text-slate-500 hover:border-marca-oscuro hover:text-marca-oscuro"
        >
          <FileUp className="size-8" /> Este documento no tiene archivos. Tocá para agregar (o arrastralos acá).
        </button>
      ) : unico ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-sm text-slate-600">
              {unico.nombre} · {tamano(unico.bytes)}
            </p>
            {sePuedeCopiar(unico) && (
              <Boton chico icono={copiado === unico.id ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} onClick={() => void copiar(unico)} title={queCopia(unico)}>
                {unico.tipo === "pdf" ? "Copiar 1.ª hoja" : "Copiar"}
              </Boton>
            )}
            <Boton chico icono={<Download className="size-3.5" />} onClick={() => descargar(unico)}>
              Descargar
            </Boton>
            {puedeCompartirArchivos() && (
              <Boton chico icono={<Share2 className="size-3.5" />} cargando={compartiendo} onClick={() => void compartir([unico])}>
                Compartir
              </Boton>
            )}
          </div>
          <VistaArchivo a={unico} />
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <p className="mr-auto text-sm text-slate-500">
              {d.archivos.length} archivos · {tamano(d.bytes)}
            </p>
            {d.archivos.length > CON_BUSCADOR && (
              <div className="relative order-last w-full sm:order-none sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                <input className="campo pl-9" placeholder="Buscar un archivo…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
              </div>
            )}
            <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 shadow-sm">
              {(
                [
                  [false, Grid2x2, "Miniaturas grandes"],
                  [true, Grid3x3, "Miniaturas chicas"],
                ] as const
              ).map(([c, Icono, texto]) => (
                <button
                  key={texto}
                  onClick={() => setVista({ chicas: c, datos: verDatos })}
                  aria-label={texto}
                  title={texto}
                  className={`flex size-9 items-center justify-center rounded-md ${chicas === c ? "bg-marca-suave text-marca-profundo" : "text-slate-400 hover:text-slate-700"}`}
                >
                  <Icono className="size-4" />
                </button>
              ))}
            </div>
          </div>
          {!visibles.length ? (
            <p className="py-8 text-center text-sm text-slate-500">Ningún archivo se llama así.</p>
          ) : (
            <div className={`grid gap-2 sm:gap-3 ${chicas ? "grid-cols-3 sm:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6"}`}>
              {visibles.map((a, i) => (
                <TarjetaArchivo key={a.id} a={a} chica={chicas} copiado={copiado === a.id} onAbrir={() => setGrande(i)} onCopiar={() => void copiar(a)} acciones={accionesDe(a, quitar, (x) => void compartir(x))} />
              ))}
            </div>
          )}
        </>
      )}

      <p className="mt-6 text-xs text-slate-400">Actualizado {fechaHora(d.actualizadoEn)}</p>

      {grande !== null && visibles[grande] && (
        <VistaGrande
          archivos={visibles}
          actual={grande}
          onIr={setGrande}
          onCerrar={() => setGrande(null)}
          copiado={copiado}
          onCopiar={(a) => void copiar(a)}
          onCompartir={(a) => void compartir([a])}
        />
      )}

      {arrastrando && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-marca-oscuro/10 md:pl-60">
          <div className="rounded-2xl border-2 border-dashed border-marca-oscuro bg-white px-8 py-6 text-center shadow-xl">
            <FileUp className="mx-auto mb-2 size-8 text-marca-oscuro" />
            <p className="font-semibold text-slate-800">Soltalos para sumarlos</p>
            <p className="text-sm text-slate-500">Van a «{d.nombre}»</p>
          </div>
        </div>
      )}
    </div>
  );
}

/** Un archivo en la cuadrícula: la miniatura (se abre grande), Copiar a mano y el resto en el menú. */
function TarjetaArchivo({
  a,
  chica,
  copiado,
  onAbrir,
  onCopiar,
  acciones,
}: {
  a: ArchivoDoc;
  chica: boolean;
  copiado: boolean;
  onAbrir: () => void;
  onCopiar: () => void;
  acciones: Parameters<typeof MenuAcciones>[0]["acciones"];
}) {
  const Icono = ICONO_TIPO[a.tipo];
  return (
    <div className="tarjeta group relative flex flex-col overflow-hidden">
      <button onClick={onAbrir} className="block aspect-square w-full overflow-hidden bg-slate-50" title={`Ver ${a.nombre}`}>
        {a.conMini ? (
          <img src={urlArchivo(a.id, { mini: true })} alt="" loading="lazy" className="size-full object-cover object-top transition group-hover:scale-[1.03]" />
        ) : (
          <span className="flex size-full items-center justify-center">
            <Icono className="size-1/3 text-slate-300" />
          </span>
        )}
      </button>
      {sePuedeCopiar(a) && (
        <button
          onClick={onCopiar}
          className={`absolute right-1.5 top-1.5 flex items-center justify-center rounded-lg shadow-sm backdrop-blur ${chica ? "size-8" : "size-9"} ${copiado ? "bg-marca-oscuro text-white" : "bg-white/90 text-slate-700 hover:bg-white"}`}
          aria-label={`Copiar ${a.nombre}`}
          title={queCopia(a)}
        >
          {copiado ? <Check className="size-4" /> : <Copy className="size-4" />}
        </button>
      )}
      {a.tipo === "pdf" && <span className="absolute left-1.5 top-1.5 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">PDF</span>}
      <div className={`flex items-center gap-1 ${chica ? "py-1 pl-2 pr-0.5" : "py-1.5 pl-2.5 pr-0.5"}`}>
        <div className="min-w-0 flex-1">
          <p className={`truncate font-medium text-slate-700 ${chica ? "text-[11px]" : "text-xs"}`} title={a.nombre}>
            {a.nombre}
          </p>
          {!chica && <p className="text-[11px] text-slate-400">{tamano(a.bytes)}</p>}
        </div>
        <MenuAcciones acciones={acciones} etiqueta={`Acciones de ${a.nombre}`} />
      </div>
    </div>
  );
}

/** Un archivo grande, a pantalla completa: flechas (o deslizar) para el anterior y el siguiente, Esc para volver. */
function VistaGrande({
  archivos,
  actual,
  onIr,
  onCerrar,
  copiado,
  onCopiar,
  onCompartir,
}: {
  archivos: ArchivoDoc[];
  actual: number;
  onIr: (i: number) => void;
  onCerrar: () => void;
  copiado: number | null;
  onCopiar: (a: ArchivoDoc) => void;
  onCompartir: (a: ArchivoDoc) => void;
}) {
  const a = archivos[actual];
  const hay = archivos.length > 1;
  const ir = useCallback((paso: number) => onIr((actual + paso + archivos.length) % archivos.length), [actual, archivos.length, onIr]);
  const toque = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCerrar();
      else if (e.key === "ArrowRight" && hay) ir(1);
      else if (e.key === "ArrowLeft" && hay) ir(-1);
    };
    window.addEventListener("keydown", tecla);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", tecla);
      document.body.style.overflow = "";
    };
  }, [ir, hay, onCerrar]);

  const fin = (e: TouchEvent) => {
    const t = toque.current;
    toque.current = null;
    if (!t || !hay || e.currentTarget.querySelector("[data-zoom]")) return;
    const dx = e.changedTouches[0].clientX - t.x;
    const dy = e.changedTouches[0].clientY - t.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) ir(dx < 0 ? 1 : -1);
  };
  const boton = "flex size-10 shrink-0 items-center justify-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white";

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950" role="dialog" aria-label={a.nombre}>
      <div className="flex items-center gap-1 px-2 py-2 sm:px-4">
        <div className="min-w-0 flex-1 pl-2">
          <p className="truncate text-sm font-medium text-white">{a.nombre}</p>
          <p className="text-xs text-white/50">
            {hay ? `${actual + 1} de ${archivos.length} · ` : ""}
            {tamano(a.bytes)}
          </p>
        </div>
        {sePuedeCopiar(a) && (
          <button onClick={() => onCopiar(a)} className={boton} aria-label={queCopia(a)} title={queCopia(a)}>
            {copiado === a.id ? <Check className="size-5 text-emerald-300" /> : <Copy className="size-5" />}
          </button>
        )}
        <button onClick={() => descargar(a)} className={boton} aria-label="Descargar" title="Descargar">
          <Download className="size-5" />
        </button>
        {puedeCompartirArchivos() && (
          <button onClick={() => onCompartir(a)} className={boton} aria-label="Compartir" title="Compartir">
            <Share2 className="size-5" />
          </button>
        )}
        <button onClick={onCerrar} className={boton} aria-label="Cerrar" title="Volver a la cuadrícula (Esc)">
          <X className="size-6" />
        </button>
      </div>
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-3 sm:px-16"
        onTouchStart={(e) => (toque.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
        onTouchEnd={fin}
      >
        <VistaArchivo key={a.id} a={a} lleno />
        {hay && (
          <>
            <button onClick={() => ir(-1)} className="absolute left-2 top-1/2 hidden size-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:flex" aria-label="Anterior">
              <ChevronLeft className="size-7" />
            </button>
            <button onClick={() => ir(1)} className="absolute right-2 top-1/2 hidden size-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:flex" aria-label="Siguiente">
              <ChevronRight className="size-7" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
