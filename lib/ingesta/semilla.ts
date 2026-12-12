/**
 * T7 — Protección del contenido importado frente a la semilla (`prisma/seed.ts`).
 *
 * La semilla vuelve a correr en cada despliegue (`vercel-build`). Su banco de
 * ejercicios busca un ejercicio MAESTRO por (motor, nivel, enunciado) y, si lo
 * encuentra, lo ACTUALIZA: lo publica, le cambia la respuesta, el tema, el
 * alcance y los metadatos. Si ese ejercicio lo creó la importación curricular
 * (un borrador versionado de un paquete), la semilla lo estaría publicando,
 * reescribiendo y sacando de su versión. Con esta comprobación la semilla lo
 * deja tal cual.
 *
 * Señal: el importador marca todo lo que crea con `metadatos.ingesta` (y
 * `informeValidacion.ingesta`); la semilla nunca escribe esa clave. Cuando el
 * borrador de esquema esté adoptado, `paqueteId !== null` será la señal
 * principal (ver T7_IMPORTACION_ADMIN.md §6); ésta sigue valiendo.
 *
 * Módulo puro: sin Prisma ni `server-only`, para que la semilla (Node con
 * strip-types) y las pruebas puedan importarlo.
 */

export const PREFIJO_CLAVE_IMPORTADA = "cneb:";

function tieneMarca(valor: unknown): boolean {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor) && "ingesta" in valor;
}

/** ¿Lo creó la importación curricular? Entonces la semilla no lo toca. */
export function esEjercicioImportado(fila: { metadatos?: unknown; informeValidacion?: unknown; paqueteId?: unknown }): boolean {
  if (typeof fila.paqueteId === "string" && fila.paqueteId !== "") return true;
  return tieneMarca(fila.metadatos) || tieneMarca(fila.informeValidacion);
}

/** Las claves de la semilla nunca deben entrar en el espacio de las importadas. */
export function esClaveImportada(clave: string): boolean {
  return clave.startsWith(PREFIJO_CLAVE_IMPORTADA);
}
