import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { BookOpen, BookOpenCheck, Bookmark, CloudOff, Download, Library, Pencil, Search, Trash2, Upload } from "lucide-react";
import { Boton, Cargando, Encabezado, MenuAcciones, Modal, useAccion, useAviso, Vacio } from "../componentes/ui";
import { api, del, put } from "../lib/api";
import type { Biblioteca, EstanteLibro, Libro } from "../lib/tipos";
import { useDatos } from "../lib/vivo";
import { guardados, guardarEnDispositivo, quitarDelDispositivo, sePuedeGuardar } from "../lector/sinConexion";

// La biblioteca: «Seguir leyendo» arriba y los estantes (se mueven solos al empezar y al terminar un libro).

const ESTANTES: { id: EstanteLibro | "todos"; texto: string }[] = [
  { id: "leyendo", texto: "Leyendo" },
  { id: "por_leer", texto: "Por leer" },
  { id: "leido", texto: "Leídos" },
  { id: "todos", texto: "Todos" },
];
const NOMBRE_ESTANTE: Record<EstanteLibro, string> = { leyendo: "Leyendo", por_leer: "Por leer", leido: "Leídos" };
const sinTildes = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Colores tenues para las tapas que no traen imagen (siempre el mismo para el mismo libro). */
const TAPAS = [
  ["#5b6e5a", "#3f4f3e"],
  ["#7a5c47", "#5a4232"],
  ["#4f6278", "#384658"],
  ["#7b6a4a", "#5b4d33"],
  ["#6b5670", "#4d3d51"],
  ["#5d7270", "#425452"],
];
const tapaDe = (titulo: string) => TAPAS[[...titulo].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TAPAS.length];

export function Tapa({ libro, className = "" }: { libro: Libro; className?: string }) {
  const [falla, setFalla] = useState(false);
  if (libro.conPortada && !falla)
    return <img src={`/api/libros/${libro.id}/portada?v=${libro.id}`} alt="" loading="lazy" onError={() => setFalla(true)} className={`aspect-[2/3] w-full rounded-md object-cover shadow-md ${className}`} />;
  const [a, b] = tapaDe(libro.titulo);
  return (
    <div className={`flex aspect-[2/3] w-full flex-col justify-between overflow-hidden rounded-md p-3 text-left text-[#f3ead8] shadow-md ${className}`} style={{ background: `linear-gradient(160deg, ${a}, ${b})` }}>
      <p className="line-clamp-5 font-serif text-[clamp(.8rem,2.6cqw,1.05rem)] leading-tight font-semibold">{libro.titulo}</p>
      <p className="line-clamp-2 text-[11px] opacity-80">{libro.autor}</p>
    </div>
  );
}

function Avance({ progreso }: { progreso: number }) {
  return (
    <div className="h-1 overflow-hidden rounded bg-slate-200">
      <div className="h-full rounded bg-marca-oscuro" style={{ width: `${Math.max(progreso > 0 ? 3 : 0, progreso * 100)}%` }} />
    </div>
  );
}

export function Libros() {
  const { datos, error } = useDatos<Biblioteca>("/api/libros", ["libros"]);
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState("");
  const [subiendo, setSubiendo] = useState<string | null>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const [editando, setEditando] = useState<Libro | null>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const navegar = useNavigate();
  const accion = useAccion();
  const avisar = useAviso();
  // Los que se pueden leer sin conexión en este dispositivo.
  const [enDispositivo, setEnDispositivo] = useState<Set<number>>(new Set());
  useEffect(() => void guardados().then(setEnDispositivo, () => {}), []);
  const alternarDispositivo = async (l: Libro) => {
    if (enDispositivo.has(l.id)) await accion(() => quitarDelDispositivo(l.id), "Lo saqué de este dispositivo");
    else await accion(() => guardarEnDispositivo(l.id, l.conPortada), "Guardado: lo podés leer sin conexión en este dispositivo");
    setEnDispositivo(await guardados());
  };

  const libros = datos?.libros ?? [];
  const cuenta = (e: EstanteLibro) => libros.filter((l) => l.estante === e).length;
  const estante = (params.get("estante") as EstanteLibro | "todos" | null) ?? (cuenta("leyendo") ? "leyendo" : libros.length ? "todos" : "leyendo");
  const seguir = libros.find((l) => l.estante === "leyendo" && l.abiertoEn);
  const lista = useMemo(() => {
    const clave = sinTildes(q.trim());
    return libros.filter((l) => (clave ? sinTildes(`${l.titulo} ${l.autor}`).includes(clave) : estante === "todos" || l.estante === estante));
  }, [libros, q, estante]);

  async function subir(archivos: File[]) {
    let ultimo: Libro | null = null;
    for (const [i, f] of archivos.entries()) {
      setSubiendo(archivos.length > 1 ? `Subiendo ${i + 1} de ${archivos.length}: ${f.name}` : `Subiendo ${f.name}…`);
      const formulario = new FormData();
      formulario.append("archivo", f);
      try {
        const r = await api<{ libro: Libro; repetido: boolean }>("/api/libros", { formulario });
        ultimo = r.libro;
        avisar(r.repetido ? `«${r.libro.titulo}» ya estaba en tu biblioteca.` : `Listo: «${r.libro.titulo}» está en Por leer.`);
      } catch (e) {
        avisar(`${f.name}: ${e instanceof Error ? e.message : "no se pudo subir"}`, "error");
      }
    }
    setSubiendo(null);
    if (archivos.length === 1 && ultimo) setParams({ estante: ultimo.estante }, { replace: true });
  }
  const soltar = (e: DragEvent) => {
    e.preventDefault();
    setArrastrando(false);
    if (e.dataTransfer.files.length) void subir([...e.dataTransfer.files]);
  };

  if (error && !datos) return <Vacio titulo="No se pudo cargar la biblioteca" texto={error} />;
  if (!datos) return <Cargando />;

  return (
    <div
      className="relative min-h-[60vh]"
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && (e.preventDefault(), setArrastrando(true))}
      onDragLeave={(e) => e.currentTarget === e.target && setArrastrando(false)}
      onDrop={soltar}
    >
      <Encabezado
        titulo="Libros"
        subtitulo="EPUB, PDF y TXT. También podés mandarle el EPUB al bot por WhatsApp."
        acciones={
          <Boton variante="primario" icono={<Upload className="size-4" />} cargando={!!subiendo} onClick={() => entrada.current?.click()}>
            Subir libro
          </Boton>
        }
      />
      <input
        ref={entrada}
        type="file"
        multiple
        hidden
        accept=".epub,.pdf,.txt,application/epub+zip,application/pdf,text/plain"
        onChange={(e) => {
          const archivos = [...(e.target.files ?? [])];
          e.target.value = "";
          if (archivos.length) void subir(archivos);
        }}
      />
      {subiendo && <p className="mb-3 rounded-lg bg-marca-suave px-3 py-2 text-sm text-marca-profundo">{subiendo}</p>}

      {seguir && !q && (
        <Link to={`/libros/${seguir.id}`} className="mb-6 flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:shadow-md">
          <div className="w-20 shrink-0 sm:w-24">
            <Tapa libro={seguir} />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-xs font-semibold tracking-wide text-marca-oscuro uppercase">Seguir leyendo</p>
            <div>
              <p className="line-clamp-2 font-serif text-lg leading-snug font-semibold text-slate-900">{seguir.titulo}</p>
              {seguir.autor && <p className="truncate text-sm text-slate-500">{seguir.autor}</p>}
            </div>
            <Avance progreso={seguir.progreso} />
            <p className="flex items-center gap-1.5 text-sm font-medium text-slate-700">
              <BookOpen className="size-4" /> Seguir · {Math.round(seguir.progreso * 100)} %
            </p>
          </div>
        </Link>
      )}

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">
          {ESTANTES.map((e) => (
            <button
              key={e.id}
              onClick={() => (setQ(""), setParams({ estante: e.id }, { replace: true }))}
              className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium ${!q && estante === e.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
            >
              {e.texto} <span className="opacity-60">{e.id === "todos" ? libros.length : cuenta(e.id)}</span>
            </button>
          ))}
        </div>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <input className="campo pl-9" placeholder="Buscar por título o autor…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {!libros.length ? (
        <Vacio
          icono={<Library className="size-10" />}
          titulo="Todavía no subiste libros"
          texto="Subí un EPUB, un PDF o un TXT (o arrastralo acá). Los libros de Kindle o Google Play con protección no se pueden abrir."
          accion={
            <Boton variante="primario" icono={<Upload className="size-4" />} onClick={() => entrada.current?.click()}>
              Subir libro
            </Boton>
          }
        />
      ) : !lista.length ? (
        <Vacio icono={<Bookmark className="size-10" />} titulo={q ? "No encontré ese libro" : `No hay libros en ${NOMBRE_ESTANTE[estante as EstanteLibro] ?? "este estante"}`} />
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-x-4 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]">
          {lista.map((l) => (
            <li key={l.id} className="group @container relative">
              <button className="block w-full text-left" onClick={() => navegar(`/libros/${l.id}`)} title={`Leer «${l.titulo}»`}>
                <Tapa libro={l} className="transition group-hover:-translate-y-0.5 group-hover:shadow-lg" />
                <p className="mt-2 line-clamp-2 text-sm leading-snug font-medium text-slate-800">{l.titulo}</p>
                {l.autor && <p className="truncate text-xs text-slate-500">{l.autor}</p>}
              </button>
              <div className="mt-1.5 flex items-center gap-2">
                <div className="flex-1">{l.estante === "leido" ? <p className="flex items-center gap-1 text-xs text-marca-oscuro"><BookOpenCheck className="size-3.5" /> Leído</p> : <Avance progreso={l.progreso} />}</div>
                {enDispositivo.has(l.id) && <Download className="size-3.5 shrink-0 text-marca-oscuro" aria-label="Guardado en este dispositivo" />}
                {l.formato !== "epub" && <span className="rounded bg-slate-100 px-1 text-[10px] font-semibold text-slate-500 uppercase">{l.formato}</span>}
                <MenuAcciones
                  acciones={[
                    { texto: "Editar título y autor", icono: <Pencil className="size-4" />, onClick: () => setEditando(l) },
                    ...(Object.keys(NOMBRE_ESTANTE) as EstanteLibro[])
                      .filter((e) => e !== l.estante)
                      .map((e) => ({ texto: `Pasar a ${NOMBRE_ESTANTE[e]}`, icono: <Bookmark className="size-4" />, onClick: () => void accion(() => put(`/api/libros/${l.id}`, { estante: e }), `Pasó a ${NOMBRE_ESTANTE[e]}`) })),
                    sePuedeGuardar() && {
                      texto: enDispositivo.has(l.id) ? "Quitar de este dispositivo" : "Guardar en este dispositivo (leer sin conexión)",
                      icono: enDispositivo.has(l.id) ? <CloudOff className="size-4" /> : <Download className="size-4" />,
                      onClick: () => void alternarDispositivo(l),
                    },
                    {
                      texto: "Borrar",
                      icono: <Trash2 className="size-4" />,
                      peligro: true,
                      onClick: () => confirm(`¿Borrar «${l.titulo}»? Se borra el archivo, dónde quedaste y sus subrayados.`) && void accion(() => Promise.all([del(`/api/libros/${l.id}`), quitarDelDispositivo(l.id)]), "Libro borrado"),
                    },
                  ]}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      {editando && <EditarLibro libro={editando} onCerrar={() => setEditando(null)} />}
      {arrastrando && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center rounded-2xl border-2 border-dashed border-marca bg-marca-suave/70 text-lg font-semibold text-marca-profundo">Soltalo para sumarlo a tu biblioteca</div>
      )}
    </div>
  );
}

function EditarLibro({ libro, onCerrar }: { libro: Libro; onCerrar: () => void }) {
  const [titulo, setTitulo] = useState(libro.titulo);
  const [autor, setAutor] = useState(libro.autor);
  const accion = useAccion();
  const [guardando, setGuardando] = useState(false);
  return (
    <Modal
      abierto
      onCerrar={onCerrar}
      titulo="Editar libro"
      ancho="max-w-md"
      pie={
        <>
          <Boton onClick={onCerrar}>Cancelar</Boton>
          <Boton
            variante="primario"
            cargando={guardando}
            disabled={!titulo.trim()}
            onClick={async () => {
              setGuardando(true);
              const r = await accion(() => put(`/api/libros/${libro.id}`, { titulo, autor }), "Guardado");
              setGuardando(false);
              if (r) onCerrar();
            }}
          >
            Guardar
          </Boton>
        </>
      }
    >
      <div className="space-y-3">
        <label className="block space-y-1 text-sm">
          <span className="font-medium text-slate-700">Título</span>
          <input className="campo" value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={200} />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium text-slate-700">Autor</span>
          <input className="campo" value={autor} onChange={(e) => setAutor(e.target.value)} maxLength={200} />
        </label>
      </div>
    </Modal>
  );
}
