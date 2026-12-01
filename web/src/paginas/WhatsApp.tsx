import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, Bell, BellRing, Clock, KeyRound, Link2Off, Loader2, QrCode, RefreshCw, Send, ShieldCheck, Smartphone, X } from "lucide-react";
import { Ayuda, Boton, Cargando, Encabezado, Modal, useAccion } from "../componentes/ui";
import { del, post, put } from "../lib/api";
import { cuandoCorto, fechaHora, haceCuanto } from "../lib/fechas";
import type { Grupo, InfoPersonal, InfoWhatsapp } from "../lib/tipos";
import { useDatos } from "../lib/vivo";

const ESTADOS: Record<InfoWhatsapp["estado"], [string, string]> = {
  iniciando: ["Iniciando…", "text-slate-500"],
  conectando: ["Conectando…", "text-amber-600"],
  esperando_qr: ["Esperando vinculación", "text-amber-600"],
  conectado: ["Conectado", "text-marca-oscuro"],
  desconectado: ["Desconectado (reintentando)", "text-red-600"],
  sesion_cerrada: ["Sin vincular", "text-red-600"],
};

export function WhatsApp() {
  const { datos: wa } = useDatos<InfoWhatsapp>("/api/whatsapp", ["whatsapp", "mensajes", "configuracion"]);
  const { datos: grupos } = useDatos<Grupo[]>("/api/grupos", ["mensajes"]);
  const accion = useAccion();
  const [numero, setNumero] = useState("");
  const [desvincular, setDesvincular] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);

  useEffect(() => {
    if (wa?.numeroAutorizado && !numero) setNumero(wa.numeroAutorizadoTexto);
  }, [wa?.numeroAutorizado]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!wa) return <Cargando />;
  const [txt, color] = ESTADOS[wa.estado];
  const vinculando = wa.estado === "esperando_qr" || wa.estado === "sesion_cerrada" || (wa.estado !== "conectado" && !wa.numeroVinculado);

  const ejecutar = async (clave: string, fn: () => Promise<unknown>, ok?: string) => {
    setOcupado(clave);
    await accion(fn, ok);
    setOcupado(null);
  };

  return (
    <div className="space-y-6">
      <Encabezado titulo="WhatsApp" subtitulo="El número del bot, tu número autorizado y tu WhatsApp para el asistente." />

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <section className="tarjeta p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="etiqueta">Estado</div>
              <div className={`text-lg font-semibold ${color}`}>{txt}</div>
              {wa.alerta && <div className="mt-1 text-sm text-red-600">Desconectado hace {wa.minutosCaido} min.</div>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Boton chico icono={<RefreshCw className="size-3.5" />} cargando={ocupado === "rec"} onClick={() => ejecutar("rec", () => post("/api/whatsapp/reconectar"), "Reconectando…")}>
                Reconectar
              </Boton>
              <Boton
                chico
                icono={<Send className="size-3.5" />}
                disabled={wa.estado !== "conectado"}
                cargando={ocupado === "prueba"}
                onClick={() => ejecutar("prueba", () => post("/api/whatsapp/prueba"), "Mensaje de prueba enviado")}
              >
                Mensaje de prueba
              </Boton>
              <Boton chico variante="peligro" icono={<Link2Off className="size-3.5" />} disabled={!wa.numeroVinculado} onClick={() => setDesvincular(true)}>
                Desvincular
              </Boton>
            </div>
          </div>
          <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-3">
            <Dato titulo="Número del bot" valor={wa.numeroVinculadoTexto ?? "—"} />
            <Dato titulo="Último mensaje recibido" valor={wa.ultimoMensajeRecibido ? haceCuanto(wa.ultimoMensajeRecibido) : "—"} detalle={wa.ultimoMensajeRecibido ? fechaHora(wa.ultimoMensajeRecibido) : undefined} />
            <Dato titulo="Último error" valor={wa.estado === "conectado" ? "—" : wa.ultimoError ?? "—"} />
          </dl>

          {vinculando && wa.estado !== "conectado" && <Vinculacion qr={wa.qr} quien="bot" pedirCodigo={(numero) => post("/api/whatsapp/codigo", { numero })} />}
        </section>

        <div className="space-y-6">
          <AvisosAlCelular />

          <section className="tarjeta p-5">
            <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-slate-800">
              <ShieldCheck className="size-4 text-marca-oscuro" /> Número autorizado
            </div>
            <p className="mb-3 text-xs text-slate-500">Tu número personal. Es el único al que el bot responde; todo lo demás se ignora.</p>
            <input className="campo" inputMode="tel" placeholder="11 1234-5678" value={numero} onChange={(e) => setNumero(e.target.value)} />
            <Boton
              className="mt-3 w-full"
              variante="primario"
              cargando={ocupado === "num"}
              onClick={() => ejecutar("num", () => put("/api/whatsapp/autorizado", { numero }), "Número autorizado guardado")}
            >
              Guardar número
            </Boton>
            {wa.numeroAutorizado && <p className="mt-2 text-xs text-slate-500">Actual: {wa.numeroAutorizadoTexto}</p>}
          </section>

          <section className="tarjeta p-5">
            <div className="mb-1 text-sm font-semibold text-slate-800">👨‍👩‍👧 Grupos</div>
            <p className="mb-3 text-xs text-slate-500">
              El bot funciona en los grupos donde estás vos. Ahí lee todo, pero solo contesta cuando le piden algo. Aparecen acá después del primer mensaje.
            </p>
            {grupos?.length ? (
              <ul className="divide-y divide-slate-100">
                {grupos.map((g) => (
                  <li key={g.jid} className="py-2 text-sm text-slate-800">
                    {g.nombre}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">Todavía ninguno.</p>
            )}
          </section>

          <section className="tarjeta p-5 text-sm text-slate-600">
            <div className="mb-2 font-semibold text-slate-800">Para cuidar el número del bot</div>
            <ul className="list-disc space-y-1 pl-4 text-xs">
              <li>Usá un chip aparte, nunca tu número personal.</li>
              <li>Antes de vincularlo, usalo un par de días en un teléfono como un número normal.</li>
              <li>El bot solo responde a tu número, con una demora corta y “escribiendo…”.</li>
              <li>Si WhatsApp lo bloquea: cambiá el chip, tocá “Desvincular” y escaneá el QR nuevo.</li>
            </ul>
          </section>
        </div>
      </div>

      <TuWhatsapp />

      <Modal
        abierto={desvincular}
        onCerrar={() => setDesvincular(false)}
        titulo="Desvincular WhatsApp"
        ancho="max-w-md"
        pie={
          <>
            <Boton variante="fantasma" onClick={() => setDesvincular(false)}>
              Cancelar
            </Boton>
            <Boton
              variante="peligro"
              onClick={async () => {
                setDesvincular(false);
                await ejecutar("des", () => post("/api/whatsapp/desvincular"), "Sesión borrada. Escaneá el QR nuevo.");
              }}
            >
              Desvincular
            </Boton>
          </>
        }
      >
        <p className="text-sm text-slate-600">Se cierra la sesión y se borra del servidor. Para volver a usar el bot vas a tener que escanear un QR nuevo.</p>
      </Modal>
    </div>
  );
}

function Dato({ titulo, valor, detalle }: { titulo: string; valor: string; detalle?: string }) {
  return (
    <div>
      <dt className="etiqueta">{titulo}</dt>
      <dd className="break-words text-slate-800">{valor}</dd>
      {detalle && <dd className="text-xs text-slate-400">{detalle}</dd>}
    </div>
  );
}

const PASOS: Record<"bot" | "personal", { telefono: ReactNode; ultimo: string; codigo: string; placeholder: string }> = {
  bot: {
    telefono: (
      <>
        En el teléfono del <b>chip del bot</b>, abrí WhatsApp.
      </>
    ),
    ultimo: "Cuando diga “Conectado”, mandale “hola” al bot desde tu número personal.",
    codigo: "Si no podés escanear, pedí un código con el número del chip del bot y cargalo en ese teléfono en “Vincular con el número de teléfono”.",
    placeholder: "Número del bot, ej. 11 5555-0000",
  },
  personal: {
    telefono: (
      <>
        En <b>tu teléfono</b> (tu número personal), abrí WhatsApp.
      </>
    ),
    ultimo: "Cuando diga “Conectado”, ya le podés pedir cosas de tu WhatsApp al asistente.",
    codigo: "Si estás mirando el panel en el mismo teléfono, pedí un código con tu número y cargalo en WhatsApp en “Vincular con el número de teléfono”.",
    placeholder: "Tu número, ej. 11 1234-5678",
  },
};

function Vinculacion({ qr, quien, pedirCodigo }: { qr: string | null; quien: "bot" | "personal"; pedirCodigo: (numero: string) => Promise<{ codigo: string }> }) {
  const [modo, setModo] = useState<"qr" | "codigo">("qr");
  const [numero, setNumero] = useState("");
  const [codigo, setCodigo] = useState<string | null>(null);
  const [pidiendo, setPidiendo] = useState(false);
  const accion = useAccion();
  const pasos = PASOS[quien];

  return (
    <div className="mt-6 border-t border-slate-100 pt-5">
      <div className="mb-4 flex gap-1 rounded-lg bg-slate-100 p-1 text-sm sm:w-fit">
        <button onClick={() => setModo("qr")} className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${modo === "qr" ? "bg-white shadow-sm" : "text-slate-500"}`}>
          <QrCode className="size-4" /> Código QR
        </button>
        <button onClick={() => setModo("codigo")} className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${modo === "codigo" ? "bg-white shadow-sm" : "text-slate-500"}`}>
          <KeyRound className="size-4" /> Con código
        </button>
      </div>

      {modo === "qr" ? (
        <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
          <div className="flex size-64 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white p-2">
            {qr ? <img src={qr} alt="Código QR de WhatsApp" className="size-full" /> : <Loader2 className="size-8 animate-spin text-slate-300" />}
          </div>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-600">
            <li>{pasos.telefono}</li>
            <li>
              Andá a <b>Configuración → Dispositivos vinculados → Vincular un dispositivo</b>.
            </li>
            <li>Escaneá este código. Se renueva solo cada unos segundos.</li>
            <li>{pasos.ultimo}</li>
          </ol>
        </div>
      ) : (
        <div className="max-w-md space-y-3">
          <p className="text-sm text-slate-600">{pasos.codigo}</p>
          <div className="flex gap-2">
            <input className="campo" inputMode="tel" placeholder={pasos.placeholder} value={numero} onChange={(e) => setNumero(e.target.value)} />
            <Boton
              variante="primario"
              cargando={pidiendo}
              icono={<Smartphone className="size-4" />}
              onClick={async () => {
                setPidiendo(true);
                const r = await accion(() => pedirCodigo(numero));
                if (r) setCodigo(r.codigo);
                setPidiendo(false);
              }}
            >
              Pedir
            </Boton>
          </div>
          {codigo && (
            <div className="rounded-xl border border-marca/40 bg-marca-suave px-4 py-3 text-center">
              <div className="text-xs text-marca-profundo">Código de vinculación</div>
              <div className="font-mono text-2xl font-bold tracking-widest text-slate-900">{codigo}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Tu WhatsApp personal, vinculado aparte para que el asistente lo lea y mande lo que le confirmás. */
function TuWhatsapp() {
  const { datos: wa } = useDatos<InfoPersonal>("/api/whatsapp/personal", ["whatsapp"]);
  const accion = useAccion();
  const [acepto, setAcepto] = useState(false);
  const [desvincular, setDesvincular] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  if (!wa) return null;
  const [txt, color] = ESTADOS[wa.estado];
  const vinculado = !!wa.numeroVinculado || wa.estado === "conectado";
  const ejecutar = async (fn: () => Promise<unknown>, ok?: string) => {
    setOcupado(true);
    await accion(fn, ok);
    setOcupado(false);
  };

  return (
    <section className="tarjeta p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
            <Smartphone className="size-4 text-marca-oscuro" /> Tu WhatsApp
          </div>
          <p className="mt-1 max-w-2xl text-xs text-slate-500">Para que el asistente lea tus chats y mande mensajes por vos.</p>
          <Ayuda titulo="¿Qué puede hacer?">
            <p className="max-w-2xl text-xs">
              Con tu número vinculado, el asistente lee, resume y busca tus chats de los últimos 7 días, y manda o programa mensajes por vos. Antes de
              mandar cualquier cosa te muestra el texto y a quién, y espera tu “sí”. Nunca marca nada como leído.
            </p>
          </Ayuda>
        </div>
        {(vinculado || wa.estado === "esperando_qr") && (
          <Boton chico variante="peligro" icono={<Link2Off className="size-3.5" />} disabled={ocupado} onClick={() => setDesvincular(true)}>
            {vinculado ? "Desvincular" : "Cancelar"}
          </Boton>
        )}
      </div>

      {vinculado ? (
        <dl className="mt-5 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <div>
            <dt className="etiqueta">Estado</dt>
            <dd className={`font-semibold ${color}`}>{txt}</dd>
          </div>
          <Dato titulo="Número" valor={wa.numeroVinculadoTexto ?? "—"} />
          <Dato titulo="Chats y contactos" valor={wa.chats.toLocaleString("es-AR")} />
          <Dato titulo="Mensajes guardados (7 días)" valor={wa.mensajes.toLocaleString("es-AR")} />
        </dl>
      ) : wa.estado === "esperando_qr" ? (
        <Vinculacion qr={wa.qr} quien="personal" pedirCodigo={(numero) => post("/api/whatsapp/personal/codigo", { numero, acepto: true })} />
      ) : (
        <div className="mt-5 max-w-2xl space-y-3">
          <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-5 shrink-0" />
            <div className="space-y-1">
              <p className="font-semibold">Antes de vincular tu número</p>
              <p>
                WhatsApp no permite oficialmente conectar programas a una cuenta personal. Si detecta algo raro puede <b>suspender tu número</b>. Para que el
                riesgo sea bajo, el asistente no aparece “en línea”, no marca nada como leído y solo manda lo que le confirmás, como una persona.
              </p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="size-4 accent-marca-oscuro" checked={acepto} onChange={(e) => setAcepto(e.target.checked)} />
            Entiendo el riesgo y quiero vincular mi WhatsApp.
          </label>
          <Boton variante="primario" icono={<QrCode className="size-4" />} disabled={!acepto} cargando={ocupado} onClick={() => ejecutar(() => post("/api/whatsapp/personal/vincular", { acepto: true }))}>
            Vincular mi WhatsApp
          </Boton>
          {wa.ultimoError && <p className="text-xs text-red-600">El último intento no se pudo completar: {wa.ultimoError}</p>}
        </div>
      )}

      {vinculado && (
        <div className="mt-5 border-t border-slate-100 pt-4">
          <div className="etiqueta mb-2">Mensajes programados</div>
          {wa.programados.length ? (
            <ul className="divide-y divide-slate-100">
              {wa.programados.map((p) => (
                <li key={p.id} className="flex items-start gap-3 py-2 text-sm">
                  <Clock className="mt-0.5 size-4 shrink-0 text-slate-400" />
                  <div className="min-w-0 flex-1">
                    <div className="text-slate-800">
                      <b>{p.para}</b> · {cuandoCorto(p.enviarEn)}
                    </div>
                    <div className="whitespace-pre-wrap break-words text-slate-500">{p.texto}</div>
                  </div>
                  <button
                    aria-label="Cancelar el mensaje"
                    className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    onClick={() => ejecutar(() => del(`/api/whatsapp/personal/programados/${p.id}`), "Mensaje cancelado")}
                  >
                    <X className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">Ninguno. Pedíselo al asistente: “mandale a Juan mañana a las 9 que llego tarde”.</p>
          )}
        </div>
      )}

      <Modal
        abierto={desvincular}
        onCerrar={() => setDesvincular(false)}
        titulo="Desvincular tu WhatsApp"
        ancho="max-w-md"
        pie={
          <>
            <Boton variante="fantasma" onClick={() => setDesvincular(false)}>
              Volver
            </Boton>
            <Boton
              variante="peligro"
              onClick={async () => {
                setDesvincular(false);
                await ejecutar(() => post("/api/whatsapp/personal/desvincular"), "Tu WhatsApp quedó desvinculado");
              }}
            >
              Desvincular
            </Boton>
          </>
        }
      >
        <p className="text-sm text-slate-600">Se cierra la sesión en tu teléfono y se borra todo lo guardado: chats, mensajes y los programados que no salieron.</p>
      </Modal>
    </section>
  );
}

// ───────────── Avisos al celular (si el bot se cae) ─────────────

type Dispositivos = { clave: string; dispositivos: { id: number; nombre: string; creadoEn: string; esteDispositivo: boolean }[] };

const conNotificaciones = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** La clave del servidor como la pide el navegador. */
function aBytes(base64: string) {
  const b = atob((base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** «Celular Android», «iPhone», «Compu (Windows)»…: para reconocerlo en la lista. */
function nombreDispositivo() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return /iPad/.test(ua) ? "iPad" : "iPhone";
  if (/Android/.test(ua)) return "Celular Android";
  return `Compu (${/Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "Linux"})`;
}

/**
 * Las notificaciones de este dispositivo: si el bot de WhatsApp queda caído, avisan por acá (con los recordatorios que se
 * demoran) y cuando vuelve. Se activan una vez en cada dispositivo.
 */
function AvisosAlCelular() {
  const [suscripcion, setSuscripcion] = useState<PushSubscription | null | undefined>(conNotificaciones() ? undefined : null);
  const { datos } = useDatos<Dispositivos>(suscripcion === undefined ? null : `/api/notificaciones${suscripcion ? `?endpoint=${encodeURIComponent(suscripcion.endpoint)}` : ""}`, ["configuracion"]);
  const [ocupado, setOcupado] = useState(false);
  const accion = useAccion();

  useEffect(() => {
    if (!conNotificaciones()) return;
    void navigator.serviceWorker.getRegistration().then(async (r) => setSuscripcion((await r?.pushManager.getSubscription()) ?? null));
  }, []);

  const activar = async () => {
    setOcupado(true);
    await accion(async () => {
      if ((await Notification.requestPermission()) !== "granted") throw new Error("No diste permiso: activalo en la configuración del navegador (notificaciones de este sitio) y probá de nuevo.");
      const r = await navigator.serviceWorker.ready;
      const s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aBytes(datos!.clave) });
      await post("/api/notificaciones", { suscripcion: s.toJSON(), nombre: nombreDispositivo() });
      setSuscripcion(s);
    }, "Notificaciones activadas en este dispositivo");
    setOcupado(false);
  };
  const desactivar = async (id: number, este: boolean) => {
    await accion(async () => {
      if (este) await suscripcion?.unsubscribe();
      await del(`/api/notificaciones/${id}`);
      if (este) setSuscripcion(null);
    }, "Listo, ya no le llegan");
  };

  const este = datos?.dispositivos.find((d) => d.esteDispositivo);
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  return (
    <section className="tarjeta p-5">
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-slate-800">
        <Bell className="size-4 text-marca-oscuro" /> Avisos al celular si se cae el bot
      </div>
      <p className="mb-3 text-xs text-slate-500">
        Si el bot de WhatsApp queda desconectado más de los minutos de «Alerta de desconexión» (Configuración › Avanzado), te llega una notificación con los recordatorios que se están demorando, y otra cuando vuelve. Se activa una vez en cada dispositivo.
      </p>
      {!conNotificaciones() ? (
        <p className="text-sm text-amber-700">
          {ios ? "En el iPhone, primero agregá el panel a la pantalla de inicio (Compartir › Agregar a inicio) y abrilo desde ahí." : "Este navegador no permite notificaciones."}
        </p>
      ) : !datos ? (
        <Cargando />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {este ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-marca-suave px-3 py-1.5 text-sm font-medium text-marca-profundo">
                <BellRing className="size-4" /> Activadas en este dispositivo
              </span>
            ) : (
              <Boton chico variante="primario" icono={<BellRing className="size-3.5" />} cargando={ocupado} onClick={() => void activar()}>
                Activar en este dispositivo
              </Boton>
            )}
            {datos.dispositivos.length > 0 && (
              <Boton chico icono={<Send className="size-3.5" />} onClick={() => void accion(() => post("/api/notificaciones/probar"), "Notificación de prueba enviada")}>
                Mandar una de prueba
              </Boton>
            )}
          </div>
          {datos.dispositivos.length > 0 && (
            <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
              {datos.dispositivos.map((d) => (
                <li key={d.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <Smartphone className="size-4 shrink-0 text-slate-400" />
                  <span className="min-w-0 flex-1 truncate text-slate-800">
                    {d.nombre}
                    {d.esteDispositivo && <span className="text-slate-400"> · este</span>}
                  </span>
                  <span className="text-xs text-slate-400">desde {fechaHora(d.creadoEn)}</span>
                  <button onClick={() => void desactivar(d.id, d.esteDispositivo)} aria-label={`Sacar ${d.nombre}`} title="Que no le lleguen más" className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600">
                    <X className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
