import { exigirSuperadmin } from "@/lib/admin/api";
import { validarPaqueteCurricular } from "@/lib/ingesta/servidor";
import { manejarValidacionPaquete } from "@/lib/revision/validar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/revision/validar-paquete — vista previa y validación de un
 * paquete curricular subido desde el navegador. Sólo SUPERADMIN
 * (`exigirSuperadmin`, aquí, en el servidor).
 *
 * El cuerpo es el archivo JSON. Se valida EN MEMORIA con el validador real
 * (puente T4 → Python T1–T3) y el catálogo CNEB configurado en el servidor
 * (`INGESTA_CATALOGO_CNEB`). Sin catálogo o sin Python, responde el fallo tal
 * cual: nunca usa el catálogo sintético de la demostración en su lugar.
 *
 * No importa, no publica, no escribe en la base de datos ni en disco, y no
 * registra el contenido. Ver lib/revision/validar.ts.
 */
export async function POST(req: Request) {
  const permiso = await exigirSuperadmin();
  if (!permiso.ok) return permiso.respuesta;
  return manejarValidacionPaquete(req, {
    usuario: { usuarioId: permiso.quien.usuarioId, rol: "SUPERADMIN" },
    validar: validarPaqueteCurricular,
  });
}
