import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { DateTime } from "luxon";
import { db } from "../db/index.js";
import { pagoLugar, pagoMes, suscripcion, tarjeta, tarjetaConsumo, tarjetaResumen, type PagoMes, type Suscripcion } from "../db/schema.js";
import { abrir, sellar } from "../lib/cifrado.js";
import { bus } from "../lib/eventos.js";
import { hoyIso } from "../lib/fechas.js";
import { claveComercio, pareceElMismo } from "../lib/textos.js";
import { obtenerConfig } from "./configuracion.js";
import { abrirMes, alcanceValido, dondeVaDe, vencimientosEnMes, type Alcance, type DatosMes } from "./pagos.js";
import { asegurarCategoria } from "./pagos-categorias.js";
import { formaDeTarjeta } from "./pagos-formas.js";
import { periodoDe, sumarMeses, totalPagado, type Moneda } from "./pagos-reglas.js";
import { ErrorUsuario } from "./recordatorios.js";
import { crearSuscripcion, renovarSuscripcion, sumarPeriodo } from "./suscripciones.js";
import type { DatosConsumo } from "./tarjetas.js";

// Las suscripciones en Pagos: dónde va cada una (lugar o reparto, y categoría) y las que se pagaron con una tarjeta,
// sacadas de su resumen: quedan pagadas con el monto y la fecha del resumen, y el resumen de la tarjeta no las cuenta
// dos veces (ver catalogos() en pagos.ts).

/** Dónde va una suscripción en Pagos: como un fijo (un lugar, repartida o general) y su categoría. */
export type DondeVa = Alcance & { categoria: string };

/** Valida dónde va y lo deja listo para guardar en la suscripción (si es general, «negocio» dice de qué tipo). */
export async function columnasDondeVa(d: DondeVa) {
  const a = alcanceValido(d);
  if (a.lugarId && !(await db.select({ id: pagoLugar.id }).from(pagoLugar).where(eq(pagoLugar.id, a.lugarId))).length) throw new ErrorUsuario("Ese lugar ya no existe.");
  return {
    alcance: a.alcance,
    lugarId: a.lugarId,
    reparto: a.reparto,
    ...(a.alcance === "general" ? { negocio: a.tipo === "negocio" } : {}),
    categoria: await asegurarCategoria(d.categoria),
  };
}

/** Lo que falta pagar de la suscripción toma su nombre, monto, moneda y dónde va; lo pagado queda como estaba. */
export async function ponerAlDia(s: Suscripcion) {
  const filas = await db
    .select()
    .from(pagoMes)
    .where(and(eq(pagoMes.suscripcionId, s.id), inArray(pagoMes.estado, ["pendiente", "omitido"])));
  for (const r of filas)
    await db
      .update(pagoMes)
      .set({ ...dondeVaDe(s), moneda: s.moneda, datosCifrados: sellar({ ...abrirMes(r.datosCifrados), nombre: s.nombre, esperado: s.monto } satisfies DatosMes), actualizadoEn: new Date() })
      .where(eq(pagoMes.id, r.id));
  if (filas.length) bus.avisar("pagos");
}

/** Cambiar dónde va desde Pagos. */
export async function ubicarSuscripcion(id: number, d: DondeVa) {
  const [s] = await db
    .update(suscripcion)
    .set({ ...(await columnasDondeVa(d)), actualizadoEn: new Date() })
    .where(eq(suscripcion.id, id))
    .returning();
  if (!s) throw new ErrorUsuario("Esa suscripción ya no existe.");
  await ponerAlDia(s);
  bus.avisar("suscripciones");
}

// ───────────── Sacadas del resumen de una tarjeta ─────────────

/** Una suscripción que figura en un resumen: cómo figura, cuánto y cuándo se cobró (si se sabe). */
export type EnResumen = { comoFigura: string; monto: number; moneda: Moneda; fecha: string | null };
/** Revisada: a cuál de tus suscripciones va (null: una nueva, con ese nombre) y dónde va en Pagos. */
export type SuscripcionAPagos = EnResumen & DondeVa & { suscripcionId: number | null; nombre: string };
/** Lo que se propone para revisar: tildada o no, y por qué no se va a tocar (si se marcó pagada a mano). */
export type PropuestaSuscripcion = SuscripcionAPagos & { incluir: boolean; aviso: string | null };

type Ventana = { resumenId: number | null; desde: string; hasta: string; mesPago: string };

/** Desde el cierre anterior (o un mes antes) hasta este: lo que se cobró en ese resumen. */
async function ventanaDe(tarjetaId: number, cierre: string, vencimiento: string | null, resumenId: number | null): Promise<Ventana> {
  const [anterior] = await db
    .select({ cierre: tarjetaResumen.cierre })
    .from(tarjetaResumen)
    .where(and(eq(tarjetaResumen.tarjetaId, tarjetaId), lt(tarjetaResumen.cierre, cierre)))
    .orderBy(desc(tarjetaResumen.cierre))
    .limit(1);
  const desde = anterior?.cierre ?? DateTime.fromISO(cierre).minus({ months: 1 }).toISODate()!;
  return { resumenId, desde, hasta: cierre, mesPago: periodoDe(vencimiento ?? cierre) };
}

const distancia = (a: string, b: string) => Math.abs(DateTime.fromISO(a).diff(DateTime.fromISO(b), "days").days);

/**
 * A qué vencimiento de la suscripción va el cobro: el que cae en el período del resumen (si hay varios, el más cercano
 * a la fecha del cobro); si no cae ninguno, uno a menos de 20 días del cobro; si tampoco, la fecha del cobro.
 */
function venceDelCobro(s: Pick<Suscripcion, "fechaVto" | "frecuencia" | "fechaInicio">, v: Ventana, fecha: string | null) {
  const referencia = fecha ?? v.hasta;
  const meses = [sumarMeses(periodoDe(v.desde), -1), periodoDe(v.desde), periodoDe(v.hasta), sumarMeses(periodoDe(v.hasta), 1)];
  const todos = [...new Set(meses.flatMap((m) => vencimientosEnMes(s, m)))].sort((a, b) => distancia(a, referencia) - distancia(b, referencia));
  return todos.find((f) => f > v.desde && f <= v.hasta) ?? todos.find((f) => distancia(f, referencia) < 20) ?? referencia;
}

/** Se dio por pagada sola al renovarse (sin forma de pago: a mano siempre se paga con una). */
const renovadaSola = (d: DatosMes) => d.pagos.length === 1 && !d.pagos[0].formaId;

/** La marcaste pagada a mano, o ya salió de otro resumen: no se toca. Devuelve por qué. */
function porQueNoSeToca(r: PagoMes | undefined, resumenId: number | null): string | null {
  if (!r || (r.estado !== "pagado" && r.estado !== "parcial")) return null;
  if (r.extraidoDe !== null) return r.extraidoDe === resumenId ? null : "ya salió de otro resumen";
  if (renovadaSola(abrirMes(r.datosCifrados))) return null;
  const fecha = r.pagadoEn ? DateTime.fromISO(r.pagadoEn).toFormat("dd/MM") : null;
  return `la marcaste pagada a mano${fecha ? ` el ${fecha}` : ""}`;
}

async function filaDe(suscripcionId: number, vence: string) {
  const [r] = await db
    .select()
    .from(pagoMes)
    .where(and(eq(pagoMes.suscripcionId, suscripcionId), eq(pagoMes.vence, vence)));
  return r;
}

/** Es esta suscripción: por cómo figura la última vez o porque el nombre se parece. */
const esLaMisma = (s: Suscripcion, comoFigura: string) => (s.comoFigura ? claveComercio(s.comoFigura) === claveComercio(comoFigura) : false) || pareceElMismo(s.nombre, comoFigura);

/**
 * Para revisar: cada una con la suscripción tuya que le corresponde (o una nueva con su nombre) y dónde va. nuevas:
 * si las que no tenés vienen tildadas (las detectó la IA) o no (salen de los débitos guardados, pueden no serlo).
 */
async function proponer(v: Ventana, detectadas: EnResumen[], nuevas: boolean, negocio: boolean): Promise<PropuestaSuscripcion[]> {
  const suscripciones = await db.select().from(suscripcion);
  const usadas = new Set<number>();
  const propuestas: PropuestaSuscripcion[] = [];
  for (const d of detectadas) {
    const s = suscripciones.find((x) => !usadas.has(x.id) && esLaMisma(x, d.comoFigura));
    if (!s) {
      propuestas.push({ ...d, suscripcionId: null, nombre: d.comoFigura, alcance: "general", lugarId: null, tipo: negocio ? "negocio" : "personal", reparto: null, categoria: "Suscripciones", incluir: nuevas, aviso: null });
      continue;
    }
    usadas.add(s.id);
    const aviso = porQueNoSeToca(await filaDe(s.id, venceDelCobro(s, v, d.fecha)), v.resumenId);
    propuestas.push({ ...d, suscripcionId: s.id, nombre: s.nombre, ...dondeVaDe(s), incluir: true, aviso: aviso && `No se toca: ${aviso}.` });
  }
  return propuestas;
}

/** Las suscripciones que leyó la IA en un resumen que se está importando (todavía no guardado), para revisar. */
export async function proponerDelResumen(tarjetaId: number, cierre: string, vencimiento: string | null, detectadas: EnResumen[]) {
  const [t] = await db.select().from(tarjeta).where(eq(tarjeta.id, tarjetaId));
  if (!t) throw new ErrorUsuario("Esa tarjeta ya no existe.");
  const fecha = cierre || hoyIso();
  const [guardado] = await db
    .select({ id: tarjetaResumen.id })
    .from(tarjetaResumen)
    .where(and(eq(tarjetaResumen.tarjetaId, tarjetaId), eq(tarjetaResumen.cierre, fecha)));
  return proponer(await ventanaDe(tarjetaId, fecha, vencimiento, guardado?.id ?? null), detectadas, true, t.negocio);
}

/**
 * Los resúmenes ya importados de una tarjeta, desde que se usa Pagos, con sus suscripciones para revisar: los débitos
 * que se repiten guardados de cada resumen, y las que ya se pasaron (así no se pierden las en dólares).
 */
export async function suscripcionesDeResumenes(tarjetaId: number) {
  const [[t], resumenes, consumos, extraidas, cfg] = await Promise.all([
    db.select().from(tarjeta).where(eq(tarjeta.id, tarjetaId)),
    db.select().from(tarjetaResumen).where(eq(tarjetaResumen.tarjetaId, tarjetaId)).orderBy(desc(tarjetaResumen.cierre)),
    db.select().from(tarjetaConsumo).where(eq(tarjetaConsumo.tarjetaId, tarjetaId)),
    db.select().from(pagoMes).innerJoin(tarjetaResumen, eq(tarjetaResumen.id, pagoMes.extraidoDe)).where(eq(tarjetaResumen.tarjetaId, tarjetaId)),
    obtenerConfig(),
  ]);
  if (!t) throw new ErrorUsuario("Esa tarjeta ya no existe.");
  const desde = cfg.pagosDesde ?? periodoDe(hoyIso());
  const suscripciones = await db.select().from(suscripcion);
  const debitos = consumos.map((c) => abrir<DatosConsumo>(c.datosCifrados, { nombre: "", montos: {} }));
  const lista = [];
  for (const r of resumenes.filter((x) => periodoDe(x.vencimiento ?? x.cierre) >= desde)) {
    // Lo que ya pasó de este resumen, con lo que pasó (monto, moneda y fecha del cobro).
    const pasadas = extraidas
      .filter((e) => e.tarjeta_resumen.id === r.id)
      .map(({ pago_mes: p }) => {
        const d = abrirMes(p.datosCifrados);
        return { s: suscripciones.find((x) => x.id === p.suscripcionId), nombre: d.nombre, monto: totalPagado(d.pagos), moneda: p.moneda, fecha: p.pagadoEn };
      });
    const usadas = new Set<(typeof pasadas)[number]>();
    // Cada débito como figura en el resumen (si ya pasó, con lo que pasó); después lo que pasó y no está entre los débitos (lo en dólares).
    const detectadas: EnResumen[] = debitos.flatMap((d) => {
      const monto = d.montos[r.cierre.slice(0, 7)];
      if (monto === undefined) return [];
      const pasada = pasadas.find((x) => !usadas.has(x) && x.s && esLaMisma(x.s, d.nombre));
      if (!pasada) return [{ comoFigura: d.nombre, monto, moneda: "ARS" as const, fecha: null }];
      usadas.add(pasada);
      return [{ comoFigura: d.nombre, monto: pasada.monto, moneda: pasada.moneda, fecha: pasada.fecha }];
    });
    for (const x of pasadas.filter((p) => !usadas.has(p))) detectadas.push({ comoFigura: x.s?.comoFigura || x.s?.nombre || x.nombre, monto: x.monto, moneda: x.moneda, fecha: x.fecha });
    const v = await ventanaDe(tarjetaId, r.cierre, r.vencimiento, r.id);
    lista.push({ resumenId: r.id, cierre: r.cierre, vencimiento: r.vencimiento, suscripciones: await proponer(v, detectadas, false, t.negocio) });
  }
  return lista;
}

/** Vuelve a como la arma Pagos sola: renovada (si vencía antes de la fecha actual de la suscripción) o sin pagar. */
async function revertir(r: PagoMes) {
  const [s] = r.suscripcionId ? await db.select().from(suscripcion).where(eq(suscripcion.id, r.suscripcionId)) : [];
  const d = abrirMes(r.datosCifrados);
  const esperado = s?.monto ?? d.esperado;
  const sola = !!s && !!r.vence && r.vence < s.fechaVto;
  await db
    .update(pagoMes)
    .set({
      mesPago: r.periodo,
      extraidoDe: null,
      estado: sola ? "pagado" : "pendiente",
      pagadoEn: sola ? r.vence : null,
      datosCifrados: sellar({ ...d, esperado, boleta: null, pagos: sola ? [{ monto: esperado, fecha: r.vence! }] : [] } satisfies DatosMes),
      actualizadoEn: new Date(),
    })
    .where(eq(pagoMes.id, r.id));
}

/**
 * Pasa a Pagos las suscripciones revisadas de un resumen (reemplaza lo que había pasado de ese resumen): cada una queda
 * pagada con la tarjeta, con el monto y la fecha del resumen, en el mes del cobro y para pagar en el del vencimiento
 * del resumen. La suscripción toma ese monto, la tarjeta y dónde va (una nueva se crea). Lo que marcaste pagado a mano
 * no se toca.
 */
export async function pasarSuscripciones(resumenId: number, lista: SuscripcionAPagos[]) {
  const [r] = await db.select().from(tarjetaResumen).where(eq(tarjetaResumen.id, resumenId));
  if (!r) throw new ErrorUsuario("Ese resumen ya no está.");
  const elegidas = lista.flatMap((x) => (x.suscripcionId ? [x.suscripcionId] : []));
  const repetida = lista.find((x) => x.suscripcionId && elegidas.indexOf(x.suscripcionId) !== elegidas.lastIndexOf(x.suscripcionId));
  if (repetida) throw new ErrorUsuario(`Elegiste dos veces la misma suscripción (${repetida.nombre}): cada una va una sola vez por resumen.`);
  const v = await ventanaDe(r.tarjetaId, r.cierre, r.vencimiento, r.id);
  const formaId = await formaDeTarjeta(r.tarjetaId);
  const tocadas = new Set<number>();
  const avisos: string[] = [];
  let pasadas = 0;
  for (const item of lista) {
    const fecha = item.fecha ?? r.cierre;
    let s = item.suscripcionId
      ? (await db.select().from(suscripcion).where(eq(suscripcion.id, item.suscripcionId)))[0]
      : await crearSuscripcion({
          nombre: item.nombre.trim() || item.comoFigura,
          url: "",
          fechaInicio: fecha,
          fechaVto: sumarPeriodo(fecha, "mensual"),
          monto: item.monto,
          moneda: item.moneda,
          frecuencia: "mensual",
          observacion: "",
          tarjetaId: r.tarjetaId,
        });
    if (!s) throw new ErrorUsuario(`La suscripción de ${item.comoFigura} ya no existe: volvé a abrir la revisión.`);
    [s] = await db
      .update(suscripcion)
      .set({
        ...(await columnasDondeVa(item)),
        monto: item.monto,
        moneda: item.moneda,
        tarjetaId: r.tarjetaId,
        sinTarjeta: false,
        comoFigura: pareceElMismo(s.nombre, item.comoFigura) ? s.comoFigura : item.comoFigura,
        actualizadoEn: new Date(),
      })
      .where(eq(suscripcion.id, s.id))
      .returning();

    const vence = venceDelCobro(s, v, item.fecha);
    const fila = await filaDe(s.id, vence);
    const motivo = porQueNoSeToca(fila, r.id);
    if (fila) tocadas.add(fila.id);
    if (motivo) {
      avisos.push(`${s.nombre}: no se tocó porque ${motivo}.`);
      continue;
    }
    const pagadoEn = item.fecha ?? vence;
    const valores = {
      periodo: periodoDe(vence),
      mesPago: v.mesPago,
      vence,
      ...dondeVaDe(s),
      moneda: item.moneda,
      suscripcionId: s.id,
      formaId,
      estado: "pagado" as const,
      pagadoEn,
      extraidoDe: r.id,
      datosCifrados: sellar({
        nombre: s.nombre,
        esperado: item.monto,
        boleta: null,
        pagos: [{ monto: item.monto, fecha: pagadoEn, ...(formaId ? { formaId } : {}) }],
        cuenta: "",
        nota: fila ? abrirMes(fila.datosCifrados).nota : "",
      } satisfies DatosMes),
      actualizadoEn: new Date(),
    };
    if (fila) await db.update(pagoMes).set(valores).where(eq(pagoMes.id, fila.id));
    else tocadas.add((await db.insert(pagoMes).values(valores).returning({ id: pagoMes.id }))[0].id);
    pasadas++;
    // Pagada la del vencimiento actual (o uno anterior): pasa al siguiente.
    for (let i = 0; i < 60 && s.fechaVto <= vence; i++) s = await renovarSuscripcion(s.id);
    await ponerAlDia(s);
  }
  // Lo que había salido de este resumen y ya no está en la lista vuelve a como estaba.
  for (const f of await db.select().from(pagoMes).where(eq(pagoMes.extraidoDe, r.id))) if (!tocadas.has(f.id)) await revertir(f);
  bus.avisar("pagos");
  bus.avisar("suscripciones");
  return { pasadas, avisos };
}
