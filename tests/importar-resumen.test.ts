import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { DateTime } from "luxon";
import { db } from "../src/db/index.js";
import { tarjetaResumen } from "../src/db/schema.js";
import type { EsquemaResumen } from "../src/servicios/importar-resumen.js";
import type { z } from "zod";
import { baseLimpia, panelConSesion, reloj } from "./ayuda.js";

type Lectura = z.infer<typeof EsquemaResumen>;
const pedir = vi.fn<(...a: unknown[]) => Promise<Lectura>>();
vi.mock("../src/bot/ia.js", async (orig) => ({ ...(await orig<object>()), pedir: (...a: unknown[]) => pedir(...a) }));

const local = (iso: string) => DateTime.fromISO(iso, { zone: "America/Argentina/Buenos_Aires" }).toJSDate();
const TEXTO = "VISA BANCO FORMOSA · CIERRE ACTUAL 16 Nov 26 · VENCIMIENTO 25 Nov 26 · SALDO ACTUAL $ 386.540,75 …";

const NOVIEMBRE: Lectura = {
  cierre: "2026-11-16",
  vencimiento: "2026-11-25",
  saldo: 386540.75,
  pagoMinimo: 38654,
  limiteCompra: 2_000_000,
  limiteCuotas: 0,
  disponibleCompra: 420000,
  disponibleCuotas: 0,
  ultimos4: "1376",
  no_encontrado: ["limiteCuotas", "disponibleCuotas"],
  cuotas: [
    { comercio: "GARBARINO", fechaCompra: "2026-07-20", cuotaActual: 4, cuotaTotal: 12, montoCuota: 45999.9 },
    { comercio: "MERCADOLIBRE", fechaCompra: "", cuotaActual: 2, cuotaTotal: 3, montoCuota: 12500 },
    { comercio: "MERCADOLIBRE", fechaCompra: "", cuotaActual: 1, cuotaTotal: 3, montoCuota: 12500 },
  ],
  consumos: [
    { nombre: "NETFLIX.COM", monto: 4599, moneda: "ARS", fecha: "2026-11-05", recurrente: true, suscripcion: false },
    { nombre: "SUPERMERCADO EL TOTAL", monto: 85000, moneda: "ARS", fecha: "2026-11-02", recurrente: false, suscripcion: false },
  ],
  cargos: [{ descripcion: "IVA S/COMISION", monto: 420 }],
};

describe("importar el resumen de la tarjeta", () => {
  let app: FastifyInstance;
  let headers: Record<string, string>;
  let id = 0;

  beforeEach(async () => {
    await baseLimpia();
    pedir.mockReset();
    reloj(local("2026-11-20T08:00"));
    ({ app, headers } = await panelConSesion());
    const base = { nombre: "VISA Banco Formosa", ultimos4: "", cierre: null, vencimiento: null, limiteCompra: 1_500_000, limiteCuotas: 1_500_000, disponibleCompra: 0, disponibleCuotas: 0, saldo: 0, pagoMinimo: 0 };
    id = (await app.inject({ method: "POST", url: "/api/tarjetas", headers, payload: base })).json().id;
  });
  afterEach(async () => {
    await app.close();
    vi.useRealTimers();
  });

  const leer = async (l: Lectura) => {
    pedir.mockResolvedValueOnce(l);
    return (await app.inject({ method: "POST", url: `/api/tarjetas/${id}/leer-resumen`, headers, payload: { texto: TEXTO } })).json();
  };
  const guardar = (r: object) => app.inject({ method: "POST", url: `/api/tarjetas/${id}/resumenes`, headers, payload: r });
  const vista = async () => (await app.inject({ url: "/api/tarjetas", headers })).json().tarjetas[0];

  it("lee, se guarda y reimportar no duplica; el mes siguiente actualiza cuotas y consumos; uno viejo no pisa nada", async () => {
    // Leer: dice qué falta y deja solo los consumos que se repiten cada mes.
    const leido = await leer(NOVIEMBRE);
    expect(leido.faltan).toEqual(["limiteCuotas", "disponibleCuotas"]);
    expect(leido.ultimos4).toBe("1376");
    expect(leido.consumos).toEqual([{ nombre: "NETFLIX.COM", monto: 4599 }]);
    expect(leido.cuotas[1].fechaCompra).toBeNull();
    expect(String((pedir.mock.calls[0][3] as { content: string }[])[0].content)).toBe(TEXTO);
    expect((await app.inject({ method: "POST", url: `/api/tarjetas/${id}/leer-resumen`, headers, payload: { texto: "corto" } })).statusCode).toBe(400);

    const { faltan: _, ...revisado } = leido;
    // El límite de cuotas no figuraba: queda el que tenía la tarjeta (null).
    const r = await guardar({ ...revisado, limiteCuotas: null, disponibleCuotas: 600_000 });
    expect(r.json()).toEqual({ masNuevo: true, cuotasNuevas: 3, cuotasActualizadas: 0, consumos: 1, suscripciones: { pasadas: 0, avisos: [] } });
    // Reimportar el mismo resumen: un solo resumen, las mismas cuotas (las dos de Mercado Libre siguen siendo dos).
    expect((await guardar({ ...revisado, limiteCuotas: null, disponibleCuotas: 600_000 })).json()).toMatchObject({ cuotasNuevas: 0, cuotasActualizadas: 3 });
    expect(await db.select().from(tarjetaResumen)).toHaveLength(1);
    let t = await vista();
    // Se actualizan todos los datos de arriba: el límite de compra del resumen, el de cuotas que ya tenía y los últimos 4 que faltaban.
    expect(t).toMatchObject({ ultimos4: "1376", cierre: "2026-11-16", vencimiento: "2026-11-25", saldo: 386540.75, disponibleCuotas: 600_000, limiteCompra: 2_000_000, limiteCuotas: 1_500_000, cantidadResumenes: 1 });
    expect(t.ultimoResumen).toEqual({ cierre: "2026-11-16", vencimiento: "2026-11-25" });
    expect(t.cuotas).toHaveLength(3);
    expect(t.consumos).toEqual([{ id: expect.any(Number), nombre: "NETFLIX.COM", periodo: "2026-11", monto: 4599, anterior: null, variacion: null }]);

    // Diciembre: las cuotas avanzan (una de Mercado Libre termina), Netflix sube y hay una compra nueva.
    vi.setSystemTime(local("2026-12-20T08:00"));
    const diciembre = await leer({
      ...NOVIEMBRE,
      cierre: "2026-12-16",
      vencimiento: "2026-12-26",
      saldo: 400000,
      no_encontrado: [],
      cuotas: [
        { comercio: "Garbarino", fechaCompra: "2026-07-20", cuotaActual: 5, cuotaTotal: 12, montoCuota: 45999.9 },
        { comercio: "MERCADOLIBRE", fechaCompra: "", cuotaActual: 3, cuotaTotal: 3, montoCuota: 12500 },
        { comercio: "Mercado Libre", fechaCompra: "", cuotaActual: 2, cuotaTotal: 3, montoCuota: 12500 },
        { comercio: "FRAVEGA", fechaCompra: "2026-12-01", cuotaActual: 1, cuotaTotal: 6, montoCuota: 30000 },
      ],
      consumos: [{ nombre: "Netflix.com", monto: 5299, moneda: "ARS", fecha: "2026-12-05", recurrente: true, suscripcion: false }],
    });
    const { faltan: __, ...revisadoDic } = diciembre;
    expect((await guardar(revisadoDic)).json()).toEqual({ masNuevo: true, cuotasNuevas: 1, cuotasActualizadas: 3, consumos: 1, suscripciones: { pasadas: 0, avisos: [] } });
    t = await vista();
    expect(t.cuotas.map((c: { comercio: string; actual: number }) => [c.comercio, c.actual])).toEqual([
      ["MERCADOLIBRE", 2],
      ["FRAVEGA", 1],
      ["GARBARINO", 5],
    ]);
    expect(t.finalizadas.map((c: { comercio: string }) => c.comercio)).toEqual(["MERCADOLIBRE"]);
    expect(t.consumos[0]).toMatchObject({ monto: 5299, anterior: 4599 });
    expect(t.consumos[0].variacion).toBeCloseTo(15.22, 2);

    // Un resumen viejo queda en el historial, pero no cambia la tarjeta ni las cuotas.
    const octubre = await leer({ ...NOVIEMBRE, cierre: "2026-10-16", vencimiento: "2026-10-26", saldo: 1, no_encontrado: [], cuotas: [], consumos: [] });
    const { faltan: ___, ...revisadoOct } = octubre;
    expect((await guardar(revisadoOct)).json()).toMatchObject({ masNuevo: false });
    t = await vista();
    expect(t).toMatchObject({ cierre: "2026-12-16", saldo: 400000, cantidadResumenes: 3 });
    expect(t.ultimoResumen.cierre).toBe("2026-12-16");
    expect((await guardar({ ...revisadoOct, cierre: "" })).statusCode).toBe(400);
  });

  it("las suscripciones del resumen pasan a Pagos: pagadas con la tarjeta, donde vos digas, sin contar dos veces, y reimportar reemplaza", async () => {
    const api = async (method: "GET" | "POST" | "PUT", url: string, payload?: object) => {
      const r = await app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });
      expect(r.statusCode, r.body).toBe(200);
      return r.json();
    };
    const express = (await api("POST", "pagos/lugares", { nombre: "Express 1", tipo: "negocio" })).id;
    const sus = (nombre: string, monto: number, fechaVto: string) => api("POST", "suscripciones", { nombre, monto, fechaVto, frecuencia: "mensual" });
    const netflix = (await sus("Netflix", 4599, "2026-11-05")).id;
    const hosting = (await sus("Hosting", 10000, "2026-11-10")).id;
    const mes = (p: string, por = "corresponde") => api("GET", `pagos/mes?periodo=${p}&por=${por}`);
    type Item = { nombre: string; suscripcionId: number | null; id: number; resumen: { total: number; enSuscripciones: number } | null; monto: number };
    const de = async (p: string, nombre: string, por = "corresponde") => ((await mes(p, por)).items as Item[]).find((i) => i.nombre.startsWith(nombre))!;
    // El hosting lo pagaste a mano (con transferencia): eso no se toca.
    const transferencia = (await api("POST", "pagos/formas", { nombre: "Transferencia", tipo: "transferencia" })).id;
    await api("POST", `pagos/${(await de("2026-11", "Hosting")).id}/pagar`, { formaId: transferencia, fecha: "2026-11-12" });

    const consumo = (nombre: string, monto: number, fecha: string, extra: object = {}) => ({ nombre, monto, moneda: "ARS" as const, fecha, recurrente: true, suscripcion: true, ...extra });
    const leido = await leer({
      ...NOVIEMBRE,
      consumos: [
        consumo("NETFLIX.COM", 5299, "2026-11-05"),
        consumo("HOSTINGER", 10000, "2026-11-10"),
        consumo("OPENAI *CHATGPT", 20, "2026-11-08", { moneda: "USD" }),
        consumo("PERSONAL FLOW", 18000, "2026-11-03", { suscripcion: false }),
      ],
    });
    // Solo las suscripciones; cada una con la tuya que le corresponde, y la que pagaste a mano avisa que no se toca.
    expect(leido.consumos.map((c: { nombre: string }) => c.nombre)).toEqual(["NETFLIX.COM", "HOSTINGER", "PERSONAL FLOW"]);
    expect(leido.suscripciones).toEqual([
      expect.objectContaining({ comoFigura: "NETFLIX.COM", suscripcionId: netflix, nombre: "Netflix", monto: 5299, alcance: "general", tipo: "personal", categoria: "Suscripciones", incluir: true, aviso: null }),
      expect.objectContaining({ comoFigura: "HOSTINGER", suscripcionId: hosting, incluir: true, aviso: "No se toca: la marcaste pagada a mano el 12/11." }),
      expect.objectContaining({ comoFigura: "OPENAI *CHATGPT", suscripcionId: null, nombre: "OPENAI *CHATGPT", moneda: "USD", incluir: true }),
    ]);
    const [n, h, c] = leido.suscripciones;
    const aPagos = [
      { ...n, alcance: "lugar", lugarId: express, tipo: null, categoria: "Entretenimiento" },
      h,
      { ...c, nombre: "ChatGPT", tipo: "negocio", categoria: "Software" },
    ];
    const { faltan: _, ...revisado } = leido;
    const guardado = (await guardar({ ...revisado, suscripciones: aPagos })).json();
    expect(guardado.suscripciones).toEqual({ pasadas: 2, avisos: ["Hosting: no se tocó porque la marcaste pagada a mano el 12/11."] });

    // Netflix: pagada con la Visa el 05/11 con el monto del resumen, en Express 1 y en su categoría, con la línea fina.
    const nov = await mes("2026-11");
    const n1 = nov.items.find((i: Item) => i.suscripcionId === netflix);
    expect(n1).toMatchObject({ periodo: "2026-11", mesPago: "2026-11", vence: "2026-11-05", estado: "pagado", monto: 5299, pagadoEn: "2026-11-05", forma: "VISA Banco Formosa ···1376", lugar: "Express 1", categoria: "Entretenimiento" });
    expect(n1.extraido).toEqual({ tarjetaId: id, tarjeta: "VISA Banco Formosa ···1376", cierre: "2026-11-16" });
    // El resumen de la Visa no cuenta dos veces Netflix (ChatGPT es en dólares: no está en el saldo en pesos).
    const visa = nov.items.find((i: Item) => i.resumen);
    expect(visa.resumen).toEqual({ total: 386540.75, pagado: 0, enSuscripciones: 5299 });
    expect(visa.monto).toBeCloseTo(386540.75 - 5299, 2);
    // El hosting quedó como lo pagaste.
    expect(nov.items.find((i: Item) => i.suscripcionId === hosting)).toMatchObject({ forma: "Transferencia", extraido: null });

    // Las suscripciones toman el monto, la tarjeta, dónde van y se renuevan; ChatGPT se creó.
    const lista = (await api("GET", "suscripciones")).suscripciones;
    expect(lista.find((s: { id: number }) => s.id === netflix)).toMatchObject({ monto: 5299, fechaVto: "2026-12-05", tarjetaId: id, alcance: "lugar", lugarId: express, categoria: "Entretenimiento", comoFigura: "" });
    const chatgpt = lista.find((s: { nombre: string }) => s.nombre === "ChatGPT");
    expect(chatgpt).toMatchObject({ monto: 20, moneda: "USD", fechaVto: "2026-12-08", tarjetaId: id, alcance: "general", negocio: true, categoria: "Software", comoFigura: "" });
    expect(nov.items.find((i: Item) => i.suscripcionId === chatgpt.id)).toMatchObject({ moneda: "USD", monto: 20, estado: "pagado", lugar: "General", tipo: "negocio" });
    // El de diciembre sale de la suscripción: en Express 1, sin pagar.
    expect(await de("2026-12", "Netflix")).toMatchObject({ estado: "pendiente", lugar: "Express 1", categoria: "Entretenimiento", monto: 5299, extraido: null });

    // Cambiar dónde va desde Pagos: lo que falta pagar lo toma; lo pagado queda.
    await api("PUT", `suscripciones/${netflix}/pagos`, { alcance: "general", tipo: "personal", categoria: "Streaming" });
    expect(await de("2026-12", "Netflix")).toMatchObject({ lugar: "General", tipo: "personal", categoria: "Streaming" });
    expect(await de("2026-11", "Netflix")).toMatchObject({ lugar: "Express 1", categoria: "Entretenimiento" });
    // Un lugar que usa una suscripción no se puede borrar mientras tenga pagos.
    expect((await app.inject({ method: "DELETE", url: `/api/pagos/lugares/${express}`, headers })).statusCode).toBe(400);

    // «Pasar suscripciones a Pagos» del resumen ya importado: lo que pasó (con ChatGPT en dólares) y los débitos guardados.
    const [resumen] = await api("GET", `tarjetas/${id}/suscripciones`);
    expect(resumen).toMatchObject({ cierre: "2026-11-16", vencimiento: "2026-11-25" });
    expect(resumen.suscripciones.map((x: { comoFigura: string; suscripcionId: number | null; incluir: boolean }) => [x.comoFigura, x.suscripcionId, x.incluir])).toEqual([
      ["NETFLIX.COM", netflix, true],
      ["HOSTINGER", hosting, true],
      ["PERSONAL FLOW", null, false],
      ["ChatGPT", chatgpt.id, true],
    ]);
    // Sacar Netflix: vuelve a como la arma Pagos (renovada, sin la línea fina) y la Visa vuelve a contar todo.
    const sinNetflix = resumen.suscripciones.filter((x: { incluir: boolean; comoFigura: string }) => x.incluir && x.comoFigura !== "NETFLIX.COM");
    expect(await api("PUT", `tarjetas/resumenes/${resumen.resumenId}/suscripciones`, sinNetflix)).toEqual({ pasadas: 1, avisos: ["Hosting: no se tocó porque la marcaste pagada a mano el 12/11."] });
    expect(await de("2026-11", "Netflix")).toMatchObject({ estado: "pagado", monto: 5299, extraido: null });
    expect((await de("2026-11", "VISA")).resumen.enSuscripciones).toBe(0);

    // Reimportar el resumen con Netflix: vuelve a pasar. Desmarcarla en Pagos le saca la línea fina y la Visa la cuenta
    // (como ya se renovó, Pagos la vuelve a dar por pagada sola, como siempre).
    expect((await guardar({ ...revisado, suscripciones: aPagos.map((x) => (x === aPagos[2] ? { ...x, suscripcionId: chatgpt.id } : x)) })).json().suscripciones.pasadas).toBe(2);
    const otraVez = await de("2026-11", "Netflix");
    expect(otraVez.extraido).not.toBeNull();
    await api("POST", `pagos/${otraVez.id}/desmarcar`);
    expect(await de("2026-11", "Netflix")).toMatchObject({ estado: "pagado", extraido: null });
    expect((await de("2026-11", "VISA")).resumen.enSuscripciones).toBe(0);
    expect(await db.select().from(tarjetaResumen)).toHaveLength(1);
  });
});
