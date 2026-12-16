import { DateTime } from "luxon";
import type { EstadoPago, FrecuenciaPago, RepartoPago } from "../db/schema.js";
import { normalizar, plata } from "../lib/textos.js";

// Reglas de Pagos sin base de datos (se prueban solas): en qué meses toca cada pago, cuánto se espera, el estado, las
// alertas del mes y el CSV para el contador.

export type Moneda = "ARS" | "USD";
/** Cada parte que se pagó. */
/** Cada parte pagada, con qué se pagó (las viejas no lo tienen: vale la forma del pago). */
export type ParteDePago = { monto: number; fecha: string; formaId?: number };

/** Cada cuántos meses (0 = una sola vez). */
export const MESES_DE: Record<FrecuenciaPago, number> = { mensual: 1, bimestral: 2, trimestral: 3, cuatrimestral: 4, semestral: 6, anual: 12, unica: 0 };

/** "2026-11" de una fecha "2026-11-26". */
export const periodoDe = (fecha: string) => fecha.slice(0, 7);
export const sumarMeses = (periodo: string, n: number) => DateTime.fromISO(`${periodo}-01`).plus({ months: n }).toFormat("yyyy-MM");
const mesesEntre = (desde: string, hasta: string) => {
  const [a, m] = desde.split("-").map(Number);
  const [b, n] = hasta.split("-").map(Number);
  return (b - a) * 12 + (n - m);
};
/** "noviembre 2026". */
export const nombreMes = (periodo: string) => DateTime.fromISO(`${periodo}-01`).setLocale("es").toFormat("LLLL yyyy");

/** Si el pago fijo toca ese mes según su frecuencia (cuenta desde su primer mes). */
export function tocaEnMes(f: { frecuencia: FrecuenciaPago; desde: string }, periodo: string): boolean {
  const n = mesesEntre(f.desde, periodo);
  if (n < 0) return false;
  const cada = MESES_DE[f.frecuencia];
  return cada === 0 ? n === 0 : n % cada === 0;
}

/** La fecha de vencimiento en ese mes (si el día no existe, el último del mes: el 31 en noviembre es el 30). */
export function venceEn(dia: number, periodo: string): string {
  const inicio = DateTime.fromISO(`${periodo}-01`);
  return inicio.set({ day: Math.min(Math.max(1, dia), inicio.daysInMonth!) }).toISODate()!;
}

/** Lo que se espera pagar: el fijo; el variable, lo último que se pagó (los montos tienden a subir; si todavía no se pagó ninguno, el estimado). */
export function esperadoDe(f: { monto: number; variable: boolean }, anteriores: number[]): number {
  const ultimo = anteriores.filter((m) => m > 0).at(-1);
  return f.variable && ultimo ? ultimo : f.monto;
}

/**
 * Cuánto le toca a cada lugar de un pago repartido: en partes iguales o por porcentaje. En centavos, y el último lugar
 * se lleva lo que sobra del redondeo, así la suma da justo el total.
 */
export function repartir(monto: number, reparto: RepartoPago): { lugarId: number; porcentaje: number; monto: number }[] {
  if (!reparto.length) return [];
  const pesos = reparto.every((r) => r.porcentaje !== null) ? reparto.map((r) => r.porcentaje!) : reparto.map(() => 1);
  const total = pesos.reduce((a, b) => a + b, 0) || 1;
  const centavos = Math.round(monto * 100);
  let asignado = 0;
  return reparto.map((r, i) => {
    const c = i === reparto.length - 1 ? centavos - asignado : Math.round((centavos * pesos[i]) / total);
    asignado += c;
    return { lugarId: r.lugarId, porcentaje: (pesos[i] / total) * 100, monto: c / 100 };
  });
}

/** Qué está mal en un reparto (o null): al menos 2 lugares distintos; porcentajes en todos o en ninguno, que sumen 100. */
export function errorDeReparto(reparto: RepartoPago): string | null {
  if (reparto.length < 2) return "Para repartirlo elegí al menos 2 lugares.";
  if (new Set(reparto.map((r) => r.lugarId)).size !== reparto.length) return "Hay un lugar repetido en el reparto.";
  const con = reparto.filter((r) => r.porcentaje !== null);
  if (con.length && con.length !== reparto.length) return "Poné el porcentaje de todos los lugares, o de ninguno (en partes iguales).";
  if (con.length && Math.abs(con.reduce((s, r) => s + r.porcentaje!, 0) - 100) > 0.01) return "Los porcentajes tienen que sumar 100.";
  if (con.some((r) => r.porcentaje! <= 0)) return "Cada porcentaje tiene que ser mayor que cero.";
  return null;
}

export const totalPagado = (pagos: ParteDePago[]) => pagos.reduce((s, p) => s + p.monto, 0);

/**
 * Cada pago es el completo: queda pagado aunque no llegue a lo cargado. Solo si se dijo que es en parte queda en parte
 * hasta cubrir lo cargado.
 */
export function estadoDe(cargado: number, pagos: ParteDePago[], parcial = false): Exclude<EstadoPago, "omitido"> {
  if (!pagos.length) return "pendiente";
  return !parcial || totalPagado(pagos) + 0.5 >= cargado ? "pagado" : "parcial";
}

/** Lo que vale el mes: pagado completo, lo pagado (la boleta real, más o menos que lo cargado); si no, lo cargado (o lo pagado, si ya lo pasó). */
export function montoDelMes(cargado: number, pagos: ParteDePago[], parcial = false): number {
  const pagado = Math.round(totalPagado(pagos) * 100) / 100;
  return pagos.length && !parcial ? pagado : Math.max(cargado, pagado);
}

/** Cuánto cambió respecto de antes, en proporción (0,034 = +3,4 %); null si antes no había monto. */
export const variacion = (actual: number, antes: number | null | undefined) => (antes ? (actual - antes) / antes : null);
const unDecimal = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
/** «+3,4 %», «−2 %». */
export const porcentaje = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${unDecimal.format(Math.abs(v * 100))} %`;

/**
 * Lo pagado contra la última vez de lo mismo: «En octubre fue $ 35.412: subió $ 1.200 (+3,4 %).» null si no hay con qué
 * comparar. periodo: el mes de lo pagado (si antes es de otro año, lo dice).
 */
export function textoVariacion(actual: number, antes: { periodo: string; monto: number } | null, periodo: string, moneda: Moneda): string | null {
  const v = antes ? variacion(actual, antes.monto) : null;
  if (!antes || v === null) return null;
  const mes = DateTime.fromISO(`${antes.periodo}-01`).setLocale("es").toFormat(antes.periodo.slice(0, 4) === periodo.slice(0, 4) ? "LLLL" : "LLLL yyyy");
  const dif = actual - antes.monto;
  if (Math.abs(dif) < 0.5) return `Igual que en ${mes} (${plata(antes.monto, moneda)}).`;
  return `En ${mes} fue ${plata(antes.monto, moneda)}: ${dif > 0 ? "subió" : "bajó"} ${plata(Math.abs(dif), moneda)} (${porcentaje(v)}).`;
}

// ───────────── Buscar en Pagos ─────────────

const VACIAS = new Set(["de", "del", "la", "el", "los", "las", "en", "y"]);
/**
 * Lo que se busca, palabra por palabra (sin tildes ni mayúsculas, en cualquier orden; las letras sueltas no cuentan).
 * Un número («493.430», «$1200») trae sus cifras, para buscarlo también en los montos.
 */
export type Termino = { palabra: string; cifras: string };
export function terminosDe(texto: string): Termino[] {
  return texto.split(/\s+/).flatMap((t) => {
    const palabra = normalizar(t).replace(/\s+/g, "");
    if ((palabra.length < 2 && !/\d/.test(palabra)) || VACIAS.has(palabra)) return [];
    return [{ palabra, cifras: /^\$?[\d.,]+$/.test(t) ? t.replace(/\D/g, "") : "" }];
  });
}
/** ¿Está en el texto (ya normalizado) o, si es un número, es el comienzo de alguno de los montos (en pesos o en centavos)? */
export const coincide = (t: Termino, donde: string, montos: number[]) =>
  donde.includes(t.palabra) || (t.cifras.length >= 2 && montos.some((m) => m > 0 && (String(Math.round(m)).startsWith(t.cifras) || String(Math.round(m * 100)).startsWith(t.cifras))));

/**
 * Los números de un concepto con lo que se encontró (sus meses, de cualquier orden): cuánto se pagó en total, el
 * promedio de los meses pagados, el último pago, cuánto varió en el año (el último contra el primero pagado en los 12
 * meses anteriores) y la serie de lo pagado mes a mes (para el gráfico).
 */
export function resumenDeConcepto(meses: { periodo: string; estado: EstadoPago; monto: number; pagado: number }[]) {
  const pagados = meses.filter((m) => m.estado === "pagado").sort((a, b) => a.periodo.localeCompare(b.periodo));
  const serie = pagados.map((m) => ({ periodo: m.periodo, monto: m.monto }));
  const ultimo = serie.at(-1) ?? null;
  const base = ultimo && serie.find((m) => m.periodo >= sumarMeses(ultimo.periodo, -12) && m.periodo < ultimo.periodo);
  return {
    totalPagado: Math.round(meses.reduce((s, m) => s + m.pagado, 0) * 100) / 100,
    promedio: serie.length ? Math.round((serie.reduce((s, m) => s + m.monto, 0) / serie.length) * 100) / 100 : null,
    ultimo,
    enElAnio: ultimo && base ? { desde: base.periodo, variacion: variacion(ultimo.monto, base.monto) } : null,
    serie,
  };
}

// ───────────── Alertas del mes (sin IA: salen de los números) ─────────────

export type ItemAlerta = { nombre: string; lugar: string; moneda: Moneda; monto: number; vence: string | null; estado: EstadoPago; promedioAnterior: number | null };

/** Sube más que esto respecto del promedio: se avisa. */
const SUBA_MINIMA = 0.25;

export function alertasDelMes(items: ItemAlerta[], hoy: string, totalAnterior: { ARS: number; USD: number } | null): string[] {
  const alertas: string[] = [];
  const vencidos = items.filter((i): i is ItemAlerta & { vence: string } => (i.estado === "pendiente" || i.estado === "parcial") && i.vence !== null && i.vence < hoy);
  if (vencidos.length)
    alertas.push(
      `${vencidos.length === 1 ? "Venció sin pagar" : `Vencieron sin pagar ${vencidos.length}`}: ${vencidos
        .slice(0, 4)
        .map((v) => `${v.nombre} · ${v.lugar} (${DateTime.fromISO(v.vence).toFormat("dd/MM")})`)
        .join(", ")}${vencidos.length > 4 ? "…" : ""}.`,
    );
  for (const i of items) {
    if (!i.promedioAnterior || i.estado === "omitido") continue;
    const suba = (i.monto - i.promedioAnterior) / i.promedioAnterior;
    if (suba >= SUBA_MINIMA) alertas.push(`${i.nombre} · ${i.lugar} viene ${Math.round(suba * 100)} % más que el promedio de los meses anteriores.`);
  }
  if (totalAnterior?.ARS) {
    const actual = items.filter((i) => i.moneda === "ARS" && i.estado !== "omitido").reduce((s, i) => s + i.monto, 0);
    const dif = (actual - totalAnterior.ARS) / totalAnterior.ARS;
    if (Math.abs(dif) >= 0.1) alertas.push(`El mes viene ${Math.round(Math.abs(dif) * 100)} % ${dif > 0 ? "arriba" : "abajo"} del anterior.`);
  }
  return alertas;
}

// ───────────── CSV para el contador ─────────────

/** Un renglón por lugar: un pago repartido sale en cada lugar con su parte (y "reparto" dice de cuánto). */
export type FilaCsv = {
  /** El mes al que corresponde y el mes en que se paga. */
  periodo: string;
  mesPago: string;
  vence: string | null;
  lugar: string;
  tipo: string;
  categoria: string;
  nombre: string;
  moneda: Moneda;
  esperado: number;
  pagado: number;
  estado: EstadoPago;
  pagadoEn: string | null;
  /** Con qué se pagó ("" si todavía no se pagó). */
  forma: string;
  reparto: string;
  nota: string;
};

const ESTADOS: Record<EstadoPago, string> = { pendiente: "Pendiente", parcial: "Pagado en parte", pagado: "Pagado", omitido: "No se pagó este mes" };

/** CSV que Excel abre bien en Argentina: punto y coma, coma decimal y BOM (para las tildes). */
export function aCsv(filas: FilaCsv[]): string {
  const celda = (v: string | number) => {
    const t = typeof v === "number" ? v.toFixed(2).replace(".", ",") : v;
    return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const fecha = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "");
  const encabezado = ["Corresponde a", "Se paga en", "Vence", "Lugar", "Tipo", "Categoría", "Pago", "Moneda", "Esperado", "Pagado", "Estado", "Pagado el", "Forma de pago", "Reparto", "Nota"];
  const lineas = filas.map((f) =>
    [f.periodo, f.mesPago, fecha(f.vence), f.lugar, f.tipo, f.categoria, f.nombre, f.moneda, f.esperado, f.pagado, ESTADOS[f.estado], fecha(f.pagadoEn), f.forma, f.reparto, f.nota]
      .map(celda)
      .join(";"),
  );
  return `﻿${[encabezado.join(";"), ...lineas].join("\r\n")}\r\n`;
}
