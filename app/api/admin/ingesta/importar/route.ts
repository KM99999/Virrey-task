import { exigirSuperadmin } from "@/lib/admin/api";
import { manejarImportacion } from "@/lib/ingesta/admin-importacion";
import { dependenciasIngesta } from "@/lib/ingesta/admin-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/ingesta/importar (T7): importa el paquete ya previsualizado. Exige la cabecera
 * `x-ingesta-confirmacion` con el sha256 del archivo (confirmación explícita).
 *
 * Sólo SUPERADMIN (la zona /api/admin no la cubre el middleware: la puerta es
 * `exigirSuperadmin()`, aquí). Desactivada salvo que el servidor tenga
 * INGESTA_CURRICULAR_HABILITADA=true. El cuerpo es el archivo JSON del
 * paquete; nada de la petición decide rol, colegio, ámbito ni ids.
 * Ver lib/ingesta/admin-importacion.ts e ingesta/T7_IMPORTACION_ADMIN.md.
 */
export async function POST(req: Request) {
  const permiso = await exigirSuperadmin();
  if (!permiso.ok) return permiso.respuesta;
  return manejarImportacion(req, dependenciasIngesta({ usuarioId: permiso.quien.usuarioId, rol: "SUPERADMIN" }));
}
