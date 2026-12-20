import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useNavigate, useParams } from "react-router";
import { ArrowLeft, Bookmark, ChevronLeft, ChevronRight, List, Maximize, Minimize, MoveHorizontal, Search, Shrink, Type, X } from "lucide-react";
import { api, del, post, put } from "../lib/api";
import type { ColorMarca, Libro, MarcaLibro, PosicionLibro, PreferenciasLector } from "../lib/tipos";
import { useCambios } from "../lib/vivo";
import { Ajustes } from "../lector/Ajustes";
import { BotonLector } from "../lector/BotonLector";
import { PanelBuscar, type Busqueda } from "../lector/Buscar";
import { temaDeAhora, TEMAS_LECTOR } from "../lector/estilo";
import { abrirEpub, abrirTxt, ErrorLibro, type EntradaIndice, type FuenteLibro } from "../lector/fuentes";
import { BarraSeleccion, CajaDefinicion, EditorMarca, ListaMarcas, type Definicion } from "../lector/Marcas";
import type { EstadoLectura, Eventos, Motor, Seleccion } from "../lector/motor";
import { Paginador } from "../lector/paginador";
import { abrirPdf, ClavePdf, LectorPdf, portadaPdf, type PdfAbierto } from "../lector/pdf";
import { anotarPendiente, posicionPendiente, type Pendiente } from "../lector/sinConexion";

// El lector: el libro a pantalla completa, en el tema elegido, con los menús que aparecen al tocar el medio.

type LibroAbierto = Libro & {
  marcas: MarcaLibro[];
  preferencias: PreferenciasLector;
};

/** Cada dispositivo se reconoce, para no saltar con lo que él mismo guardó. */
const DISPOSITIVO = (() => {
  try {
    const ya = localStorage.getItem("memolucas-dispositivo");
    if (ya) return ya;
    const nuevo = Math.random().toString(36).slice(2, 12);
    localStorage.setItem("memolucas-dispositivo", nuevo);
    return nuevo;
  } catch {
    return Math.random().toString(36).slice(2, 12);
  }
})();
const porLugar = (a: MarcaLibro, b: MarcaLibro) => a.progreso - b.progreso || a.id - b.id;
/** «¿Qué significa?» va con hasta 3 palabras. */
const esPalabra = (t: string) => t.length <= 60 && t.split(/\s+/).length <= 3;

/** El tamaño de letra va aparte en el celular y en pantallas grandes. */
const esCelular = () => Math.min(window.screen.width, window.screen.height) < 600;
const claveTamano = () => (esCelular() ? "tamanoCelular" : "tamanoGrande");

/** Dónde empieza: lo leído sin conexión en este dispositivo, si es más nuevo que lo guardado en el servidor. */
function inicioDe(l: Libro): PosicionLibro {
  const local = posicionPendiente(l.id);
  if (local && (!l.abiertoEn || local.en > Date.parse(l.abiertoEn))) return local.posicion;
  return l.posicion ?? { s: 0, f: 0 };
}

/** Un libro listo para leer, del formato que sea: su índice y cómo armar el lector en la pantalla. */
type Abierto = {
  indice: EntradaIndice[];
  crear: (contenedor: HTMLElement, ev: Eventos) => Motor;
  cerrar: () => void;
};

const deTexto = (f: FuenteLibro): Abierto => ({
  indice: f.indice,
  crear: (c, ev) => new Paginador(c, f, ev),
  cerrar: f.cerrar,
});
const dePdf = (p: PdfAbierto): Abierto => ({
  indice: p.indice,
  crear: (c, ev) => new LectorPdf(c, p.doc, ev),
  cerrar: p.cerrar,
});

/** El título que trae el PDF adentro, si sirve (muchos dicen «Microsoft Word - doc1.docx»). */
const tituloUtil = (t: string) => t.length >= 3 && !/\.(pdf|docx?|odt|rtf|indd|tex|qxd)\b|^microsoft|untitled|sin t[ií]tulo|^documento\s*\d*$/i.test(t);

/** La primera hoja del PDF como tapa (y su título y autor), la primera vez que se abre. */
async function subirPortadaPdf(id: number, pdf: PdfAbierto) {
  const imagen = await portadaPdf(pdf.doc);
  if (!imagen) return;
  const f = new FormData();
  // Los campos van antes del archivo: el servidor los lee al llegar a él.
  if (tituloUtil(pdf.titulo)) f.append("titulo", pdf.titulo);
  if (pdf.autor) f.append("autor", pdf.autor);
  f.append("archivo", imagen, "portada.webp");
  await api(`/api/libros/${id}/portada`, { formulario: f });
}

/** El archivo del libro, con lo que va bajando (los libros grandes tardan). */
async function bajar(id: number, avance: (n: number) => void): Promise<Uint8Array> {
  const r = await fetch(`/api/libros/${id}/archivo`, {
    credentials: "same-origin",
  });
  if (!r.ok || !r.body) throw new ErrorLibro("No se pudo bajar el libro.");
  const total = Number(r.headers.get("content-length")) || 0;
  const partes: Uint8Array[] = [];
  let llevado = 0;
  const lector = r.body.getReader();
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    partes.push(value);
    llevado += value.length;
    if (total) avance(llevado / total);
  }
  const datos = new Uint8Array(llevado);
  let p = 0;
  for (const parte of partes) {
    datos.set(parte, p);
    p += parte.length;
  }
  return datos;
}

export function Lector() {
  const id = Number(useParams().id);
  const navegar = useNavigate();
  const [libro, setLibro] = useState<LibroAbierto | null>(null);
  const [prefs, setPrefs] = useState<PreferenciasLector | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bajado, setBajado] = useState(0);
  const [abierto, setAbierto] = useState<Abierto | null>(null);
  /** El PDF pide contraseña (o la que se puso no era). */
  const [pideClave, setPideClave] = useState<{ incorrecta: boolean } | null>(null);
  const [clave, setClave] = useState("");
  const [anchoPdf, setAnchoPdf] = useState(false);
  const datosPdf = useRef<Uint8Array | null>(null);
  const [estado, setEstado] = useState<EstadoLectura | null>(null);
  const [menus, setMenus] = useState(true);
  const [panel, setPanel] = useState<"indice" | "ajustes" | "buscar" | null>(null);
  const [pestana, setPestana] = useState<"capitulos" | "marcador" | "subrayado">("capitulos");
  const [marcas, setMarcas] = useState<MarcaLibro[]>([]);
  const [seleccion, setSeleccion] = useState<Seleccion | null>(null);
  const [editando, setEditando] = useState<{
    id: number;
    conNota: boolean;
  } | null>(null);
  const [definicion, setDefinicion] = useState<{
    sel: Seleccion;
    resultado: Definicion | null;
    error: string | null;
  } | null>(null);
  const [busqueda, setBusqueda] = useState<Busqueda>({
    texto: "",
    resultados: null,
    actual: null,
  });
  const [pellizco, setPellizco] = useState<number | null>(null);
  const [completa, setCompleta] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const contenedor = useRef<HTMLDivElement>(null);
  const paginador = useRef<Motor | null>(null);
  const [reloj, setReloj] = useState(() => Date.now());

  // El libro y el archivo.
  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const l = await api<LibroAbierto>(`/api/libros/${id}`);
        if (!vivo) return;
        setLibro(l);
        setPrefs(l.preferencias);
        setMarcas(l.marcas);
        const datos = await bajar(id, (n) => vivo && setBajado(n));
        if (l.formato !== "pdf") {
          const f = l.formato === "epub" ? await abrirEpub(datos) : abrirTxt(datos);
          if (vivo) setAbierto(deTexto(f));
          return;
        }
        datosPdf.current = datos;
        const pdf = await abrirPdf(datos);
        if (!vivo) return pdf.cerrar();
        setAbierto(dePdf(pdf));
        if (!l.conPortada) void subirPortadaPdf(id, pdf).catch(() => {});
      } catch (e) {
        if (!vivo) return;
        if (e instanceof ClavePdf) setPideClave({ incorrecta: false });
        else setError(e instanceof Error ? e.message : "No se pudo abrir el libro.");
      }
    })();
    return () => {
      vivo = false;
    };
  }, [id]);

  const abrirConClave = async () => {
    if (!datosPdf.current) return;
    try {
      const pdf = await abrirPdf(datosPdf.current, clave);
      setPideClave(null);
      setAbierto(dePdf(pdf));
      if (libro && !libro.conPortada) void subirPortadaPdf(id, pdf).catch(() => {});
    } catch (e) {
      if (e instanceof ClavePdf) setPideClave({ incorrecta: e.incorrecta });
      else setError(e instanceof Error ? e.message : "No se pudo abrir el libro.");
    }
  };

  // El tema de Noche automático cambia solo a la hora.
  useEffect(() => {
    const t = setInterval(() => setReloj(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const tema = prefs ? temaDeAhora(prefs, new Date(reloj)) : "sepia";
  const tamano = prefs ? prefs[claveTamano()] : 20;

  // Guardar dónde quedó: un rato después de pasar de página, y enseguida al irse.
  // Sin conexión queda anotado en el dispositivo y se manda cuando vuelve.
  const pendiente = useRef<Pendiente | null>(null);
  const guardar = useCallback(
    (keepalive = false) => {
      const p = pendiente.current;
      if (!p) return;
      pendiente.current = null;
      void fetch(`/api/libros/${id}/posicion`, {
        method: "PUT",
        credentials: "same-origin",
        keepalive,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ posicion: p.posicion, progreso: p.progreso, dispositivo: DISPOSITIVO }),
      }).then(
        (r) => r.ok && anotarPendiente(id, null),
        () => {
          pendiente.current ??= p;
          anotarPendiente(id, p);
        },
      );
    },
    [id],
  );
  const espera = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alCambiar = useCallback(
    (e: EstadoLectura) => {
      setEstado(e);
      pendiente.current = { posicion: e.posicion, progreso: e.progreso, en: Date.now() };
      clearTimeout(espera.current);
      espera.current = setTimeout(() => guardar(), 1500);
    },
    [guardar],
  );
  useEffect(() => {
    const irse = () => document.visibilityState === "hidden" && guardar(true);
    const cerrar = () => guardar(true);
    const volvio = () => {
      pendiente.current ??= posicionPendiente(id);
      guardar();
    };
    document.addEventListener("visibilitychange", irse);
    window.addEventListener("pagehide", cerrar);
    window.addEventListener("online", volvio);
    return () => {
      document.removeEventListener("visibilitychange", irse);
      window.removeEventListener("pagehide", cerrar);
      window.removeEventListener("online", volvio);
      guardar(true);
    };
  }, [guardar, id]);

  // El paginador, una vez que el libro está abierto.
  const ajustesRef = useRef({ prefs, tema, tamano });
  ajustesRef.current = { prefs, tema, tamano };
  useEffect(() => {
    if (!abierto || !contenedor.current || !libro) return;
    const p = abierto.crear(contenedor.current, {
      alCambiar,
      alTocarCentro: () => setMenus((m) => !m),
      alPellizcar: (factor, terminado) => {
        const base = ajustesRef.current.tamano;
        const nuevo = Math.round(Math.min(44, Math.max(12, base * factor)));
        if (!terminado) return setPellizco(nuevo);
        setPellizco(null);
        if (nuevo !== base) cambiarPrefs({ [claveTamano()]: nuevo });
      },
      alSeleccionar: (s) => {
        setSeleccion(s);
        // Marcar otra cosa cierra la definición; soltar la marca, no (se cierra con la cruz).
        if (s) setDefinicion(null);
      },
      alTocarMarca: (id) => setEditando({ id, conNota: false }),
    });
    paginador.current = p;
    const a = ajustesRef.current;
    void p.configurar({ preferencias: a.prefs!, tema: a.tema, tamano: a.tamano }, inicioDe(libro));
    setTimeout(() => setMenus(false), 2500);
    return () => {
      p.destruir();
      abierto.cerrar();
      paginador.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);

  // Los subrayados y lo buscado, pintados sobre el texto.
  const buscado = busqueda.resultados?.length ? busqueda.texto : null;
  useEffect(() => {
    paginador.current?.pintar(
      marcas.flatMap((m) => (m.tipo === "subrayado" && m.color ? [{ id: m.id, color: m.color, posicion: m.posicion }] : [])),
      buscado,
    );
  }, [marcas, buscado, abierto]);

  // Cambió el tema, la letra o el tamaño: se rearma sin perder el lugar.
  useEffect(() => {
    if (prefs && paginador.current) void paginador.current.configurar({ preferencias: prefs, tema, tamano });
  }, [prefs, tema, tamano]);

  // Las preferencias se guardan (las mismas en todos los dispositivos).
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const esperaPrefs = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cambiarPrefs = useCallback((c: Partial<PreferenciasLector>) => {
    setPrefs((p) => (p ? { ...p, ...c } : p));
    clearTimeout(esperaPrefs.current);
    esperaPrefs.current = setTimeout(() => prefsRef.current && void put("/api/libros/preferencias", prefsRef.current).catch(() => {}), 600);
  }, []);

  // Lo que pasa en otro dispositivo: si sigue leyendo allá, acá salta al mismo lugar.
  // Las marcas también: lo que se subraya en un dispositivo aparece en el otro.
  useCambios(["libros"], (_t, datos) => {
    const d = datos as {
      id?: number;
      posicion?: Libro["posicion"];
      dispositivo?: string;
      preferencias?: boolean;
    } | null;
    if (d?.preferencias) void api<LibroAbierto>(`/api/libros/${id}`).then((l) => setPrefs(l.preferencias));
    if (d?.id === id && !d.posicion) void api<LibroAbierto>(`/api/libros/${id}`).then((l) => setMarcas(l.marcas));
    if (d?.id === id && d.posicion && d.dispositivo !== DISPOSITIVO && paginador.current) {
      void paginador.current.ir(d.posicion);
      setAviso("Seguiste en otro dispositivo: te llevé hasta ahí.");
      setTimeout(() => setAviso(null), 3500);
    }
  });

  // Teclas desde la página (fuera del libro) y la pantalla que no se apaga mientras leés.
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (panel) setPanel(null);
        else if (editando) setEditando(null);
        else if (definicion || seleccion) {
          setDefinicion(null);
          setSeleccion(null);
          paginador.current?.limpiarSeleccion();
        }
        return;
      }
      if (!panel && !editando) paginador.current?.tecla(e);
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [panel, editando, definicion, seleccion]);
  useEffect(() => {
    let bloqueo: WakeLockSentinel | null = null;
    const pedir = () =>
      document.visibilityState === "visible" &&
      navigator.wakeLock
        ?.request("screen")
        .then((b) => (bloqueo = b))
        .catch(() => {});
    void pedir();
    document.addEventListener("visibilitychange", pedir);
    return () => {
      document.removeEventListener("visibilitychange", pedir);
      void bloqueo?.release();
    };
  }, []);
  useEffect(() => {
    const cambio = () => setCompleta(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", cambio);
    return () => document.removeEventListener("fullscreenchange", cambio);
  }, []);
  // Los menús se esconden solos.
  useEffect(() => {
    if (!menus || panel) return;
    const t = setTimeout(() => setMenus(false), 5000);
    return () => clearTimeout(t);
  }, [menus, panel, estado]);

  const avisar = useCallback((texto: string) => {
    setAviso(texto);
    setTimeout(() => setAviso(null), 3500);
  }, []);
  const fallo = (e: unknown) => avisar(e instanceof Error ? e.message : "No se pudo guardar.");

  // ── Subrayados, notas y marcadores ──
  const sumarMarca = (m: MarcaLibro) => setMarcas((ms) => [...ms.filter((x) => x.id !== m.id), m].sort(porLugar));
  const olvidarSeleccion = () => {
    paginador.current?.limpiarSeleccion();
    setSeleccion(null);
    setDefinicion(null);
  };
  const subrayar = async (color: ColorMarca, conNota: boolean) => {
    const s = seleccion;
    if (!s || !estado) return;
    olvidarSeleccion();
    try {
      const m = await post<MarcaLibro>(`/api/libros/${id}/marcas`, {
        tipo: "subrayado",
        color,
        posicion: s.posicion,
        progreso: estado.progreso,
        cita: s.texto,
      });
      sumarMarca(m);
      if (conNota) setEditando({ id: m.id, conNota: true });
    } catch (e) {
      fallo(e);
    }
  };
  const cambiarMarca = async (marca: MarcaLibro, c: { color?: ColorMarca; nota?: string }) => {
    sumarMarca({ ...marca, ...c });
    await put<MarcaLibro>(`/api/libros/marcas/${marca.id}`, c).then(sumarMarca, fallo);
  };
  const borrarMarca = async (marca: MarcaLibro) => {
    if (marca.nota && !confirm("¿Borrar este subrayado y su nota?")) return;
    setMarcas((ms) => ms.filter((x) => x.id !== marca.id));
    setEditando(null);
    await del(`/api/libros/marcas/${marca.id}`).catch((e) => {
      sumarMarca(marca);
      fallo(e);
    });
  };
  const marcadorAca = useMemo(() => (estado && paginador.current ? marcas.find((m) => m.tipo === "marcador" && paginador.current!.estaEnPagina(m.posicion)) : undefined), [estado, marcas]);
  const alternarMarcador = async () => {
    if (!estado || !paginador.current) return;
    if (marcadorAca) return borrarMarca(marcadorAca);
    try {
      sumarMarca(
        await post<MarcaLibro>(`/api/libros/${id}/marcas`, {
          tipo: "marcador",
          posicion: estado.posicion,
          progreso: estado.progreso,
          cita: paginador.current.textoDePagina(),
        }),
      );
    } catch (e) {
      fallo(e);
    }
  };
  const aNotas = () => post(`/api/libros/${id}/a-notas`).then(() => avisar("Listo: tus subrayados quedaron en una nota nueva, en Notas."), fallo);
  const definir = async () => {
    const s = seleccion;
    if (!s || !libro) return;
    setDefinicion({ sel: s, resultado: null, error: null });
    try {
      const r = await post<Definicion>("/api/libros/definir", {
        palabra: s.texto,
        frase: s.frase,
        libro: libro.titulo,
      });
      setDefinicion((d) => (d?.sel === s ? { ...d, resultado: r } : d));
    } catch (e) {
      setDefinicion((d) =>
        d?.sel === s
          ? {
              ...d,
              error: e instanceof Error ? e.message : "No se pudo preguntar.",
            }
          : d,
      );
    }
  };
  const copiar = () => {
    const t = seleccion?.texto;
    olvidarSeleccion();
    if (t)
      void navigator.clipboard.writeText(t).then(
        () => avisar("Copiado."),
        () => avisar("No se pudo copiar."),
      );
  };

  // ── Buscar ──
  const turnoBusqueda = useRef(0);
  const esperaBusqueda = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const escribirBusqueda = (texto: string) => {
    const turno = ++turnoBusqueda.current;
    setBusqueda({ texto, resultados: null, actual: null });
    clearTimeout(esperaBusqueda.current);
    if (texto.trim().length < 2) return;
    esperaBusqueda.current = setTimeout(async () => {
      const resultados = (await paginador.current?.buscar(texto)) ?? [];
      if (turno === turnoBusqueda.current) setBusqueda({ texto, resultados, actual: null });
    }, 350);
  };
  const elegirResultado = (n: number) => {
    const e = busqueda.resultados?.[n];
    if (!e) return;
    setBusqueda((b) => ({ ...b, actual: n }));
    void paginador.current?.irAEncontrado(e, busqueda.texto);
    setPanel(null);
    setMenus(false);
  };
  const cerrarBusqueda = () => {
    turnoBusqueda.current++;
    setBusqueda({ texto: "", resultados: null, actual: null });
  };

  const colores = TEMAS_LECTOR[tema];
  const variables = useMemo(
    () =>
      ({
        "--l-fondo": colores.fondo,
        "--l-texto": colores.texto,
        "--l-suave": colores.suave,
        "--l-borde": colores.borde,
        background: colores.fondo,
        color: colores.texto,
      }) as CSSProperties,
    [colores],
  );
  const entradaDe = useCallback((seccion: number) => (abierto ? [...abierto.indice].reverse().find((e) => e.seccion <= seccion) : undefined), [abierto]);
  const esPdf = libro?.formato === "pdf";
  const capitulo = estado ? entradaDe(estado.seccion) : undefined;
  const enBusqueda = buscado && !panel && busqueda.actual !== null && busqueda.resultados ? { n: busqueda.actual, total: busqueda.resultados.length } : null;
  const editada = editando ? marcas.find((m) => m.id === editando.id) : undefined;
  const abrirIndice = (p: typeof pestana) => {
    setPestana(p);
    setPanel("indice");
  };
  const pantallaCompleta = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});

  return (
    <div className="fixed inset-0 z-50 overflow-hidden select-none" style={variables}>
      {/* La página. Tocar los márgenes también pasa de página. */}
      <div ref={contenedor} className="absolute inset-0">
        {/* El lomo del libro abierto, entre las dos páginas. */}
        {estado?.dosPaginas && !esPdf && (
          <div
            className="pointer-events-none absolute inset-y-6 left-1/2 w-16 -translate-x-1/2"
            style={{
              background: `linear-gradient(90deg, transparent, ${colores.lomo} 48%, ${colores.lomo} 52%, transparent)`,
            }}
          />
        )}
        {/* La cinta del marcador, en la esquina de la página marcada. */}
        {marcadorAca && (
          <div
            className="pointer-events-none absolute top-0 right-6 h-9 w-5"
            style={{
              background: colores.enlace,
              clipPath: "polygon(0 0,100% 0,100% 100%,50% 72%,0 100%)",
              opacity: 0.8,
            }}
          />
        )}
      </div>

      {/* Lo de siempre, chiquito y tenue: el capítulo arriba y la página abajo. */}
      {estado && !menus && (
        <>
          <p className="pointer-events-none absolute inset-x-0 top-3 truncate px-16 text-center text-xs text-[var(--l-suave)] opacity-80">{capitulo?.titulo ?? libro?.titulo}</p>
          <p className={`pointer-events-none absolute inset-x-0 bottom-3 text-center ${enBusqueda ? "invisible" : ""} text-xs text-[var(--l-suave)] opacity-80 tabular-nums`}>
            {estado.paginaLibro} de {estado.paginasLibro} · {Math.round(estado.progreso * 100)} %
          </p>
        </>
      )}

      {/* El brillo propio: oscurece más que el mínimo del celular. */}
      {prefs && prefs.brillo < 100 && <div className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: ((100 - prefs.brillo) / 100) * 0.75 }} />}

      {!abierto && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center">
          {pideClave && !error ? (
            <form
              className="w-full max-w-xs space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void abrirConClave();
              }}
            >
              <p className="font-serif text-xl">{libro?.titulo}</p>
              <p className="text-sm">{pideClave.incorrecta ? "La contraseña no es esa. Probá de nuevo." : "Este PDF tiene contraseña. Ponela para abrirlo (no se guarda)."}</p>
              <input
                type="password"
                autoFocus
                value={clave}
                onChange={(e) => setClave(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[var(--l-borde)] bg-transparent px-3 text-center outline-none focus:border-[var(--l-suave)]"
                aria-label="Contraseña del PDF"
              />
              <div className="flex gap-2">
                <button type="button" className="min-h-11 flex-1 rounded-lg px-3 text-sm text-[var(--l-suave)]" onClick={() => navegar("/libros")}>
                  Volver
                </button>
                <button type="submit" className="min-h-11 flex-1 rounded-lg border border-[var(--l-texto)] px-3 text-sm font-semibold">
                  Abrir
                </button>
              </div>
            </form>
          ) : error ? (
            <div className="max-w-sm space-y-4">
              <p className="text-lg">{error}</p>
              <button className="rounded-lg border border-[var(--l-borde)] px-4 py-2" onClick={() => navegar("/libros")}>
                Volver a Libros
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="font-serif text-xl">{libro?.titulo ?? "Abriendo…"}</p>
              <div className="mx-auto h-1 w-48 overflow-hidden rounded bg-[var(--l-borde)]">
                <div className="h-full bg-[var(--l-suave)] transition-all" style={{ width: `${Math.max(5, bajado * 100)}%` }} />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Menú de arriba */}
      <div
        className={`absolute inset-x-0 top-0 flex items-center gap-1 border-b border-[var(--l-borde)] px-2 pt-[env(safe-area-inset-top)] transition duration-200 ${menus ? "translate-y-0 opacity-100" : "pointer-events-none -translate-y-full opacity-0"}`}
        style={{ background: colores.fondo }}
      >
        <BotonLector titulo="Volver a Libros" onClick={() => navegar("/libros")}>
          <ArrowLeft className="size-5" />
        </BotonLector>
        <div className="min-w-0 flex-1 px-1">
          <p className="truncate text-sm font-semibold">{libro?.titulo}</p>
          {libro?.autor && <p className="truncate text-xs text-[var(--l-suave)]">{libro.autor}</p>}
        </div>
        <BotonLector titulo="Buscar en el libro" onClick={() => setPanel("buscar")}>
          <Search className="size-5" />
        </BotonLector>
        <BotonLector titulo="Índice, marcadores y subrayados" onClick={() => abrirIndice(pestana)}>
          <List className="size-5" />
        </BotonLector>
        <BotonLector titulo={marcadorAca ? "Sacar el marcador de esta página" : "Marcar esta página"} activo={!!marcadorAca} onClick={() => void alternarMarcador()}>
          <Bookmark className="size-5" fill={marcadorAca ? "currentColor" : "none"} />
        </BotonLector>
        {esPdf && (
          <BotonLector
            titulo={anchoPdf ? "Ver la página entera" : "Ajustar al ancho"}
            activo={anchoPdf}
            onClick={() => {
              setAnchoPdf(!anchoPdf);
              paginador.current?.ajustarAlAncho?.(!anchoPdf);
            }}
          >
            {anchoPdf ? <Shrink className="size-5" /> : <MoveHorizontal className="size-5" />}
          </BotonLector>
        )}
        <BotonLector titulo={esPdf ? "Tema y brillo" : "Letra y tema"} onClick={() => setPanel("ajustes")}>
          <Type className="size-5" />
        </BotonLector>
        {document.fullscreenEnabled && (
          <BotonLector titulo={completa ? "Salir de pantalla completa" : "Pantalla completa"} onClick={pantallaCompleta}>
            {completa ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
          </BotonLector>
        )}
      </div>

      {/* Menú de abajo: la barra de avance y cuánto falta */}
      <div
        className={`absolute inset-x-0 bottom-0 space-y-1 border-t border-[var(--l-borde)] px-4 pt-2 pb-[max(.75rem,env(safe-area-inset-bottom))] transition duration-200 ${menus && estado ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-full opacity-0"}`}
        style={{ background: colores.fondo }}
      >
        {estado && (
          <>
            <input
              type="range"
              min={0}
              max={1000}
              value={Math.round(estado.progreso * 1000)}
              onChange={(e) => void paginador.current?.irAProgreso(Number(e.target.value) / 1000)}
              className="w-full accent-[var(--l-texto)]"
              aria-label="Avance en el libro"
            />
            <div className="flex justify-between gap-3 text-xs text-[var(--l-suave)] tabular-nums">
              <span className="truncate">{capitulo?.titulo ?? `Parte ${estado.seccion + 1}`}</span>
              <span className="shrink-0">
                Pág. {estado.paginaLibro} de {estado.paginasLibro} · {Math.round(estado.progreso * 100)} %
                {estado.minutosCapitulo !== null && ` · ${estado.minutosCapitulo <= 1 ? "menos de 1 min" : `~${estado.minutosCapitulo} min`} del capítulo`}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Lo buscado: ir a la aparición anterior o siguiente sin abrir la lista. */}
      {enBusqueda && (
        <div
          className={`absolute left-1/2 flex -translate-x-1/2 items-center rounded-full border border-[var(--l-borde)] text-sm shadow-sm transition-all ${menus ? "bottom-24" : "bottom-1"}`}
          style={{ background: colores.fondo }}
        >
          <BotonLector chico titulo="Anterior" onClick={() => elegirResultado(Math.max(0, enBusqueda.n - 1))}>
            <ChevronLeft className="size-5" />
          </BotonLector>
          <button type="button" className="min-h-9 px-1 tabular-nums" onClick={() => setPanel("buscar")}>
            «{busqueda.texto.trim()}» {enBusqueda.n + 1} de {enBusqueda.total}
          </button>
          <BotonLector chico titulo="Siguiente" onClick={() => elegirResultado(Math.min(enBusqueda.total - 1, enBusqueda.n + 1))}>
            <ChevronRight className="size-5" />
          </BotonLector>
          <BotonLector chico titulo="Terminar de buscar" onClick={cerrarBusqueda}>
            <X className="size-4" />
          </BotonLector>
        </div>
      )}

      {seleccion && !definicion && !panel && (
        <BarraSeleccion sel={seleccion} subrayar={(c, n) => void subrayar(c, n)} definir={esPalabra(seleccion.texto) ? () => void definir() : null} copiar={copiar} />
      )}
      {definicion && <CajaDefinicion {...definicion} cerrar={olvidarSeleccion} />}
      {editada && editando && (
        <EditorMarca
          key={editada.id}
          marca={editada}
          conNota={editando.conNota}
          cambiar={(c) => void cambiarMarca(editada, c)}
          borrar={() => void borrarMarca(editada)}
          cerrar={() => setEditando(null)}
        />
      )}

      {pellizco !== null && (
        <div
          className="pointer-events-none absolute top-1/2 left-1/2 -translate-1/2 rounded-xl border border-[var(--l-borde)] px-5 py-3 font-serif text-2xl shadow-lg"
          style={{ background: colores.fondo }}
        >
          Aa {pellizco}
        </div>
      )}
      {aviso && (
        <div className="pointer-events-none absolute bottom-20 left-1/2 -translate-x-1/2 rounded-lg border border-[var(--l-borde)] px-4 py-2 text-sm shadow" style={{ background: colores.fondo }}>
          {aviso}
        </div>
      )}

      {/* Paneles: el índice a la izquierda y los ajustes a la derecha (abajo en el celular). */}
      {panel && (
        <div className="absolute inset-0 bg-black/25" onClick={() => setPanel(null)}>
          <aside
            onClick={(e) => e.stopPropagation()}
            className={`absolute flex flex-col border-[var(--l-borde)] shadow-2xl ${panel !== "ajustes" ? "inset-y-0 left-0 w-[min(22rem,88vw)] border-r" : "inset-x-0 bottom-0 max-h-[80vh] rounded-t-2xl border-t sm:inset-x-auto sm:top-0 sm:right-0 sm:bottom-0 sm:max-h-none sm:w-96 sm:rounded-none sm:border-t-0 sm:border-l"}`}
            style={{ background: colores.fondo }}
          >
            <div className="flex items-center justify-between px-4 pt-[max(.75rem,env(safe-area-inset-top))] pb-2">
              <p className="font-semibold">
                {
                  {
                    indice: "Índice",
                    ajustes: esPdf ? "Tema y brillo" : "Letra y tema",
                    buscar: "Buscar en el libro",
                  }[panel]
                }
              </p>
              <BotonLector titulo="Cerrar" onClick={() => setPanel(null)}>
                <X className="size-5" />
              </BotonLector>
            </div>
            {panel === "indice" && (
              <div className="mx-4 mb-2 flex rounded-lg border border-[var(--l-borde)] p-0.5 text-sm">
                {(
                  [
                    ["capitulos", "Capítulos"],
                    ["marcador", "Marcadores"],
                    ["subrayado", "Subrayados"],
                  ] as const
                )
                  .filter(([p]) => !esPdf || p !== "subrayado")
                  .map(([p, nombre]) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPestana(p)}
                      className={`min-h-9 flex-1 rounded-md ${pestana === p ? "font-semibold" : "text-[var(--l-suave)]"}`}
                      style={{
                        background: pestana === p ? colores.borde : undefined,
                      }}
                    >
                      {nombre}
                      {p !== "capitulos" && marcas.some((m) => m.tipo === p) && <span className="ml-1 text-xs tabular-nums">{marcas.filter((m) => m.tipo === p).length}</span>}
                    </button>
                  ))}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {panel === "buscar" && <PanelBuscar busqueda={busqueda} escribir={escribirBusqueda} elegir={elegirResultado} capituloDe={(s) => entradaDe(s)?.titulo ?? null} />}
              {panel === "indice" && pestana !== "capitulos" && (
                <ListaMarcas
                  marcas={marcas}
                  tipo={pestana}
                  capituloDe={(m) => entradaDe(m.posicion.s)?.titulo ?? null}
                  ir={(m) => {
                    void paginador.current?.ir(m.posicion);
                    setPanel(null);
                    setMenus(false);
                  }}
                  editar={(m) => {
                    setPanel(null);
                    setEditando({ id: m.id, conNota: false });
                  }}
                  borrar={(m) => void borrarMarca(m)}
                  aNotas={() => void aNotas()}
                />
              )}
              {panel === "ajustes" && prefs && <Ajustes pdf={esPdf} p={prefs} tamano={tamano} cambiar={cambiarPrefs} cambiarTamano={(t) => cambiarPrefs({ [claveTamano()]: t })} />}
              {panel === "indice" && pestana === "capitulos" && abierto && (
                <nav className="-mx-2">
                  {abierto.indice.length === 0 && <p className="px-2 text-sm text-[var(--l-suave)]">Este libro no trae índice. Usá la barra de abajo para moverte.</p>}
                  {abierto.indice.map((e, i) => (
                    <button
                      key={i}
                      onClick={() => {
                        void paginador.current?.irA(e.seccion, e.ancla);
                        setPanel(null);
                        setMenus(false);
                      }}
                      className={`block w-full rounded-lg px-2 py-2.5 text-left text-sm leading-snug ${capitulo === e ? "font-semibold" : "text-[var(--l-suave)]"}`}
                      style={{
                        paddingLeft: `${0.5 + e.nivel * 1}rem`,
                        background: capitulo === e ? colores.borde : undefined,
                      }}
                    >
                      {e.titulo}
                    </button>
                  ))}
                </nav>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
