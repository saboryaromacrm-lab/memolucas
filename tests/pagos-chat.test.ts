import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { DateTime } from "luxon";
import { baseLimpia, panelConSesion, reloj } from "./ayuda.js";

// Claude simulado: un "guion" decide qué herramientas llama (las herramientas son las de verdad) y qué contesta.
type Llamada = { name: string; input: Record<string, unknown> };
type Params = { system: string; tools: { name: string; run?: (i: unknown) => Promise<string> }[]; messages: { role: string; content: string }[] };
const guion = vi.fn<(p: Params) => { llamadas: Llamada[]; responder: (resultados: string[]) => string }>();
const runner = (p: Params) => ({
  async *[Symbol.asyncIterator]() {
    const { llamadas, responder } = guion(p);
    const resultados: string[] = [];
    for (const l of llamadas) resultados.push(await p.tools.find((t) => t.name === l.name)!.run!(l.input));
    yield { usage: { input_tokens: 1000, output_tokens: 100 }, stop_reason: "end_turn", content: [{ type: "text", text: responder(resultados) }] };
  },
});
vi.mock("../src/bot/ia.js", async (orig) => ({ ...(await orig<object>()), cliente: () => ({ beta: { messages: { toolRunner: (p: Params) => runner(p) } } }) }));

const local = (iso: string) => DateTime.fromISO(iso, { zone: "America/Argentina/Buenos_Aires" }).toJSDate();

describe("chat de Pagos", () => {
  let app: FastifyInstance;
  let headers: Record<string, string>;
  const api = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) => {
    const r = await app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });
    expect(r.statusCode, r.body).toBe(200);
    return r.json();
  };

  beforeEach(async () => {
    await baseLimpia();
    guion.mockReset();
    reloj(local("2026-12-09T10:00"));
    ({ app, headers } = await panelConSesion());
  });
  afterEach(async () => {
    await app.close();
    vi.useRealTimers();
  });

  it("busca el pago del mes que mirás, lo muestra como tarjeta y propone pagarlo; si no existe, propone crearlo", async () => {
    const express = (await api("POST", "pagos/lugares", { nombre: "Express 1", tipo: "negocio" })).id;
    const transferencia = (await api("POST", "pagos/formas", { nombre: "Transferencia Galicia", tipo: "transferencia" })).id;
    await api("POST", "pagos/categorias", { nombre: "Servicios" });
    await api("POST", "pagos/fijos", { alcance: "lugar", lugarId: express, tipo: null, reparto: null, nombre: "Alquiler", categoria: "Alquiler", monto: 650000, variable: false, moneda: "ARS", dia: 5, frecuencia: "mensual", desde: "2026-12", desfase: 0, formaId: null, cuenta: "", avisoDias: null, nota: "" });
    const { id: alquiler } = (await api("GET", "pagos/mes?periodo=2026-12&por=pago")).items[0];

    let resultados: string[] = [];
    guion.mockReturnValueOnce({
      llamadas: [
        { name: "buscar_pagos", input: { texto: "alquiler del express 1" } },
        { name: "buscar_pagos", input: { texto: "plomero" } },
        { name: "mostrar_pagos", input: { ids: [alquiler, 999] } },
        { name: "proponer_pagado", input: { pago_id: alquiler, forma: "transferencia galicia" } },
        { name: "proponer_pagado", input: { pago_id: alquiler, forma: "bitcoin" } },
        { name: "proponer_monto_del_mes", input: { pago_id: alquiler, monto: 700000, observacion: "Aumento de diciembre" } },
        {
          name: "proponer_concepto",
          input: { alcance: "lugar", lugar: "Express 1", tipo: "negocio", repartir_entre: [], nombre: "Internet", categoria: "Servicios", monto: 25000, variable: false, moneda: "ARS", dia: 10, mes_vencido: false, frecuencia: "mensual", forma: "Transferencia Galicia", cuenta: "", nota: "", desde: "" },
        },
        { name: "proponer_suelto", input: { nombre: "Plomero", lugar: "Express 1", tipo: "negocio", categoria: "Otros", monto: 50000, moneda: "ARS", fecha: "2026-12-09", pagado: true, forma: "transferencia", observacion: "" } },
      ],
      responder: (r) => ((resultados = r), "Acá está el alquiler del Express 1 de diciembre. Confirmá abajo para marcarlo pagado."),
    });
    const r = await api("POST", "pagos/chat", { texto: "tengo que pagar el alquiler del express 1 de este mes", periodo: "2026-12", por: "pago" });

    // Lo encontró en el mes que mira; lo que no existe, lo dice.
    expect(JSON.parse(resultados[0])).toEqual([expect.objectContaining({ id: alquiler, pago: "Alquiler · Express 1", monto: 650000, estado: "vencido" })]);
    expect(resultados[1]).toContain("No hay pagos con eso");
    expect(resultados[2]).toBe("Se muestran 1 en el chat.");
    expect(resultados[4]).toContain("no tiene la forma «bitcoin»");
    // La respuesta: la tarjeta, lo propuesto (nada se cambió) y los pagos como están.
    expect(r.respuesta).toContain("alquiler del Express 1");
    expect(r.pagos).toEqual([alquiler]);
    expect(r.items).toEqual([expect.objectContaining({ id: alquiler, estado: "pendiente" })]);
    expect(r.propuestas).toEqual([
      { tipo: "pagar", pagoId: alquiler, monto: null, fecha: "2026-12-09", formaId: transferencia, texto: "Marcar pagado Alquiler · Express 1 (diciembre 2026): $ 650.000,00 con Transferencia Galicia, el 09/12", hecha: false },
      { tipo: "monto", pagoId: alquiler, monto: 700000, vence: null, nota: "Aumento de diciembre", texto: "Alquiler · Express 1 (diciembre 2026): monto $ 700.000,00, observación «Aumento de diciembre»", hecha: false },
      expect.objectContaining({ tipo: "concepto", desde: "2026-12", fijo: expect.objectContaining({ nombre: "Internet", alcance: "lugar", lugarId: express, categoria: "Servicios", monto: 25000, dia: 10, formaId: transferencia }) }),
      expect.objectContaining({ tipo: "suelto", suelto: expect.objectContaining({ nombre: "Plomero", lugarId: express, monto: 50000, pagado: true, formaId: transferencia }) }),
    ]);
    expect((await api("GET", "pagos/mes?periodo=2026-12&por=pago")).items[0]).toMatchObject({ estado: "pendiente", monto: 650000 });

    // Sabe qué mes y qué vista mira.
    const { system, tools } = guion.mock.calls[0][0];
    expect(system).toContain("Está mirando diciembre 2026 (lo que se paga en el mes)");
    expect(system).toContain("Express 1 (negocio)");
    expect(tools.map((t) => t.name)).toEqual([
      "buscar_pagos",
      "ver_mes",
      "ver_conceptos",
      "historial_pagos",
      "ver_cuentas",
      "mostrar_pagos",
      "proponer_pagado",
      "proponer_monto_del_mes",
      "proponer_no_se_paga",
      "proponer_concepto",
      "proponer_suelto",
      "proponer_le_pague",
    ]);

    // La conversación queda guardada con la tarjeta (su estado de ahora: después de pagarlo, pagado).
    await api("POST", `pagos/${alquiler}/pagar`, { formaId: transferencia, fecha: "2026-12-09" });
    const conversacion = await api("GET", "pagos/chat");
    expect(conversacion.mensajes.map((m: { direccion: string; pagos: number[] }) => [m.direccion, m.pagos])).toEqual([
      ["entrante", []],
      ["saliente", [alquiler]],
    ]);
    expect(conversacion.items).toEqual([expect.objectContaining({ id: alquiler, estado: "pagado" })]);
    expect(conversacion.mensajes[1].propuestas.map((p: { tipo: string; hecha: boolean }) => [p.tipo, p.hecha])).toEqual([
      ["pagar", false],
      ["monto", false],
      ["concepto", false],
      ["suelto", false],
    ]);

    // Lo que se hace desde el chat queda asentado (sin IA): la propuesta queda «Hecho» (aunque recargues) y se ve la tarjeta.
    await api("POST", "pagos/chat/hecho", { texto: "✅ Listo: marqué pagado *Alquiler · Express 1*.", pagos: [alquiler], propuesta: { mensajeId: r.id, indice: 0 } });
    const { id: internet } = await api("POST", "pagos/fijos", { ...r.propuestas[2].fijo, desde: "2026-12" });
    await api("POST", "pagos/chat/hecho", { texto: "✅ Listo: creé el concepto *Internet · Express 1*.", fijo: { id: internet, periodo: "2026-12" }, propuesta: { mensajeId: r.id, indice: 2 } });
    const asentado = await api("GET", "pagos/chat");
    const pagoInternet = (await api("GET", "pagos/mes?periodo=2026-12&por=pago")).items.find((i: { nombre: string }) => i.nombre === "Internet").id;
    expect(asentado.mensajes.map((m: { direccion: string; texto: string; pagos: number[] }) => [m.direccion, m.texto.slice(0, 20), m.pagos])).toEqual([
      ["entrante", "tengo que pagar el a", []],
      ["saliente", "Acá está el alquiler", [alquiler]],
      ["saliente", "✅ Listo: marqué paga", [alquiler]],
      ["saliente", "✅ Listo: creé el con", [pagoInternet]],
    ]);
    expect(asentado.mensajes[1].propuestas.map((p: { hecha: boolean }) => p.hecha)).toEqual([true, false, true, false]);
    expect(asentado.items.map((i: { id: number }) => i.id).sort()).toEqual([alquiler, pagoInternet].sort());

    // La siguiente pregunta lleva la conversación del chat de Pagos (y no la del Asistente).
    guion.mockReturnValueOnce({ llamadas: [], responder: () => "De nada 🙌" });
    await api("POST", "pagos/chat", { texto: "gracias", periodo: "2026-12", por: "pago" });
    expect(guion.mock.calls[1][0].messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(guion.mock.calls[1][0].messages[1].content).toContain("✅ Listo: creé el concepto *Internet · Express 1*.");
    expect((await api("GET", "agente")).length).toBe(0);

    // Nueva conversación: arranca de cero.
    await api("DELETE", "pagos/chat");
    expect((await api("GET", "pagos/chat")).mensajes).toEqual([]);
  });
});
