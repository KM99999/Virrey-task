// S1 — Sustituto de `@/auth` para `qa/s1-autorizacion.mjs`: `auth()` devuelve
// la sesión que la prueba haya fijado (o ninguna). Nunca se usa fuera de QA.
//
// T11.1: si la prueba ejecuta peticiones SIMULTÁNEAS de usuarios distintos,
// fija la sesión de cada una con `globalThis.__s1Contexto.run(sesion, fn)`
// (un AsyncLocalStorage): así cada petición ve la suya aunque se intercalen.
// Sin contexto, se usa `globalThis.__s1Sesion`, como siempre.
export async function auth() {
  const delContexto = globalThis.__s1Contexto?.getStore();
  if (delContexto !== undefined) return delContexto;
  return globalThis.__s1Sesion ?? null;
}
