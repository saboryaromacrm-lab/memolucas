import type { FastifyPluginAsync } from "fastify";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/index.js";
import { mensaje } from "../../db/schema.js";
import { textoTope } from "../../bot/agente.js";
import { preguntarPagos, type Vista } from "../../bot/agente-pagos.js";
import { anotarFallaIA } from "../../bot/estado-ia.js";
import { CAUSA_FALLA_IA, motivoFallaIA } from "../../bot/ia.js";
import { bus } from "../../lib/eventos.js";
import { textoDeAudio } from "../../servicios/audio.js";
import { registrarMensaje } from "../../servicios/mensajes.js";
import { pagosPorId } from "../../servicios/pagos.js";
import { ErrorUsuario } from "../../servicios/recordatorios.js";

const VistaPedida = z.object({ periodo: z.string().regex(/^\d{4}-\d{2}$/), por: z.enum(["corresponde", "pago"]) });

/**
 * Una pregunta al chat de Pagos: queda en su conversación (con los pagos que mostró). Vuelve con la respuesta (id: el
 * mensaje), los pagos de las tarjetas, lo propuesto y los pagos de las tarjetas y de lo propuesto como están ahora.
 */
async function conversar(texto: string, tipo: "texto" | "audio", vista: Vista) {
  const entrante = await registrarMensaje({ direccion: "entrante", texto, tipo, chat: null, canal: "pagos", intencionDetectada: "pagos" });
  let r: Awaited<ReturnType<typeof preguntarPagos>>;
  try {
    r = await preguntarPagos(texto, vista, entrante.id);
  } catch (err) {
    const motivo = motivoFallaIA(err);
    if (!motivo) throw err;
    await anotarFallaIA(motivo);
    throw new ErrorUsuario(CAUSA_FALLA_IA[motivo]);
  }
  if ("tope" in r) {
    const respuesta = textoTope(r.tope);
    const m = await registrarMensaje({ direccion: "saliente", texto: respuesta, chat: null, canal: "pagos", intencionDetectada: "agente_tope" });
    return { id: m.id, respuesta, pagos: [], propuestas: [], items: [] };
  }
  const m = await registrarMensaje({ direccion: "saliente", texto: r.texto, chat: null, canal: "pagos", intencionDetectada: "pagos", datos: r.pagos.length ? { pagos: r.pagos } : null });
  const ids = [...new Set([...r.pagos, ...r.propuestas.flatMap((p) => ("pagoId" in p ? [p.pagoId] : []))])];
  return { id: m.id, respuesta: r.texto, pagos: r.pagos, propuestas: r.propuestas, items: await pagosPorId(ids) };
}

/** El chat de la sección Pagos: su propia conversación, aparte del Asistente y de WhatsApp. */
export const rutasPagosChat: FastifyPluginAsync = async (app) => {
  /** Los últimos mensajes (del más viejo al más nuevo) y los pagos que mostraron, como están ahora. */
  app.get("/pagos/chat", async () => {
    const filas = await db
      .select({ id: mensaje.id, direccion: mensaje.direccion, texto: mensaje.texto, creadoEn: mensaje.creadoEn, datos: mensaje.datos })
      .from(mensaje)
      .where(and(eq(mensaje.canal, "pagos"), isNotNull(mensaje.texto)))
      .orderBy(desc(mensaje.id))
      .limit(40);
    const mensajes = filas.reverse().map(({ datos, ...m }) => ({ ...m, pagos: datos?.pagos ?? [] }));
    return { mensajes, items: await pagosPorId([...new Set(mensajes.flatMap((m) => m.pagos))]) };
  });

  app.post("/pagos/chat", async (req) => {
    const { texto, ...vista } = VistaPedida.extend({ texto: z.string().trim().min(1).max(4000) }).parse(req.body);
    return conversar(texto, "texto", vista);
  });

  /** Un audio grabado en el chat (con el mes que mira en los campos del formulario). */
  app.post("/pagos/chat/audio", async (req) => {
    const archivo = await req.file();
    if (!archivo) throw new ErrorUsuario("No llegó el audio.");
    const campo = (n: string) => {
      const f = archivo.fields[n];
      return f && !Array.isArray(f) && f.type === "field" ? f.value : undefined;
    };
    const vista = VistaPedida.parse({ periodo: campo("periodo"), por: campo("por") });
    const texto = await textoDeAudio(await archivo.toBuffer(), archivo.mimetype);
    return { transcripcion: texto, ...(await conversar(texto, "audio", vista)) };
  });

  /** «Nueva conversación»: arranca de cero. */
  app.delete("/pagos/chat", async () => {
    await db.delete(mensaje).where(eq(mensaje.canal, "pagos"));
    bus.avisar("mensajes");
    return { ok: true };
  });
};
