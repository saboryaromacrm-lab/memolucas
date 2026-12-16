import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { DateTime } from "luxon";
import sharp from "sharp";
import { rutas } from "../src/entorno.js";
import { actualizarConfig } from "../src/servicios/configuracion.js";
import { baseLimpia, panelConSesion, reloj } from "./ayuda.js";

// Claude simulado: un "guion" decide qué herramientas llama (las herramientas son las de verdad) y qué contesta.
type Llamada = { name: string; input: Record<string, unknown> };
type Bloque = { type: string; text?: string; source?: { media_type: string } };
type Params = { system: string; tools: { name: string; run?: (i: unknown) => Promise<string> }[]; messages: { role: string; content: string | Bloque[] }[] };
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

/** Un formulario con campos y archivos, como lo manda el navegador. */
function formulario(campos: Record<string, string>, archivos: { nombre: string; datos: Buffer; tipo: string }[]) {
  const borde = "----prueba" + Math.random().toString(16).slice(2);
  const partes = [
    ...Object.entries(campos).map(([k, v]) => Buffer.from(`--${borde}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)),
    ...archivos.flatMap((a) => [
      Buffer.from(`--${borde}\r\nContent-Disposition: form-data; name="archivos"; filename="${a.nombre}"\r\nContent-Type: ${a.tipo}\r\n\r\n`),
      a.datos,
      Buffer.from("\r\n"),
    ]),
    Buffer.from(`--${borde}--\r\n`),
  ];
  return { payload: Buffer.concat(partes), tipo: `multipart/form-data; boundary=${borde}` };
}
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF", "latin1");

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
    fs.rmSync(path.join(rutas.media, "pagos-chat"), { recursive: true, force: true });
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
      { tipo: "pagar", pagoId: alquiler, monto: null, fecha: "2026-12-09", formaId: transferencia, parcial: false, texto: "Marcar pagado Alquiler · Express 1 (diciembre 2026): $ 650.000,00 con Transferencia Galicia, el 09/12.", hecha: false },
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
      "proponer_reemplazo",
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

  it("con fotos y PDF pegados: la IA los lee, el comprobante queda en el pago, propone la revisión y se borran con la conversación", async () => {
    const casa = (await api("POST", "pagos/lugares", { nombre: "Casa", tipo: "personal" })).id;
    const mp = (await api("POST", "pagos/formas", { nombre: "Mercado Pago", tipo: "billetera" })).id;
    await actualizarConfig({ pagosDesde: "2026-11" });
    await api("POST", "pagos/fijos", { alcance: "lugar", lugarId: casa, tipo: null, reparto: null, nombre: "Luz", categoria: "Servicios", monto: 30000, variable: true, moneda: "ARS", dia: 15, frecuencia: "mensual", desde: "2026-11", desfase: 0, formaId: null, cuenta: "", avisoDias: null, nota: "" });
    const { id: luzNov } = (await api("GET", "pagos/mes?periodo=2026-11&por=pago")).items[0];
    await api("POST", `pagos/${luzNov}/pagar`, { fecha: "2026-11-14", monto: 30000, formaId: mp });
    const { id: luz } = (await api("GET", "pagos/mes?periodo=2026-12&por=pago")).items[0];
    const foto = await sharp({ create: { width: 900, height: 1200, channels: 3, background: "#eef" } }).png().toBuffer();
    const mandar = (archivos: { nombre: string; datos: Buffer; tipo: string }[], texto = "pagué la luz con mercado pago") => {
      const f = formulario({ texto, periodo: "2026-12", por: "pago" }, archivos);
      return app.inject({ method: "POST", url: "/api/pagos/chat/archivos", headers: { ...headers, "content-type": f.tipo }, payload: f.payload });
    };

    let resultados: string[] = [];
    guion.mockReturnValueOnce({
      llamadas: [
        { name: "proponer_pagado", input: { pago_id: luz, forma: "mercado pago", monto: 31200, comprobante: 1 } },
        { name: "proponer_pagado", input: { pago_id: luz, comprobante: 3 } },
        { name: "proponer_revision", input: { archivo: 2 } },
      ],
      responder: (r) => ((resultados = r), "Es el comprobante de la luz de Casa: confirmá abajo."),
    });
    const r = await mandar([
      { nombre: "comprobante.png", datos: foto, tipo: "image/png" },
      { nombre: "resumen.pdf", datos: PDF, tipo: "application/pdf" },
    ]);
    expect(r.statusCode, r.body).toBe(200);

    // La IA ve las dos cosas con el texto, y tiene con qué proponer la revisión.
    const { messages, tools, system } = guion.mock.calls[0][0];
    const actual = messages.at(-1)!.content as Bloque[];
    expect(actual.map((b) => b.source?.media_type ?? b.type)).toEqual(["image/webp", "application/pdf", "text"]);
    expect(actual[2].text).toContain("pagué la luz con mercado pago\n[Adjuntó: 1. comprobante.webp, 2. resumen.pdf]");
    expect(tools.map((t) => t.name)).toContain("proponer_revision");
    expect(system).toContain("Puede pegar o adjuntar fotos y PDF");
    expect(resultados[1]).toContain("no adjuntó ese archivo");

    const conversacion = await api("GET", "pagos/chat");
    const [entrante] = conversacion.mensajes;
    expect(entrante).toMatchObject({ texto: "pagué la luz con mercado pago", adjuntos: [{ nombre: "comprobante.webp", mime: "image/webp", conMini: true }, { nombre: "resumen.pdf", mime: "application/pdf" }] });
    expect(r.json().propuestas).toEqual([
      expect.objectContaining({
        tipo: "pagar",
        pagoId: luz,
        monto: 31200,
        comprobante: { mensajeId: entrante.id, indice: 0 },
        parcial: false,
        texto: expect.stringMatching(/\(con el comprobante\)\. En noviembre fue \$ 30\.000,00: subió \$ 1\.200,00 \(\+4 %\)\.$/),
      }),
      { tipo: "revision", mensajeId: entrante.id, indice: 1, texto: "Abrir la revisión de la IA con «resumen.pdf»", hecha: false },
    ]);

    // Se ven (cifrados en el disco) y la miniatura queda en la caché.
    const mini = await app.inject({ method: "GET", url: `/api/pagos/chat/adjuntos/${entrante.id}/0?mini=1`, headers });
    expect([mini.statusCode, mini.headers["content-type"]]).toEqual([200, "image/webp"]);
    const original = await app.inject({ method: "GET", url: `/api/pagos/chat/adjuntos/${entrante.id}/1`, headers });
    expect([original.headers["content-type"], original.rawPayload.subarray(0, 5).toString()]).toEqual(["application/pdf", "%PDF-"]);
    const carpeta = path.join(rutas.media, "pagos-chat");
    expect(fs.readdirSync(carpeta).every((n) => !fs.readFileSync(path.join(carpeta, n)).subarray(0, 5).toString().startsWith("%PDF"))).toBe(true);

    // Al confirmar el pago, el comprobante queda en el pago; el monto del mes pasa a ser lo pagado.
    await api("POST", `pagos/${luz}/pagar`, { fecha: "2026-12-09", monto: 31200, formaId: mp, parcial: false });
    expect((await api("GET", "pagos/mes?periodo=2026-12&por=pago")).items[0]).toMatchObject({ id: luz, monto: 31200, pagado: 31200, falta: 0, estado: "pagado", anterior: { periodo: "2026-11", monto: 30000 } });
    await api("POST", "pagos/chat/comprobante", { pagoId: luz, mensajeId: entrante.id, indice: 0 });
    const comprobante = await app.inject({ method: "GET", url: `/api/pagos/${luz}/comprobante`, headers });
    expect([comprobante.statusCode, comprobante.headers["content-type"]]).toEqual([200, "image/webp"]);

    // Un comprobante de un mes que ya figura pagado: lo avisa y propone reemplazar ese pago.
    guion.mockReturnValueOnce({
      llamadas: [
        { name: "proponer_pagado", input: { pago_id: luzNov, monto: 30500, comprobante: 1 } },
        { name: "proponer_reemplazo", input: { pago_id: luzNov, monto: 30500, fecha: "2026-12-09", forma: "mercado pago", comprobante: 1 } },
      ],
      responder: (r) => ((resultados = r), "La de noviembre ya figura pagada con $ 30.000: ¿la reemplazo?"),
    });
    const ya = await mandar([{ nombre: "vep.png", datos: foto, tipo: "image/png" }], "asentá este");
    expect(resultados[0]).toContain("ya figura pagado: $ 30.000,00 el 14/11 con Mercado Pago");
    const [reemplazo] = ya.json().propuestas;
    expect(reemplazo).toMatchObject({
      tipo: "reemplazar",
      pagoId: luzNov,
      monto: 30500,
      formaId: mp,
      texto: "Reemplazar el pago de Luz · Casa (noviembre 2026) ($ 30.000,00 el 14/11 con Mercado Pago) por $ 30.500,00 con Mercado Pago, el 09/12 (con el comprobante).",
    });
    await api("PUT", `pagos/${luzNov}/pago`, { monto: 30500, fecha: "2026-12-09", formaId: mp, reemplazar: true });
    expect((await api("GET", "pagos/mes?periodo=2026-11&por=pago")).items[0]).toMatchObject({ id: luzNov, estado: "pagado", monto: 30500, pagos: [{ monto: 30500, fecha: "2026-12-09" }] });

    // Lo que no lee (un Word) no se manda; más de 5, tampoco.
    const word = await mandar([{ nombre: "contrato.docx", datos: Buffer.from("PK\x03\x04 un word"), tipo: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }]);
    expect([word.statusCode, word.json().error]).toEqual([400, "«contrato.docx»: el chat lee fotos y PDF. Para guardarlo, usá Documentos."]);
    const seis = await mandar(Array.from({ length: 6 }, (_, k) => ({ nombre: `f${k}.png`, datos: foto, tipo: "image/png" })));
    expect(seis.statusCode).toBe(400);

    // Solo la foto, sin escribir nada: el mensaje queda sin texto (se ve la miniatura).
    guion.mockReturnValueOnce({ llamadas: [], responder: () => "¿Qué querés hacer con esta foto?" });
    expect((await mandar([{ nombre: "captura.png", datos: foto, tipo: "image/png" }], "")).statusCode).toBe(200);
    expect((guion.mock.calls.at(-1)![0].messages.at(-1)!.content as Bloque[])[1].text).toMatch(/\]\n\[Adjuntó: 1\. captura\.webp\]$/);
    expect((await api("GET", "pagos/chat")).mensajes.at(-2)).toMatchObject({ texto: "", adjuntos: [{ nombre: "captura.webp" }] });

    // Lo adjuntado antes no se vuelve a mandar a la IA: queda anotado.
    guion.mockReturnValueOnce({ llamadas: [], responder: () => "De nada 🙌" });
    await api("POST", "pagos/chat", { texto: "gracias", periodo: "2026-12", por: "pago" });
    expect(guion.mock.calls.at(-1)![0].messages[0].content).toBe("pagué la luz con mercado pago\n[Adjuntó: comprobante.webp, resumen.pdf]");
    expect(guion.mock.calls.at(-1)![0].messages.at(-3)!.content).toBe("[Adjuntó: captura.webp]");

    // Nueva conversación: los archivos se van con ella.
    await api("DELETE", "pagos/chat");
    expect(fs.readdirSync(carpeta)).toEqual([]);
  });
});
