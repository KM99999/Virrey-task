// S1 — Sustituto de `@/auth` para `qa/s1-autorizacion.mjs`: `auth()` devuelve
// la sesión que la prueba haya fijado (o ninguna). Nunca se usa fuera de QA.
export async function auth() {
  return globalThis.__s1Sesion ?? null;
}
