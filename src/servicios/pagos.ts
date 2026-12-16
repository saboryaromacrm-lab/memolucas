import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { DateTime } from "luxon";
import { db } from "../db/index.js";
import {
  pagoAnalisis,
  pagoFijo,
  pagoForma,
  pagoLugar,
  pagoMes,
  suscripcion,
  tarjeta,
  tarjetaResumen,
  type AlcancePago,
  type FrecuenciaPago,
  type PagoMes,
  type RepartoPago,
  type Suscripcion,
  type TipoLugar,
} from "../db/schema.js";
import { abrir, cifrar, descifrar, sellar } from "../lib/cifrado.js";
import { bus } from "../lib/eventos.js";
import { hoyIso } from "../lib/fechas.js";
import { normalizar, plata } from "../lib/textos.js";
import { almacenCifrado, comoWebp } from "./archivos-cifrados.js";
import { actualizarConfig, obtenerConfig } from "./configuracion.js";
import { asegurarCategoria } from "./pagos-categorias.js";
import { formaActiva, formaDeTarjeta, nombreDeTarjeta } from "./pagos-formas.js";
import {
  aCsv,
  alertasDelMes,
  coincide,
  errorDeReparto,
  esperadoDe,
  estadoDe,
  montoDelMes,
  nombreMes,
  periodoDe,
  repartir,
  resumenDeConcepto,
  sumarMeses,
  terminosDe,
  tocaEnMes,
  totalPagado,
  venceEn,
  type FilaCsv,
  type Moneda,
  type ParteDePago,
} from "./pagos-reglas.js";
import { ErrorUsuario } from "./recordatorios.js";
import { PERIODOS, renovarSuscripcion } from "./suscripciones.js";
import { marcarPago } from "./tarjetas.js";

// Pagos: lugares (locales, casa…), lo que se paga siempre en cada uno (los fijos) y cada pago de cada mes. El mes se
// arma solo con los fijos que tocan, las suscripciones que vencen y los resúmenes de las tarjetas, sin cargarlos dos
// veces; se suman los pagos sueltos.

type DatosFijo = { nombre: string; monto: number; cuenta: string; nota: string };
/** parcial: dijo que lo pagado es una parte (si no, cada pago es el completo). */
export type DatosMes = { nombre: string; esperado: number; boleta: number | null; pagos: ParteDePago[]; cuenta: string; nota: string; parcial?: boolean };

const ILEGIBLE = "(no se pudo descifrar)";
export const abrirFijo = (c: string) => abrir<DatosFijo>(c, { nombre: ILEGIBLE, monto: 0, cuenta: "", nota: "" });
export const abrirMes = (c: string) => ({ boleta: null, pagos: [], cuenta: "", nota: "", ...abrir<Partial<DatosMes>>(c, { nombre: ILEGIBLE, esperado: 0 }) }) as DatosMes;
/** Lo cargado del mes: la boleta, o lo estimado. */
const cargadoDe = (d: DatosMes) => d.boleta ?? d.esperado;
const estadoMes = (d: DatosMes) => estadoDe(cargadoDe(d), d.pagos, d.parcial);
/** Lo que vale el mes (ver montoDelMes); el resumen de una tarjeta, siempre su total (sale de Tarjetas). */
const montoMes = (r: PagoMes, d: DatosMes) => (r.tarjetaId ? cargadoDe(d) : montoDelMes(cargadoDe(d), d.pagos, d.parcial));

const comprobantes = almacenCifrado("pagos");
export const COMPROBANTE_MAX_BYTES = 15 * 1024 * 1024;

const avisar = () => bus.avisar("pagos");
const mesActual = () => periodoDe(hoyIso());

// ───────────── Lugares ─────────────

/** Los lugares, con cuántos pagos fijos tiene cada uno (también los repartidos en los que entra). */
export async function listarLugares() {
  const [lugares, fijos] = await Promise.all([
    db.select().from(pagoLugar).orderBy(asc(pagoLugar.orden), asc(pagoLugar.id)),
    db.select({ lugarId: pagoFijo.lugarId, reparto: pagoFijo.reparto }).from(pagoFijo),
  ]);
  const entra = (id: number) => fijos.filter((f) => f.lugarId === id || f.reparto?.some((r) => r.lugarId === id)).length;
  return lugares.map((l) => ({ ...l, fijos: entra(l.id) }));
}

export async function crearLugar(d: { nombre: string; tipo: TipoLugar }) {
  const nombre = d.nombre.trim();
  if (!nombre) throw new ErrorUsuario("Falta el nombre del lugar.");
  const [{ n }] = await db.select({ n: count() }).from(pagoLugar);
  const [l] = await db.insert(pagoLugar).values({ nombre, tipo: d.tipo, orden: n + 1 }).returning();
  avisar();
  return l;
}

export async function actualizarLugar(id: number, d: { nombre?: string; tipo?: TipoLugar }) {
  if (d.nombre !== undefined && !d.nombre.trim()) throw new ErrorUsuario("Falta el nombre del lugar.");
  await db
    .update(pagoLugar)
    .set({ ...(d.nombre !== undefined ? { nombre: d.nombre.trim() } : {}), ...(d.tipo ? { tipo: d.tipo } : {}) })
    .where(eq(pagoLugar.id, id));
  avisar();
}

export async function borrarLugar(id: number) {
  const enReparto = sql`@> ${JSON.stringify([{ lugarId: id }])}::jsonb`;
  const [[{ fijos }], [{ pagos }], [{ suscripciones }]] = await Promise.all([
    db.select({ fijos: count() }).from(pagoFijo).where(or(eq(pagoFijo.lugarId, id), sql`${pagoFijo.reparto} ${enReparto}`)),
    db.select({ pagos: count() }).from(pagoMes).where(or(eq(pagoMes.lugarId, id), sql`${pagoMes.reparto} ${enReparto}`)),
    db.select({ suscripciones: count() }).from(suscripcion).where(or(eq(suscripcion.lugarId, id), sql`${suscripcion.reparto} ${enReparto}`)),
  ]);
  if (fijos || pagos || suscripciones) throw new ErrorUsuario("Ese lugar tiene pagos cargados: pasalos a otro lugar o borralos antes.");
  await db.delete(pagoLugar).where(eq(pagoLugar.id, id));
  avisar();
}

// ───────────── Lo que se paga siempre (los fijos) ─────────────

/** A qué corresponde: el lugar, el reparto o, si es general, de negocio o personal. */
export type Alcance = { alcance: AlcancePago; lugarId: number | null; tipo: TipoLugar | null; reparto: RepartoPago | null };

export type EntradaFijo = Alcance & {
  nombre: string;
  categoria: string;
  monto: number;
  variable: boolean;
  moneda: Moneda;
  /** null: sin vencimiento. */
  dia: number | null;
  frecuencia: FrecuenciaPago;
  /** El primer mes al que corresponde. */
  desde?: string;
  /** Cuándo se paga: 0 el mismo mes al que corresponde; 1 el mes siguiente (mes vencido). */
  desfase: number;
  /** Con qué se paga siempre; null: sin forma fija. */
  formaId: number | null;
  cuenta: string;
  avisoDias: number | null;
  nota: string;
};

/** Deja solo lo que corresponde al alcance, y frena lo que no cierra (sin lugar, reparto de un solo lugar…). */
export function alcanceValido(a: Alcance): Alcance {
  if (a.alcance === "lugar") {
    if (!a.lugarId) throw new ErrorUsuario("Elegí el lugar.");
    return { alcance: "lugar", lugarId: a.lugarId, tipo: null, reparto: null };
  }
  if (a.alcance === "repartido") {
    const error = errorDeReparto(a.reparto ?? []);
    if (error) throw new ErrorUsuario(error);
    return { alcance: "repartido", lugarId: null, tipo: null, reparto: a.reparto };
  }
  return { alcance: "general", lugarId: null, tipo: a.tipo ?? "personal", reparto: null };
}

/** Dónde va en Pagos una suscripción: su lugar, su reparto o general (de negocio o personal), y su categoría. */
export const dondeVaDe = (s: Pick<Suscripcion, "alcance" | "lugarId" | "reparto" | "negocio" | "categoria">) => ({
  alcance: s.alcance,
  lugarId: s.alcance === "lugar" ? s.lugarId : null,
  tipo: s.alcance === "general" ? ((s.negocio ? "negocio" : "personal") as TipoLugar) : null,
  reparto: s.alcance === "repartido" ? s.reparto : null,
  categoria: s.categoria,
});

const columnasFijo = (e: EntradaFijo) => ({
  ...alcanceValido(e),
  categoria: e.categoria,
  frecuencia: e.frecuencia,
  dia: e.dia === null ? null : Math.min(31, Math.max(1, Math.round(e.dia))),
  moneda: e.moneda,
  variable: e.variable,
  formaId: e.formaId,
  avisoDias: e.avisoDias,
  desfase: e.desfase > 0 ? 1 : 0,
  datosCifrados: sellar({ nombre: e.nombre.trim(), monto: Math.max(0, e.monto), cuenta: e.cuenta.trim(), nota: e.nota.trim() } satisfies DatosFijo),
});

/**
 * Los fijos, cada uno con su estimado: el monto, o en los variables lo último que se pagó (si todavía no se pagó
 * ninguno, el monto aproximado).
 */
export async function listarFijos() {
  const [filas, pagados] = await Promise.all([
    db.select().from(pagoFijo).orderBy(asc(pagoFijo.lugarId), asc(pagoFijo.dia), asc(pagoFijo.id)),
    db
      .select()
      .from(pagoMes)
      .where(and(isNotNull(pagoMes.fijoId), inArray(pagoMes.estado, ["pagado", "parcial"])))
      .orderBy(asc(pagoMes.periodo)),
  ]);
  return filas.map(({ datosCifrados, ...f }) => {
    const d = abrirFijo(datosCifrados);
    const anteriores = pagados.filter((r) => r.fijoId === f.id).map((r) => totalPagado(abrirMes(r.datosCifrados).pagos));
    return { ...f, ...d, estimado: esperadoDe({ monto: d.monto, variable: f.variable }, anteriores) };
  });
}

export async function crearFijo(e: EntradaFijo) {
  if (!e.nombre.trim()) throw new ErrorUsuario("Falta el nombre del pago.");
  const categoria = await asegurarCategoria(e.categoria);
  const [f] = await db
    .insert(pagoFijo)
    .values({ ...columnasFijo({ ...e, categoria }), desde: e.desde ?? mesActual() })
    .returning({ id: pagoFijo.id });
  avisar();
  return f;
}

/**
 * Los cambios llegan a los pagos sin pagar que se pagan de este mes en adelante, antes o después del cambio (al pasar a
 * mes vencido, el del mes pasado se paga en este); con la boleta cargada, el monto del mes queda. Los meses que ya no
 * tocan se sacan.
 */
export async function actualizarFijo(id: number, e: EntradaFijo) {
  if (!e.nombre.trim()) throw new ErrorUsuario("Falta el nombre del pago.");
  const categoria = await asegurarCategoria(e.categoria);
  const [f] = await db
    .update(pagoFijo)
    .set({ ...columnasFijo({ ...e, categoria }), ...(e.desde ? { desde: e.desde } : {}), actualizadoEn: new Date() })
    .where(eq(pagoFijo.id, id))
    .returning();
  if (!f) throw new ErrorUsuario("Ese pago ya no existe.");
  const afectados = await db
    .select()
    .from(pagoMes)
    .where(
      and(
        eq(pagoMes.fijoId, id),
        inArray(pagoMes.estado, ["pendiente", "omitido"]),
        or(gte(pagoMes.mesPago, mesActual()), gte(pagoMes.periodo, sumarMeses(mesActual(), -f.desfase))),
      ),
    );
  for (const r of afectados) {
    const d = abrirMes(r.datosCifrados);
    if (!tocaEnMes(f, r.periodo) && d.boleta === null) {
      await borrarFila(r);
      continue;
    }
    const esperado = esperadoDe({ monto: e.monto, variable: e.variable }, await montosAnteriores(id, r.periodo));
    const mesPago = sumarMeses(r.periodo, f.desfase);
    const vence = f.dia ? venceEn(f.dia, mesPago) : null;
    await db
      .update(pagoMes)
      .set({
        mesPago,
        vence,
        // Otro vencimiento: los avisos vuelven a salir.
        ...(vence !== r.vence ? { avisoPrevioEnviado: false, avisoDiaEnviado: false } : {}),
        lugarId: f.lugarId,
        alcance: f.alcance,
        tipo: f.tipo,
        reparto: f.reparto,
        categoria: f.categoria,
        moneda: f.moneda,
        formaId: f.formaId ?? r.formaId,
        datosCifrados: sellar({ ...d, nombre: e.nombre.trim(), cuenta: e.cuenta.trim(), esperado } satisfies DatosMes),
        actualizadoEn: new Date(),
      })
      .where(eq(pagoMes.id, r.id));
  }
  avisar();
}

/** Se borra el fijo y sus pagos de acá en adelante sin pagar; lo pagado queda en el historial. */
export async function borrarFijo(id: number) {
  for (const r of await pendientesDesdeHoy(id)) await borrarFila(r);
  await db.delete(pagoFijo).where(eq(pagoFijo.id, id));
  avisar();
}

/** Los pagos de un fijo que se pagan de este mes en adelante y siguen sin pagar (los que se van si se borra). */
export const pendientesDesdeHoy = (fijoId: number) =>
  db
    .select()
    .from(pagoMes)
    .where(and(eq(pagoMes.fijoId, fijoId), gte(pagoMes.mesPago, mesActual()), inArray(pagoMes.estado, ["pendiente", "omitido"])));

/** Lo pagado en los meses anteriores de un fijo (para sugerir el monto de los variables). */
async function montosAnteriores(fijoId: number, periodo: string): Promise<number[]> {
  const filas = await db
    .select()
    .from(pagoMes)
    .where(and(eq(pagoMes.fijoId, fijoId), lt(pagoMes.periodo, periodo), inArray(pagoMes.estado, ["pagado", "parcial"])))
    .orderBy(asc(pagoMes.periodo));
  return filas.map((r) => totalPagado(abrirMes(r.datosCifrados).pagos));
}

/** Cambió lo pagado de un variable: los meses que vienen sin pagar ni boleta pasan a estimar lo último pagado. */
async function reestimar(fijoId: number | null, periodo: string) {
  if (!fijoId) return;
  const [f] = await db.select().from(pagoFijo).where(eq(pagoFijo.id, fijoId));
  if (!f?.variable) return;
  const monto = abrirFijo(f.datosCifrados).monto;
  const siguientes = await db
    .select()
    .from(pagoMes)
    .where(and(eq(pagoMes.fijoId, fijoId), gt(pagoMes.periodo, periodo), eq(pagoMes.estado, "pendiente")));
  for (const r of siguientes) {
    const d = abrirMes(r.datosCifrados);
    const esperado = esperadoDe({ monto, variable: true }, await montosAnteriores(fijoId, r.periodo));
    if (d.boleta === null && esperado !== d.esperado) await db.update(pagoMes).set({ datosCifrados: sellar({ ...d, esperado }) }).where(eq(pagoMes.id, r.id));
  }
}

// ───────────── El mes ─────────────

/** El primer mes que se arma solo: el de la primera vez que se abre Pagos (antes no hay nada que inventar). */
async function primerMes(): Promise<string> {
  const cfg = await obtenerConfig();
  if (cfg.pagosDesde) return cfg.pagosDesde;
  await actualizarConfig({ pagosDesde: mesActual() });
  return mesActual();
}

/** Los vencimientos de una suscripción en ese mes (para atrás y para adelante desde el que tiene ahora). */
export function vencimientosEnMes(s: Pick<Suscripcion, "fechaVto" | "frecuencia" | "fechaInicio">, periodo: string): string[] {
  const inicio = DateTime.fromISO(`${periodo}-01`);
  const fin = inicio.endOf("month");
  const paso = PERIODOS[s.frecuencia];
  const fechas: string[] = [];
  let d = DateTime.fromISO(s.fechaVto);
  while (d > fin) d = d.minus(paso);
  for (; d >= inicio; d = d.minus(paso)) fechas.push(d.toISODate()!);
  for (d = DateTime.fromISO(s.fechaVto).plus(paso); d <= fin; d = d.plus(paso)) if (d >= inicio) fechas.push(d.toISODate()!);
  return [...new Set(fechas)].filter((f) => !s.fechaInicio || f >= s.fechaInicio).sort();
}

/** La última forma con que se pagó (el mismo fijo, suscripción o tarjeta), si sigue activa: la que se sugiere. */
async function ultimaForma(deLoMismo: SQL) {
  const [r] = await db
    .select({ id: pagoMes.formaId })
    .from(pagoMes)
    .innerJoin(pagoForma, eq(pagoForma.id, pagoMes.formaId))
    .where(and(deLoMismo, inArray(pagoMes.estado, ["pagado", "parcial"]), eq(pagoForma.archivada, false)))
    .orderBy(desc(pagoMes.periodo), desc(pagoMes.id))
    .limit(1);
  return r?.id ?? null;
}

type FilaFijo = typeof pagoFijo.$inferSelect;

/** El pago de un fijo que corresponde a ese mes (si toca y todavía no está): se paga ese mes o el siguiente. */
async function asegurarFijo(f: FilaFijo, periodo: string, existentes: PagoMes[]) {
  if (!tocaEnMes(f, periodo) || existentes.some((r) => r.fijoId === f.id && r.periodo === periodo)) return;
  const d = abrirFijo(f.datosCifrados);
  const mesPago = sumarMeses(periodo, f.desfase);
  await db
    .insert(pagoMes)
    .values({
      periodo,
      mesPago,
      vence: f.dia ? venceEn(f.dia, mesPago) : null,
      lugarId: f.lugarId,
      alcance: f.alcance,
      tipo: f.tipo,
      reparto: f.reparto,
      categoria: f.categoria,
      moneda: f.moneda,
      fijoId: f.id,
      formaId: f.formaId ?? (await ultimaForma(eq(pagoMes.fijoId, f.id))),
      datosCifrados: sellar({ nombre: d.nombre, esperado: esperadoDe({ monto: d.monto, variable: f.variable }, await montosAnteriores(f.id, periodo)), boleta: null, pagos: [], cuenta: d.cuenta, nota: "" } satisfies DatosMes),
    })
    .onConflictDoNothing();
}

/** Los pagos de los fijos que corresponden a ese mes (para cargar sus montos), aunque se paguen el mes siguiente. */
export async function prepararCorresponde(periodo: string) {
  const [fijos, existentes] = await Promise.all([db.select().from(pagoFijo), db.select().from(pagoMes).where(eq(pagoMes.periodo, periodo))]);
  for (const f of fijos) await asegurarFijo(f, periodo, existentes);
}

/**
 * Arma lo que se paga en ese mes (no repite lo que ya está): lo de los fijos (los de mes vencido, el del mes anterior)
 * y pone al día lo que sale de las suscripciones y las tarjetas. Los fijos se arman desde su primer mes; las
 * suscripciones y las tarjetas, desde el primer mes en que se abrió Pagos (antes no hay nada que inventar).
 */
export async function prepararMes(periodo: string) {
  const [existentes, fijos, suscripciones, tarjetas] = await Promise.all([
    db
      .select()
      .from(pagoMes)
      .where(or(eq(pagoMes.mesPago, periodo), inArray(pagoMes.periodo, [periodo, sumarMeses(periodo, -1)]))),
    db.select().from(pagoFijo),
    db.select().from(suscripcion),
    db.select().from(tarjeta),
  ]);
  for (const f of fijos) await asegurarFijo(f, sumarMeses(periodo, -f.desfase), existentes);
  if (periodo < (await primerMes())) return;
  const hoy = hoyIso();

  // Suscripciones: lo que venció antes de su vencimiento actual ya se renovó (se pagó).
  for (const s of suscripciones) {
    for (const vence of vencimientosEnMes(s, periodo)) {
      const ya = existentes.find((r) => r.suscripcionId === s.id && r.vence === vence);
      const renovada = vence < s.fechaVto;
      if (!ya) {
        await db
          .insert(pagoMes)
          .values({
            periodo,
            mesPago: periodo,
            vence,
            ...dondeVaDe(s),
            moneda: s.moneda,
            suscripcionId: s.id,
            formaId: (s.tarjetaId ? await formaDeTarjeta(s.tarjetaId) : null) ?? (await ultimaForma(eq(pagoMes.suscripcionId, s.id))),
            estado: renovada ? "pagado" : "pendiente",
            pagadoEn: renovada ? vence : null,
            datosCifrados: sellar({ nombre: s.nombre, esperado: s.monto, boleta: null, pagos: renovada ? [{ monto: s.monto, fecha: vence }] : [], cuenta: "", nota: "" } satisfies DatosMes),
          })
          .onConflictDoNothing();
      }
      if (ya && renovada && ya.estado === "pendiente") {
        const d = abrirMes(ya.datosCifrados);
        await db
          .update(pagoMes)
          .set({ estado: "pagado", pagadoEn: hoy, datosCifrados: sellar({ ...d, pagos: [{ monto: d.esperado, fecha: hoy }] }) })
          .where(eq(pagoMes.id, ya.id));
      }
    }
  }

  // Tarjetas: el resumen que vence este mes, con su saldo; si ya se marcó lo pagado en Tarjetas, queda pagado.
  for (const t of tarjetas) {
    if (!t.vencimiento || periodoDe(t.vencimiento) !== periodo) continue;
    const saldos = abrir<{ saldo: number; pagado?: number | null }>(t.datosCifrados, { saldo: 0 });
    const ya = existentes.find((r) => r.tarjetaId === t.id && r.vence === t.vencimiento);
    const pagos: ParteDePago[] = saldos.pagado != null ? [{ monto: saldos.pagado, fecha: hoy }] : [];
    if (!ya) {
      await db
        .insert(pagoMes)
        .values({
          periodo,
          mesPago: periodo,
          vence: t.vencimiento,
          alcance: "general",
          tipo: t.negocio ? "negocio" : "personal",
          categoria: "Tarjetas",
          tarjetaId: t.id,
          formaId: await ultimaForma(eq(pagoMes.tarjetaId, t.id)),
          estado: estadoDe(saldos.saldo, pagos),
          pagadoEn: pagos.length ? hoy : null,
          datosCifrados: sellar({ nombre: nombreDeTarjeta(t), esperado: saldos.saldo, boleta: null, pagos, cuenta: "", nota: "" } satisfies DatosMes),
        })
        .onConflictDoNothing();
    } else {
      const d = abrirMes(ya.datosCifrados);
      const nuevosPagos = d.pagos.length || !pagos.length ? d.pagos : pagos;
      if (d.esperado !== saldos.saldo || nuevosPagos !== d.pagos || ya.tipo !== (t.negocio ? "negocio" : "personal"))
        await db
          .update(pagoMes)
          .set({
            tipo: t.negocio ? "negocio" : "personal",
            estado: ya.estado === "omitido" ? "omitido" : estadoDe(saldos.saldo, nuevosPagos, d.parcial),
            datosCifrados: sellar({ ...d, esperado: saldos.saldo, pagos: nuevosPagos }),
          })
          .where(eq(pagoMes.id, ya.id));
    }
  }
}

export type ItemPago = ReturnType<typeof aItem>;
type Lugar = typeof pagoLugar.$inferSelect;
/** Una suscripción pagada con la tarjeta: de qué resumen se sacó. */
export type Extraido = { tarjetaId: number; tarjeta: string; cierre: string };
/**
 * Lo que hace falta para mostrar un pago: los lugares, el nombre de cada forma de pago, la observación de cada concepto
 * y suscripción (f:id, s:id), de qué resumen sale cada suscripción extraída y, por resumen de tarjeta
 * (tarjeta|vencimiento), cuánto de él ya está pagado en sus suscripciones, y lo pagado de cada concepto, suscripción o
 * tarjeta (f:id, s:id, t:id) mes por mes (para comparar con el anterior).
 */
type Catalogos = {
  lugares: Lugar[];
  formas: Map<number, string>;
  observaciones: Map<string, string>;
  extraidos: Map<number, Extraido>;
  enSuscripciones: Map<string, number>;
  pagadosDe: Map<string, Anterior[]>;
};
/** Lo pagado en un mes anterior de lo mismo. */
export type Anterior = { periodo: string; monto: number };

const claveDeLoMismo = (r: Pick<PagoMes, "fijoId" | "suscripcionId" | "tarjetaId">) =>
  r.fijoId ? `f:${r.fijoId}` : r.suscripcionId ? `s:${r.suscripcionId}` : r.tarjetaId ? `t:${r.tarjetaId}` : null;

const claveResumen = (tarjetaId: number, vence: string | null) => `${tarjetaId}|${vence}`;

async function catalogos(): Promise<Catalogos> {
  const [lugares, formas, fijos, suscripciones, resumenes, tarjetas, extraidas, pagados] = await Promise.all([
    db.select().from(pagoLugar).orderBy(asc(pagoLugar.orden), asc(pagoLugar.id)),
    db.select().from(pagoForma),
    db.select({ id: pagoFijo.id, datosCifrados: pagoFijo.datosCifrados }).from(pagoFijo),
    db.select({ id: suscripcion.id, observacion: suscripcion.observacion }).from(suscripcion),
    db.select({ id: tarjetaResumen.id, tarjetaId: tarjetaResumen.tarjetaId, cierre: tarjetaResumen.cierre, vencimiento: tarjetaResumen.vencimiento }).from(tarjetaResumen),
    db.select({ id: tarjeta.id, nombre: tarjeta.nombre, ultimos4: tarjeta.ultimos4 }).from(tarjeta),
    db.select({ extraidoDe: pagoMes.extraidoDe, moneda: pagoMes.moneda, datosCifrados: pagoMes.datosCifrados }).from(pagoMes).where(isNotNull(pagoMes.extraidoDe)),
    db
      .select()
      .from(pagoMes)
      .where(and(eq(pagoMes.estado, "pagado"), or(isNotNull(pagoMes.fijoId), isNotNull(pagoMes.suscripcionId), isNotNull(pagoMes.tarjetaId))))
      .orderBy(asc(pagoMes.periodo), asc(pagoMes.id)),
  ]);
  const pagadosDe = new Map<string, Anterior[]>();
  for (const r of pagados) {
    const clave = claveDeLoMismo(r)!;
    pagadosDe.set(clave, [...(pagadosDe.get(clave) ?? []), { periodo: r.periodo, monto: montoMes(r, abrirMes(r.datosCifrados)) }]);
  }
  const extraidos = new Map<number, Extraido>();
  for (const r of resumenes) {
    const t = tarjetas.find((x) => x.id === r.tarjetaId);
    if (t) extraidos.set(r.id, { tarjetaId: t.id, tarjeta: nombreDeTarjeta(t), cierre: r.cierre });
  }
  // El saldo del resumen es en pesos: suman las suscripciones en pesos que se pagaron con él.
  const enSuscripciones = new Map<string, number>();
  for (const e of extraidas) {
    const r = resumenes.find((x) => x.id === e.extraidoDe);
    if (!r || e.moneda !== "ARS") continue;
    const clave = claveResumen(r.tarjetaId, r.vencimiento);
    enSuscripciones.set(clave, (enSuscripciones.get(clave) ?? 0) + totalPagado(abrirMes(e.datosCifrados).pagos));
  }
  const observaciones = new Map([...fijos.map((f) => [`f:${f.id}`, abrirFijo(f.datosCifrados).nota] as const), ...suscripciones.map((x) => [`s:${x.id}`, x.observacion] as const)].filter(([, o]) => o));
  return { lugares, formas: new Map(formas.map((f) => [f.id, f.nombre])), observaciones, extraidos, enSuscripciones, pagadosDe };
}

/** Lo que le toca a cada lugar: un solo lugar, cada uno con su parte si es repartido, o "General". */
export type Parte = { lugarId: number | null; lugar: string; tipo: TipoLugar; porcentaje: number; monto: number; pagado: number };

function partesDe(r: PagoMes, lugares: Lugar[], monto: number, pagado: number): Parte[] {
  if (r.alcance === "repartido" && r.reparto?.length) {
    const pagos = repartir(pagado, r.reparto);
    return repartir(monto, r.reparto).map((m, k) => {
      const l = lugares.find((x) => x.id === m.lugarId);
      return { lugarId: m.lugarId, lugar: l?.nombre ?? "Lugar borrado", tipo: l?.tipo ?? "negocio", porcentaje: m.porcentaje, monto: m.monto, pagado: pagos[k].monto };
    });
  }
  const l = r.alcance === "lugar" ? lugares.find((x) => x.id === r.lugarId) : undefined;
  if (l) return [{ lugarId: l.id, lugar: l.nombre, tipo: l.tipo, porcentaje: 100, monto, pagado }];
  return [{ lugarId: null, lugar: "General", tipo: r.tipo ?? "personal", porcentaje: 100, monto, pagado }];
}

function aItem(r: PagoMes, { lugares, formas, observaciones, extraidos, enSuscripciones: yaEnSuscripciones, pagadosDe }: Catalogos, hoy: string) {
  const d = abrirMes(r.datosCifrados);
  const total = montoMes(r, d);
  const clave = claveDeLoMismo(r);
  const pagadoTotal = totalPagado(d.pagos);
  // El resumen de una tarjeta cuenta sin las suscripciones que ya están pagadas en Pagos (si no, cuentan dos veces):
  // lo que se le pagó cubre primero esas suscripciones.
  const enSuscripciones = r.tarjetaId ? (yaEnSuscripciones.get(claveResumen(r.tarjetaId, r.vence)) ?? 0) : 0;
  const monto = Math.max(0, total - enSuscripciones);
  const pagado = Math.max(0, pagadoTotal - enSuscripciones);
  const partes = partesDe(r, lugares, monto, pagado);
  const repartido = partes.length > 1;
  return {
    id: r.id,
    /** El mes al que corresponde (el gasto) y el mes en que se paga. */
    periodo: r.periodo,
    mesPago: r.mesPago,
    vence: r.vence,
    nombre: d.nombre,
    lugarId: r.lugarId,
    alcance: repartido ? "repartido" : partes[0].lugarId ? "lugar" : "general",
    lugar: repartido ? `Repartido · ${partes.length} ${partes.every((p) => p.tipo === "negocio") ? "locales" : "lugares"}` : partes[0].lugar,
    tipo: (partes.some((p) => p.tipo === "negocio") ? "negocio" : "personal") as TipoLugar,
    partes,
    categoria: r.categoria,
    moneda: r.moneda,
    estado: r.estado,
    monto,
    esperado: d.esperado,
    boleta: d.boleta,
    pagado,
    falta: r.estado === "omitido" || r.estado === "pagado" ? 0 : Math.max(0, monto - pagado),
    pagos: d.pagos,
    vencido: (r.estado === "pendiente" || r.estado === "parcial") && r.vence !== null && r.vence < hoy,
    /** Pagado: con qué se pagó. Sin pagar: la que se sugiere al tocar «Pagado». */
    formaId: r.formaId,
    forma: r.formaId ? (formas.get(r.formaId) ?? null) : null,
    pagadoEn: r.pagadoEn,
    cuenta: d.cuenta,
    /** La observación de este pago y la del concepto o la suscripción (la de todos los meses). */
    nota: d.nota,
    notaConcepto: observaciones.get(r.fijoId ? `f:${r.fijoId}` : `s:${r.suscripcionId}`) ?? "",
    origen: r.fijoId ? "fijo" : r.suscripcionId ? "suscripcion" : r.tarjetaId ? "tarjeta" : "suelto",
    fijoId: r.fijoId,
    suscripcionId: r.suscripcionId,
    /** Suscripción pagada con la tarjeta: de qué resumen se sacó. */
    extraido: r.extraidoDe ? (extraidos.get(r.extraidoDe) ?? null) : null,
    /** Resumen de una tarjeta: el total a pagar, lo que se le pagó y cuánto de eso ya está en Suscripciones (monto y pagado no lo cuentan). */
    resumen: r.tarjetaId ? { total, pagado: pagadoTotal, enSuscripciones } : null,
    comprobante: r.comprobante ? (r.comprobanteMime ?? "image/webp") : null,
    /** Lo pagado la última vez antes de este mes (el mismo concepto, suscripción o tarjeta), para ver cuánto varió. */
    anterior: (clave && pagadosDe.get(clave)?.findLast((a) => a.periodo < r.periodo)) || null,
  };
}

const sumaPorMoneda = (items: { moneda: Moneda; valor: number }[]) => ({
  ARS: items.filter((i) => i.moneda === "ARS").reduce((s, i) => s + i.valor, 0),
  USD: items.filter((i) => i.moneda === "USD").reduce((s, i) => s + i.valor, 0),
});

/** Ver los meses por el mes en que se paga cada cosa, o por el mes al que corresponde (el gasto). */
export type PorMes = "pago" | "corresponde";
const columnaDe = (por: PorMes) => (por === "pago" ? pagoMes.mesPago : pagoMes.periodo);

async function filasDe(desde: string, hasta: string, por: PorMes) {
  return db
    .select()
    .from(pagoMes)
    .where(and(gte(columnaDe(por), desde), lte(columnaDe(por), hasta)))
    .orderBy(asc(pagoMes.vence), asc(pagoMes.id));
}

/**
 * El mes: cada pago con su estado, los totales, las alertas y el análisis de la IA (si lo hay). por: lo que se paga en
 * el mes (también lo de mes vencido del anterior; de entrada) o lo que corresponde al mes (aunque se pague después).
 */
export async function verMes(periodo: string, por: PorMes = "pago") {
  await prepararMes(periodo);
  if (por === "corresponde") await prepararCorresponde(periodo);
  const hoy = hoyIso();
  const [filas, anteriores, cat, [analisis]] = await Promise.all([
    filasDe(periodo, periodo, por),
    filasDe(sumarMeses(periodo, -1), sumarMeses(periodo, -1), por),
    catalogos(),
    db.select().from(pagoAnalisis).where(eq(pagoAnalisis.periodo, periodo)),
  ]);
  const items = filas.map((r) => aItem(r, cat, hoy));
  const vivos = items.filter((i) => i.estado !== "omitido");
  const anterior = anteriores.map((r) => aItem(r, cat, hoy)).filter((i) => i.estado !== "omitido");
  const promedios = await Promise.all(
    items.map(async (i) => {
      if (!i.fijoId) return null;
      const m = (await montosAnteriores(i.fijoId, i.periodo)).filter((x) => x > 0).slice(-3);
      return m.length ? m.reduce((s, x) => s + x, 0) / m.length : null;
    }),
  );
  return {
    periodo,
    por,
    nombre: nombreMes(periodo),
    items,
    totales: {
      total: sumaPorMoneda(vivos.map((i) => ({ moneda: i.moneda, valor: i.monto }))),
      pagado: sumaPorMoneda(vivos.map((i) => ({ moneda: i.moneda, valor: i.pagado }))),
      falta: sumaPorMoneda(vivos.map((i) => ({ moneda: i.moneda, valor: i.falta }))),
      cantidad: vivos.length,
      pendientes: vivos.filter((i) => i.estado === "pendiente" || i.estado === "parcial").length,
      vencidos: vivos.filter((i) => i.vencido).length,
    },
    alertas: alertasDelMes(
      items.map((i, k) => ({ ...i, promedioAnterior: promedios[k] })),
      hoy,
      anterior.length ? sumaPorMoneda(anterior.map((i) => ({ moneda: i.moneda, valor: i.monto }))) : null,
    ),
    analisis: analisis ? { texto: descifrar(analisis.textoCifrado) ?? "", creadoEn: analisis.creadoEn } : null,
    lugares: cat.lugares,
    primerMes: await primerMes(),
  };
}

/** Cómo están los pagos de esos fijos en esos meses (lo que había antes de cargarles un monto con la IA). */
export async function filasDeFijos(fijoIds: number[], periodos: string[]) {
  const filas = await db
    .select()
    .from(pagoMes)
    .where(and(inArray(pagoMes.fijoId, fijoIds), inArray(pagoMes.periodo, periodos)));
  return filas.map((r) => {
    const d = abrirMes(r.datosCifrados);
    return { fijoId: r.fijoId, periodo: r.periodo, monto: d.boleta ?? d.esperado, estado: r.estado };
  });
}

async function obtener(id: number) {
  const [r] = await db.select().from(pagoMes).where(eq(pagoMes.id, id));
  if (!r) throw new ErrorUsuario("Ese pago ya no está.");
  return r;
}

async function itemDe(id: number) {
  return aItem(await obtener(id), await catalogos(), hoyIso());
}

/**
 * Las partes pagadas de un mes, con su estado. Cada pago es el completo: el monto del mes pasa a ser lo pagado (la
 * boleta real, más o menos que lo cargado). parcial: dijo que es una parte; queda en parte hasta cubrir lo cargado.
 */
function conPagos({ parcial: _, ...d }: DatosMes, pagos: DatosMes["pagos"], parcial: boolean) {
  // «parcial» solo se guarda si lo es: así un mes sin pagar queda igual que antes (las cargas con IA lo comparan).
  const nuevo: DatosMes = parcial ? { ...d, pagos, parcial } : { ...d, pagos };
  return { estado: estadoMes(nuevo), datosCifrados: sellar(nuevo) };
}

/**
 * Pagar: sin monto, lo que falta (un toque). Con otro monto, ese es el pago completo, salvo que diga que es una parte
 * (parcial). Si sale de una suscripción, se renueva; si es el resumen de una tarjeta, queda marcado lo pagado en Tarjetas.
 */
export async function registrarPago(id: number, p: { monto?: number; fecha?: string; formaId?: number; parcial?: boolean } = {}) {
  const r = await obtener(id);
  if (r.estado === "pagado") throw new ErrorUsuario("Ese pago ya está marcado como pagado.");
  const formaId = p.formaId ?? r.formaId;
  if (!formaId) throw new ErrorUsuario("Falta con qué lo pagaste.");
  if (p.formaId && p.formaId !== r.formaId) await formaActiva(p.formaId);
  const d = abrirMes(r.datosCifrados);
  const monto = cargadoDe(d);
  const parte = p.monto ?? Math.max(0, monto - totalPagado(d.pagos));
  if (parte < 0 || (parte === 0 && monto > 0)) throw new ErrorUsuario("Falta el monto que pagaste.");
  const fecha = p.fecha ?? hoyIso();
  const pagos = [...d.pagos, { monto: parte, fecha, formaId }];
  const { estado, datosCifrados } = conPagos(d, pagos, p.parcial ?? false);
  await db.update(pagoMes).set({ estado, pagadoEn: fecha, formaId, datosCifrados, actualizadoEn: new Date() }).where(eq(pagoMes.id, id));
  if (estado === "pagado" && r.suscripcionId) {
    const [s] = await db.select().from(suscripcion).where(eq(suscripcion.id, r.suscripcionId));
    if (s && s.fechaVto === r.vence) await renovarSuscripcion(s.id);
  }
  if (r.tarjetaId) await marcarPago(r.tarjetaId, totalPagado(pagos));
  await reestimar(r.fijoId, r.periodo);
  avisar();
  return itemDe(id);
}

/**
 * Corregir un pago ya hecho (lo asentaste después, con otra forma, otro monto): cambia la última parte pagada y la
 * forma de pago, sin desmarcarlo. parcial: si es una parte (sin decirlo, queda como estaba). reemplazar: el mes queda
 * solo con este pago, el completo (lo que figuraba pagado no era).
 */
export async function corregirPago(id: number, c: { monto: number; fecha: string; formaId: number; parcial?: boolean; reemplazar?: boolean }) {
  const r = await obtener(id);
  const d = abrirMes(r.datosCifrados);
  if (!d.pagos.length || (r.estado !== "pagado" && r.estado !== "parcial")) throw new ErrorUsuario("Ese pago todavía no está pagado.");
  if (!(c.monto > 0)) throw new ErrorUsuario("Falta el monto que pagaste.");
  if (c.formaId !== r.formaId) await formaActiva(c.formaId);
  const pago = { monto: c.monto, fecha: c.fecha, formaId: c.formaId };
  const pagos = c.reemplazar ? [pago] : [...d.pagos.slice(0, -1), pago];
  await db.update(pagoMes).set({ ...conPagos(d, pagos, c.reemplazar ? false : (c.parcial ?? !!d.parcial)), pagadoEn: c.fecha, formaId: c.formaId, actualizadoEn: new Date() }).where(eq(pagoMes.id, id));
  if (r.tarjetaId) await marcarPago(r.tarjetaId, totalPagado(pagos));
  await reestimar(r.fijoId, r.periodo);
  avisar();
  return itemDe(id);
}

/** Desmarcar: vuelve a pendiente (sin las partes pagadas). */
export async function desmarcarPago(id: number) {
  const r = await obtener(id);
  const { parcial: _, ...d } = abrirMes(r.datosCifrados);
  await db
    .update(pagoMes)
    .set({ estado: "pendiente", pagadoEn: null, extraidoDe: null, datosCifrados: sellar({ ...d, pagos: [] }), actualizadoEn: new Date() })
    .where(eq(pagoMes.id, id));
  await reestimar(r.fijoId, r.periodo);
  avisar();
}

/** "No se paga este mes" (o deshacerlo). */
export async function omitirPago(id: number, omitido: boolean) {
  const r = await obtener(id);
  const d = abrirMes(r.datosCifrados);
  await db
    .update(pagoMes)
    .set({ estado: omitido ? "omitido" : estadoMes(d), actualizadoEn: new Date() })
    .where(eq(pagoMes.id, id));
  avisar();
}

/** El monto y el vencimiento de este mes (los de la boleta), y la nota. Con una fecha nueva, los avisos vuelven a salir. */
/** vence null: sin vencimiento. */
export async function actualizarPagoDelMes(id: number, c: { monto?: number; vence?: string | null; nota?: string }) {
  const r = await obtener(id);
  const d = abrirMes(r.datosCifrados);
  const nuevo = { ...d, ...(c.monto !== undefined ? { boleta: Math.max(0, c.monto) } : {}), ...(c.nota !== undefined ? { nota: c.nota.trim() } : {}) };
  const venceCambia = c.vence !== undefined && c.vence !== r.vence;
  await db
    .update(pagoMes)
    .set({
      datosCifrados: sellar(nuevo),
      ...(venceCambia ? { vence: c.vence, avisoPrevioEnviado: false, avisoDiaEnviado: false } : {}),
      ...(r.estado !== "omitido" && nuevo.pagos.length ? { estado: estadoMes(nuevo) } : {}),
      actualizadoEn: new Date(),
    })
    .where(eq(pagoMes.id, id));
  avisar();
  return itemDe(id);
}

/** Sin lugar, es general (de negocio o personal). */
/** formaId: con qué se pagó (hace falta si ya está pagado). */
export type EntradaSuelto = { nombre: string; lugarId: number | null; tipo?: TipoLugar; categoria: string; monto: number; moneda: Moneda; fecha: string; formaId: number | null; nota: string; pagado: boolean };

/** Un pago que no está entre los fijos: ya pagado, o para pagar en esa fecha. */
export async function crearSuelto(e: EntradaSuelto) {
  if (!e.nombre.trim()) throw new ErrorUsuario("Falta qué pagaste.");
  if (!(e.monto > 0)) throw new ErrorUsuario("Falta el monto.");
  if (e.pagado && !e.formaId) throw new ErrorUsuario("Falta con qué lo pagaste.");
  if (e.formaId) await formaActiva(e.formaId);
  const categoria = await asegurarCategoria(e.categoria);
  const pagos = e.pagado ? [{ monto: e.monto, fecha: e.fecha, ...(e.formaId ? { formaId: e.formaId } : {}) }] : [];
  const [r] = await db
    .insert(pagoMes)
    .values({
      periodo: periodoDe(e.fecha),
      mesPago: periodoDe(e.fecha),
      vence: e.fecha,
      ...alcanceValido({ alcance: e.lugarId ? "lugar" : "general", lugarId: e.lugarId, tipo: e.tipo ?? null, reparto: null }),
      categoria,
      moneda: e.moneda,
      estado: e.pagado ? "pagado" : "pendiente",
      pagadoEn: e.pagado ? e.fecha : null,
      formaId: e.formaId,
      datosCifrados: sellar({ nombre: e.nombre.trim(), esperado: e.monto, boleta: null, pagos, cuenta: "", nota: e.nota.trim() } satisfies DatosMes),
    })
    .returning({ id: pagoMes.id });
  avisar();
  return itemDe(r.id);
}

export async function borrarFila(r: PagoMes) {
  await db.delete(pagoMes).where(eq(pagoMes.id, r.id));
  if (r.comprobante) await comprobantes.borrar([r.comprobante]);
}

/** Solo los sueltos: los que salen de un fijo, una suscripción o una tarjeta se marcan "No se paga este mes". */
export async function borrarPago(id: number) {
  const r = await obtener(id);
  if (r.fijoId || r.suscripcionId || r.tarjetaId) throw new ErrorUsuario("Este pago sale de lo que pagás siempre: usá «No se paga este mes».");
  await borrarFila(r);
  avisar();
}

// ───────────── Comprobantes ─────────────

/** Foto (se comprime como las del Bloc) o PDF, cifrado. Reemplaza al anterior. */
export async function guardarComprobante(id: number, datos: Buffer, mime: string) {
  const r = await obtener(id);
  let archivo: Buffer;
  let tipo: string;
  if (mime === "application/pdf") {
    if (!datos.subarray(0, 5).toString("latin1").startsWith("%PDF")) throw new ErrorUsuario("Ese archivo no es un PDF.");
    [archivo, tipo] = [datos, mime];
  } else {
    const webp = await comoWebp(datos, { ancho: 1600, alto: 1600 }).catch(() => {
      throw new ErrorUsuario("No pude leer ese comprobante: mandá una foto, una captura o un PDF.");
    });
    [archivo, tipo] = [webp.data, "image/webp"];
  }
  const nombre = comprobantes.nuevoNombre();
  await comprobantes.guardar(nombre, archivo);
  await db.update(pagoMes).set({ comprobante: nombre, comprobanteMime: tipo, actualizadoEn: new Date() }).where(eq(pagoMes.id, id));
  if (r.comprobante) await comprobantes.borrar([r.comprobante]);
  avisar();
}

export async function leerComprobante(id: number) {
  const r = await obtener(id);
  const datos = r.comprobante ? await comprobantes.leer(r.comprobante) : null;
  if (!datos) throw new ErrorUsuario("Ese pago no tiene comprobante.");
  return { datos, mime: r.comprobanteMime ?? "image/webp" };
}

export async function borrarComprobante(id: number) {
  const r = await obtener(id);
  if (r.comprobante) await comprobantes.borrar([r.comprobante]);
  await db.update(pagoMes).set({ comprobante: null, comprobanteMime: null }).where(eq(pagoMes.id, id));
  avisar();
}

// ───────────── Resumen y exportación ─────────────

type Totales = { ARS: number; USD: number };
type Porcion = { nombre: string; moneda: Moneda; monto: number; pagado: number };
const agrupar = (porciones: Porcion[]) => {
  const grupos = new Map<string, { nombre: string; total: Totales; pagado: Totales }>();
  for (const p of porciones) {
    const g = grupos.get(p.nombre) ?? { nombre: p.nombre, total: { ARS: 0, USD: 0 }, pagado: { ARS: 0, USD: 0 } };
    g.total[p.moneda] += p.monto;
    g.pagado[p.moneda] += p.pagado;
    grupos.set(p.nombre, g);
  }
  return [...grupos.values()].sort((a, b) => b.total.ARS - a.total.ARS || b.total.USD - a.total.USD);
};
/** Cada pago partido en lo que le toca a cada lugar (un repartido suma su parte en cada local). */
const porPartes = (lista: ItemPago[], nombre: (p: Parte) => string): Porcion[] =>
  lista.flatMap((i) => i.partes.map((p) => ({ nombre: nombre(p), moneda: i.moneda, monto: p.monto, pagado: p.pagado })));

/**
 * Los últimos 12 meses (hasta "periodo"), y el mes y el año por lugar, por categoría y negocio / personal. por: cada
 * pago en el mes al que corresponde (el gasto, de entrada) o en el que se paga.
 */
export async function resumenPagos(periodo: string, por: PorMes = "corresponde") {
  const desde = sumarMeses(periodo, -11);
  const hoy = hoyIso();
  // También lo que corresponde al mes y se paga el siguiente (mes vencido).
  await (por === "corresponde" ? prepararCorresponde(periodo) : prepararMes(periodo));
  // 11 meses para atrás siempre llegan al enero del año del mes: alcanzan para el año también.
  const [filas, cat] = await Promise.all([filasDe(desde, periodo, por), catalogos()]);
  const mesDe = (i: ItemPago) => (por === "pago" ? i.mesPago : i.periodo);
  const items = filas.map((r) => aItem(r, cat, hoy)).filter((i) => i.estado !== "omitido");
  const meses = Array.from({ length: 12 }, (_, k) => {
    const p = sumarMeses(desde, k);
    const delMes = items.filter((i) => mesDe(i) === p);
    return {
      periodo: p,
      total: sumaPorMoneda(delMes.map((i) => ({ moneda: i.moneda, valor: i.monto }))),
      pagado: sumaPorMoneda(delMes.map((i) => ({ moneda: i.moneda, valor: i.pagado }))),
    };
  });
  const corte = (lista: ItemPago[]) => ({
    total: sumaPorMoneda(lista.map((i) => ({ moneda: i.moneda, valor: i.monto }))),
    pagado: sumaPorMoneda(lista.map((i) => ({ moneda: i.moneda, valor: i.pagado }))),
    porLugar: agrupar(porPartes(lista, (p) => p.lugar)),
    porCategoria: agrupar(lista.map((i) => ({ nombre: i.categoria, moneda: i.moneda, monto: i.monto, pagado: i.pagado }))),
    porTipo: agrupar(porPartes(lista, (p) => (p.tipo === "negocio" ? "Negocio" : "Personal"))),
    // Solo lo pagado, cada parte con lo que se pagó (una parte la contadora y otra vos, por ejemplo). Del resumen de una
    // tarjeta, sin lo que ya está en sus suscripciones.
    porForma: agrupar(
      lista.flatMap((i) => {
        const cuenta = i.resumen?.pagado ? i.pagado / i.resumen.pagado : 1;
        return i.pagos.map((p) => {
          const formaId = p.formaId ?? i.formaId;
          return { nombre: (formaId && cat.formas.get(formaId)) || "Sin forma de pago", moneda: i.moneda, monto: p.monto * cuenta, pagado: p.monto * cuenta };
        });
      }),
    ),
  });
  return {
    periodo,
    por,
    meses,
    mes: corte(items.filter((i) => mesDe(i) === periodo)),
    anterior: corte(items.filter((i) => mesDe(i) === sumarMeses(periodo, -1))),
    anio: { desde: `${periodo.slice(0, 4)}-01`, ...corte(items.filter((i) => mesDe(i) >= `${periodo.slice(0, 4)}-01`)) },
  };
}

/** El CSV para el contador: un renglón por lugar (el repartido sale en cada local con su parte, así cada uno cierra sus números). */
const csvDe = (items: ItemPago[]) =>
  aCsv(
    items.flatMap((i) =>
      i.partes.map(
        (p): FilaCsv => ({
          ...i,
          forma: i.pagado > 0 ? (i.forma ?? "") : "",
          lugar: p.lugar,
          tipo: p.tipo === "negocio" ? "Negocio" : "Personal",
          esperado: p.monto,
          pagado: p.pagado,
          reparto: i.partes.length > 1 ? `${Math.round(p.porcentaje * 100) / 100} % de ${plata(i.monto, i.moneda)} repartido` : "",
        }),
      ),
    ),
  );

export async function exportarCsv(desde: string, hasta: string, por: PorMes = "corresponde") {
  const [filas, cat] = await Promise.all([filasDe(desde, hasta, por), catalogos()]);
  const hoy = hoyIso();
  return csvDe(filas.map((r) => aItem(r, cat, hoy)));
}

// ───────────── Buscar en Pagos (todos los meses) ─────────────

export type FiltrosBusqueda = { estado?: "pagado" | "porPagar"; lugar?: number | "general"; anio?: string };

/**
 * Todos los meses de lo que coincide con lo buscado (en el nombre, el lugar, la categoría, la cuenta, las
 * observaciones, la forma de pago o el monto), agrupados por concepto (o suscripción, tarjeta o pago suelto con el
 * mismo nombre y lugar). Cada concepto con sus meses del más nuevo al más viejo y sus números; primero los que lo
 * tienen en el nombre o el lugar, después por lo más reciente. Con los años que hay (para el filtro).
 */
async function conceptosDe(texto: string, f: FiltrosBusqueda) {
  const terminos = terminosDe(texto);
  if (!terminos.length) return { conceptos: [], anios: [] };
  const [filas, cat] = await Promise.all([
    db.select().from(pagoMes).orderBy(desc(pagoMes.mesPago), desc(pagoMes.periodo), sql`${pagoMes.vence} desc nulls last`, desc(pagoMes.id)),
    catalogos(),
  ]);
  const hoy = hoyIso();
  const hallados = filas.flatMap((r) => {
    const i = aItem(r, cat, hoy);
    const donde = normalizar([i.nombre, i.lugar, ...i.partes.map((p) => p.lugar), i.categoria, i.cuenta, i.nota, i.notaConcepto, i.pagado > 0 ? (i.forma ?? "") : "", i.extraido?.tarjeta ?? ""].join(" "));
    const montos = [i.monto, i.pagado, ...i.pagos.map((p) => p.monto)];
    return terminos.every((t) => coincide(t, donde, montos)) ? [{ clave: claveDeLoMismo(r) ?? `n:${normalizar(i.nombre)}|${i.lugar}`, i }] : [];
  });
  const anios = [...new Set(hallados.map(({ i }) => i.periodo.slice(0, 4)))].sort().reverse();
  const grupos = new Map<string, ItemPago[]>();
  for (const { clave, i } of hallados) {
    const pasa =
      (!f.anio || i.periodo.startsWith(f.anio)) &&
      (!f.estado || (f.estado === "pagado" ? i.estado === "pagado" : i.estado === "pendiente" || i.estado === "parcial")) &&
      (f.lugar === undefined || i.partes.some((p) => (p.lugarId ?? "general") === f.lugar));
    if (pasa) grupos.get(clave)?.push(i) ?? grupos.set(clave, [i]);
  }
  const enElNombre = (i: ItemPago) => terminos.every((t) => normalizar(`${i.nombre} ${i.lugar}`).includes(t.palabra));
  const conceptos = [...grupos].map(([clave, meses]) => ({
    clave,
    nombre: meses[0].nombre,
    lugar: meses[0].lugar,
    categoria: meses[0].categoria,
    moneda: meses[0].moneda,
    ...resumenDeConcepto(meses),
    meses,
  }));
  // sort es estable: dentro de cada parte queda el orden de los meses (lo más reciente primero).
  return { conceptos: conceptos.sort((a, b) => Number(enElNombre(b.meses[0])) - Number(enElNombre(a.meses[0]))), anios };
}

/** Hasta tantos conceptos por búsqueda (con «mas»: cuántos quedaron afuera; afinala para verlos). */
const CONCEPTOS_MAX = 30;

export async function buscarEnPagos(texto: string, f: FiltrosBusqueda = {}) {
  const { conceptos, anios } = await conceptosDe(texto, f);
  return { conceptos: conceptos.slice(0, CONCEPTOS_MAX), mas: Math.max(0, conceptos.length - CONCEPTOS_MAX), anios };
}

/** Lo encontrado, todo (sin el tope), como el CSV para el contador. */
export async function exportarBusqueda(texto: string, f: FiltrosBusqueda = {}) {
  return csvDe((await conceptosDe(texto, f)).conceptos.flatMap((c) => c.meses));
}

// ───────────── Para el asistente, las fotos y los mensajes ─────────────

/** Lo que falta pagar del mes anterior, de este y del que viene (por mes de pago: para reconocer un comprobante o una boleta). */
export async function pagosPendientes() {
  const hasta = mesActual();
  await prepararMes(hasta);
  const [filas, cat] = await Promise.all([
    db
      .select()
      .from(pagoMes)
      .where(and(gte(pagoMes.mesPago, sumarMeses(hasta, -1)), lte(pagoMes.mesPago, sumarMeses(hasta, 1)), inArray(pagoMes.estado, ["pendiente", "parcial"]))),
    catalogos(),
  ]);
  return filas.map((r) => aItem(r, cat, hoyIso()));
}

/** Los pendientes que coinciden con lo que dijo ("la luz del express 1"): primero los que tienen todas las palabras. */
export async function buscarPendientes(texto: string) {
  const palabras = normalizar(texto)
    .split(/\s+/)
    .filter((p) => p.length > 1 && !["de", "del", "la", "el", "los", "las", "en", "y", "pague", "pago"].includes(p));
  const puntaje = (i: ItemPago) => {
    const donde = normalizar(`${i.nombre} ${i.lugar} ${i.partes.map((p) => p.lugar).join(" ")} ${i.categoria} ${i.cuenta}`);
    return palabras.filter((p) => donde.includes(p)).length;
  };
  const candidatos = (await pagosPendientes()).map((i) => ({ i, n: puntaje(i) })).filter((c) => c.n > 0);
  const mejor = Math.max(0, ...candidatos.map((c) => c.n));
  // De un mismo concepto (el de este mes y el del que viene), el que vence primero.
  const elegidos = candidatos.filter((c) => c.n === mejor).map((c) => c.i);
  return elegidos.filter((i) => !i.fijoId || !elegidos.some((x) => x.fijoId === i.fijoId && (x.mesPago < i.mesPago || (x.mesPago === i.mesPago && x.periodo < i.periodo))));
}

/** Los pagos de un concepto que corresponden a ese mes (los arma si todavía no están): el de un concepto recién creado. */
export async function pagosDelFijo(fijoId: number, periodo: string) {
  await prepararCorresponde(periodo);
  const filas = await db
    .select({ id: pagoMes.id })
    .from(pagoMes)
    .where(and(eq(pagoMes.fijoId, fijoId), eq(pagoMes.periodo, periodo)));
  return filas.map((f) => f.id);
}

/** Los pagos con esos ids, como se ven ahora (las tarjetas del chat de Pagos). Los que ya no están, no vienen. */
export async function pagosPorId(ids: number[]) {
  if (!ids.length) return [];
  const [filas, cat] = await Promise.all([db.select().from(pagoMes).where(inArray(pagoMes.id, ids)), catalogos()]);
  const hoy = hoyIso();
  return ids.flatMap((id) => {
    const r = filas.find((f) => f.id === id);
    return r ? [aItem(r, cat, hoy)] : [];
  });
}

/**
 * Busca pagos por lo que dice el texto («alquiler express 1»: todas las palabras en el nombre, el lugar, la categoría,
 * la cuenta o la observación) entre esos meses, por el mes al que corresponde o en que se paga. Antes arma esos meses
 * (si son pocos), así aparece también lo que todavía no se abrió.
 */
export async function buscarPagos(texto: string, desde: string, hasta: string) {
  const meses = Array.from({ length: 13 }, (_, k) => sumarMeses(desde, k)).filter((m) => m <= hasta);
  if (meses.length <= 3) for (const m of meses) await prepararMes(m);
  const palabras = normalizar(texto)
    .split(/\s+/)
    .filter((p) => p.length > 1 && !["de", "del", "la", "el", "los", "las", "en", "y", "a", "mes", "este", "pago", "pagar"].includes(p));
  const [filas, cat] = await Promise.all([
    db
      .select()
      .from(pagoMes)
      .where(or(and(gte(pagoMes.periodo, desde), lte(pagoMes.periodo, hasta)), and(gte(pagoMes.mesPago, desde), lte(pagoMes.mesPago, hasta))))
      .orderBy(asc(pagoMes.mesPago), asc(pagoMes.vence), asc(pagoMes.id)),
    catalogos(),
  ]);
  const hoy = hoyIso();
  return filas
    .map((r) => aItem(r, cat, hoy))
    .filter((i) => {
      const donde = normalizar(`${i.nombre} ${i.lugar} ${i.partes.map((p) => p.lugar).join(" ")} ${i.categoria} ${i.cuenta} ${i.nota} ${i.notaConcepto}`);
      return palabras.every((p) => donde.includes(p));
    });
}

/** Lo pagado en un rango de meses de pago (para "¿cuánto pagué de luz este año?"), con el total. */
export async function historialPagos(desde: string, hasta: string, buscar?: string) {
  const [filas, cat] = await Promise.all([filasDe(desde, hasta, "pago"), catalogos()]);
  const filtro = buscar ? normalizar(buscar) : "";
  const items = filas
    .map((r) => aItem(r, cat, hoyIso()))
    .filter((i) => i.pagado > 0 && (!filtro || filtro.split(/\s+/).every((p) => normalizar(`${i.nombre} ${i.lugar} ${i.categoria}`).includes(p))));
  return { items, total: sumaPorMoneda(items.map((i) => ({ moneda: i.moneda, valor: i.pagado }))) };
}

/**
 * Las partes pagadas con esas formas (lo que otra persona pagó por vos: «Lo pagó: …»), con su pago. Solo pesos: las
 * cuentas con personas son en pesos.
 */
export async function partesPagadasCon(formaIds: number[]) {
  if (!formaIds.length) return [];
  const [filas, cat] = await Promise.all([
    db
      .select()
      .from(pagoMes)
      .where(and(inArray(pagoMes.estado, ["pagado", "parcial"]), eq(pagoMes.moneda, "ARS"))),
    catalogos(),
  ]);
  const hoy = hoyIso();
  return filas.flatMap((r) => {
    const partes = abrirMes(r.datosCifrados).pagos.flatMap((p) => {
      const formaId = p.formaId ?? r.formaId;
      return formaId && formaIds.includes(formaId) ? [{ ...p, formaId }] : [];
    });
    if (!partes.length) return [];
    const i = aItem(r, cat, hoy);
    return partes.map((p) => ({ formaId: p.formaId, fecha: p.fecha, monto: p.monto, pagoId: r.id, periodo: r.periodo, nombre: i.nombre, lugar: i.lugar }));
  });
}

export async function guardarAnalisis(periodo: string, texto: string) {
  await db
    .insert(pagoAnalisis)
    .values({ periodo, textoCifrado: cifrar(texto) })
    .onConflictDoUpdate({ target: pagoAnalisis.periodo, set: { textoCifrado: cifrar(texto), creadoEn: new Date() } });
  avisar();
}

/** Los pagos de los fijos que hay que avisar (de este mes y el que viene, sin pagar). */
export async function pagosParaAvisar() {
  const hasta = sumarMeses(mesActual(), 1);
  await prepararMes(mesActual());
  const [filas, fijos, cat] = await Promise.all([
    db
      .select()
      .from(pagoMes)
      .where(and(isNotNull(pagoMes.fijoId), lte(pagoMes.mesPago, hasta), inArray(pagoMes.estado, ["pendiente", "parcial"]), or(eq(pagoMes.avisoPrevioEnviado, false), eq(pagoMes.avisoDiaEnviado, false)))),
    db.select().from(pagoFijo),
    catalogos(),
  ]);
  return filas.map((r) => ({ fila: r, item: aItem(r, cat, hoyIso()), avisoDias: fijos.find((f) => f.id === r.fijoId)?.avisoDias ?? null }));
}

export async function marcarAvisado(id: number, cual: "previo" | "dia") {
  await db
    .update(pagoMes)
    .set(cual === "previo" ? { avisoPrevioEnviado: true } : { avisoPrevioEnviado: true, avisoDiaEnviado: true })
    .where(and(eq(pagoMes.id, id), ne(pagoMes.estado, "pagado")));
}
