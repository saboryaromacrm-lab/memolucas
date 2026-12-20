import { z } from "zod";
import { conTope, pedir } from "./ia.js";

// La IA en Libros: qué quiere decir una palabra, según la frase donde está (cuesta una fracción de centavo).

const EsquemaDefinicion = z.object({
  palabra: z.string().describe("La palabra como va en el diccionario (infinitivo, singular)"),
  tipo: z.string().describe('Qué es: "sustantivo", "verbo", "adjetivo", "expresión"…'),
  definicion: z.string().describe("Qué quiere decir en esa frase, en una o dos oraciones simples"),
  otras: z.string().describe('Otro significado común, si lo tiene, en una oración; "" si no'),
});
export type Definicion = z.infer<typeof EsquemaDefinicion>;

export async function definirPalabra(palabra: string, frase: string, libro: string): Promise<Definicion> {
  const cfg = await conTope();
  const system = `Sos un diccionario para alguien que está leyendo un libro. Explicás en español rioplatense, claro y corto.
Si la palabra está en otro idioma, decí qué significa en español. No cuentes nada del libro que no esté en la frase.`;
  return pedir(cfg, EsquemaDefinicion, system, [{ role: "user", content: `Libro: ${libro}\nFrase: «${frase}»\nPalabra: «${palabra}»` }], { maxTokens: 600 });
}
