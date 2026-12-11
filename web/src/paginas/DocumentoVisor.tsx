import { useState } from "react";
import { CalendarClock, Download, ExternalLink, Folder, Link2, Pencil, Share2, Sparkles, Trash2 } from "lucide-react";
import { TextoWhatsapp } from "../componentes/Editor";
import { Boton, Cargando, Insignia, Modal, useAccion } from "../componentes/ui";
import { del } from "../lib/api";
import { ICONO_TIPO, tamano, urlArchivo, vencimiento } from "../lib/documentos";
import { fechaHora } from "../lib/fechas";
import type { ArchivoDoc, DocumentoVista } from "../lib/tipos";
import { useDatos } from "../lib/vivo";

const enCelular = () => window.matchMedia("(max-width: 767px)").matches;
const puedeCompartirArchivos = () => typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([], "x.pdf", { type: "application/pdf" })] });

/** Un archivo como se ve: foto con zoom, PDF (en la compu, adentro; en el celular, la primera página y «Abrir»), video, audio o descargar. */
function VistaArchivo({ a }: { a: ArchivoDoc }) {
  const [zoom, setZoom] = useState(false);
  const url = urlArchivo(a.id);
  if (a.tipo === "imagen")
    return (
      <div className={`max-h-[70vh] overflow-auto rounded-lg border border-slate-200 bg-slate-50 ${zoom ? "cursor-zoom-out" : "cursor-zoom-in"}`} onClick={() => setZoom(!zoom)}>
        <img src={url} alt={a.nombre} className={zoom ? "w-[200%] max-w-none" : "mx-auto max-h-[70vh] w-auto max-w-full"} />
      </div>
    );
  if (a.tipo === "pdf" && !enCelular()) return <iframe src={url} title={a.nombre} className="h-[70vh] w-full rounded-lg border border-slate-200" />;
  if (a.tipo === "video") return <video src={url} controls playsInline className="max-h-[70vh] w-full rounded-lg bg-black" />;
  if (a.tipo === "audio")
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-6">
        <audio src={url} controls className="w-full" />
      </div>
    );
  const Icono = ICONO_TIPO[a.tipo];
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-6 text-center">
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

/** Ver un documento: sus archivos de un lado y, del otro (abajo en el celular), la anotación y los datos. */
export function VisorDocumento({ id, onEditar, onCerrar }: { id: number; onEditar: (d: DocumentoVista) => void; onCerrar: () => void }) {
  const { datos: d, error } = useDatos<DocumentoVista>(`/api/documentos/${id}`, ["documentos"]);
  const [actual, setActual] = useState(0);
  const [compartiendo, setCompartiendo] = useState(false);
  const accion = useAccion();
  const a = d?.archivos[Math.min(actual, d.archivos.length - 1)];
  const v = d && vencimiento(d);

  const compartir = async () => {
    if (!d) return;
    setCompartiendo(true);
    try {
      const archivos = await Promise.all(
        d.archivos.map(async (x) => new File([await (await fetch(urlArchivo(x.id), { credentials: "same-origin" })).blob()], x.nombre, { type: x.mime })),
      );
      await navigator.share({ title: d.nombre, files: archivos });
    } catch {
      // Cerró el menú de compartir: no es un error.
    }
    setCompartiendo(false);
  };
  const aLaPapelera = async () => {
    if (d && confirm(`¿Mandar «${d.nombre}» a la papelera? Queda 30 días por si te arrepentís.`) && (await accion(() => del(`/api/documentos/${d.id}`), "Mandado a la papelera"))) onCerrar();
  };

  return (
    <Modal
      abierto
      onCerrar={onCerrar}
      titulo={d?.nombre ?? "Documento"}
      ancho="max-w-6xl"
      pie={
        d && (
          <div className="flex w-full flex-wrap gap-2">
            <Boton variante="primario" icono={<Pencil className="size-4" />} onClick={() => onEditar(d)}>
              Editar
            </Boton>
            {a && (
              <a
                href={urlArchivo(a.id, { descargar: true })}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50"
              >
                <Download className="size-4" /> Descargar
              </a>
            )}
            {!!d.archivos.length && puedeCompartirArchivos() && (
              <Boton icono={<Share2 className="size-4" />} cargando={compartiendo} onClick={() => void compartir()}>
                Compartir
              </Boton>
            )}
            <Boton variante="peligro" icono={<Trash2 className="size-4" />} className="sm:ml-auto" onClick={() => void aLaPapelera()}>
              A la papelera
            </Boton>
          </div>
        )
      }
    >
      {!d ? (
        error ? <p className="py-10 text-center text-sm text-red-600">{error}</p> : <Cargando />
      ) : (
        <div className="grid gap-5 md:grid-cols-[1fr_320px]">
          <div className="space-y-2">
            {a ? <VistaArchivo key={a.id} a={a} /> : <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-400">Este documento no tiene archivos.</p>}
            {d.archivos.length > 1 && (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {d.archivos.map((x, i) => {
                  const Icono = ICONO_TIPO[x.tipo];
                  return (
                    <button
                      key={x.id}
                      onClick={() => setActual(i)}
                      title={x.nombre}
                      className={`flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border-2 bg-slate-50 ${x.id === a?.id ? "border-marca-oscuro" : "border-transparent"}`}
                    >
                      {x.conMini ? <img src={urlArchivo(x.id, { mini: true })} alt="" className="size-full object-cover object-top" /> : <Icono className="size-6 text-slate-400" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-1.5">
              {d.carpeta && (
                <Insignia>
                  <Folder className="size-3" /> {d.carpeta}
                </Insignia>
              )}
              {d.etiquetas.map((e) => (
                <Insignia key={e} className="bg-marca-suave text-marca-profundo">
                  {e}
                </Insignia>
              ))}
            </div>
            {v && (
              <div className={`flex items-start gap-2 rounded-lg px-3 py-2 ${v.clase}`}>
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
            <p className="text-xs text-slate-400">
              {d.archivos.length} {d.archivos.length === 1 ? "archivo" : "archivos"} · {tamano(d.bytes)} · actualizado {fechaHora(d.actualizadoEn)}
            </p>
          </div>
        </div>
      )}
    </Modal>
  );
}
