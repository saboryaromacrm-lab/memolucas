import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import webpush from "web-push";
import { db } from "../db/index.js";
import { pushDispositivo } from "../db/schema.js";
import { abrir, cifrar, descifrar, sellar } from "../lib/cifrado.js";
import { bus } from "../lib/eventos.js";
import { registrar } from "../lib/log.js";
import { actualizarConfig, obtenerConfig } from "./configuracion.js";
import { ErrorUsuario } from "./recordatorios.js";

// Notificaciones al celular y a la compu (Web Push), por fuera de WhatsApp: llegan aunque el bot esté caído. Cada
// dispositivo se activa una vez desde el panel; las claves del servidor se crean solas la primera vez.

export type Suscripcion = { endpoint: string; keys: { p256dh: string; auth: string } };
export type Notificacion = { titulo: string; cuerpo: string; url?: string; etiqueta?: string };

const huella = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex");

/** Las claves del servidor (VAPID): la primera vez se crean y se guardan (la privada, cifrada). */
async function claves() {
  const cfg = await obtenerConfig();
  const privada = cfg.pushClavePrivadaCifrada ? descifrar(cfg.pushClavePrivadaCifrada) : null;
  if (cfg.pushClavePublica && privada) return { publica: cfg.pushClavePublica, privada };
  const nuevas = webpush.generateVAPIDKeys();
  await actualizarConfig({ pushClavePublica: nuevas.publicKey, pushClavePrivadaCifrada: cifrar(nuevas.privateKey) });
  return { publica: nuevas.publicKey, privada: nuevas.privateKey };
}

export const clavePublica = async () => (await claves()).publica;

/** Activa este dispositivo (si ya estaba, le cambia el nombre). */
export async function suscribir(s: Suscripcion, nombre: string) {
  const datos = sellar(s);
  const n = nombre.trim() || "Dispositivo";
  await db
    .insert(pushDispositivo)
    .values({ huella: huella(s.endpoint), datosCifrados: datos, nombre: n })
    .onConflictDoUpdate({ target: pushDispositivo.huella, set: { datosCifrados: datos, nombre: n } });
  bus.avisar("configuracion");
}

/** Los dispositivos activados; actual: si el que pregunta es uno de ellos (por su dirección). */
export async function listarDispositivos(endpointActual?: string) {
  const filas = await db.select().from(pushDispositivo).orderBy(asc(pushDispositivo.id));
  const actual = endpointActual ? huella(endpointActual) : null;
  return filas.map((f) => ({ id: f.id, nombre: f.nombre, creadoEn: f.creadoEn, esteDispositivo: f.huella === actual }));
}

export async function borrarDispositivo(id: number) {
  await db.delete(pushDispositivo).where(eq(pushDispositivo.id, id));
  bus.avisar("configuracion");
}

/**
 * Manda la notificación a todos los dispositivos. Los que ya no existen (desinstalaste la app, borraste los permisos)
 * se sacan solos. Devuelve a cuántos llegó.
 */
export async function notificar(n: Notificacion): Promise<number> {
  const filas = await db.select().from(pushDispositivo);
  if (!filas.length) return 0;
  const { publica, privada } = await claves();
  const opciones = { vapidDetails: { subject: "https://memolucas.saboryaroma.com", publicKey: publica, privateKey: privada }, TTL: 24 * 3600, urgency: "high" as const };
  const cuerpo = JSON.stringify({ titulo: n.titulo, cuerpo: n.cuerpo, url: n.url ?? "/", etiqueta: n.etiqueta });
  let llegaron = 0;
  for (const f of filas) {
    const s = abrir<Suscripcion | null>(f.datosCifrados, null);
    if (!s) continue;
    try {
      await webpush.sendNotification(s, cuerpo, opciones);
      llegaron++;
    } catch (err) {
      const codigo = (err as { statusCode?: number }).statusCode;
      if (codigo === 404 || codigo === 410) await db.delete(pushDispositivo).where(eq(pushDispositivo.id, f.id));
      else await registrar("aviso", "notificaciones", `No llegó la notificación a «${f.nombre}»`, err);
    }
  }
  return llegaron;
}

/** «Probar» desde el panel. */
export async function probarNotificacion() {
  const n = await notificar({ titulo: "Memolucas", cuerpo: "✅ Las notificaciones andan: si el bot de WhatsApp se cae, te aviso por acá.", etiqueta: "prueba" });
  if (!n) throw new ErrorUsuario("No hay ningún dispositivo con las notificaciones activadas (o no llegó a ninguno).");
  return n;
}
