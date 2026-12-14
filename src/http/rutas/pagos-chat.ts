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
import {
  ADJUNTO_MAX_BYTES,
  ADJUNTOS_POR_MENSAJE,
  borrarAdjuntosDelChat,
  comprobanteDesdeChat,
  guardarAdjuntos,
  leerAdjunto,
  type AdjuntoChat,
} from "../../servicios/pagos-chat-adjuntos.js";
import { pagosDelFijo, pagosPorId } from "../../servicios/pagos.js";
import { ErrorUsuario } from "../../servicios/recordatorios.js";

const VistaPedida = z.object({ periodo: z.string().regex(/^\d{4}-\d{2}$/), por: z.enum(["corresponde", "pago"]) });

/**
 * Una pregunta al chat de Pagos: queda en su conversación (con los pagos que mostró). Vuelve con la respuesta (id: el
 * mensaje), los pagos de las tarjetas, lo propuesto y los pagos de las tarjetas y de lo propuesto como están ahora.
 */
async function conversar(texto: string, tipo: "texto" | "audio" | "imagen" | "otro", vista: Vista, adjuntos?: AdjuntoChat[]) {
  const entrante = await registrarMensaje({
    direccion: "entrante",
    texto,
    tipo,
    chat: null,
    canal: "pagos",
    intencionDetectada: "pagos",
    datos: adjuntos?.length ? { adjuntos } : null,
  });
  let r: Awaited<ReturnType<typeof preguntarPagos>>;
  try {
    r = await preguntarPagos(texto, vista, entrante.id, adjuntos);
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
  const datos = r.pagos.length || r.propuestas.length ? { pagos: r.pagos, propuestas: r.propuestas } : null;
  const m = await registrarMensaje({ direccion: "saliente", texto: r.texto, chat: null, canal: "pagos", intencionDetectada: "pagos", datos });
  return { id: m.id, respuesta: r.texto, pagos: r.pagos, propuestas: r.propuestas.map((p) => ({ ...p, hecha: false })), items: await pagosPorId(idsDe([{ datos }])) };
}

/** Los pagos que hay que mostrar de esos mensajes: los de sus tarjetas y los de lo que propusieron. */
const idsDe = (ms: { datos: (typeof mensaje.$inferSelect)["datos"] }[]) => [
  ...new Set(ms.flatMap(({ datos }) => [...(datos?.pagos ?? []), ...(datos?.propuestas ?? []).flatMap((p) => ("pagoId" in p ? [p.pagoId] : []))])),
];

const Hecho = z.object({
  /** Lo que se hizo, para dejarlo asentado en el chat. */
  texto: z.string().trim().min(1).max(1000),
  /** Los pagos a mostrar como tarjetas. */
  pagos: z.array(z.number().int().positive()).max(10).default([]),
  /** Un concepto recién creado: se muestra su pago de ese mes. */
  fijo: z.object({ id: z.number().int().positive(), periodo: z.string().regex(/^\d{4}-\d{2}$/) }).optional(),
  /** La propuesta que se hizo (queda «Hecho»). */
  propuesta: z.object({ mensajeId: z.number().int().positive(), indice: z.number().int().min(0) }).optional(),
});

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
    const mensajes = filas.reverse().map(({ datos, ...m }) => ({
      ...m,
      pagos: datos?.pagos ?? [],
      propuestas: (datos?.propuestas ?? []).map((p) => ({ ...p, hecha: !!p.hecha })),
      adjuntos: (datos?.adjuntos ?? []).map((a) => ({ nombre: a.nombre, mime: a.mime, conMini: !!a.mini })),
    }));
    return { mensajes, items: await pagosPorId(idsDe(filas)) };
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

  /**
   * Un mensaje con fotos o PDF (pegados, arrastrados o con el clip), hasta 5, con el texto y el mes que mira en los
   * campos del formulario. Se guardan cifrados con el mensaje y la IA los lee junto con lo que escribiste.
   */
  app.post("/pagos/chat/archivos", { bodyLimit: ADJUNTOS_POR_MENSAJE * ADJUNTO_MAX_BYTES + 1024 * 1024 }, async (req) => {
    const campos: Record<string, string> = {};
    const archivos: { datos: Buffer; nombre: string; mime: string }[] = [];
    try {
      for await (const parte of req.parts({ limits: { files: ADJUNTOS_POR_MENSAJE, fileSize: ADJUNTO_MAX_BYTES } })) {
        if (parte.type === "file") archivos.push({ datos: await parte.toBuffer(), nombre: parte.filename || "archivo", mime: parte.mimetype });
        else campos[parte.fieldname] = String(parte.value);
      }
    } catch {
      throw new ErrorUsuario(`Mandá hasta ${ADJUNTOS_POR_MENSAJE} archivos de hasta ${ADJUNTO_MAX_BYTES / 1024 ** 2} MB cada uno.`);
    }
    if (!archivos.length) throw new ErrorUsuario("No llegó el archivo.");
    const vista = VistaPedida.parse({ periodo: campos.periodo, por: campos.por });
    const texto = z.string().trim().max(4000).parse(campos.texto ?? "");
    const adjuntos = await guardarAdjuntos(archivos);
    const tipo = adjuntos.every((a) => a.mime.startsWith("image/")) ? "imagen" : "otro";
    return conversar(texto, tipo, vista, adjuntos);
  });

  /** Un archivo de un mensaje (?mini=1 la miniatura, que no cambia nunca). */
  app.get("/pagos/chat/adjuntos/:mensajeId/:indice", async (req, reply) => {
    const { mensajeId, indice } = z.object({ mensajeId: z.coerce.number().int().positive(), indice: z.coerce.number().int().min(0) }).parse(req.params);
    const mini = z.object({ mini: z.enum(["1"]).optional() }).parse(req.query).mini === "1";
    const a = await leerAdjunto(mensajeId, indice, mini);
    return reply
      .header("Cache-Control", "private, max-age=31536000, immutable")
      .header("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(a.nombre)}`)
      .type(a.mime)
      .send(a.datos);
  });

  /** Al confirmar «pagar» con el comprobante que pegaste: queda guardado en el pago. */
  app.post("/pagos/chat/comprobante", async (req) => {
    const c = z.object({ pagoId: z.number().int().positive(), mensajeId: z.number().int().positive(), indice: z.number().int().min(0) }).parse(req.body);
    await comprobanteDesdeChat(c.pagoId, c.mensajeId, c.indice);
    return { ok: true };
  });

  /**
   * Lo que hiciste desde el chat (confirmar una propuesta, guardar el formulario que abrió, pagar o editar desde una
   * tarjeta) queda asentado como un mensaje del chat, sin preguntarle a la IA. La propuesta queda «Hecho».
   */
  app.post("/pagos/chat/hecho", async (req) => {
    const h = Hecho.parse(req.body);
    if (h.propuesta) {
      const { mensajeId, indice } = h.propuesta;
      const [m] = await db.select({ datos: mensaje.datos }).from(mensaje).where(and(eq(mensaje.id, mensajeId), eq(mensaje.canal, "pagos")));
      const propuestas = m?.datos?.propuestas;
      if (propuestas?.[indice]) await db.update(mensaje).set({ datos: { ...m.datos, propuestas: propuestas.map((p, k) => (k === indice ? { ...p, hecha: true } : p)) } }).where(eq(mensaje.id, mensajeId));
    }
    const pagos = [...h.pagos, ...(h.fijo ? await pagosDelFijo(h.fijo.id, h.fijo.periodo) : [])];
    const m = await registrarMensaje({ direccion: "saliente", texto: h.texto, chat: null, canal: "pagos", intencionDetectada: "pagos_hecho", datos: pagos.length ? { pagos } : null });
    return { id: m.id };
  });

  /** «Nueva conversación»: arranca de cero. */
  app.delete("/pagos/chat", async () => {
    await borrarAdjuntosDelChat();
    await db.delete(mensaje).where(eq(mensaje.canal, "pagos"));
    bus.avisar("mensajes");
    return { ok: true };
  });
};
