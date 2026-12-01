import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { cambiarPin } from "./auth.js";
import { revisarIA } from "../../bot/estado-ia.js";
import { fijarSaldoIA } from "../../servicios/credito-ia.js";
import { claveApi, ESFUERZOS, gastoDelMes, MODELOS, probarConexion } from "../../bot/ia.js";
import { entorno } from "../../entorno.js";
import { cifrar } from "../../lib/cifrado.js";
import { probarGroq } from "../../servicios/audio.js";
import { actualizarConfig, obtenerConfig, PLANTILLAS_DEFECTO } from "../../servicios/configuracion.js";
import { ErrorUsuario } from "../../servicios/recordatorios.js";

const Hora = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, "Hora inválida (HH:MM)");
const Dias = z.array(z.number().int().min(1).max(7)).max(7);

const Cambios = z
  .object({
    nombreUsuario: z.string().trim().min(1).max(60),
    zonaHoraria: z.string().min(3),
    horaDefecto: Hora,
    horaTarde: Hora,
    horaNoche: Hora,
    insistenciaActiva: z.boolean(),
    insistenciaIntervaloMin: z.number().int().min(1).max(24 * 60),
    insistenciaTope: z.number().int().min(0).max(50),
    insistirPrevios: z.boolean(),
    avisarEnHoraDefecto: z.boolean(),
    silencioActivo: z.boolean(),
    silencioDesde: Hora,
    silencioHasta: Hora,
    silencioDias: Dias,
    botSilenciadoHasta: z.string().nullable().transform((s) => (s ? new Date(s) : null)),
    resumenActivo: z.boolean(),
    resumenHora: Hora,
    resumenDias: Dias,
    resumenIncluirPendientes: z.boolean(),
    iaModelo: z.string().min(3).max(80),
    iaEsfuerzo: z.enum(ESFUERZOS),
    plantillas: z.record(z.string(), z.string().max(2000)),
    sesionDuracionDias: z.number().int().min(1).max(365),
    maxIntentosLogin: z.number().int().min(1).max(50),
    bloqueoMinutos: z.number().int().min(1).max(24 * 60),
    fotoMaxMb: z.number().int().min(1).max(50),
    limpiezaFotosActiva: z.boolean(),
    limpiezaFotosDias: z.number().int().min(1).max(3650),
    demoraMinMs: z.number().int().min(0).max(30_000),
    demoraMaxMs: z.number().int().min(0).max(30_000),
    alertaDesconexionMin: z.number().int().min(1).max(24 * 60),
    minutosAtrasado: z.number().int().min(1).max(24 * 60),
    audioModelo: z.string().trim().min(3).max(80),
    audioMaxSegundos: z.number().int().min(10).max(600),
    usarEncuestas: z.boolean(),
    suscripcionesDiasAviso: z.number().int().min(0).max(30),
    tarjetasDiasAviso: z.number().int().min(0).max(30),
    agenteTopeUsd: z.number().int().min(0).max(1000),
  })
  .partial();

export async function configPublica() {
  const cfg = await obtenerConfig();
  const { iaApiKeyCifrada, groqApiKeyCifrada, pushClavePrivadaCifrada: _push, ...resto } = cfg;
  return {
    ...resto,
    apiKeyPropia: !!iaApiKeyCifrada,
    apiKeyEntorno: !!entorno.anthropicApiKey,
    apiKeyDisponible: !!claveApi(cfg),
    groqKeyPropia: !!groqApiKeyCifrada,
    groqKeyEntorno: !!entorno.groqApiKey,
    modelos: MODELOS,
    esfuerzos: ESFUERZOS,
    /** Donde se abre e instala el Bloc como app aparte. */
    urlBloc: `https://${entorno.dominioBloc}/`,
    plantillasDefecto: PLANTILLAS_DEFECTO,
  };
}

export const rutasConfiguracion: FastifyPluginAsync = async (app) => {
  app.get("/configuracion", async () => configPublica());

  app.put("/configuracion", async (req) => {
    const c = Cambios.parse(req.body);
    if (c.demoraMinMs !== undefined && c.demoraMaxMs !== undefined && c.demoraMaxMs < c.demoraMinMs)
      throw new ErrorUsuario("La demora máxima no puede ser menor que la mínima.");
    await actualizarConfig(c);
    return configPublica();
  });

  app.put("/configuracion/api-key", async (req) => {
    const { clave } = z.object({ clave: z.string().trim().nullable() }).parse(req.body);
    if (clave && !clave.startsWith("sk-ant-")) throw new ErrorUsuario("Eso no parece una API key de Claude (empieza con sk-ant-).");
    if (clave && !/^[\x21-\x7e]+$/.test(clave))
      throw new ErrorUsuario("La clave tiene caracteres raros (como •): copiala de nuevo con el botón de copiar de la consola de Claude.");
    await actualizarConfig({ iaApiKeyCifrada: clave ? cifrar(clave) : null });
    // Si la IA estaba caída por la clave, se prueba ya (y se hace lo que quedó guardado).
    void revisarIA(true);
    return configPublica();
  });

  app.post("/configuracion/probar-ia", async () => probarConexion(await obtenerConfig()));

  /** El saldo que ve en la consola de Claude: desde ahí descuenta lo que gasta y avisa cuando se acaba. */
  app.put("/configuracion/saldo-ia", async (req) => {
    const { saldoUsd } = z.object({ saldoUsd: z.number().min(0).max(100_000) }).parse(req.body);
    return fijarSaldoIA(saldoUsd);
  });

  app.put("/configuracion/groq-key", async (req) => {
    const { clave } = z.object({ clave: z.string().trim().nullable() }).parse(req.body);
    if (clave && !/^gsk_[\x21-\x7e]+$/.test(clave))
      throw new ErrorUsuario("Eso no parece una API key de Groq (empieza con gsk_). Copiala con el botón de copiar.");
    await actualizarConfig({ groqApiKeyCifrada: clave ? cifrar(clave) : null });
    return configPublica();
  });

  app.post("/configuracion/probar-groq", async () => probarGroq(await obtenerConfig()));

  app.put("/configuracion/pin", async (req, reply) => {
    const { actual, nuevo } = z.object({ actual: z.string(), nuevo: z.string() }).parse(req.body);
    if (!/^\d{4,8}$/.test(nuevo)) throw new ErrorUsuario("El PIN nuevo tiene que tener de 4 a 8 números.");
    if (!(await cambiarPin(actual, nuevo))) throw new ErrorUsuario("El PIN actual no es correcto.");
    // La sesión actual también se invalida: hay que volver a ingresar.
    return reply.clearCookie("memolucas_sesion", { path: "/" }).send({ ok: true });
  });

  app.get("/uso-ia", async () => gastoDelMes());
};
