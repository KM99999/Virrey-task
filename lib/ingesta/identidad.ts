/**
 * T6 · D2/D4 — Identidad canónica de una unidad curricular importada.
 *
 *   unidad = (capitulo_id, competencia_id)
 *
 *   · `capitulo_id`: `metadata_catalogo.capitulo_id`, VERIFICADO por T3 contra
 *     `capitulos[]` del catálogo (`identificacion.capituloVerificado`). Nunca se
 *     deduce del título, de la posición ni del patrón `CAPnn` de `codigo_paquete`.
 *   · `competencia_id`: el `id` del catálogo de la competencia del paquete, que
 *     T3 resuelve por coincidencia EXACTA del nombre.
 *
 * Un capítulo con varias competencias llega en paquetes separados (instrucción
 * del catálogo, D4): cada uno es otra unidad, con su propio tema y versiones.
 *
 * La clave del tema es `cneb:<capitulo_id>:<competencia_id>`. El prefijo `cneb:`
 * no lo usa la semilla, y una colisión NUNCA se resuelve con `claveUnica()`
 * (que añadiría `-2`): es un error.
 */

import type { ResultadoValidado } from "./tipos.ts";
import type { CodigoImportacion, IdentidadUnidad } from "./importacion-tipos.ts";

export const PREFIJO_CLAVE = "cneb:";
/** Mismo patrón que T3 (`PATRON_CAPITULO_ID` en `ingesta/contrato/esquema.py`). */
export const PATRON_CAPITULO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const PATRON_COMPETENCIA_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export function claveDeUnidad(capituloId: string, competenciaId: string): string {
  return `${PREFIJO_CLAVE}${capituloId}:${competenciaId}`;
}

export type ResolucionIdentidad =
  | { ok: true; identidad: IdentidadUnidad }
  | { ok: false; codigo: CodigoImportacion; mensaje: string; ruta: string };

/**
 * @param capituloDelPaquete `metadata_catalogo.capitulo_id` leído de los bytes.
 * @param informe el informe T3 de ESOS mismos bytes.
 */
export function resolverIdentidad(capituloDelPaquete: string | null | undefined, informe: ResultadoValidado): ResolucionIdentidad {
  const ruta = "$.metadata_catalogo.capitulo_id";
  const capituloId = informe.identificacion.capituloId;
  if (capituloDelPaquete == null || capituloId === null) {
    return { ok: false, codigo: "capitulo_id_ausente", ruta, mensaje: "importar exige `metadata_catalogo.capitulo_id` (D2)" };
  }
  if (capituloId !== capituloDelPaquete || !PATRON_CAPITULO_ID.test(capituloId)) {
    return { ok: false, codigo: "capitulo_id_discrepante", ruta, mensaje: "el capítulo leído no coincide con el validado" };
  }
  if (!informe.identificacion.capituloVerificado) {
    return {
      ok: false,
      codigo: "capitulo_no_verificado",
      ruta,
      mensaje: "el capítulo no está verificado contra `capitulos[]` del catálogo (D2)",
    };
  }
  const competenciaId = informe.identificacion.competenciaId;
  if (competenciaId === null || !PATRON_COMPETENCIA_ID.test(competenciaId)) {
    return {
      ok: false,
      codigo: "competencia_no_identificada",
      ruta: "$.unidad.competencia_minedu",
      mensaje: "la competencia no se resolvió contra el catálogo",
    };
  }
  return { ok: true, identidad: { capituloId, competenciaId, clave: claveDeUnidad(capituloId, competenciaId) } };
}
