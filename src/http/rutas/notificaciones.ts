import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { borrarDispositivo, clavePublica, listarDispositivos, probarNotificacion, suscribir } from "../../servicios/notificaciones.js";

const Id = z.object({ id: z.coerce.number().int().positive() });
const Endpoint = z.url({ protocol: /^https$/ }).max(2000);
const Suscripcion = z.object({ endpoint: Endpoint, keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }) });

/** Las notificaciones al celular y a la compu (por fuera de WhatsApp). */
export const rutasNotificaciones: FastifyPluginAsync = async (app) => {
  /** La clave para activar un dispositivo y los que ya están (endpoint: el de este dispositivo, para marcarlo). */
  app.get("/notificaciones", async (req) => {
    const { endpoint } = z.object({ endpoint: Endpoint.optional() }).parse(req.query);
    return { clave: await clavePublica(), dispositivos: await listarDispositivos(endpoint) };
  });

  app.post("/notificaciones", async (req) => {
    const { suscripcion, nombre } = z.object({ suscripcion: Suscripcion, nombre: z.string().max(60).default("") }).parse(req.body);
    await suscribir(suscripcion, nombre);
    return { ok: true };
  });

  app.delete("/notificaciones/:id", async (req) => {
    await borrarDispositivo(Id.parse(req.params).id);
    return { ok: true };
  });

  app.post("/notificaciones/probar", async () => ({ llegaron: await probarNotificacion() }));
};
