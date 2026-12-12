import { NextResponse } from "next/server";

import { esClaveImportada, esEjercicioImportado } from "@/lib/ingesta/semilla";

/**
 * Cierre del Hito 1 (F2) — El contenido curricular IMPORTADO y PUBLICADO no se
 * edita en su sitio desde el panel: lo que ven los alumnos sólo cambia
 * mediante una corrección importada (que entra en borrador, S2) o con un
 * cambio de estado explícito (despublicar o archivar). El flujo de edición
 * por versiones (Copy-on-Write) es del Hito 2.
 *
 * Cómo se reconoce lo importado, sin heurísticas de texto:
 *   · ejercicios y procedimientos (también los «métodos», que son
 *     procedimientos): la marca `metadatos.ingesta` que sólo escribe el
 *     importador —ninguna ruta del panel escribe `metadatos`— o, cuando se
 *     adopte el esquema del borrador, `paqueteId`. Es la misma regla que ya usa
 *     la semilla (`esEjercicioImportado`);
 *   · temas: catálogo base (`institucionId` null) con clave del espacio
 *     reservado `cneb:`. El panel genera las claves con `generarClave`
 *     (sólo [a-z0-9-]), así que nunca puede producir una con «:»; la semilla
 *     tampoco (`esClaveImportada`).
 *
 * Las fichas de método (`FichaMetodo`) no las crea el importador: no hay
 * fichas importadas que proteger.
 *
 * Todo lo importado es catálogo base, que sólo escribe SUPERADMIN: el permiso
 * del HITO 4 sobre el catálogo de cada colegio no cambia.
 */

export const CODIGO_IMPORTADO_PUBLICADO = "importado_publicado";

export function esContenidoImportado(fila: { metadatos?: unknown; informeValidacion?: unknown; paqueteId?: unknown }): boolean {
  return esEjercicioImportado(fila);
}

export function esTemaImportado(tema: { clave: string; institucionId: string | null; paqueteId?: unknown }): boolean {
  if (typeof tema.paqueteId === "string" && tema.paqueteId !== "") return true;
  return tema.institucionId === null && esClaveImportada(tema.clave);
}

/**
 * ¿La petición cambia algo más que el estado de una fila PUBLICADA? Cambiar
 * sólo el estado (despublicar, archivar) no edita el contenido en su sitio.
 */
export function editaPublicado(estado: string, datos: Record<string, unknown>, permitidas: readonly string[] = ["estado"]): boolean {
  if (estado !== "PUBLICADO") return false;
  return Object.entries(datos).some(([clave, valor]) => valor !== undefined && !permitidas.includes(clave));
}

/** 409: la edición tiene arreglo, pero no por este camino. */
export function importadoPublicado(que: "ejercicio" | "procedimiento" | "tema", accion: "editar" | "borrar" = "editar"): NextResponse {
  const verbo = accion === "borrar" ? "borrar" : "editar en su sitio";
  return NextResponse.json(
    {
      error: `Este ${que} viene de la importación curricular y está publicado: no se puede ${verbo}. Importa una corrección (quedará en borrador hasta publicarla) o despublícalo antes.`,
      codigo: CODIGO_IMPORTADO_PUBLICADO,
    },
    { status: 409 },
  );
}
