import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DateTime } from "luxon";
import { db } from "../src/db/index.js";
import { pushDispositivo } from "../src/db/schema.js";
import { actualizarConfig } from "../src/servicios/configuracion.js";
import { ocurrenciasVencidas, procesarOcurrencia } from "../src/servicios/disparador.js";
import { crearRecordatorio } from "../src/servicios/recordatorios.js";
import { vigilarWhatsApp } from "../src/servicios/vigilancia.js";
import { whatsapp } from "../src/whatsapp/conexion.js";
import { baseLimpia, enviadorFalso, panelConSesion, reloj } from "./ayuda.js";

const enviar = vi.fn<(s: unknown, cuerpo: string) => Promise<void>>();
vi.mock("web-push", () => ({ default: { generateVAPIDKeys: () => ({ publicKey: "CLAVE-PUBLICA", privateKey: "CLAVE-PRIVADA" }), sendNotification: (s: unknown, c: string) => enviar(s, c) } }));

const Z = "America/Argentina/Buenos_Aires";
const local = (iso: string) => DateTime.fromISO(iso, { zone: Z }).toJSDate();
const notificaciones = () => enviar.mock.calls.map(([, c]) => JSON.parse(c) as { titulo: string; cuerpo: string; url: string });

/** Lo que hace el barrido cada minuto con los recordatorios y la vigilancia del bot. */
async function barrer() {
  for (const id of await ocurrenciasVencidas()) await procesarOcurrencia(id);
  await vigilarWhatsApp();
}

describe("si el bot de WhatsApp se cae", () => {
  beforeEach(async () => {
    await baseLimpia();
    await actualizarConfig({ usarEncuestas: false });
    enviar.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("avisa al celular a los minutos de la alerta, con lo que se demora; manda por ahí lo que vence y avisa cuando vuelve", async () => {
    const t = reloj(local("2026-12-01T08:00"));
    const wa = enviadorFalso();
    const { app, headers } = await panelConSesion();
    // Este dispositivo activa las notificaciones (la clave del servidor se crea sola).
    const sus = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "p", auth: "a" } };
    expect((await app.inject({ url: "/api/notificaciones", headers })).json()).toEqual({ clave: "CLAVE-PUBLICA", dispositivos: [] });
    await app.inject({ method: "POST", url: "/api/notificaciones", headers, payload: { suscripcion: sus, nombre: "Celular Android" } });
    const lista = (await app.inject({ url: `/api/notificaciones?endpoint=${encodeURIComponent(sus.endpoint)}`, headers })).json();
    expect(lista.dispositivos).toEqual([expect.objectContaining({ nombre: "Celular Android", esteDispositivo: true })]);
    // La clave privada no sale en la configuración.
    expect((await app.inject({ url: "/api/configuracion", headers })).json()).not.toHaveProperty("pushClavePrivadaCifrada");

    await crearRecordatorio({ titulo: "Pagar el F-931", fechaHora: local("2026-12-01T08:30") });
    await crearRecordatorio({ titulo: "Llamar al contador", fechaHora: local("2026-12-01T08:45") });

    // El bot se corta a las 8:20.
    let estado: { estado: "conectado" | "desconectado"; desconectadoDesde: Date | null } = { estado: "desconectado", desconectadoDesde: local("2026-12-01T08:20") };
    vi.spyOn(whatsapp, "info").mockImplementation(() => ({ ...estado, qr: null, numeroVinculado: "5493704711842", ultimoError: "Connection Failure" }));
    vi.spyOn(whatsapp, "tieneSesion").mockResolvedValue(true);
    wa.online = false;

    // A las 8:29 todavía no pasó la alerta (10 min): no avisa y el monitor de afuera ve todo bien.
    t.ir(local("2026-12-01T08:29"));
    await barrer();
    expect(enviar).not.toHaveBeenCalled();
    expect((await app.inject({ url: "/health/whatsapp" })).statusCode).toBe(200);

    // A las 8:31: el F-931 no pudo salir por WhatsApp; el aviso de la caída lo lista.
    t.ir(local("2026-12-01T08:31"));
    await barrer();
    expect(wa.enviados).toHaveLength(0);
    expect(notificaciones()).toEqual([{ titulo: "⚠️ El bot de WhatsApp está caído", cuerpo: "Desde las 08:20. Sigue reintentando solo; también podés tocar Reconectar.\nSe demoran:\n⏰ Pagar el F-931 (era 08:30)", url: "/whatsapp", etiqueta: "whatsapp" }]);
    const caido = await app.inject({ url: "/health/whatsapp" });
    expect(caido.statusCode).toBe(503);
    expect(caido.json()).toMatchObject({ ok: false, whatsapp: "desconectado" });

    // Lo que vence mientras sigue caído llega por notificación, una sola vez.
    t.ir(local("2026-12-01T08:45"));
    await barrer();
    t.ir(local("2026-12-01T08:46"));
    await barrer();
    expect(notificaciones().slice(1)).toEqual([expect.objectContaining({ titulo: "⏰ Recordatorio (el bot de WhatsApp está caído)", cuerpo: "⏰ Llamar al contador (era 08:45)" })]);

    // Vuelve a las 9:00: salen los dos por WhatsApp (atrasados) y avisa que volvió.
    t.ir(local("2026-12-01T09:00"));
    estado = { estado: "conectado", desconectadoDesde: null };
    wa.online = true;
    await barrer();
    expect(wa.enviados.map((e) => e.texto.split("\n")[0])).toEqual(["⏰ *Pagar el F-931*", "⏰ *Llamar al contador*"]);
    expect(notificaciones().at(-1)).toMatchObject({ titulo: "✅ Volvió el bot de WhatsApp", cuerpo: "Estuvo caído 40 min. Ahora salen por WhatsApp los 2 recordatorios demorados." });
    expect((await app.inject({ url: "/health/whatsapp" })).statusCode).toBe(200);

    // Un dispositivo que ya no existe (desinstalaste la app) se saca solo.
    enviar.mockRejectedValue(Object.assign(new Error("Gone"), { statusCode: 410 }));
    expect((await app.inject({ method: "POST", url: "/api/notificaciones/probar", headers })).statusCode).toBe(400);
    expect(await db.select().from(pushDispositivo)).toHaveLength(0);
    await app.close();
  });

  it("un corte corto no avisa, y una instalación sin vincular tampoco", async () => {
    const t = reloj(local("2026-12-01T08:00"));
    enviadorFalso().online = false;
    const { app, headers } = await panelConSesion();
    await app.inject({ method: "POST", url: "/api/notificaciones", headers, payload: { suscripcion: { endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: "p", auth: "a" } }, nombre: "Compu" } });
    let estado: { estado: "conectado" | "desconectado"; desconectadoDesde: Date | null } = { estado: "desconectado", desconectadoDesde: local("2026-12-01T07:58") };
    vi.spyOn(whatsapp, "info").mockImplementation(() => ({ ...estado, qr: null, numeroVinculado: null, ultimoError: null }));
    const tiene = vi.spyOn(whatsapp, "tieneSesion").mockResolvedValue(true);
    await barrer();
    estado = { estado: "conectado", desconectadoDesde: null };
    await barrer();
    expect(enviar).not.toHaveBeenCalled();

    // Nunca se vinculó: aunque pase la hora, no hay caída que avisar.
    estado = { estado: "desconectado", desconectadoDesde: local("2026-12-01T07:00") };
    tiene.mockResolvedValue(false);
    t.ir(local("2026-12-01T09:00"));
    await barrer();
    expect(enviar).not.toHaveBeenCalled();
    await app.close();
  });
});
