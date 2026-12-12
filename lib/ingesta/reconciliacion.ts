/**
 * T6.1 · B6 — Reconciliación PURA de los ejercicios de una versión nueva con
 * los que la unidad ya tiene (sin base de datos).
 *
 * Problema: `ejercicios_maestro_unico (motor, nivel, enunciado) WHERE ambito =
 * 'MAESTRO'` no distingue estados. Si una corrección archivara los ejercicios
 * de la versión anterior y creara copias nuevas, un ejercicio SIN CAMBIOS
 * chocaría con su propia copia archivada.
 *
 * Solución (ingesta/T6_1_INTEGRACION.md §1): un ejercicio es la MISMA fila en
 * todas las versiones de su unidad, identificado por (nivel, enunciado) dentro
 * del tema de la unidad, igual que en el editor de la app:
 *
 *   · REUTILIZADO  idéntico (contenido importable igual) → no se escribe nada;
 *   · ACTUALIZADO  misma clave, otro contenido → se edita como en el editor:
 *                  si cambian respuesta o pistas (`cambioDeContenido`), sube
 *                  `version` y la anterior queda en `ejercicio_versiones`;
 *   · REACTIVADO   lo archivó una versión anterior de la ingesta → vuelve;
 *   · CREADO       no existía;
 *   · y los de la unidad que la versión nueva ya no trae se ARCHIVAN.
 *
 * El progreso de los alumnos, las respuestas del diagnóstico y las tareas que
 * apuntan a un ejercicio siguen apuntando a él. La copia exacta de lo que
 * importó cada versión queda en `paquete_curricular_ejercicios.contenido`.
 *
 * No se toca nada que no sea de la unidad: `EjercicioExistente` sólo trae
 * ejercicios importados por paquetes de esta misma unidad (ver el almacén).
 */

import { cambioDeContenido } from "../docente/calificacion.ts";
import type { AccionEjercicioPaquete, CodigoImportacion, EjercicioExistente } from "./importacion-tipos.ts";
import type { EjercicioPlan } from "./mapeo.ts";

export interface DecisionEjercicio {
  plan: EjercicioPlan;
  accion: AccionEjercicioPaquete;
  existente: EjercicioExistente | null;
  /** ¿Cambia el contenido versionado (respuesta o pistas)? Sube `version`. */
  subeVersion: boolean;
}

export type ResultadoReconciliacion =
  | { ok: true; decisiones: DecisionEjercicio[]; archivar: EjercicioExistente[] }
  | { ok: false; codigo: CodigoImportacion; ruta: string; mensaje: string };

const claveDe = (nivel: string, enunciado: string) => `${nivel}\u0000${enunciado}`;

/** JSON canónico (claves ordenadas) para comparar `parametros`, `pasos`… */
function canonico(valor: unknown): string {
  if (Array.isArray(valor)) return `[${valor.map(canonico).join(",")}]`;
  if (valor && typeof valor === "object") {
    const o = valor as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(valor ?? null);
}

/** Lo que la ingesta escribe en `metadatos` y cuenta como contenido. */
function metadatosDeContenido(m: unknown): string {
  const o = m && typeof m === "object" && !Array.isArray(m) ? (m as Record<string, unknown>) : {};
  return canonico({ formulaKatex: o.formulaKatex ?? null, locucionAvatar: o.locucionAvatar ?? null });
}

/** ¿El ejercicio existente ya tiene EXACTAMENTE el contenido del plan? */
export function mismoContenido(e: EjercicioExistente, p: EjercicioPlan): boolean {
  return (
    e.motor === p.motor &&
    e.nivel === p.nivel &&
    e.enunciado === p.enunciado &&
    e.respuestaCorrecta === p.respuestaCorrecta &&
    e.plantilla === p.plantilla &&
    canonico(e.parametros) === canonico(p.parametros) &&
    (e.respuestaFormula ?? null) === (p.respuestaFormula ?? null) &&
    canonico(e.pasos) === canonico(p.pasos) &&
    canonico(e.pistas) === canonico(p.pistas) &&
    (e.capacidadCneb ?? null) === p.capacidadCneb &&
    metadatosDeContenido(e.metadatos) === metadatosDeContenido(p.metadatos)
  );
}

/** ¿Lo archivó la ingesta (y no una persona desde el editor)? */
export function archivadoPorIngesta(e: EjercicioExistente): boolean {
  const m = e.metadatos && typeof e.metadatos === "object" && !Array.isArray(e.metadatos) ? (e.metadatos as Record<string, unknown>) : {};
  return e.estado === "ARCHIVADO" && Boolean(m.ingestaArchivo);
}

export function reconciliarEjercicios(plan: readonly EjercicioPlan[], existentes: readonly EjercicioExistente[]): ResultadoReconciliacion {
  const porClave = new Map<string, EjercicioExistente>();
  for (const e of existentes) {
    const k = claveDe(e.nivel, e.enunciado);
    if (porClave.has(k)) {
      // Dos filas importadas con la misma clave en la unidad: no debería pasar
      // nunca (la reconciliación lo impide); no se elige una a ciegas.
      return { ok: false, codigo: "estado_inconsistente", ruta: "$.ejercicios", mensaje: "la unidad tiene dos ejercicios importados con el mismo nivel y enunciado" };
    }
    porClave.set(k, e);
  }

  const usados = new Set<string>();
  const decisiones: DecisionEjercicio[] = [];
  for (const p of plan) {
    const e = porClave.get(claveDe(p.nivel, p.enunciado)) ?? null;
    if (!e) {
      decisiones.push({ plan: p, accion: "CREADO", existente: null, subeVersion: false });
      continue;
    }
    usados.add(e.id);
    if (e.estado === "ARCHIVADO" && !archivadoPorIngesta(e)) {
      // Lo retiró una persona: la importación no deshace esa decisión en silencio.
      return {
        ok: false,
        codigo: "ejercicio_archivado_fuera_de_ingesta",
        ruta: p.ruta,
        mensaje: "el ejercicio se archivó desde el editor; restáuralo o retíralo del paquete antes de importar",
      };
    }
    const subeVersion = cambioDeContenido(e, { enunciado: p.enunciado, respuestaCorrecta: p.respuestaCorrecta, pistas: p.pistas });
    if (e.estado === "ARCHIVADO") {
      decisiones.push({ plan: p, accion: "REACTIVADO", existente: e, subeVersion });
    } else if (mismoContenido(e, p)) {
      decisiones.push({ plan: p, accion: "REUTILIZADO", existente: e, subeVersion: false });
    } else {
      decisiones.push({ plan: p, accion: "ACTUALIZADO", existente: e, subeVersion });
    }
  }

  const archivar = existentes.filter((e) => !usados.has(e.id) && e.estado !== "ARCHIVADO");
  return { ok: true, decisiones, archivar };
}
