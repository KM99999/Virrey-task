import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * Registro público CERRADO (T10 — «Login cerrado, cero autocreación»).
 *
 * El cliente exige que sólo entren cuentas asignadas: nadie puede crearse una
 * cuenta por su cuenta. Este endpoint se conserva únicamente para responder de
 * forma explícita a clientes antiguos (formularios en caché, enlaces viejos):
 * no lee el cuerpo, no toca la base de datos y no tiene ningún modo, cabecera,
 * parámetro ni variable de entorno que lo reabra.
 *
 * Las cuentas se crean sólo por las vías autorizadas:
 *   - SUPERADMIN: POST /api/admin/usuarios
 *   - GESTOR de la institución: /api/gestor/docentes, /api/gestor/estudiantes,
 *     /api/gestor/importar
 *   - Semilla de desarrollo: `npm run db:seed`
 */
const CERRADO = {
  error: "registro_cerrado",
  mensaje:
    "El registro público está cerrado. Las cuentas las crea tu colegio: pide acceso a tu docente o coordinador.",
} as const;

function cerrado() {
  // 410 Gone: el recurso existió y se retiró a propósito; no es un fallo.
  return NextResponse.json(CERRADO, {
    status: 410,
    headers: { "Cache-Control": "no-store" },
  });
}

export const GET = cerrado;
export const POST = cerrado;
export const PUT = cerrado;
export const PATCH = cerrado;
export const DELETE = cerrado;
