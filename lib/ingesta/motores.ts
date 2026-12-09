/**
 * T6 · N1 — Correspondencia `unidad.motor_id` (paquete v2.2) → motor de la app.
 *
 * REGLA: sólo se admite una correspondencia INEQUÍVOCA y respaldada por el
 * código. Nada se adivina por parecido de nombres.
 *
 * Lo verificado hoy (fuente: `lib/leccion/temas.ts`, `TEMAS_LECCION`, y el enum
 * `Tema` de `prisma/schema.prisma`) son SÓLO los identificadores propios de la
 * app: el nombre del enum en minúsculas (`ecuaciones_lineales`) y la clave de la
 * lección (`lineales`). Ningún documento del cliente relaciona sus `motor_id`
 * (p. ej. el del paquete de ejemplo) con estos cinco motores, así que esos
 * identificadores NO tienen correspondencia y el paquete se rechaza
 * (`motor_sin_correspondencia`). Para añadir una correspondencia autorizada,
 * agrégala a `CORRESPONDENCIAS_AUTORIZADAS` con su fuente.
 *
 *   · `tiene_motor = false` (y `motor_id = null`): la unidad se importa SIN motor
 *     (`motor = null`), porque el paquete lo declara así. No llega al diagnóstico
 *     ni a las lecciones, que exigen motor.
 *   · `tiene_motor = true` con un id sin correspondencia: rechazo.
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

/** Identificadores externos vistos y sin correspondencia confirmada (documentación). */
export const MOTORES_EXTERNOS_PENDIENTES: readonly string[] = Object.freeze(["algebra_simbolica_v1"]);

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
      return { ok: false, codigo: "motor_incoherente", mensaje: "`tiene_motor` es false pero el paquete trae `motor_id`" };
    }
    return { ok: true, motor: null, fuente: null };
  }
  if (motorId === null) {
    return { ok: false, codigo: "motor_incoherente", mensaje: "`tiene_motor` es true pero falta `motor_id`" };
  }
  const c = CORRESPONDENCIAS.get(motorId);
  if (!c) {
    return {
      ok: false,
      codigo: "motor_sin_correspondencia",
      mensaje: "el `motor_id` no tiene correspondencia confirmada con ningún motor de la app (N1)",
    };
  }
  return { ok: true, motor: c.tema, fuente: c.fuente };
}
