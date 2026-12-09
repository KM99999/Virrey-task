/**
 * T6 · N1 — Correspondencia `unidad.motor_id` (paquete v2.2) → motor de la app.
 *
 * REGLA: sólo se admite una correspondencia INEQUÍVOCA y respaldada por el
 * código. Nada se adivina por parecido de nombres.
 *
 * DECISIÓN DEL CLIENTE (Virrey, T6.2): los paquetes v2.2 usan como `motor_id`
 * los CINCO ids canónicos `ecuaciones_lineales`, `derivadas`, `factorizacion`,
 * `fracciones` y `aritmetica` (el nombre del enum `Tema` de
 * `prisma/schema.prisma` en minúsculas), y `lineales` (clave de la lección en
 * `lib/leccion/temas.ts`) se admite como ALIAS de `ecuaciones_lineales`.
 * `algebra_simbolica_v1` era un valor ILUSTRATIVO del ejemplo: no se asigna a
 * ningún motor. Para añadir otra correspondencia autorizada, agrégala a
 * `CORRESPONDENCIAS_AUTORIZADAS` con su fuente.
 *
 *   | tiene_motor | motor_id                   | resultado                    |
 *   |-------------|----------------------------|------------------------------|
 *   | true        | canónico o `lineales`      | se importa con ese motor     |
 *   | true        | cualquier otro             | `motor_sin_correspondencia`  |
 *   | true        | null                       | `motor_incoherente`          |
 *   | false       | null                       | se importa SIN motor         |
 *   | false       | cualquier id               | `motor_incoherente`          |
 *
 * SIN motor no es «sin validar»: T1–T3 (contenido, LaTeX, SymPy) se aplican
 * igual. Sólo cambia el tiempo de ejecución: `motor = null` y la app no invoca
 * ningún corrector interactivo (el diagnóstico y las lecciones filtran
 * `motor: { not: null }`, como con los temas sin motor que ya crean los docentes).
 */

import type { Tema } from "@prisma/client";

import { TEMAS_LECCION } from "../leccion/temas.ts";

export interface Correspondencia {
  tema: Tema;
  /** De dónde sale: auditable. */
  fuente: string;
}

/**
 * Correspondencias de identificadores EXTERNOS autorizadas por el cliente.
 * Vacía a propósito: no hay ninguna confirmada (N1 pendiente).
 */
export const CORRESPONDENCIAS_AUTORIZADAS: Readonly<Record<string, Correspondencia>> = Object.freeze({});

/**
 * Identificadores externos vistos que el cliente decidió NO asignar a ningún
 * motor (`algebra_simbolica_v1` era ilustrativo). Se rechazan como cualquier
 * otro id desconocido; la lista sólo documenta y lo fija en las pruebas.
 */
export const MOTORES_EXTERNOS_RECHAZADOS: readonly string[] = Object.freeze(["algebra_simbolica_v1"]);

/** Los cinco `motor_id` canónicos confirmados por el cliente (uno por motor de la app). */
export const MOTORES_CANONICOS: readonly string[] = Object.freeze(["aritmetica", "derivadas", "ecuaciones_lineales", "factorizacion", "fracciones"]);
/** Alias admitidos → id canónico. */
export const ALIAS_MOTOR: Readonly<Record<string, string>> = Object.freeze({ lineales: "ecuaciones_lineales" });

const ADMITIDOS = `${MOTORES_CANONICOS.join(", ")} (alias: ${Object.keys(ALIAS_MOTOR).join(", ")})`;

function construir(): Map<string, Correspondencia> {
  const mapa = new Map<string, Correspondencia>();
  const anadir = (id: string, c: Correspondencia) => {
    const previa = mapa.get(id);
    // Un mismo id para dos motores sería ambiguo: se excluye de la tabla.
    if (previa && previa.tema !== c.tema) throw new Error(`motor_id ambiguo: ${id}`);
    if (!previa) mapa.set(id, c);
  };
  for (const t of TEMAS_LECCION) {
    anadir(t.tema.toLowerCase(), { tema: t.tema, fuente: "enum Tema (prisma/schema.prisma)" });
    anadir(t.clave, { tema: t.tema, fuente: "TEMAS_LECCION.clave (lib/leccion/temas.ts)" });
  }
  for (const [id, c] of Object.entries(CORRESPONDENCIAS_AUTORIZADAS)) anadir(id, c);
  return mapa;
}

const CORRESPONDENCIAS = construir();

/** Tabla completa, para auditoría y documentación. */
export function tablaMotores(): ReadonlyArray<{ motorId: string } & Correspondencia> {
  return [...CORRESPONDENCIAS.entries()].map(([motorId, c]) => ({ motorId, ...c }));
}

export type ResolucionMotor =
  | { ok: true; motor: Tema | null; fuente: string | null }
  | { ok: false; codigo: "motor_sin_correspondencia" | "motor_incoherente"; mensaje: string };

export function resolverMotor(tieneMotor: boolean, motorId: string | null): ResolucionMotor {
  if (!tieneMotor) {
    if (motorId !== null) {
      return {
        ok: false,
        codigo: "motor_incoherente",
        mensaje: "`tiene_motor` es false pero el paquete trae `motor_id`: para una unidad sin motor usa `motor_id: null`; si tiene motor, pon `tiene_motor: true`",
      };
    }
    return { ok: true, motor: null, fuente: null };
  }
  if (motorId === null) {
    return {
      ok: false,
      codigo: "motor_incoherente",
      mensaje: `\`tiene_motor\` es true pero falta \`motor_id\`: indica uno de ${ADMITIDOS}, o declara \`tiene_motor: false\``,
    };
  }
  const c = CORRESPONDENCIAS.get(motorId);
  if (!c) {
    return {
      ok: false,
      codigo: "motor_sin_correspondencia",
      // El valor recibido NO se repite en el mensaje.
      mensaje: `el \`motor_id\` no es un motor de la app. Admitidos: ${ADMITIDOS}. Para una unidad sin corrector interactivo usa \`tiene_motor: false\` y \`motor_id: null\``,
    };
  }
  return { ok: true, motor: c.tema, fuente: c.fuente };
}
