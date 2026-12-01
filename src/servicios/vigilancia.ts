import { aLocal } from "../lib/fechas.js";
import { registrar } from "../lib/log.js";
import { whatsapp } from "../whatsapp/conexion.js";
import { obtenerConfig } from "./configuracion.js";
import { notificar } from "./notificaciones.js";

// Si el bot de WhatsApp queda caído más de los minutos de «Alerta de desconexión» (Configuración), avisa por
// notificación al celular y a la compu, manda por ahí los recordatorios que se demoran y avisa cuando vuelve.
// Lo de WhatsApp no se pierde: sale al reconectar (marcado como atrasado).

/** La caída que ya se avisó (desde cuándo) y los recordatorios demorados que ya se mandaron por notificación. */
let caidaAvisada: Date | null = null;
const demorados = new Map<number, { titulo: string; tocaba: Date; avisado: boolean }>();

const hora = (d: Date) => aLocal(d).toFormat("HH:mm");

/** Desde cuándo está caído el bot si pasó el tiempo de la alerta (null: anda, o se cortó hace poco). */
export async function caidaLarga(): Promise<Date | null> {
  const i = whatsapp.info();
  if (i.estado === "conectado" || !i.desconectadoDesde) return null;
  const { alertaDesconexionMin } = await obtenerConfig();
  return Date.now() - i.desconectadoDesde.getTime() >= alertaDesconexionMin * 60_000 ? i.desconectadoDesde : null;
}

const textoDemorado = (d: { titulo: string; tocaba: Date }) => `⏰ ${d.titulo} (era ${hora(d.tocaba)})`;

/** Un recordatorio que no pudo salir por WhatsApp: si la caída ya se avisó, va por notificación (una sola vez). */
export async function recordatorioDemorado(ocurrenciaId: number, titulo: string, tocaba: Date) {
  const ya = demorados.get(ocurrenciaId);
  if (ya?.avisado) return;
  demorados.set(ocurrenciaId, { titulo, tocaba, avisado: false });
  if (!caidaAvisada) return;
  demorados.set(ocurrenciaId, { titulo, tocaba, avisado: true });
  await notificar({ titulo: "⏰ Recordatorio (el bot de WhatsApp está caído)", cuerpo: textoDemorado({ titulo, tocaba }), etiqueta: `recordatorio-${ocurrenciaId}` });
}

/** En cada barrido: avisa la caída una vez (con lo que se está demorando) y, cuando vuelve, que volvió. */
export async function vigilarWhatsApp() {
  const i = whatsapp.info();
  if (i.estado === "conectado") {
    if (caidaAvisada) {
      const minutos = Math.round((Date.now() - caidaAvisada.getTime()) / 60_000);
      const atrasados = demorados.size;
      caidaAvisada = null;
      demorados.clear();
      await notificar({
        titulo: "✅ Volvió el bot de WhatsApp",
        cuerpo: `Estuvo caído ${minutos} min.${atrasados ? ` Ahora salen por WhatsApp ${atrasados === 1 ? "el recordatorio demorado" : `los ${atrasados} recordatorios demorados`}.` : ""}`,
        etiqueta: "whatsapp",
      });
    }
    demorados.clear();
    return;
  }
  const desde = await caidaLarga();
  if (!desde || caidaAvisada) return;
  // Nunca se vinculó (instalación nueva): no hay nada caído que avisar.
  if (i.estado !== "sesion_cerrada" && !(await whatsapp.tieneSesion())) return;
  caidaAvisada = desde;
  const pendientes = [...demorados.values()];
  for (const d of pendientes) d.avisado = true;
  const motivo = i.estado === "sesion_cerrada" ? "Se cerró la sesión: hay que vincularlo de nuevo con el QR." : "Sigue reintentando solo; también podés tocar Reconectar.";
  const lista = pendientes.length ? `\nSe demoran:\n${pendientes.map(textoDemorado).join("\n")}` : "";
  const llegaron = await notificar({ titulo: "⚠️ El bot de WhatsApp está caído", cuerpo: `Desde las ${hora(desde)}. ${motivo}${lista}`, url: "/whatsapp", etiqueta: "whatsapp" });
  await registrar("aviso", "whatsapp", `El bot sigue desconectado desde las ${hora(desde)}: ${llegaron ? `avisé a ${llegaron} ${llegaron === 1 ? "dispositivo" : "dispositivos"}` : "no hay dispositivos con notificaciones para avisar"}`);
}
