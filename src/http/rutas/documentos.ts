import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  actualizarDocumento,
  agregarArchivo,
  ARCHIVO_MAX_BYTES,
  borrarArchivo,
  borrarCarpeta,
  borrarDefinitivo,
  borrarDocumento,
  crearCarpeta,
  crearDocumento,
  espacioDocumentos,
  leerArchivo,
  listarCarpetas,
  listarDocumentos,
  listarEtiquetas,
  nombresDeConceptos,
  obtenerDocumento,
  ordenarCarpetas,
  renombrarCarpeta,
  restaurarDocumento,
  vaciarPapelera,
} from "../../servicios/documentos.js";
import { ErrorUsuario } from "../../servicios/recordatorios.js";
import { leerDocumentoConIa } from "../../bot/ia-documentos.js";

const Id = z.object({ id: z.coerce.number().int().positive() });
const Fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const Cambios = z
  .object({
    nombre: z.string().max(200),
    etiquetas: z.array(z.string().max(40)).max(20),
    anotacion: z.string().max(20_000),
    resumen: z.string().max(2_000),
    carpetaId: z.number().int().positive().nullable(),
    fijoId: z.number().int().positive().nullable(),
    vence: Fecha.nullable(),
    avisoDias: z.number().int().min(0).max(365),
  })
  .partial();

const Filtro = z.object({
  q: z.string().max(200).optional(),
  carpeta: z.union([z.literal("sin"), z.coerce.number().int().positive()]).optional(),
  etiqueta: z.string().max(40).optional(),
  vence: z.enum(["pronto", "vencidos", "con"]).optional(),
  fijo: z.coerce.number().int().positive().optional(),
  papelera: z.enum(["1"]).optional(),
});

/**
 * Lo que se puede mostrar en la página tal cual: fotos (no SVG, que puede traer código), PDF, video, audio y texto.
 * El resto siempre se descarga.
 */
const SE_VE = (mime: string) => (mime.startsWith("image/") && mime !== "image/svg+xml") || mime === "application/pdf" || mime.startsWith("video/") || mime.startsWith("audio/") || mime === "text/plain";

/** El nombre para el navegador (con tildes, como pide el estándar). */
const disposicion = (tipo: "inline" | "attachment", nombre: string) =>
  `${tipo}; filename="${nombre.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(nombre)}`;

/** Documentos: carpetas, documentos con sus archivos (cifrados), papelera y espacio. */
export const rutasDocumentos: FastifyPluginAsync = async (app) => {
  app.get("/documentos", async (req) => {
    const f = Filtro.parse(req.query);
    return listarDocumentos({ q: f.q, carpeta: f.carpeta, etiqueta: f.etiqueta, vence: f.vence, fijoId: f.fijo, papelera: !!f.papelera });
  });

  /** Lo que la página necesita además de la lista: carpetas, etiquetas, conceptos de Pagos para vincular y el espacio. */
  app.get("/documentos/catalogo", async () => {
    const [carpetas, etiquetas, conceptos, espacio] = await Promise.all([listarCarpetas(), listarEtiquetas(), nombresDeConceptos(), espacioDocumentos()]);
    return {
      ...carpetas,
      etiquetas,
      conceptos: [...conceptos].map(([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
      espacio,
      archivoMaxBytes: ARCHIVO_MAX_BYTES,
    };
  });

  app.get("/documentos/:id", async (req) => obtenerDocumento(Id.parse(req.params).id));
  app.post("/documentos", async (req) => crearDocumento(Cambios.extend({ nombre: z.string().max(200) }).parse(req.body)));
  app.put("/documentos/:id", async (req) => actualizarDocumento(Id.parse(req.params).id, Cambios.parse(req.body)));

  /** La IA lee las fotos y los PDF y propone nombre, carpeta, etiquetas, vencimiento, resumen y concepto (se revisa antes de guardar). */
  app.post("/documentos/:id/leer", async (req) => leerDocumentoConIa(Id.parse(req.params).id));

  /** A la papelera. */
  app.delete("/documentos/:id", async (req) => {
    await borrarDocumento(Id.parse(req.params).id);
    return { ok: true };
  });
  app.post("/documentos/:id/restaurar", async (req) => {
    await restaurarDocumento(Id.parse(req.params).id);
    return { ok: true };
  });
  app.delete("/documentos/:id/definitivo", async (req) => {
    await borrarDefinitivo(Id.parse(req.params).id);
    return { ok: true };
  });
  app.delete("/documentos/papelera", async () => {
    await vaciarPapelera();
    return { ok: true };
  });

  /** Un archivo por pedido (formulario con el archivo), hasta 50 MB. */
  app.post("/documentos/:id/archivos", async (req) => {
    const archivo = await req.file();
    if (!archivo) throw new ErrorUsuario("No llegó el archivo.");
    let datos: Buffer;
    try {
      datos = await archivo.toBuffer();
    } catch {
      throw new ErrorUsuario(`El archivo pesa más de ${ARCHIVO_MAX_BYTES / 1024 ** 2} MB.`);
    }
    return agregarArchivo(Id.parse(req.params).id, datos, archivo.filename, archivo.mimetype);
  });

  /**
   * El archivo: ?mini=1 la miniatura (no cambia nunca: queda en la caché); ?descargar=1 para bajarlo. Acepta pedidos
   * por partes (Range), que los reproductores del celular necesitan para los videos.
   */
  app.get("/documentos/archivos/:id", async (req, reply) => {
    const q = z.object({ mini: z.enum(["1"]).optional(), descargar: z.enum(["1"]).optional() }).parse(req.query);
    const a = await leerArchivo(Id.parse(req.params).id, !!q.mini);
    if (q.mini) return reply.header("Cache-Control", "private, max-age=31536000, immutable").type(a.mime).send(a.datos);
    const verAca = !q.descargar && SE_VE(a.mime);
    reply
      .header("Cache-Control", "private, no-cache")
      .header("Content-Disposition", disposicion(verAca ? "inline" : "attachment", a.nombre))
      .header("Accept-Ranges", "bytes")
      .type(verAca || SE_VE(a.mime) ? a.mime : "application/octet-stream");
    const rango = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
    if (!rango || (!rango[1] && !rango[2])) return reply.send(a.datos);
    const total = a.datos.length;
    const desde = rango[1] ? Number(rango[1]) : Math.max(0, total - Number(rango[2]));
    const hasta = rango[1] && rango[2] ? Math.min(Number(rango[2]), total - 1) : total - 1;
    if (desde >= total || desde > hasta) return reply.code(416).header("Content-Range", `bytes */${total}`).send();
    return reply
      .code(206)
      .header("Content-Range", `bytes ${desde}-${hasta}/${total}`)
      .send(a.datos.subarray(desde, hasta + 1));
  });

  app.delete("/documentos/archivos/:id", async (req) => {
    await borrarArchivo(Id.parse(req.params).id);
    return { ok: true };
  });

  // ── Carpetas ──
  const Nombre = z.object({ nombre: z.string().max(60) });
  app.post("/documentos/carpetas", async (req) => crearCarpeta(Nombre.parse(req.body).nombre));
  app.put("/documentos/carpetas/orden", async (req) => {
    await ordenarCarpetas(z.object({ ids: z.array(z.number().int().positive()).max(200) }).parse(req.body).ids);
    return { ok: true };
  });
  app.put("/documentos/carpetas/:id", async (req) => renombrarCarpeta(Id.parse(req.params).id, Nombre.parse(req.body).nombre));
  app.delete("/documentos/carpetas/:id", async (req) => {
    await borrarCarpeta(Id.parse(req.params).id);
    return { ok: true };
  });
};
