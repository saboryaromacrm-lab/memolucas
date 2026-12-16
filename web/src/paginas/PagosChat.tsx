import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { useNavigate } from "react-router";
import { Check, Eye, FileText, ImageIcon, Loader2, Mic, Paperclip, Pencil, RotateCcw, Send, Sparkles, Square, Wallet, X } from "lucide-react";
import { SE_PUEDE_GRABAR, SOLO_EMOJI, useGrabador } from "../componentes/Asistente";
import { TextoWhatsapp } from "../componentes/Editor";
import { Boton, useAccion, useAviso } from "../componentes/ui";
import { api, del, post, put } from "../lib/api";
import { hora } from "../lib/fechas";
import { plata } from "../lib/numeros";
import { diaMes, nombreMes, soloMes, variacionDe } from "../lib/pagos";
import type { AdjuntoDe, ConfigPagos, FijoPropuesto, ItemPago, MensajeChatPagos, PorMes, PropuestaChat, RespuestaChatPagos, SueltoChat } from "../lib/tipos";
import { useDatos } from "../lib/vivo";
import { ModalFijo } from "./PagosFijo";
import { useArmarConIa } from "./PagosIa";
import { DebajoDelMonto, faltaDe, ModalDelMes, ModalPago, ModalSuelto, type CambiosDelMes } from "./PagosMes";

type Conversacion = { mensajes: MensajeChatPagos[]; items: ItemPago[] };
/** De qué propuesta salió lo que se está haciendo (al guardarlo queda «Hecho»). */
type DePropuesta = { mensajeId: number; indice: number };
/** Lo que se hizo desde el chat, para dejarlo asentado: el texto, los pagos a mostrar y la propuesta que se hizo. */
type Hecho = { texto: string; pagos?: number[]; fijo?: { id: number; periodo: string }; propuesta?: DePropuesta };
/** Lo que vas a mandar: el archivo y su vista previa (las fotos que el navegador puede mostrar). */
type Adjunto = { archivo: File; vista: string | null };
/** Lo que se está mandando. desde: el último mensaje de antes (cuando llega uno más nuevo, ya está el tuyo). */
type Enviando = { texto: string; adjuntos: Adjunto[]; desde: number };

const ADJUNTOS_POR_MENSAJE = 5;
const ADJUNTO_MAX_BYTES = 15 * 1024 ** 2;
/** Lo que lee el chat: fotos (también las del iPhone) y PDF. */
const seLee = (f: File) => f.type === "application/pdf" || (f.type.startsWith("image/") && f.type !== "image/svg+xml") || /\.(heic|heif|pdf)$/i.test(f.name);
const esPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const nombres = (fs: File[]) => fs.map((f) => `«${f.name || "archivo"}»`).join(", ");
const urlAdjunto = (mensajeId: number, indice: number, mini = false) => `/api/pagos/chat/adjuntos/${mensajeId}/${indice}${mini ? "?mini=1" : ""}`;

// Los textos de lo que se hizo (se guardan en la conversación y la IA los ve en la próxima pregunta).
const cual = (i: ItemPago) => `*${i.nombre} · ${i.lugar}*`;
const textoPagado = (i: ItemPago, monto: number, forma: string | undefined, parte: boolean) => {
  // Completo: el monto del mes pasó a ser lo pagado (el resumen de una tarjeta no cambia), comparado con la última vez.
  const v = parte ? null : variacionDe(i, i.resumen ? i.resumen.total : i.pagado + monto);
  return `✅ Listo: ${parte ? "anoté un pago en parte de" : "marqué pagado"} ${cual(i)} (${soloMes(i.periodo)}): ${plata(monto, i.moneda)}${forma ? ` con ${forma}` : ""}.${v ? ` ${v.texto}` : ""}`;
};
/** null: no cambió nada. */
function textoDelMes(i: ItemPago, c: CambiosDelMes) {
  const partes = [
    c.monto !== undefined && `monto ${plata(c.monto, i.moneda)}`,
    c.vence !== undefined && (c.vence ? `vence el ${diaMes(c.vence)}` : "sin vencimiento"),
    c.nota !== undefined && (c.nota.trim() ? `observación «${c.nota.trim()}»` : "sin observación"),
  ].filter(Boolean);
  return partes.length ? `✅ Listo: actualicé ${cual(i)} (${soloMes(i.periodo)}): ${partes.join(", ")}.` : null;
}
const textoSuelto = (i: ItemPago) => `✅ Listo: anoté ${cual(i)}: ${plata(i.monto, i.moneda)}${i.estado === "pagado" ? ", ya pagado" : ", por pagar"}.`;
function textoConcepto(f: FijoPropuesto & { desde: string }, config: ConfigPagos) {
  const lugar = f.lugarNuevo?.nombre ?? config.lugares.find((l) => l.id === f.lugarId)?.nombre;
  return `✅ Listo: creé el concepto *${f.nombre}${lugar ? ` · ${lugar}` : ""}*${f.monto ? ` (${plata(f.monto, f.moneda)})` : ""}, desde ${nombreMes(f.desde).toLowerCase()}.`;
}

const ESTADO: Record<ItemPago["estado"], [string, string]> = {
  pendiente: ["Por pagar", "bg-slate-100 text-slate-600"],
  parcial: ["En parte", "bg-amber-100 text-amber-800"],
  pagado: ["Pagado", "bg-marca-suave text-marca-profundo"],
  omitido: ["No se paga", "bg-slate-100 text-slate-500"],
};

/**
 * El chat de Pagos: le pedís o preguntás lo que sea de tus pagos; contesta con tarjetas (Pagado, Editar, Ver en la
 * lista) y lo que haya que cambiar lo propone con un botón para confirmar. Las fotos y los PDF (pegados, arrastrados o
 * con el clip) van con el mensaje y la IA los lee. periodo y por: lo que estás mirando («este mes»). onCerrar: en el
 * celular, la ✕.
 */
export function PagosChat({ periodo, por, onVer, onCerrar }: { periodo: string; por: PorMes; onVer: (i: ItemPago) => void; onCerrar?: () => void }) {
  const { datos } = useDatos<Conversacion>("/api/pagos/chat", ["mensajes", "pagos"]);
  const ia = useArmarConIa();
  const [texto, setTexto] = useState("");
  const [adjuntos, setAdjuntos] = useState<Adjunto[]>([]);
  const [arrastrando, setArrastrando] = useState(false);
  const [enviando, setEnviando] = useState<Enviando | null>(null);
  const [grande, setGrande] = useState<string | null>(null);
  const [revisando, setRevisando] = useState<DePropuesta | null>(null);
  const [pagar, setPagar] = useState<{ i: ItemPago; de?: DePropuesta; comprobante?: AdjuntoDe } | null>(null);
  const [editar, setEditar] = useState<ItemPago | null>(null);
  const [concepto, setConcepto] = useState<{ fijo: FijoPropuesto; desde: string; de: DePropuesta } | null>(null);
  const [suelto, setSuelto] = useState<{ s: SueltoChat; de: DePropuesta } | null>(null);
  const archivo = useRef<HTMLInputElement>(null);
  const final = useRef<HTMLDivElement>(null);
  const accion = useAccion();
  const avisar = useAviso();
  const navegar = useNavigate();

  const mensajes = datos?.mensajes ?? [];
  const items = new Map((datos?.items ?? []).map((i) => [i.id, i]));
  const forma = (id: number | null) => ia.config?.formas.find((f) => f.id === id)?.nombre;
  useEffect(() => {
    final.current?.scrollIntoView({ block: "end" });
  }, [mensajes.length, enviando]);

  // La respuesta (con sus tarjetas y propuestas) llega con la conversación, que se actualiza sola.
  const enviar = async (pedido: () => Promise<RespuestaChatPagos>, mostrar: Omit<Enviando, "desde">) => {
    setEnviando({ ...mostrar, desde: mensajes.at(-1)?.id ?? 0 });
    await accion(pedido);
    setEnviando(null);
  };
  /** Deja asentado en el chat lo que se hizo (sin preguntarle a la IA). */
  const asentar = (h: Hecho) => void accion(() => post("/api/pagos/chat/hecho", h));
  const escribir = async () => {
    const t = texto.trim();
    if ((!t && !adjuntos.length) || enviando) return;
    const van = adjuntos;
    setTexto("");
    setAdjuntos([]);
    if (!van.length) return enviar(() => post<RespuestaChatPagos>("/api/pagos/chat", { texto: t, periodo, por }), { texto: t, adjuntos: [] });
    const f = new FormData();
    f.append("texto", t);
    f.append("periodo", periodo);
    f.append("por", por);
    for (const a of van) f.append("archivos", a.archivo, a.archivo.name || "captura.png");
    await enviar(() => api<RespuestaChatPagos>("/api/pagos/chat/archivos", { formulario: f }), { texto: t, adjuntos: van });
    for (const a of van) if (a.vista) URL.revokeObjectURL(a.vista);
  };
  const { grabando, alternar } = useGrabador((audio) => {
    const f = new FormData();
    f.append("periodo", periodo);
    f.append("por", por);
    f.append("audio", audio, "audio.webm");
    void enviar(() => api<RespuestaChatPagos>("/api/pagos/chat/audio", { formulario: f }), { texto: "🎙️ Audio", adjuntos: [] });
  });

  /** Suma fotos y PDF al mensaje que vas a mandar (hasta 5); lo demás se puede guardar en Documentos. */
  const sumar = (archivos: File[]) => {
    const otros = archivos.filter((f) => !seLee(f));
    if (otros.length) avisar(`${nombres(otros)}: el chat lee fotos y PDF.`, "error", { texto: "Guardar en Documentos", onClick: () => navegar("/documentos", { state: { archivos: otros } }) });
    const grandes = archivos.filter((f) => seLee(f) && f.size > ADJUNTO_MAX_BYTES);
    if (grandes.length) avisar(`${nombres(grandes)}: pesa${grandes.length > 1 ? "n" : ""} más de ${ADJUNTO_MAX_BYTES / 1024 ** 2} MB.`, "error");
    const van = archivos.filter((f) => seLee(f) && f.size <= ADJUNTO_MAX_BYTES);
    const lugar = ADJUNTOS_POR_MENSAJE - adjuntos.length;
    if (van.length > lugar) avisar(`Van hasta ${ADJUNTOS_POR_MENSAJE} archivos por mensaje.`, "error");
    const nuevos = van.slice(0, Math.max(0, lugar)).map((archivo) => ({ archivo, vista: /^image\/(?!hei[cf])/.test(archivo.type) ? URL.createObjectURL(archivo) : null }));
    if (nuevos.length) setAdjuntos([...adjuntos, ...nuevos]);
  };
  const sacar = (k: number) => {
    const v = adjuntos[k]?.vista;
    if (v) URL.revokeObjectURL(v);
    setAdjuntos(adjuntos.filter((_, j) => j !== k));
  };
  // Pegar una captura (Ctrl+V, o «Pegar» en el celular). Si viene con texto (copiado de un Word, por ejemplo), va el texto.
  const alPegar = (e: ClipboardEvent) => {
    if (e.clipboardData.getData("text/plain") || !e.clipboardData.files.length) return;
    e.preventDefault();
    sumar([...e.clipboardData.files]);
  };
  const alSoltar = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    setArrastrando(false);
    sumar([...e.dataTransfer.files]);
  };

  /** El comprobante que pegaste queda en el pago. */
  const guardarComprobante = async (pagoId: number, c?: AdjuntoDe) => c && accion(() => post("/api/pagos/chat/comprobante", { pagoId, ...c }));
  /** Abre la revisión de la IA con un archivo que mandaste; al aplicarla, la propuesta queda «Hecho». */
  const abrirRevision = async (de: DePropuesta, p: AdjuntoDe) => {
    const m = mensajes.find((x) => x.id === p.mensajeId);
    const a = m?.adjuntos[p.indice];
    if (!m || !a) return avisar("Ese archivo ya no está en el chat.", "error");
    const archivo = await accion(async () => {
      const r = await fetch(urlAdjunto(p.mensajeId, p.indice), { credentials: "same-origin" });
      if (!r.ok) throw new Error("Ese archivo ya no está en el chat.");
      return new File([await r.blob()], a.nombre, { type: a.mime });
    });
    if (archivo && (await ia.armar(m.texto, archivo))) setRevisando(de);
  };

  /** Confirmar lo propuesto: lo simple se hace al toque; crear abre el formulario completado; sin forma, el cuadro Pagado. */
  const confirmar = async (de: DePropuesta, p: PropuestaChat) => {
    if (p.tipo === "revision") return abrirRevision(de, p);
    if (p.tipo === "concepto") return setConcepto({ fijo: p.fijo, desde: p.desde, de });
    if (p.tipo === "suelto") return setSuelto({ s: p.suelto, de });
    if (p.tipo === "lePague") {
      const ok = await accion(() => post(`/api/pagos/cuentas/${p.personaId}/pagos`, { monto: p.monto, fecha: p.fecha, formaId: p.formaId }), "Listo");
      if (ok !== undefined) asentar({ texto: `✅ Listo: ${p.texto.charAt(0).toLowerCase()}${p.texto.slice(1)}.`, propuesta: de });
      return;
    }
    const i = items.get(p.pagoId);
    if (!i) return avisar("Ese pago ya no está.", "error");
    if (p.tipo === "pagar" && !p.formaId) return setPagar({ i, de, comprobante: p.comprobante });
    let pedido: () => Promise<unknown>;
    let texto: string;
    if (p.tipo === "pagar") {
      const monto = p.monto ?? faltaDe(i);
      pedido = () => post(`/api/pagos/${i.id}/pagar`, { fecha: p.fecha, formaId: p.formaId, parcial: p.parcial, ...(p.monto !== null ? { monto: p.monto } : {}) });
      texto = textoPagado(i, monto, forma(p.formaId), p.parcial && monto + 0.5 < faltaDe(i));
    } else if (p.tipo === "reemplazar") {
      pedido = () => put(`/api/pagos/${i.id}/pago`, { monto: p.monto, fecha: p.fecha, formaId: p.formaId, reemplazar: true });
      const v = variacionDe(i, i.resumen ? i.resumen.total : p.monto);
      texto = `✅ Listo: reemplacé el pago de ${cual(i)} (${soloMes(i.periodo)}): ahora es ${plata(p.monto, i.moneda)}${forma(p.formaId) ? ` con ${forma(p.formaId)}` : ""}.${v ? ` ${v.texto}` : ""}`;
    } else if (p.tipo === "monto") {
      const cambios = { ...(p.monto !== null ? { monto: p.monto } : {}), ...(p.vence ? { vence: p.vence } : {}), ...(p.nota !== null ? { nota: p.nota } : {}) };
      pedido = () => put(`/api/pagos/${i.id}`, cambios);
      texto = textoDelMes(i, cambios) ?? `✅ Listo: ${cual(i)} quedó como estaba.`;
    } else {
      pedido = () => post(`/api/pagos/${i.id}/omitir`, { omitido: true });
      texto = `✅ Listo: ${cual(i)} no se paga en ${soloMes(i.periodo)}.`;
    }
    if ((await accion(pedido, "Listo")) === undefined) return;
    if (p.tipo === "pagar" || p.tipo === "reemplazar") await guardarComprobante(i.id, p.comprobante);
    asentar({ texto, pagos: [i.id], propuesta: de });
  };

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden rounded-xl border border-teal-200 bg-white"
      onPaste={alPegar}
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && (e.preventDefault(), setArrastrando(true))}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setArrastrando(false)}
      onDrop={alSoltar}
    >
      {arrastrando && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-marca bg-teal-50/90 text-sm font-semibold text-marca-profundo">
          Soltá acá las fotos o los PDF
        </div>
      )}
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-gradient-to-r from-teal-50 to-white px-4 py-2.5">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-marca-profundo">
          <Sparkles className="size-4" /> Chat de Pagos
        </h2>
        {mensajes.length > 0 && (
          <button
            onClick={() => confirm("¿Empezar una conversación nueva? La de ahora se borra.") && void accion(() => del("/api/pagos/chat"))}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
          >
            <RotateCcw className="size-3.5" /> Nueva conversación
          </button>
        )}
        {onCerrar && (
          <button onClick={onCerrar} aria-label="Cerrar el chat" className="ml-auto rounded-md p-1.5 text-slate-500 hover:bg-slate-100">
            <X className="size-4" />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-slate-50/60 p-3">
        {!mensajes.length && !enviando && (
          <div className="py-6 text-center text-sm text-slate-500">
            Pedime o preguntame lo que sea de tus pagos:
            <div className="mt-2 space-y-1 text-xs italic">
              <div>«Tengo que pagar el alquiler del Express 1 de este mes»</div>
              <div>«¿Qué me falta pagar?»</div>
              <div>«Pagué la luz de casa con Mercado Pago»</div>
            </div>
            <div className="mt-3 text-xs">También podés pegar o arrastrar fotos y PDF: comprobantes, boletas, resúmenes.</div>
          </div>
        )}
        {mensajes.map((m) => (
          <div key={m.id} className="space-y-1.5">
            {m.direccion === "saliente" && SOLO_EMOJI.test(m.texto.trim()) ? (
              <div className="text-xs text-slate-500">
                {m.texto} Hecho · {hora(m.creadoEn)}
              </div>
            ) : (
              <div className={`flex ${m.direccion === "entrante" ? "justify-end" : "justify-start"}`}>
                <div className={`burbuja max-w-[90%] whitespace-pre-wrap text-sm ${m.direccion === "entrante" ? "bg-[#d9fdd3]" : "bg-white"}`}>
                  {m.adjuntos.length > 0 && (
                    <Adjuntos
                      lista={m.adjuntos.map((a, k) => ({ nombre: a.nombre, pdf: a.mime === "application/pdf", mini: a.conMini ? urlAdjunto(m.id, k, true) : null, url: urlAdjunto(m.id, k) }))}
                      onVer={setGrande}
                    />
                  )}
                  {m.texto && <TextoWhatsapp texto={m.texto} />}
                  <div className="mt-0.5 text-right text-[10px] text-slate-400">{hora(m.creadoEn)}</div>
                </div>
              </div>
            )}
            {/* Un pago que tiene una propuesta de pagarlo (o de reemplazar su pago) no va también como tarjeta: confunde con el monto de antes. */}
            {m.pagos.flatMap((id) => {
              const i = items.get(id);
              if (m.propuestas.some((p) => (p.tipo === "pagar" || p.tipo === "reemplazar") && p.pagoId === id)) return [];
              return i ? [<Tarjeta key={id} i={i} por={por} onPagar={() => setPagar({ i })} onEditar={() => setEditar(i)} onVer={() => onVer(i)} />] : [];
            })}
            {m.propuestas.map((p, k) => (
              <div key={k} className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-sm">
                <div className="text-slate-800">{p.texto}</div>
                <div className="mt-2 flex justify-end">
                  {p.hecha ? (
                    <span className="flex items-center gap-1 text-xs font-semibold text-marca-oscuro">
                      <Check className="size-3.5" /> Hecho
                    </span>
                  ) : (
                    <Boton chico variante="primario" icono={<Check className="size-3.5" />} onClick={() => void confirmar({ mensajeId: m.id, indice: k }, p)}>
                      {p.tipo === "concepto" || p.tipo === "suelto" ? "Revisar y guardar" : p.tipo === "pagar" && !p.formaId ? "Elegir con qué y pagar" : "Confirmar"}
                    </Boton>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}
        {enviando && (
          <>
            {!mensajes.some((m) => m.direccion === "entrante" && m.id > enviando.desde) && (
              <div className="flex justify-end">
                <div className="burbuja max-w-[90%] whitespace-pre-wrap bg-[#d9fdd3] text-sm">
                  {enviando.adjuntos.length > 0 && <Adjuntos lista={enviando.adjuntos.map((a) => ({ nombre: a.archivo.name, pdf: esPdf(a.archivo), mini: a.vista, url: null }))} />}
                  {enviando.texto}
                </div>
              </div>
            )}
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="size-4 animate-spin" /> Buscando en tus pagos…
            </div>
          </>
        )}
        {ia.armando && (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Loader2 className="size-4 animate-spin" /> Leyendo el archivo con la IA…
          </div>
        )}
        {ia.mensaje && <p className="text-sm text-amber-700">{ia.mensaje}</p>}
        <div ref={final} />
      </div>

      {adjuntos.length > 0 && (
        <div className="flex gap-2 overflow-x-auto border-t border-slate-100 px-2 pb-1 pr-3 pt-3">
          {adjuntos.map((a, k) => (
            <div key={a.vista ?? `${a.archivo.name}-${k}`} className="relative shrink-0">
              {a.vista ? (
                <img src={a.vista} alt={a.archivo.name} className="size-16 rounded-lg border border-slate-200 object-cover object-top" />
              ) : (
                <div className="flex size-16 flex-col items-center justify-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 px-1 text-[10px] text-slate-600">
                  {esPdf(a.archivo) ? <FileText className="size-5 text-red-500" /> : <ImageIcon className="size-5 text-slate-400" />}
                  <span className="w-full truncate text-center">{a.archivo.name}</span>
                </div>
              )}
              <button
                onClick={() => sacar(k)}
                aria-label={`Sacar ${a.archivo.name}`}
                className="absolute -right-2 -top-2 flex size-6 items-center justify-center rounded-full bg-slate-700 text-white shadow hover:bg-slate-900"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className={`flex items-end gap-1.5 p-2 ${adjuntos.length ? "" : "border-t border-slate-100"}`}>
        <button
          onClick={() => archivo.current?.click()}
          disabled={adjuntos.length >= ADJUNTOS_POR_MENSAJE}
          aria-label="Adjuntar fotos o PDF"
          title="Fotos o PDF (comprobantes, boletas, resúmenes). También podés pegarlos o arrastrarlos."
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-40"
        >
          <Paperclip className="size-5" />
        </button>
        <input ref={archivo} type="file" accept="image/*,application/pdf,.heic,.heif" multiple hidden onChange={(e) => (sumar([...(e.target.files ?? [])]), (e.target.value = ""))} />
        <textarea
          className="campo max-h-32 min-h-10 flex-1 resize-none text-sm"
          rows={1}
          placeholder={grabando ? "Grabando… tocá ■" : adjuntos.length ? "Escribí algo (si querés)…" : "Pedime algo o pegá una captura…"}
          value={texto}
          disabled={grabando}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void escribir();
            }
          }}
        />
        {SE_PUEDE_GRABAR && (
          <button
            onClick={() => void alternar().catch(() => avisar("No pude usar el micrófono: revisá el permiso del navegador.", "error"))}
            disabled={!!enviando}
            aria-label={grabando ? "Terminar y mandar" : "Hablar"}
            className={`flex size-10 shrink-0 items-center justify-center rounded-full ${grabando ? "animate-pulse bg-red-500 text-white" : "border border-slate-300 text-slate-600 hover:bg-slate-50"} disabled:opacity-50`}
          >
            {grabando ? <Square className="size-4" /> : <Mic className="size-5" />}
          </button>
        )}
        <button
          onClick={() => void escribir()}
          disabled={(!texto.trim() && !adjuntos.length) || !!enviando || grabando}
          aria-label="Mandar"
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-marca-oscuro text-white hover:bg-marca-profundo disabled:opacity-40"
        >
          <Send className="size-4" />
        </button>
      </div>

      {/* Al guardar, queda asentado en el chat; al cancelar, nada (la propuesta sigue). */}
      {pagar && ia.config && (
        <ModalPago
          i={pagar.i}
          corregir={false}
          formas={ia.config.formas}
          onCerrar={() => setPagar(null)}
          onGuardado={async (r) => {
            await guardarComprobante(pagar.i.id, pagar.comprobante);
            asentar({ texto: textoPagado(pagar.i, r.monto, forma(r.formaId), r.parte), pagos: [pagar.i.id], propuesta: pagar.de });
          }}
        />
      )}
      {editar && (
        <ModalDelMes
          i={editar}
          onCerrar={() => setEditar(null)}
          onGuardado={(c) => {
            const texto = textoDelMes(editar, c);
            if (texto) asentar({ texto, pagos: [editar.id] });
          }}
        />
      )}
      {concepto && ia.config && (
        <ModalFijo
          fijo={null}
          inicial={concepto.fijo}
          desdeInicial={concepto.desde}
          config={ia.config}
          onCerrar={() => setConcepto(null)}
          onGuardado={(f) => ia.config && asentar({ texto: textoConcepto(f, ia.config), fijo: { id: f.id, periodo: f.desde }, propuesta: concepto.de })}
        />
      )}
      {suelto && ia.config && (
        <ModalSuelto config={ia.config} periodo={periodo} inicial={suelto.s} onCerrar={() => setSuelto(null)} onGuardado={(i) => asentar({ texto: textoSuelto(i), pagos: [i.id], propuesta: suelto.de })} />
      )}
      {ia.ventana(() => revisando && (asentar({ texto: "✅ Listo: cargué lo de la revisión de la IA.", propuesta: revisando }), setRevisando(null)))}
      {grande && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/85 p-4" onClick={() => setGrande(null)}>
          <img src={grande} alt="" className="max-h-full max-w-full rounded-lg object-contain" />
          <button aria-label="Cerrar" className="absolute right-3 top-3 rounded-full bg-white/15 p-2 text-white hover:bg-white/25">
            <X className="size-5" />
          </button>
        </div>
      )}
    </div>
  );
}

/** Las fotos y los PDF de un mensaje: tocás una foto y se ve grande; un PDF se abre aparte. url: null mientras se manda. */
function Adjuntos({ lista, onVer }: { lista: { nombre: string; pdf: boolean; mini: string | null; url: string | null }[]; onVer?: (url: string) => void }) {
  return (
    <div className="mb-1 flex flex-wrap justify-end gap-1">
      {lista.map((a, k) =>
        a.mini && !a.pdf ? (
          <button key={k} type="button" disabled={!a.url} onClick={() => a.url && onVer?.(a.url)} aria-label={`Ver ${a.nombre}`} className="overflow-hidden rounded-lg">
            <img src={a.mini} alt={a.nombre} className="size-28 object-cover object-top" />
          </button>
        ) : a.mini ? (
          <a key={k} href={a.url ?? undefined} target="_blank" rel="noopener" aria-label={`Abrir ${a.nombre}`} className="relative overflow-hidden rounded-lg">
            <img src={a.mini} alt={a.nombre} className="size-28 object-cover object-top" />
            <FileText className="absolute bottom-1 right-1 size-5 rounded bg-white p-0.5 text-red-500 shadow" />
          </a>
        ) : (
          <a key={k} href={a.url ?? undefined} target="_blank" rel="noopener" className="flex max-w-48 items-center gap-1.5 rounded-lg bg-white/70 px-2 py-1.5 text-xs text-slate-700">
            {a.pdf ? <FileText className="size-5 shrink-0 text-red-500" /> : <ImageIcon className="size-5 shrink-0 text-slate-400" />}
            <span className="truncate">{a.nombre}</span>
          </a>
        ),
      )}
    </div>
  );
}

/** Un pago en el chat, como está ahora, con sus botones. */
function Tarjeta({ i, por, onPagar, onEditar, onVer }: { i: ItemPago; por: PorMes; onPagar: () => void; onEditar: () => void; onVer: () => void }) {
  const [estado, color] = ESTADO[i.estado];
  const pendiente = i.estado === "pendiente" || i.estado === "parcial";
  const mes = por === "pago" && i.periodo !== i.mesPago ? `de ${soloMes(i.periodo)}, se paga en ${soloMes(i.mesPago)}` : soloMes(i.periodo);
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-sm shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium text-slate-900">{i.nombre}</div>
          <div className="text-xs text-slate-500">
            {i.alcance === "general" ? `General · ${i.tipo}` : i.lugar} · {mes}
            {i.vence ? ` · vence ${i.vence.slice(8, 10)}/${i.vence.slice(5, 7)}` : ""}
          </div>
        </div>
        <div className="text-right">
          <div className="font-semibold tabular-nums text-slate-900">{plata(i.resumen?.total ?? i.monto, i.moneda)}</div>
          <DebajoDelMonto i={i} />
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${i.vencido ? "bg-red-100 text-red-700" : color}`}>{i.vencido ? "Vencido" : estado}</span>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap justify-end gap-1.5">
        {pendiente && (
          <Boton chico variante="primario" icono={<Wallet className="size-3.5" />} onClick={onPagar}>
            Pagado
          </Boton>
        )}
        <Boton chico icono={<Pencil className="size-3.5" />} onClick={onEditar}>
          Editar
        </Boton>
        <Boton chico icono={<Eye className="size-3.5" />} onClick={onVer}>
          Ver en la lista
        </Boton>
      </div>
    </div>
  );
}
