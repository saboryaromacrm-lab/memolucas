import { useEffect, useRef, useState } from "react";
import { Check, Eye, Loader2, Mic, Paperclip, Pencil, RotateCcw, Send, Sparkles, Square, Wallet, X } from "lucide-react";
import { SE_PUEDE_GRABAR, SOLO_EMOJI, useGrabador } from "../componentes/Asistente";
import { TextoWhatsapp } from "../componentes/Editor";
import { Boton, useAccion, useAviso } from "../componentes/ui";
import { api, del, post, put } from "../lib/api";
import { hora } from "../lib/fechas";
import { plata } from "../lib/numeros";
import { diaMes, nombreMes, soloMes } from "../lib/pagos";
import type { ConfigPagos, FijoPropuesto, ItemPago, MensajeChatPagos, PorMes, PropuestaChat, RespuestaChatPagos, SueltoChat } from "../lib/tipos";
import { useDatos } from "../lib/vivo";
import { ModalFijo } from "./PagosFijo";
import { useArmarConIa } from "./PagosIa";
import { faltaDe, ModalDelMes, ModalPago, ModalSuelto, type CambiosDelMes } from "./PagosMes";

type Conversacion = { mensajes: MensajeChatPagos[]; items: ItemPago[] };
/** De qué propuesta salió lo que se está haciendo (al guardarlo queda «Hecho»). */
type DePropuesta = { mensajeId: number; indice: number };
/** Lo que se hizo desde el chat, para dejarlo asentado: el texto, los pagos a mostrar y la propuesta que se hizo. */
type Hecho = { texto: string; pagos?: number[]; fijo?: { id: number; periodo: string }; propuesta?: DePropuesta };

// Los textos de lo que se hizo (se guardan en la conversación y la IA los ve en la próxima pregunta).
const cual = (i: ItemPago) => `*${i.nombre} · ${i.lugar}*`;
const textoPagado = (i: ItemPago, monto: number, forma: string | undefined, parte: boolean) =>
  `✅ Listo: ${parte ? "anoté un pago en parte de" : "marqué pagado"} ${cual(i)} (${soloMes(i.periodo)}): ${plata(monto, i.moneda)}${forma ? ` con ${forma}` : ""}.`;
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
 * lista) y lo que haya que cambiar lo propone con un botón para confirmar. Con el clip, una foto o un PDF va a la
 * revisión de la IA. periodo y por: lo que estás mirando («este mes»). onCerrar: en el celular, la ✕.
 */
export function PagosChat({ periodo, por, onVer, onCerrar }: { periodo: string; por: PorMes; onVer: (i: ItemPago) => void; onCerrar?: () => void }) {
  const { datos } = useDatos<Conversacion>("/api/pagos/chat", ["mensajes", "pagos"]);
  const ia = useArmarConIa();
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState<string | null>(null);
  const [pagar, setPagar] = useState<{ i: ItemPago; de?: DePropuesta } | null>(null);
  const [editar, setEditar] = useState<ItemPago | null>(null);
  const [concepto, setConcepto] = useState<{ fijo: FijoPropuesto; desde: string; de: DePropuesta } | null>(null);
  const [suelto, setSuelto] = useState<{ s: SueltoChat; de: DePropuesta } | null>(null);
  const archivo = useRef<HTMLInputElement>(null);
  const final = useRef<HTMLDivElement>(null);
  const accion = useAccion();
  const avisar = useAviso();

  const mensajes = datos?.mensajes ?? [];
  const items = new Map((datos?.items ?? []).map((i) => [i.id, i]));
  const forma = (id: number | null) => ia.config?.formas.find((f) => f.id === id)?.nombre;
  useEffect(() => {
    final.current?.scrollIntoView({ block: "end" });
  }, [mensajes.length, enviando]);

  // La respuesta (con sus tarjetas y propuestas) llega con la conversación, que se actualiza sola.
  const enviar = async (pedido: () => Promise<RespuestaChatPagos>, mostrar: string) => {
    setEnviando(mostrar);
    await accion(pedido);
    setEnviando(null);
  };
  /** Deja asentado en el chat lo que se hizo (sin preguntarle a la IA). */
  const asentar = (h: Hecho) => void accion(() => post("/api/pagos/chat/hecho", h));
  const escribir = () => {
    const t = texto.trim();
    if (!t || enviando) return;
    setTexto("");
    void enviar(() => post<RespuestaChatPagos>("/api/pagos/chat", { texto: t, periodo, por }), t);
  };
  const { grabando, alternar } = useGrabador((audio) => {
    const f = new FormData();
    f.append("periodo", periodo);
    f.append("por", por);
    f.append("audio", audio, "audio.webm");
    void enviar(() => api<RespuestaChatPagos>("/api/pagos/chat/audio", { formulario: f }), "🎙️ Audio");
  });
  const adjuntar = async (f: File | undefined) => {
    if (!f) return;
    const t = texto.trim();
    if (await ia.armar(t, f)) setTexto("");
  };

  /** Confirmar lo propuesto: lo simple se hace al toque; crear abre el formulario completado; sin forma, el cuadro Pagado. */
  const confirmar = async (de: DePropuesta, p: PropuestaChat) => {
    if (p.tipo === "concepto") return setConcepto({ fijo: p.fijo, desde: p.desde, de });
    if (p.tipo === "suelto") return setSuelto({ s: p.suelto, de });
    if (p.tipo === "lePague") {
      const ok = await accion(() => post(`/api/pagos/cuentas/${p.personaId}/pagos`, { monto: p.monto, fecha: p.fecha, formaId: p.formaId }), "Listo");
      if (ok !== undefined) asentar({ texto: `✅ Listo: ${p.texto.charAt(0).toLowerCase()}${p.texto.slice(1)}.`, propuesta: de });
      return;
    }
    const i = items.get(p.pagoId);
    if (!i) return avisar("Ese pago ya no está.", "error");
    if (p.tipo === "pagar" && !p.formaId) return setPagar({ i, de });
    let pedido: () => Promise<unknown>;
    let texto: string;
    if (p.tipo === "pagar") {
      const monto = p.monto ?? faltaDe(i);
      pedido = () => post(`/api/pagos/${i.id}/pagar`, { fecha: p.fecha, formaId: p.formaId, ...(p.monto !== null ? { monto: p.monto } : {}) });
      texto = textoPagado(i, monto, forma(p.formaId), monto + 0.5 < faltaDe(i));
    } else if (p.tipo === "monto") {
      const cambios = { ...(p.monto !== null ? { monto: p.monto } : {}), ...(p.vence ? { vence: p.vence } : {}), ...(p.nota !== null ? { nota: p.nota } : {}) };
      pedido = () => put(`/api/pagos/${i.id}`, cambios);
      texto = textoDelMes(i, cambios) ?? `✅ Listo: ${cual(i)} quedó como estaba.`;
    } else {
      pedido = () => post(`/api/pagos/${i.id}/omitir`, { omitido: true });
      texto = `✅ Listo: ${cual(i)} no se paga en ${soloMes(i.periodo)}.`;
    }
    if ((await accion(pedido, "Listo")) !== undefined) asentar({ texto, pagos: [i.id], propuesta: de });
  };

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-teal-200 bg-white">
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
                  <TextoWhatsapp texto={m.texto} />
                  <div className="mt-0.5 text-right text-[10px] text-slate-400">{hora(m.creadoEn)}</div>
                </div>
              </div>
            )}
            {m.pagos.flatMap((id) => {
              const i = items.get(id);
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
            {!mensajes.some((m) => m.direccion === "entrante" && m.texto === enviando) && (
              <div className="flex justify-end">
                <div className="burbuja max-w-[90%] whitespace-pre-wrap bg-[#d9fdd3] text-sm">{enviando}</div>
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

      <div className="flex items-end gap-1.5 border-t border-slate-100 p-2">
        <button
          onClick={() => archivo.current?.click()}
          disabled={!!enviando || ia.armando}
          aria-label="Adjuntar una foto o un PDF"
          title="Una foto o un PDF (resumen, boleta): se abre la revisión de la IA"
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-40"
        >
          <Paperclip className="size-5" />
        </button>
        <input ref={archivo} type="file" accept="image/*,application/pdf" hidden onChange={(e) => (void adjuntar(e.target.files?.[0]), (e.target.value = ""))} />
        <textarea
          className="campo max-h-32 min-h-10 flex-1 resize-none text-sm"
          rows={1}
          placeholder={grabando ? "Grabando… tocá ■" : "Pedime algo…"}
          value={texto}
          disabled={grabando}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              escribir();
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
          onClick={escribir}
          disabled={!texto.trim() || !!enviando || grabando}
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
          onGuardado={(r) => asentar({ texto: textoPagado(pagar.i, r.monto, forma(r.formaId), r.parte), pagos: [pagar.i.id], propuesta: pagar.de })}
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
      {ia.ventana(() => undefined)}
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
