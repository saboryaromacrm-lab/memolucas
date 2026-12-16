import { describe, expect, it } from "vitest";
import { aCsv, alertasDelMes, coincide, errorDeReparto, esperadoDe, estadoDe, montoDelMes, porcentaje, repartir, resumenDeConcepto, sumarMeses, terminosDe, textoVariacion, tocaEnMes, venceEn } from "../src/servicios/pagos-reglas.js";

describe("reglas de Pagos", () => {
  it("en qué meses toca cada pago según su frecuencia", () => {
    const bimestral = { frecuencia: "bimestral" as const, desde: "2026-11" };
    expect(["2026-10", "2026-11", "2026-12", "2027-01", "2027-03"].map((p) => tocaEnMes(bimestral, p))).toEqual([false, true, false, true, true]);
    expect(tocaEnMes({ frecuencia: "anual", desde: "2026-03" }, "2027-03")).toBe(true);
    expect(tocaEnMes({ frecuencia: "unica", desde: "2026-11" }, "2026-12")).toBe(false);
    expect(sumarMeses("2026-12", 1)).toBe("2027-01");
  });

  it("el día 31 en un mes de 30 es el último día", () => {
    expect(venceEn(31, "2026-11")).toBe("2026-11-30");
    expect(venceEn(30, "2027-02")).toBe("2027-02-28");
    expect(venceEn(5, "2026-12")).toBe("2026-12-05");
  });

  it("el variable se sugiere con lo último pagado (los montos tienden a subir); el fijo, siempre el mismo", () => {
    expect(esperadoDe({ monto: 70000, variable: true }, [])).toBe(70000);
    expect(esperadoDe({ monto: 70000, variable: true }, [50000, 60000, 90000, 96000])).toBe(96000);
    expect(esperadoDe({ monto: 70000, variable: true }, [90000, 0])).toBe(90000);
    expect(esperadoDe({ monto: 650000, variable: false }, [700000])).toBe(650000);
  });

  it("cada pago es el completo (vale lo pagado, más o menos que lo cargado); en parte solo si se dice", () => {
    const de = (...montos: number[]) => montos.map((monto) => ({ monto, fecha: "2026-11-01" }));
    expect(estadoDe(1000, [])).toBe("pendiente");
    expect(estadoDe(1000, de(400))).toBe("pagado");
    expect(montoDelMes(1000, de(400))).toBe(400);
    expect(montoDelMes(1000, de(1250.5))).toBe(1250.5);
    expect(montoDelMes(1000, [])).toBe(1000);
    expect(estadoDe(1000, de(400), true)).toBe("parcial");
    expect(montoDelMes(1000, de(400), true)).toBe(1000);
    expect(estadoDe(1000, de(400, 600), true)).toBe("pagado");
    expect(estadoDe(1000, de(400, 700), true)).toBe("pagado");
    expect(montoDelMes(1000, de(400, 700), true)).toBe(1100);
    expect(estadoDe(0, de(500))).toBe("pagado");
  });

  it("cuánto varió contra la última vez", () => {
    expect(textoVariacion(36612, { periodo: "2026-10", monto: 35412 }, "2026-11", "ARS")).toBe("En octubre fue $ 35.412,00: subió $ 1.200,00 (+3,4 %).");
    expect(textoVariacion(34000, { periodo: "2026-10", monto: 40000 }, "2026-11", "ARS")).toBe("En octubre fue $ 40.000,00: bajó $ 6.000,00 (−15 %).");
    expect(textoVariacion(100, { periodo: "2025-12", monto: 100.2 }, "2026-01", "USD")).toBe("Igual que en diciembre 2025 (US$ 100,20).");
    expect(textoVariacion(100, null, "2026-01", "ARS")).toBeNull();
    expect(porcentaje(0.0649)).toBe("+6,5 %");
  });

  it("alertas: lo vencido, las subas raras y cómo viene contra el mes anterior", () => {
    const base = { moneda: "ARS" as const, estado: "pendiente" as const, promedioAnterior: null };
    const alertas = alertasDelMes(
      [
        { ...base, nombre: "ABL", lugar: "Casa", monto: 38400, vence: "2026-11-20" },
        { ...base, nombre: "Luz", lugar: "Express 1", monto: 96200, vence: "2026-11-28", promedioAnterior: 70000 },
        { ...base, nombre: "Alquiler", lugar: "Fontana", monto: 800000, vence: "2026-11-10", estado: "pagado" },
      ],
      "2026-11-26",
      { ARS: 1_100_000, USD: 0 },
    );
    expect(alertas).toEqual([
      "Venció sin pagar: ABL · Casa (20/11).",
      "Luz · Express 1 viene 37 % más que el promedio de los meses anteriores.",
      "El mes viene 15 % abajo del anterior.",
    ]);
  });

  it("repartir en partes iguales o por porcentaje, con los centavos que cierran justo", () => {
    expect(repartir(85000, [1, 2, 3, 4, 5].map((lugarId) => ({ lugarId, porcentaje: null }))).map((p) => p.monto)).toEqual([17000, 17000, 17000, 17000, 17000]);
    expect(repartir(100, [1, 2, 3].map((lugarId) => ({ lugarId, porcentaje: null }))).map((p) => p.monto)).toEqual([33.33, 33.33, 33.34]);
    expect(repartir(85000, [{ lugarId: 1, porcentaje: 40 }, { lugarId: 2, porcentaje: 30 }, { lugarId: 3, porcentaje: 30 }]).map((p) => [p.monto, p.porcentaje])).toEqual([
      [34000, 40],
      [25500, 30],
      [25500, 30],
    ]);
    expect(errorDeReparto([{ lugarId: 1, porcentaje: null }])).toContain("al menos 2");
    expect(errorDeReparto([{ lugarId: 1, porcentaje: 50 }, { lugarId: 2, porcentaje: null }])).toContain("de todos los lugares, o de ninguno");
    expect(errorDeReparto([{ lugarId: 1, porcentaje: 50 }, { lugarId: 2, porcentaje: 40 }])).toContain("sumar 100");
    expect(errorDeReparto([{ lugarId: 1, porcentaje: null }, { lugarId: 2, porcentaje: null }])).toBeNull();
  });

  it("el CSV abre bien en Excel: punto y coma, coma decimal y tildes", () => {
    const csv = aCsv([
      { periodo: "2026-10", mesPago: "2026-11", vence: "2026-11-10", lugar: "Fontana", tipo: "Negocio", categoria: "Alquiler", nombre: "Alquiler; local", moneda: "ARS", esperado: 800000, pagado: 800000.5, estado: "pagado", pagadoEn: "2026-11-09", forma: "Transferencia", reparto: "", nota: "" },
    ]);
    expect(csv.startsWith("﻿Corresponde a;Se paga en;Vence;Lugar;Tipo;Categoría;Pago")).toBe(true);
    expect(csv).toContain('2026-10;2026-11;10/11/2026;Fontana;Negocio;Alquiler;"Alquiler; local";ARS;800000,00;800000,50;Pagado;09/11/2026;Transferencia;;');
  });

  it("buscar: palabras sin tildes en cualquier orden, números también en los montos (pesos o centavos)", () => {
    expect(terminosDe("  Luz  de la ÉXPRESS 1 ")).toEqual([
      { palabra: "luz", cifras: "" },
      { palabra: "express", cifras: "" },
      { palabra: "1", cifras: "1" },
    ]);
    expect(terminosDe("$ 493.466,97")).toEqual([{ palabra: "49346697", cifras: "49346697" }]);
    const [t] = terminosDe("493.466,97");
    expect(coincide(t, "f-931 coffit", [493466.97])).toBe(true);
    expect(coincide(terminosDe("493.466")[0], "", [493466.97])).toBe(true);
    expect(coincide(terminosDe("466")[0], "", [493466.97])).toBe(false); // Desde el comienzo del monto.
    expect(coincide(terminosDe("931")[0], "f-931 coffit", [])).toBe(true);
  });

  it("los números de un concepto: total, promedio, último, cuánto varió en el año y la serie", () => {
    const m = (periodo: string, monto: number, estado: "pagado" | "pendiente" = "pagado") => ({ periodo, estado, monto, pagado: estado === "pagado" ? monto : 0 });
    const r = resumenDeConcepto([m("2027-01", 130, "pendiente"), m("2026-12", 120), m("2025-12", 100), m("2025-11", 90), m("2026-06", 110)]);
    expect(r).toMatchObject({ totalPagado: 420, promedio: 105, ultimo: { periodo: "2026-12", monto: 120 }, enElAnio: { desde: "2025-12" } });
    expect(r.enElAnio!.variacion).toBeCloseTo(0.2);
    expect(r.serie.map((s) => s.periodo)).toEqual(["2025-11", "2025-12", "2026-06", "2026-12"]);
    expect(resumenDeConcepto([m("2026-12", 50, "pendiente")])).toEqual({ totalPagado: 0, promedio: null, ultimo: null, enElAnio: null, serie: [] });
  });
});
