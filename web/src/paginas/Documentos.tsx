import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { ArrowDown, ArrowUp, Camera, FileUp, Files, Folder, FolderCog, FolderOpen, HardDrive, Images, LayoutGrid, List, Lock, Plus, RotateCcw, Search, Trash2, Upload, X } from "lucide-react";
import { Boton, Cargando, Deslizable, Encabezado, Insignia, MenuAcciones, Modal, useAccion, Vacio } from "../componentes/ui";
import { del, post, put } from "../lib/api";
import { ICONO_TIPO, leerCompartidos, portada, tamano, urlArchivo, vencimiento } from "../lib/documentos";
import { fechaCorta, haceCuanto } from "../lib/fechas";
import { useRecordado } from "../lib/recordado";
import type { CatalogoDocumentos, DocumentoVista } from "../lib/tipos";
import { useDatos } from "../lib/vivo";
import { EditorDocumento } from "./DocumentoEditor";
import { VisorDocumento } from "./DocumentoVisor";

const DIAS_PAPELERA = 30;
const tactil = () => window.matchMedia("(pointer: coarse)").matches;

/** Los filtros que van en la dirección (si salís y volvés, siguen). */
const FILTROS = ["q", "carpeta", "etiqueta", "vence", "fijo", "papelera"] as const;

type Editando = { doc: DocumentoVista | null; archivos?: File[]; pista?: string };

export function Documentos() {
  const [params, setParams] = useSearchParams();
  const cambiar = useCallback(
    (cambios: Record<string, string | null>) =>
      setParams(
        (p) => {
          const n = new URLSearchParams(p);
          for (const [k, v] of Object.entries(cambios)) v ? n.set(k, v) : n.delete(k);
          return n;
        },
        { replace: true },
      ),
    [setParams],
  );
  const consulta = new URLSearchParams(FILTROS.flatMap((k) => (params.get(k) ? [[k, params.get(k)!]] : []))).toString();
  const papelera = params.get("papelera") === "1";
  const { datos: docs, error } = useDatos<DocumentoVista[]>(`/api/documentos${consulta ? `?${consulta}` : ""}`, ["documentos"]);
  const { datos: cat } = useDatos<CatalogoDocumentos>("/api/documentos/catalogo", ["documentos", "pagos"]);
  const [{ vista }, setVista] = useRecordado("documentos-vista", { vista: "grilla" as "grilla" | "lista" });
  const [editando, setEditando] = useState<Editando | null>(null);
  const [carpetas, setCarpetas] = useState(false);
  const [elegir, setElegir] = useState(false);
  const [arrastrando, setArrastrando] = useState(false);
  const accion = useAccion();

  // Búsqueda: espera a que dejes de escribir.
  const [q, setQ] = useState(params.get("q") ?? "");
  useEffect(() => {
    const t = setTimeout(() => cambiar({ q: q.trim() || null }), 300);
    return () => clearTimeout(t);
  }, [q, cambiar]);

  const ver = Number(params.get("ver")) || null;
  const carpetaFiltro = Number(params.get("carpeta")) || undefined;

  // Abrir un documento suma un paso al historial (el «atrás» del celular vuelve a la lista) y, al volver, la lista
  // queda donde estaba.
  const lugarLista = useRef(0);
  const abrir = (id: number) => {
    lugarLista.current = window.scrollY;
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.set("ver", String(id));
      return n;
    });
  };
  useEffect(() => {
    if (!ver) requestAnimationFrame(() => window.scrollTo(0, lugarLista.current));
  }, [ver]);

  // Lo que llegó con «Compartir → Memolucas».
  useEffect(() => {
    if (params.get("compartido") !== "1") return;
    cambiar({ compartido: null });
    void leerCompartidos().then(({ archivos, texto }) => (archivos.length || texto) && setEditando({ doc: null, archivos, pista: texto }));
  }, [params, cambiar]);

  // Lo que mandaste a guardar desde otra pantalla (un Word pegado en el chat de Pagos, por ejemplo).
  const { state, pathname, search } = useLocation();
  const navegar = useNavigate();
  useEffect(() => {
    const archivos = (state as { archivos?: File[] } | null)?.archivos;
    if (!archivos?.length) return;
    navegar(pathname + search, { replace: true, state: null });
    setEditando({ doc: null, archivos });
  }, [state, pathname, search, navegar]);

  const nuevos = (archivos: File[]) => {
    setElegir(false);
    if (archivos.length) setEditando({ doc: null, archivos });
  };
  const entradas = { camara: useRef<HTMLInputElement>(null), galeria: useRef<HTMLInputElement>(null), archivos: useRef<HTMLInputElement>(null) };
  const subir = () => (tactil() ? setElegir(true) : entradas.archivos.current?.click());

  const soltar = (e: DragEvent) => {
    e.preventDefault();
    setArrastrando(false);
    if (!papelera) nuevos([...e.dataTransfer.files]);
  };

  const fijoNombre = params.get("fijo") && cat?.conceptos.find((c) => c.id === Number(params.get("fijo")))?.nombre;
  const hayFiltros = FILTROS.some((k) => k !== "papelera" && params.get(k));

  return (
    <div
      onDragOver={(e) => {
        if (!papelera && e.dataTransfer.types.includes("Files")) (e.preventDefault(), setArrastrando(true));
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setArrastrando(false)}
      onDrop={soltar}
      className="relative min-h-[60vh]"
    >
      {ver ? (
        <VisorDocumento id={ver} onCerrar={() => cambiar({ ver: null })} onEditar={(d) => setEditando({ doc: d })} onAgregar={(d, archivos) => setEditando({ doc: d, archivos })} />
      ) : (
        <>
          <Encabezado
            titulo={papelera ? "Papelera de Documentos" : "Documentos"}
            subtitulo={
              papelera ? (
                `Se borran del todo a los ${DIAS_PAPELERA} días.`
              ) : (
                <span className="inline-flex items-center gap-1">
                  <Lock className="size-3.5" /> Se guardan cifrados. Pedile al bot: «mandame el DNI» o «¿cuándo vence el seguro?»
                </span>
              )
            }
            acciones={
              papelera ? (
                <>
                  <Boton onClick={() => cambiar({ papelera: null })}>Volver</Boton>
                  {!!docs?.length && (
                    <Boton
                      variante="peligro"
                      icono={<Trash2 className="size-4" />}
                      onClick={() => confirm("¿Vaciar la papelera? Se borran del todo, con sus archivos.") && void accion(() => del("/api/documentos/papelera"), "Papelera vacía")}
                    >
                      Vaciar
                    </Boton>
                  )}
                </>
              ) : (
                <>
                  <Boton icono={<FolderCog className="size-4" />} onClick={() => setCarpetas(true)}>
                    Carpetas
                  </Boton>
                  <Boton variante="primario" icono={<Upload className="size-4" />} onClick={subir}>
                    Subir
                  </Boton>
                </>
              )
            }
          />

          {!papelera && (
            <div className="mb-4 space-y-3">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                  <input className="campo pl-9" placeholder="Buscar: nombre, etiqueta, anotación o lo que dice adentro…" value={q} onChange={(e) => setQ(e.target.value)} />
                </div>
                <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 shadow-sm">
                  {(
                    [
                      ["grilla", LayoutGrid, "Tarjetas"],
                      ["lista", List, "Lista"],
                    ] as const
                  ).map(([v, Icono, texto]) => (
                    <button
                      key={v}
                      onClick={() => setVista({ vista: v })}
                      aria-label={texto}
                      title={texto}
                      className={`flex size-9 items-center justify-center rounded-md ${vista === v ? "bg-marca-suave text-marca-profundo" : "text-slate-400 hover:text-slate-700"}`}
                    >
                      <Icono className="size-4" />
                    </button>
                  ))}
                </div>
              </div>
              {cat && (
                <Deslizable className="gap-1.5 sm:flex-wrap">
                  <Chip activo={!params.get("carpeta")} onClick={() => cambiar({ carpeta: null })}>
                    Todas
                  </Chip>
                  {cat.carpetas
                    .filter((c) => c.cantidad || carpetaFiltro === c.id)
                    .map((c) => (
                      <Chip key={c.id} activo={carpetaFiltro === c.id} onClick={() => cambiar({ carpeta: String(c.id) })}>
                        {c.nombre} <span className="opacity-60">{c.cantidad}</span>
                      </Chip>
                    ))}
                  {!!cat.sinCarpeta && (
                    <Chip activo={params.get("carpeta") === "sin"} onClick={() => cambiar({ carpeta: "sin" })}>
                      Sin carpeta <span className="opacity-60">{cat.sinCarpeta}</span>
                    </Chip>
                  )}
                  <span className="mx-1 w-px shrink-0 bg-slate-200" />
                  <Chip activo={params.get("vence") === "pronto"} onClick={() => cambiar({ vence: params.get("vence") === "pronto" ? null : "pronto" })} alerta>
                    Vence pronto
                  </Chip>
                  {!!cat.etiquetas.length && (
                    <select
                      className={`shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium ${params.get("etiqueta") ? "border-marca-oscuro bg-marca-oscuro text-white" : "border-slate-200 bg-white text-slate-600"}`}
                      value={params.get("etiqueta") ?? ""}
                      onChange={(e) => cambiar({ etiqueta: e.target.value || null })}
                      aria-label="Etiqueta"
                    >
                      <option value="">Etiqueta…</option>
                      {cat.etiquetas.map((e) => (
                        <option key={e.nombre} value={e.nombre}>
                          {e.nombre} ({e.cantidad})
                        </option>
                      ))}
                    </select>
                  )}
                </Deslizable>
              )}
              {fijoNombre && (
                <div className="flex items-center gap-2 rounded-lg bg-marca-suave px-3 py-2 text-sm text-marca-profundo">
                  Vinculados al pago <b>{fijoNombre}</b>
                  <button onClick={() => cambiar({ fijo: null })} className="ml-auto rounded p-1 hover:bg-white/60" aria-label="Quitar filtro">
                    <X className="size-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {!docs ? (
            error ? <p className="text-sm text-red-600">{error}</p> : <Cargando />
          ) : !docs.length ? (
            <div className="tarjeta">
              {papelera ? (
                <Vacio icono={<Trash2 className="size-10" />} titulo="La papelera está vacía" />
              ) : (
                <Vacio
                  icono={<FolderOpen className="size-10" />}
                  titulo={hayFiltros ? "No hay resultados" : "Todavía no guardaste documentos"}
                  texto={
                    hayFiltros
                      ? "Probá con otra palabra o sacá algún filtro."
                      : "Subí fotos, PDF o cualquier archivo (también arrastrándolos acá). O mandáselos al bot por WhatsApp con «guardalo en documentos»."
                  }
                  accion={
                    !hayFiltros && (
                      <Boton variante="primario" icono={<Upload className="size-4" />} onClick={subir}>
                        Subir el primero
                      </Boton>
                    )
                  }
                />
              )}
            </div>
          ) : papelera ? (
            <Papelera docs={docs} />
          ) : vista === "grilla" ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4">
              {docs.map((d) => (
                <TarjetaDoc key={d.id} d={d} onVer={() => abrir(d.id)} />
              ))}
            </div>
          ) : (
            <div className="tarjeta divide-y divide-slate-100">
              {docs.map((d) => (
                <FilaDoc key={d.id} d={d} onVer={() => abrir(d.id)} />
              ))}
            </div>
          )}

          {!papelera && cat && (
            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
              <span className={`inline-flex items-center gap-1 ${cat.espacio.alerta ? "font-medium text-amber-700" : ""}`}>
                <HardDrive className="size-3.5" />
                {tamano(cat.espacio.bytes)} en {cat.espacio.documentos} {cat.espacio.documentos === 1 ? "documento" : "documentos"}
                {cat.espacio.discoLibre !== null && ` · quedan ${tamano(cat.espacio.discoLibre)} libres en el servidor`}
                {cat.espacio.alerta && " (poco espacio)"}
              </span>
              <button onClick={() => cambiar({ papelera: "1" })} className="inline-flex items-center gap-1 hover:text-slate-800">
                <Trash2 className="size-3.5" /> Papelera
              </button>
            </div>
          )}

        </>
      )}

      {arrastrando && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-marca-oscuro/10 md:pl-60">
          <div className="rounded-2xl border-2 border-dashed border-marca-oscuro bg-white px-8 py-6 text-center shadow-xl">
            <FileUp className="mx-auto mb-2 size-8 text-marca-oscuro" />
            <p className="font-semibold text-slate-800">Soltalos para guardarlos</p>
            <p className="text-sm text-slate-500">Van todos en un mismo documento</p>
          </div>
        </div>
      )}

      {/* Elegir de dónde (celular) */}
      <Modal abierto={elegir} onCerrar={() => setElegir(false)} titulo="Subir documento" ancho="max-w-sm">
        <div className="grid gap-2">
          {(
            [
              ["camara", Camera, "Sacar una foto", "Con la cámara"],
              ["galeria", Images, "Elegir de la galería", "Fotos y videos"],
              ["archivos", Files, "Elegir archivos", "PDF, Word, Excel, lo que sea"],
            ] as const
          ).map(([k, Icono, texto, ayuda]) => (
            <button key={k} onClick={() => entradas[k].current?.click()} className="flex items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 text-left hover:bg-slate-50">
              <Icono className="size-6 text-marca-oscuro" />
              <span>
                <span className="block text-sm font-semibold text-slate-800">{texto}</span>
                <span className="block text-xs text-slate-500">{ayuda}</span>
              </span>
            </button>
          ))}
        </div>
      </Modal>
      {(
        [
          ["camara", "image/*", "environment"],
          ["galeria", "image/*,video/*", undefined],
          ["archivos", undefined, undefined],
        ] as const
      ).map(([k, accept, capture]) => (
        <input
          key={k}
          ref={entradas[k]}
          type="file"
          multiple={k !== "camara"}
          accept={accept}
          capture={capture}
          className="hidden"
          onChange={(e) => {
            const archivos = [...(e.target.files ?? [])];
            e.target.value = "";
            nuevos(archivos);
          }}
        />
      ))}

      {editando && cat && (
        <EditorDocumento
          doc={editando.doc}
          archivosNuevos={editando.archivos}
          pista={editando.pista}
          carpetaInicial={carpetaFiltro}
          catalogo={cat}
          onCerrar={() => setEditando(null)}
          onGuardado={(d) => {
            setEditando(null);
            cambiar({ ver: String(d.id) });
          }}
        />
      )}
      {carpetas && cat && <Carpetas cat={cat} onCerrar={() => setCarpetas(false)} />}
    </div>
  );
}

function Chip({ activo, alerta, onClick, children }: { activo: boolean; alerta?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium ${
        activo ? (alerta ? "border-amber-500 bg-amber-500 text-white" : "border-marca-oscuro bg-marca-oscuro text-white") : "border-slate-200 bg-white text-slate-600"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * Cómo se ve el documento en la lista: con varios archivos, una carpeta con cuántos tiene; con uno, su miniatura (o el
 * ícono de su tipo).
 */
function Miniatura({ d, clase, chica }: { d: DocumentoVista; clase: string; chica?: boolean }) {
  if (d.archivos.length > 1)
    return (
      <div className={`flex items-center justify-center bg-marca-suave/60 ${clase}`}>
        <span className="relative flex size-3/5 max-h-28 items-center justify-center">
          <Folder className="size-full text-marca-oscuro/80" fill="currentColor" strokeWidth={1} />
          <span className={`absolute inset-x-0 top-[55%] -translate-y-1/2 text-center font-bold text-white ${chica ? "text-[10px]" : "text-lg"}`}>{d.archivos.length}</span>
        </span>
      </div>
    );
  const p = portada(d);
  const Icono = ICONO_TIPO[d.archivos[0]?.tipo ?? "otro"];
  return (
    <div className={`flex items-center justify-center overflow-hidden bg-slate-50 ${clase}`}>
      {p ? <img src={urlArchivo(p.id, { mini: true })} alt="" loading="lazy" className="size-full object-cover object-top" /> : <Icono className="size-1/3 max-h-10 max-w-10 text-slate-300" />}
    </div>
  );
}

function TarjetaDoc({ d, onVer }: { d: DocumentoVista; onVer: () => void }) {
  const v = vencimiento(d);
  return (
    <button onClick={onVer} className="tarjeta flex flex-col overflow-hidden text-left transition hover:border-slate-300 hover:shadow-md">
      <div className="relative">
        <Miniatura d={d} clase="aspect-[4/3] w-full" />
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <span className="line-clamp-2 text-sm font-semibold text-slate-800">{d.nombre}</span>
        {(d.carpeta || d.archivos.length > 1) && <span className="truncate text-xs text-slate-500">{[d.archivos.length > 1 && `${d.archivos.length} archivos`, d.carpeta].filter(Boolean).join(" · ")}</span>}
        {(v || d.etiquetas.length > 0) && (
          <div className="mt-auto flex flex-wrap gap-1 pt-1">
            {v && <Insignia className={v.clase}>{v.texto}</Insignia>}
            {d.etiquetas.slice(0, v ? 1 : 2).map((e) => (
              <Insignia key={e} className="bg-marca-suave text-marca-profundo">
                {e}
              </Insignia>
            ))}
          </div>
        )}
      </div>
    </button>
  );
}

function FilaDoc({ d, onVer }: { d: DocumentoVista; onVer: () => void }) {
  const v = vencimiento(d);
  return (
    <button onClick={onVer} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50">
      <Miniatura d={d} clase="size-12 shrink-0 rounded-lg border border-slate-200" chica />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-slate-800">{d.nombre}</p>
        <p className="truncate text-xs text-slate-500">
          {[d.carpeta, d.etiquetas.join(", "), `${d.archivos.length} ${d.archivos.length === 1 ? "archivo" : "archivos"} · ${tamano(d.bytes)}`].filter(Boolean).join(" · ")}
        </p>
      </div>
      {v && <Insignia className={`shrink-0 ${v.clase}`}>{v.texto}</Insignia>}
      <span className="hidden shrink-0 text-xs text-slate-400 sm:block">{fechaCorta(d.actualizadoEn)}</span>
    </button>
  );
}

function Papelera({ docs }: { docs: DocumentoVista[] }) {
  const accion = useAccion();
  return (
    <div className="tarjeta divide-y divide-slate-100">
      {docs.map((d) => {
        const quedan = Math.max(0, DIAS_PAPELERA - Math.floor((Date.now() - new Date(d.borradoEn!).getTime()) / 86_400_000));
        return (
          <div key={d.id} className="flex items-center gap-3 px-3 py-2.5">
            <Miniatura d={d} clase="size-12 shrink-0 rounded-lg border border-slate-200 opacity-70" chica />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-slate-700">{d.nombre}</p>
              <p className="text-xs text-slate-500">
                Borrado {haceCuanto(d.borradoEn!)} · se borra del todo en {quedan} {quedan === 1 ? "día" : "días"}
              </p>
            </div>
            <Boton chico icono={<RotateCcw className="size-3.5" />} onClick={() => void accion(() => post(`/api/documentos/${d.id}/restaurar`), "Restaurado")}>
              Restaurar
            </Boton>
            <MenuAcciones
              acciones={[
                {
                  texto: "Borrar del todo",
                  icono: <Trash2 />,
                  peligro: true,
                  onClick: () => confirm(`¿Borrar «${d.nombre}» del todo? No se puede deshacer.`) && void accion(() => del(`/api/documentos/${d.id}/definitivo`), "Borrado"),
                },
              ]}
            />
          </div>
        );
      })}
    </div>
  );
}

/** Crear, renombrar, ordenar y borrar carpetas (los documentos de una carpeta borrada quedan sin carpeta). */
function Carpetas({ cat, onCerrar }: { cat: CatalogoDocumentos; onCerrar: () => void }) {
  const accion = useAccion();
  const [nueva, setNueva] = useState("");
  const ids = cat.carpetas.map((c) => c.id);
  const mover = (i: number, paso: number) => {
    const orden = [...ids];
    [orden[i], orden[i + paso]] = [orden[i + paso], orden[i]];
    void accion(() => put("/api/documentos/carpetas/orden", { ids: orden }));
  };
  const crear = async () => {
    if (nueva.trim() && (await accion(() => post("/api/documentos/carpetas", { nombre: nueva }), "Carpeta creada"))) setNueva("");
  };
  return (
    <Modal abierto onCerrar={onCerrar} titulo="Carpetas" ancho="max-w-md">
      <div className="space-y-1.5">
        {cat.carpetas.map((c, i) => (
          <div key={c.id} className="flex items-center gap-1">
            <input
              className="campo"
              defaultValue={c.nombre}
              aria-label={`Nombre de ${c.nombre}`}
              onBlur={(e) => e.target.value.trim() && e.target.value !== c.nombre && void accion(() => put(`/api/documentos/carpetas/${c.id}`, { nombre: e.target.value }), "Renombrada")}
            />
            <span className="w-8 shrink-0 text-center text-xs text-slate-400" title="Documentos">
              {c.cantidad}
            </span>
            <button disabled={!i} onClick={() => mover(i, -1)} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-30" aria-label="Subir">
              <ArrowUp className="size-4" />
            </button>
            <button
              disabled={i === ids.length - 1}
              onClick={() => mover(i, 1)}
              className="flex size-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-30"
              aria-label="Bajar"
            >
              <ArrowDown className="size-4" />
            </button>
            <button
              onClick={() =>
                confirm(c.cantidad ? `¿Borrar la carpeta «${c.nombre}»? Sus ${c.cantidad} documentos quedan sin carpeta.` : `¿Borrar la carpeta «${c.nombre}»?`) &&
                void accion(() => del(`/api/documentos/carpetas/${c.id}`), "Carpeta borrada")
              }
              className="flex size-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
              aria-label={`Borrar ${c.nombre}`}
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        <div className="flex gap-1.5 pt-2">
          <input className="campo" placeholder="Nueva carpeta" value={nueva} onChange={(e) => setNueva(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void crear()} />
          <Boton icono={<Plus className="size-4" />} disabled={!nueva.trim()} onClick={() => void crear()}>
            Crear
          </Boton>
        </div>
      </div>
    </Modal>
  );
}
