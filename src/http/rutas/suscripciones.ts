import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { obtenerConfig } from "../../servicios/configuracion.js";
import { columnasDondeVa, ponerAlDia, ubicarSuscripcion } from "../../servicios/pagos-suscripciones.js";
import { sugerirTarjetas } from "../../servicios/tarjetas.js";
import { actualizarSuscripcion, borrarSuscripcion, crearSuscripcion, listarSuscripciones, pagarSuscripcionCon, renovarSuscripcion } from "../../servicios/suscripciones.js";

const Id = z.object({ id: z.coerce.number().int().positive() });
const Fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
/** Dónde va en Pagos: como un fijo (un lugar, repartida o general de negocio o personal) y su categoría. */
const DondeVa = z.object({
  alcance: z.enum(["lugar", "repartido", "general"]).default("general"),
  lugarId: z.number().int().positive().nullable().default(null),
  tipo: z.enum(["negocio", "personal"]).nullable().default(null),
  reparto: z.array(z.object({ lugarId: z.number().int().positive(), porcentaje: z.number().min(0).max(100).nullable() })).max(50).nullable().default(null),
  categoria: z.string().trim().max(60).default("Suscripciones"),
});
const Datos = z.object({
  nombre: z.string().trim().min(1, "Falta el nombre").max(120),
  url: z.union([z.literal(""), z.url({ protocol: /^https?$/ })]).default(""),
  fechaInicio: Fecha.nullable().default(null),
  fechaVto: Fecha,
  monto: z.number().min(0).max(1_000_000_000).default(0),
  moneda: z.enum(["ARS", "USD"]).default("ARS"),
  frecuencia: z.enum(["7dias", "quincenal", "mensual", "anual"]),
  observacion: z.string().trim().max(1000).default(""),
  tarjetaId: z.number().int().positive().nullable().default(null),
  sinTarjeta: z.boolean().default(false),
  /** Si es general, es del negocio: en Pagos cuenta como "General · negocio". */
  negocio: z.boolean().default(false),
  ...DondeVa.omit({ tipo: true }).shape,
});

/** Lo del formulario, con dónde va en Pagos validado. */
async function datosDe(cuerpo: unknown) {
  const { alcance, lugarId, reparto, categoria, ...d } = Datos.parse(cuerpo);
  return { ...d, ...(await columnasDondeVa({ alcance, lugarId, reparto, categoria, tipo: d.negocio ? "negocio" : "personal" })) };
}

export const rutasSuscripciones: FastifyPluginAsync = async (app) => {
  /**
   * diasAviso: con cuántos días de anticipación avisa el bot (el panel lo usa para marcar las que vencen pronto).
   * sugerencias: con qué tarjeta parece pagarse cada una que no lo tiene definido.
   */
  app.get("/suscripciones", async () => {
    const suscripciones = await listarSuscripciones();
    return { suscripciones, sugerencias: await sugerirTarjetas(suscripciones), diasAviso: (await obtenerConfig()).suscripcionesDiasAviso };
  });

  app.post("/suscripciones", async (req) => crearSuscripcion(await datosDe(req.body)));

  /** Lo que falta pagar en Pagos toma los cambios (nombre, monto, moneda y dónde va). */
  app.put("/suscripciones/:id", async (req) => {
    const s = await actualizarSuscripcion(Id.parse(req.params).id, await datosDe(req.body));
    await ponerAlDia(s);
    return s;
  });

  /** Dónde va en Pagos (desde un pago de la suscripción). */
  app.put("/suscripciones/:id/pagos", async (req) => {
    await ubicarSuscripcion(Id.parse(req.params).id, DondeVa.parse(req.body));
    return { ok: true };
  });

  app.delete("/suscripciones/:id", async (req) => {
    await borrarSuscripcion(Id.parse(req.params).id);
    return { ok: true };
  });

  /** Con qué tarjeta se paga (null: con otro medio). */
  app.put("/suscripciones/:id/tarjeta", async (req) => {
    await pagarSuscripcionCon(Id.parse(req.params).id, z.object({ tarjetaId: z.number().int().positive().nullable() }).parse(req.body).tarjetaId);
    return { ok: true };
  });

  app.post("/suscripciones/:id/renovar", async (req) => renovarSuscripcion(Id.parse(req.params).id));
};
