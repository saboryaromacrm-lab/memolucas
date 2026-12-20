import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { definirPalabra } from "../../bot/ia-libros.js";
import {
  actualizarLibro,
  actualizarMarca,
  borrarLibro,
  borrarMarca,
  crearMarca,
  guardarPortada,
  guardarPosicion,
  guardarPreferencias,
  leerArchivoLibro,
  leerPortada,
  LIBRO_MAX_BYTES,
  listarLibros,
  obtenerLibro,
  obtenerPreferencias,
  subirLibro,
  subrayadosANotas,
} from "../../servicios/libros.js";
import { ESTANTES, LETRAS, MARGENES, TEMAS } from "../../servicios/libros-reglas.js";
import { ErrorUsuario } from "../../servicios/recordatorios.js";

const Id = z.object({ id: z.coerce.number().int().positive() });
const Lugar = z.object({ c: z.string().max(200), o: z.number().int().min(0) });
const Posicion = z.object({ s: z.number().int().min(0), c: z.string().max(200).optional(), o: z.number().int().min(0).optional(), f: z.number().min(0).max(1), hasta: Lugar.optional() });
const Progreso = z.number().min(0).max(1);
const Color = z.enum(["amarillo", "verde", "azul", "rosa"]);
const Hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const Preferencias = z
  .object({
    tema: z.enum(TEMAS),
    nocheAuto: z.boolean(),
    nocheDesde: Hora,
    nocheHasta: Hora,
    brillo: z.number(),
    letra: z.enum(LETRAS),
    tamanoCelular: z.number(),
    tamanoGrande: z.number(),
    interlineado: z.number(),
    margenes: z.enum(MARGENES),
    justificado: z.boolean(),
    doblePagina: z.boolean(),
  })
  .partial();

/** Libros: la biblioteca, el archivo para leerlo, la posición, las marcas y cómo se lee. */
export const rutasLibros: FastifyPluginAsync = async (app) => {
  app.get("/libros", async () => ({ libros: await listarLibros(), preferencias: await obtenerPreferencias(), maxBytes: LIBRO_MAX_BYTES }));
  app.get("/libros/:id", async (req) => ({ ...(await obtenerLibro(Id.parse(req.params).id)), preferencias: await obtenerPreferencias() }));

  /** Un libro por pedido (formulario con el archivo), hasta 100 MB. */
  app.post("/libros", async (req) => {
    const archivo = await req.file({ limits: { fileSize: LIBRO_MAX_BYTES, files: 1 } });
    if (!archivo) throw new ErrorUsuario("No llegó el archivo.");
    let datos: Buffer;
    try {
      datos = await archivo.toBuffer();
    } catch {
      throw new ErrorUsuario(`El libro pesa más de ${LIBRO_MAX_BYTES / 1024 ** 2} MB.`);
    }
    return subirLibro(datos, archivo.filename, archivo.mimetype);
  });

  /** El archivo no cambia nunca (cada libro es uno): queda en la caché del navegador. */
  app.get("/libros/:id/archivo", async (req, reply) => {
    const a = await leerArchivoLibro(Id.parse(req.params).id);
    return reply.header("Cache-Control", "private, max-age=31536000, immutable").type(a.mime).send(a.datos);
  });
  app.get("/libros/:id/portada", async (req, reply) => {
    const datos = await leerPortada(Id.parse(req.params).id);
    return reply.header("Cache-Control", "private, max-age=86400").type("image/webp").send(datos);
  });
  /** La primera hoja de un PDF, que arma el navegador (con el título y el autor que trae adentro). */
  app.post("/libros/:id/portada", async (req) => {
    const archivo = await req.file({ limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
    if (!archivo) throw new ErrorUsuario("No llegó la portada.");
    const campo = (n: string) => {
      const c = archivo.fields[n];
      return c && !Array.isArray(c) && c.type === "field" ? String(c.value).slice(0, 200) : undefined;
    };
    return guardarPortada(Id.parse(req.params).id, await archivo.toBuffer(), { titulo: campo("titulo"), autor: campo("autor") });
  });

  app.put("/libros/:id", async (req) =>
    actualizarLibro(Id.parse(req.params).id, z.object({ titulo: z.string().max(200), autor: z.string().max(200), estante: z.enum(ESTANTES) }).partial().parse(req.body)),
  );
  app.put("/libros/:id/posicion", async (req) => {
    const b = z.object({ posicion: Posicion, progreso: Progreso, dispositivo: z.string().max(40) }).parse(req.body);
    return guardarPosicion(Id.parse(req.params).id, b.posicion, b.progreso, b.dispositivo);
  });
  app.delete("/libros/:id", async (req) => {
    await borrarLibro(Id.parse(req.params).id);
    return { ok: true };
  });

  // ── Marcadores y subrayados ──
  app.post("/libros/:id/marcas", async (req) =>
    crearMarca(
      Id.parse(req.params).id,
      z
        .object({
          tipo: z.enum(["marcador", "subrayado"]),
          color: Color.nullable().default(null),
          posicion: Posicion,
          progreso: Progreso,
          cita: z.string().max(4000).default(""),
          nota: z.string().max(4000).default(""),
        })
        .parse(req.body),
    ),
  );
  app.put("/libros/marcas/:id", async (req) => actualizarMarca(Id.parse(req.params).id, z.object({ color: Color, nota: z.string().max(4000) }).partial().parse(req.body)));
  app.delete("/libros/marcas/:id", async (req) => {
    await borrarMarca(Id.parse(req.params).id);
    return { ok: true };
  });
  app.post("/libros/:id/a-notas", async (req) => subrayadosANotas(Id.parse(req.params).id));

  app.put("/libros/preferencias", async (req) => guardarPreferencias(Preferencias.parse(req.body)));

  /** Qué quiere decir una palabra en esa frase (la IA). */
  app.post("/libros/definir", async (req) => {
    const b = z.object({ palabra: z.string().min(1).max(60), frase: z.string().max(600), libro: z.string().max(200) }).parse(req.body);
    return definirPalabra(b.palabra, b.frase, b.libro);
  });
};
