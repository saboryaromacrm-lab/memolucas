import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { DateTime } from "luxon";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rutas } from "../src/entorno.js";
import { avisarDocumentos, mandarPorWhatsapp, purgarDocumentos } from "../src/servicios/documentos.js";
import { baseLimpia, enviadorFalso, panelConSesion, reloj } from "./ayuda.js";

// La IA simulada: devuelve lo que diga cada prueba (y guarda lo que se le mandó).
const pedir = vi.fn();
vi.mock("../src/bot/ia.js", async (orig) => ({ ...(await orig<object>()), pedir: (...a: unknown[]) => pedir(...a) }));
const { guardarRecibido } = await import("../src/bot/ia-documentos.js");

const local = (iso: string) => DateTime.fromISO(iso, { zone: "America/Argentina/Buenos_Aires" }).toJSDate();
const carpetaArchivos = () => path.join(rutas.media, "documentos");

/** Un PDF de una hoja con un texto (armado a mano, con su índice). */
function pdf(texto: string) {
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    (() => {
      const s = `BT /F1 18 Tf 20 100 Td (${texto}) Tj ET`;
      return `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
    })(),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let salida = "%PDF-1.4\n";
  const posiciones: number[] = [];
  objetos.forEach((o, k) => {
    posiciones.push(salida.length);
    salida += `${k + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = salida.length;
  salida += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${posiciones.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}`;
  salida += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(salida, "latin1");
}

/** Un formulario con un archivo, como lo manda el navegador. */
function formulario(nombre: string, datos: Buffer, tipo: string) {
  const borde = "----prueba" + Math.random().toString(16).slice(2);
  const cabeza = `--${borde}\r\nContent-Disposition: form-data; name="archivo"; filename="${nombre}"\r\nContent-Type: ${tipo}\r\n\r\n`;
  return { payload: Buffer.concat([Buffer.from(cabeza), datos, Buffer.from(`\r\n--${borde}--\r\n`)]), tipo: `multipart/form-data; boundary=${borde}` };
}

describe("Documentos", () => {
  let app: FastifyInstance;
  let headers: Record<string, string>;
  const api = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) => {
    const r = await app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });
    expect(r.statusCode, r.body).toBe(200);
    return r.json();
  };
  const subir = async (id: number, nombre: string, datos: Buffer, tipo: string) => {
    const f = formulario(nombre, datos, tipo);
    return app.inject({ method: "POST", url: `/api/documentos/${id}/archivos`, headers: { ...headers, "content-type": f.tipo }, payload: f.payload });
  };

  beforeEach(async () => {
    await baseLimpia();
    fs.rmSync(carpetaArchivos(), { recursive: true, force: true });
    pedir.mockReset();
    reloj(local("2026-12-11T10:00"));
    ({ app, headers } = await panelConSesion());
  });
  afterEach(async () => {
    await app.close();
    vi.useRealTimers();
  });

  it("carpetas, documentos con archivos (fotos achicadas, PDF con su hoja, el resto tal cual), búsqueda, papelera y espacio", async () => {
    const auto = (await api("POST", "documentos/carpetas", { nombre: "Auto" })).id;
    const personal = (await api("POST", "documentos/carpetas", { nombre: "Personal" })).id;
    expect((await app.inject({ method: "POST", url: "/api/documentos/carpetas", headers, payload: { nombre: " auto " } })).json().error).toBe("Ya tenés la carpeta «Auto».");

    const seguro = await api("POST", "documentos", { nombre: "Póliza del auto", carpetaId: auto, etiquetas: ["Seguro", " seguro ", "2026"], anotacion: "Renovar en la *gestoría*", vence: "2026-12-20", avisoDias: 15 });
    expect(seguro).toMatchObject({ carpeta: "Auto", etiquetas: ["seguro", "2026"], estadoVence: "pronto", diasParaVencer: 9 });

    // Una foto grande del celular: queda en WebP de 2400 como mucho, con miniatura.
    const foto = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#e0e0e0" } }).jpeg().toBuffer();
    const rFoto = await subir(seguro.id, "IMG_1234.JPG", foto, "image/jpeg");
    expect(rFoto.statusCode, rFoto.body).toBe(200);
    expect(rFoto.json()).toMatchObject({ nombre: "IMG_1234.webp", mime: "image/webp", tipo: "imagen", ancho: 2400, alto: 1800, conMini: true });
    // Un PDF: tal cual, con la primera hoja de miniatura.
    const rPdf = await subir(seguro.id, "póliza.pdf", pdf("Poliza 778899"), "application/pdf");
    expect(rPdf.json()).toMatchObject({ nombre: "póliza.pdf", mime: "application/pdf", tipo: "pdf", conMini: true });
    // Un Word: tal cual, sin miniatura (el tipo sale de la extensión si el navegador no lo dice).
    const rWord = await subir(seguro.id, "nota.docx", Buffer.from("PK\u0003\u0004 word"), "application/octet-stream");
    expect(rWord.json()).toMatchObject({ mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", tipo: "otro", conMini: false });

    // Cifrados en el disco (no se lee la foto ni el PDF tal cual).
    const guardados = fs.readdirSync(carpetaArchivos());
    expect(guardados).toHaveLength(5);
    for (const g of guardados) expect(fs.readFileSync(path.join(carpetaArchivos(), g)).includes(Buffer.from("%PDF"))).toBe(false);

    // El PDF se ve en la página (con su nombre); el Word siempre se descarga; la miniatura queda en caché.
    const verPdf = await app.inject({ method: "GET", url: `/api/documentos/archivos/${rPdf.json().id}`, headers });
    expect(verPdf.headers["content-type"]).toBe("application/pdf");
    expect(verPdf.headers["content-disposition"]).toContain("inline;");
    expect(verPdf.headers["content-disposition"]).toContain("filename*=UTF-8''p%C3%B3liza.pdf");
    expect(verPdf.rawPayload.subarray(0, 4).toString()).toBe("%PDF");
    const verWord = await app.inject({ method: "GET", url: `/api/documentos/archivos/${rWord.json().id}`, headers });
    expect(verWord.headers["content-disposition"]).toContain("attachment;");
    const mini = await app.inject({ method: "GET", url: `/api/documentos/archivos/${rPdf.json().id}?mini=1`, headers });
    expect(mini.headers["content-type"]).toBe("image/webp");
    expect(mini.headers["cache-control"]).toContain("immutable");
    // Por partes (los videos en el celular).
    const parte = await app.inject({ method: "GET", url: `/api/documentos/archivos/${rPdf.json().id}`, headers: { ...headers, range: "bytes=0-3" } });
    expect(parte.statusCode).toBe(206);
    expect(parte.headers["content-range"]).toMatch(/^bytes 0-3\/\d+$/);
    expect(parte.body).toBe("%PDF");

    // Más documentos para buscar y filtrar.
    const dni = await api("POST", "documentos", { nombre: "DNI", carpetaId: personal, etiquetas: ["identidad"] });
    await api("POST", "documentos", { nombre: "Garantía heladera", vence: "2026-10-01" });
    const nombres = async (q: string) => (await api("GET", `documentos${q}`)).map((d: { nombre: string }) => d.nombre);
    expect(await nombres("")).toEqual(["Garantía heladera", "DNI", "Póliza del auto"]);
    expect(await nombres("?q=gestoria")).toEqual(["Póliza del auto"]);
    expect(await nombres("?q=poliza%20auto")).toEqual(["Póliza del auto"]);
    expect(await nombres("?q=img_1234")).toEqual(["Póliza del auto"]);
    expect(await nombres(`?carpeta=${personal}`)).toEqual(["DNI"]);
    expect(await nombres("?carpeta=sin")).toEqual(["Garantía heladera"]);
    expect(await nombres("?etiqueta=seguro")).toEqual(["Póliza del auto"]);
    expect(await nombres("?vence=pronto")).toEqual(["Garantía heladera", "Póliza del auto"]);
    expect(await nombres("?vence=vencidos")).toEqual(["Garantía heladera"]);

    // El catálogo: carpetas con cuántos tienen, etiquetas y espacio.
    const cat = await api("GET", "documentos/catalogo");
    expect(cat.carpetas).toEqual([
      { id: auto, nombre: "Auto", cantidad: 1 },
      { id: personal, nombre: "Personal", cantidad: 1 },
    ]);
    expect(cat.sinCarpeta).toBe(1);
    expect(cat.etiquetas.map((e: { nombre: string }) => e.nombre)).toEqual(["2026", "identidad", "seguro"]);
    expect(cat.espacio).toMatchObject({ archivos: 3, documentos: 3 });
    expect(cat.espacio.bytes).toBeGreaterThan(0);

    // Borrar una carpeta no borra sus documentos.
    await api("DELETE", `documentos/carpetas/${personal}`);
    expect((await api("GET", `documentos/${dni.id}`)).carpetaId).toBeNull();

    // Papelera: sale de la lista, vuelve, y del todo se borra con sus archivos.
    await api("DELETE", `documentos/${seguro.id}`);
    expect(await nombres("")).toEqual(["Garantía heladera", "DNI"]);
    expect(await nombres("?papelera=1")).toEqual(["Póliza del auto"]);
    await api("POST", `documentos/${seguro.id}/restaurar`);
    expect(await nombres("?papelera=1")).toEqual([]);
    await api("DELETE", `documentos/${seguro.id}`);
    vi.setSystemTime(local("2027-01-12T10:00"));
    await purgarDocumentos();
    vi.setSystemTime(local("2026-12-11T12:00"));
    expect(await nombres("?papelera=1")).toEqual([]);
    expect(fs.readdirSync(carpetaArchivos())).toEqual([]);
  });

  it("avisa por WhatsApp los días antes de que venza (una vez por vencimiento) y manda los archivos si se los pedís", async () => {
    const wa = enviadorFalso();
    const auto = (await api("POST", "documentos/carpetas", { nombre: "Auto" })).id;
    const vtv = await api("POST", "documentos", { nombre: "VTV", carpetaId: auto, vence: "2026-12-30", avisoDias: 15 });
    await api("POST", "documentos", { nombre: "Vencido hace rato", vence: "2026-11-01" });
    await subir(vtv.id, "vtv.png", await sharp({ create: { width: 200, height: 100, channels: 3, background: "#fff" } }).png().toBuffer(), "image/png");

    // Faltan 19 días: todavía no.
    await avisarDocumentos();
    expect(wa.enviados).toEqual([]);
    // 15 días antes, a la hora de siempre: avisa una sola vez (lo ya vencido no se avisa).
    vi.setSystemTime(local("2026-12-15T10:00"));
    await avisarDocumentos();
    await avisarDocumentos();
    expect(wa.enviados.map((e) => e.texto)).toEqual(["📁 *VTV* vence en 15 días (mié 30/12).\nEstá en Documentos › Auto. Si querés, pedime «mandame VTV»."]);
    // Si cambia el vencimiento, avisa de nuevo cuando toque.
    await api("PUT", `documentos/${vtv.id}`, { vence: "2026-12-20" });
    await avisarDocumentos();
    expect(wa.enviados).toHaveLength(2);

    // «Mandame la VTV»: la foto va como foto (JPEG), con el nombre del documento.
    expect(await mandarPorWhatsapp(vtv.id)).toEqual({ nombre: "VTV", archivos: 1 });
    expect(wa.enviados[2]).toMatchObject({ texto: "📁 VTV", archivo: "vtv.webp (image/jpeg)" });
  });

  it("la IA lee el documento y propone cómo guardarlo; por WhatsApp se guarda solo", async () => {
    const auto = (await api("POST", "documentos/carpetas", { nombre: "Auto" })).id;
    pedir.mockResolvedValue({ nombre: "Póliza del auto · La Segunda", carpeta: "auto", etiquetas: ["Seguro"], vence: "2027-03-01", resumen: "Seguro contra todo riesgo del Gol.", texto: "Póliza 778899 · Patente AB123CD", concepto_id: 999 });

    const doc = await api("POST", "documentos", { nombre: "póliza" });
    await subir(doc.id, "póliza.pdf", pdf("Poliza 778899"), "application/pdf");
    const propuesta = await api("POST", `documentos/${doc.id}/leer`);
    expect(propuesta).toEqual({ nombre: "Póliza del auto · La Segunda", carpetaId: auto, etiquetas: ["seguro"], vence: "2027-03-01", resumen: "Seguro contra todo riesgo del Gol.", fijoId: null });
    // Le llegó el PDF y sabe qué carpetas hay.
    const [, , system, mensajes] = pedir.mock.calls[0];
    expect(system).toContain("Sus carpetas: Auto.");
    expect(mensajes[0].content[0]).toMatchObject({ type: "document", source: { media_type: "application/pdf" } });
    // Lo leído adentro sirve para buscar (aunque no se haya guardado la propuesta).
    expect((await api("GET", "documentos?q=AB123CD")).map((d: { id: number }) => d.id)).toEqual([doc.id]);

    // Sin fotos ni PDF no hay nada que leer.
    const vacio = await api("POST", "documentos", { nombre: "Nada" });
    expect((await app.inject({ method: "POST", url: `/api/documentos/${vacio.id}/leer`, headers })).json().error).toContain("La IA lee fotos y PDF");

    // Por WhatsApp: «guardalo en documentos, es el del Gol» → se crea, se lee y queda ordenado (lo demás es la anotación).
    const foto = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#ddd" } }).jpeg().toBuffer();
    const { doc: guardado, leido } = await guardarRecibido({ datos: foto, mime: "image/jpeg", nombre: "foto.jpg" }, "Guardalo en documentos, es el del Gol");
    expect(leido).toBe(true);
    expect(guardado).toMatchObject({ nombre: "Póliza del auto · La Segunda", carpeta: "Auto", etiquetas: ["seguro"], vence: "2027-03-01", anotacion: "es el del Gol" });
    expect(guardado.archivos).toEqual([expect.objectContaining({ nombre: "foto.webp", tipo: "imagen" })]);
    expect(pedir.mock.calls[1][3][0].content.at(-1).text).toContain("Lo que dijo al mandarlo: Guardalo en documentos, es el del Gol");
  });
});
