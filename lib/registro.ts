/**
 * REGISTRO PÚBLICO DE ALUMNOS (10/12/2026): cerrado. Las cuentas las crea la
 * administración (administrador o gestor académico del colegio). Se puede
 * volver a abrir con REGISTRO_PUBLICO="true" —p. ej. en local, donde las
 * baterías de `qa/` dan de alta alumnos por `/api/registro`—.
 *
 * Se lee en cada petición (no en la compilación), así que cambiar la variable
 * en Vercel basta con volver a desplegar o reiniciar, sin tocar código.
 */
export function registroPublicoAbierto(): boolean {
  return process.env.REGISTRO_PUBLICO?.trim().toLowerCase() === "true";
}

export const MENSAJE_REGISTRO_CERRADO =
  "El registro público está cerrado: las cuentas las crea la administración de tu colegio. Si aún no tienes tus datos de acceso, pídeselos a tu colegio.";
