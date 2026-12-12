/**
 * T6 — Lectura ESTRUCTURAL de un paquete v2.2 ya validado por T1–T3.
 *
 * T3 es la autoridad del contrato. Esta lectura no la sustituye: sólo da tipos
 * al importador y es una segunda barrera (defensa en profundidad) sobre los
 * MISMOS bytes que validó Python. Si algo no encaja aquí, el paquete se rechaza
 * (`estructura_invalida`), nunca se adivina.
 *
 * Sin directiva de cliente, sin Prisma, sin Next: es lógica pura y se prueba sin
 * servidor.
 */

import { z } from "zod";

const texto = z.string().min(1);
const orden = z.number().int().min(1);
const dificultad = z.enum(["Básico", "Intermedio", "Avanzado"]);
const svg = z.string().nullable().optional();

export const metodoLeido = z.object({
  orden,
  titulo: texto,
  explicacion_avatar: texto,
  formula_katex: texto,
  ejemplo_katex: texto,
  locucion_avatar: texto,
  grafico_svg: svg,
});

export const pasoLeido = z.object({
  orden,
  titulo: texto,
  formula_katex: texto,
  locucion_avatar: texto,
});

export const procedimientoLeido = z.object({
  orden,
  titulo: texto,
  dificultad,
  capacidad_asociada: texto,
  enunciado_katex: texto,
  grafico_svg: svg,
  introduccion_avatar: texto,
  pasos: z.array(pasoLeido).min(1),
  ahora_tu: z.object({ enunciado_katex: texto, respuesta_correcta: texto, pista: texto }),
});

export const ejercicioLeido = z
  .object({
    orden,
    dificultad,
    capacidad_asociada: texto,
    es_plantilla: z.boolean(),
    enunciado_katex: texto,
    grafico_svg: svg,
    respuesta_correcta: texto.optional(),
    variables: z.record(z.string(), z.array(z.number().int())).optional(),
    formula_respuesta: texto.optional(),
    verificado_sympy: z.boolean(),
    pistas: z.array(texto),
    formula_katex: z.string().nullable().optional(),
    locucion_avatar: z.string().nullable().optional(),
  })
  .superRefine((e, ctx) => {
    // Mismas reglas condicionales que T3; aquí sólo como barrera.
    if (e.es_plantilla) {
      if (!e.variables || Object.keys(e.variables).length === 0) ctx.addIssue({ code: "custom", path: ["variables"], message: "plantilla sin variables" });
      if (!e.formula_respuesta) ctx.addIssue({ code: "custom", path: ["formula_respuesta"], message: "plantilla sin fórmula" });
      if (e.respuesta_correcta !== undefined) ctx.addIssue({ code: "custom", path: ["respuesta_correcta"], message: "plantilla con respuesta fija" });
    } else {
      if (!e.respuesta_correcta) ctx.addIssue({ code: "custom", path: ["respuesta_correcta"], message: "falta la respuesta" });
      if (e.variables !== undefined || e.formula_respuesta !== undefined) {
        ctx.addIssue({ code: "custom", path: ["variables"], message: "variables en un ejercicio que no es plantilla" });
      }
    }
  });

export const paqueteLeido = z.object({
  metadata_catalogo: z.object({
    es_catalogo_maestro: z.literal(true),
    institucion_id: z.null(),
    codigo_paquete: texto,
    version: z.literal("2.2"),
    marco_curricular: texto,
    capitulo_id: z.string().nullable().optional(),
  }),
  unidad: z.object({
    rama_disciplinaria: texto,
    competencia_minedu: texto,
    capacidades_minedu: z.array(texto).min(1),
    desempeno_minedu: texto,
    etapa: texto,
    grado_minimo: texto,
    tema: texto,
    activo_por_defecto: z.boolean(),
    tiene_motor: z.boolean(),
    motor_id: z.string().nullable(),
  }),
  metodos: z.array(metodoLeido).min(1),
  procedimientos: z.array(procedimientoLeido).min(1),
  ejercicios: z.array(ejercicioLeido).min(1),
});

export type PaqueteLeido = z.infer<typeof paqueteLeido>;
export type MetodoLeido = z.infer<typeof metodoLeido>;
export type ProcedimientoLeido = z.infer<typeof procedimientoLeido>;
export type EjercicioLeido = z.infer<typeof ejercicioLeido>;

export type Lectura =
  | { ok: true; paquete: PaqueteLeido }
  | { ok: false; errores: Array<{ ruta: string; mensaje: string }> };

/** Convierte una ruta de zod (`["ejercicios", 2, "pistas"]`) en JSONPath. */
export function rutaJson(camino: ReadonlyArray<string | number>): string {
  return camino.reduce<string>((r, p) => (typeof p === "number" ? `${r}[${p}]` : `${r}.${p}`), "$");
}

/**
 * Decodifica los bytes EXACTOS (UTF-8 estricto) y lee la estructura.
 * Los mensajes nunca copian contenido del paquete.
 */
export function leerPaquete(bytes: Uint8Array): Lectura {
  let crudo: unknown;
  try {
    crudo = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, errores: [{ ruta: "$", mensaje: "el paquete no es JSON UTF-8 legible" }] };
  }
  const r = paqueteLeido.safeParse(crudo);
  if (r.success) return { ok: true, paquete: r.data };
  return {
    ok: false,
    errores: r.error.issues.slice(0, 20).map((i) => ({ ruta: rutaJson(i.path), mensaje: `estructura no esperada (${i.code})` })),
  };
}
