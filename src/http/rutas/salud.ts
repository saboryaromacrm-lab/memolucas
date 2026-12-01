import type { FastifyPluginAsync } from "fastify";
import { baseOk } from "../../db/index.js";
import { estadoScheduler } from "../../servicios/scheduler.js";
import { caidaLarga } from "../../servicios/vigilancia.js";
import { whatsapp } from "../../whatsapp/conexion.js";

export const rutasSalud: FastifyPluginAsync = async (app) => {
  app.get("/health", async (_req, reply) => {
    const db = await baseOk();
    const sch = estadoScheduler();
    const wa = whatsapp.info().estado;
    // WhatsApp caído no marca la app como caída (se reconecta sola); la base sí.
    return reply.code(db ? 200 : 503).send({
      ok: db && sch.activo,
      baseDeDatos: db ? "ok" : "caida",
      whatsapp: wa,
      scheduler: sch.activo ? "ok" : "detenido",
      ultimoBarrido: sch.ultimoBarrido,
    });
  });

  /** Para un monitor de afuera (UptimeRobot): error si el bot de WhatsApp lleva caído más que la alerta de desconexión. */
  app.get("/health/whatsapp", async (_req, reply) => {
    const desde = await caidaLarga();
    return reply.code(desde ? 503 : 200).send({ ok: !desde, whatsapp: whatsapp.info().estado, caidoDesde: desde });
  });
};
