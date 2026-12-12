import { exigirSuperadmin } from "@/lib/admin/api";
import { manejarValidacionRevision } from "@/lib/revision/validar";
import { validarDemostracion } from "@/lib/revision/validador-servidor";
import { demostracionActiva, esIdDemostracion } from "@/lib/revision/fuentes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/revision/validar — valida el borrador de un capítulo de
 * DEMOSTRACIÓN con el validador real. Sólo SUPERADMIN (`exigirSuperadmin`, en
 * el servidor). No guarda, no importa, no publica. Ver lib/revision/validar.ts.
 */
export async function POST(req: Request) {
  const permiso = await exigirSuperadmin();
  if (!permiso.ok) return permiso.respuesta;
  return manejarValidacionRevision(req, {
    usuario: { usuarioId: permiso.quien.usuarioId, rol: "SUPERADMIN" },
    demostracionActiva: demostracionActiva(),
    esIdDemostracion,
    validar: validarDemostracion,
  });
}
