import { NextResponse } from "next/server";

import { exigirDocente, fallo } from "@/lib/docente/api";
import { filtroDesdeUrl, obtenerReporteDocente } from "@/lib/docente/exportar";
import { colegioDeDocente } from "@/lib/reportes/colegio";
import { pdfDocente } from "@/lib/reportes/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/docente/exportar/pdf (HITO 4, sección 4): la libreta de
 * calificaciones del docente en sesión, SUS aulas únicamente —mismo filtro
 * por `docenteId` que `GET /api/docente/aulas`—.
 */
export async function GET(req: Request) {
  const permiso = await exigirDocente();
  if (!permiso.ok) return permiso.respuesta;

  try {
    const [aulas, colegio] = await Promise.all([
      obtenerReporteDocente(permiso.quien.usuarioId, filtroDesdeUrl(req.url)),
      colegioDeDocente(permiso.quien.usuarioId, permiso.quien.rol),
    ]);
    const buffer = await pdfDocente(permiso.quien.nombre, aulas, colegio);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="libreta-de-calificaciones.pdf"',
      },
    });
  } catch (e) {
    return fallo(e, "GET /api/docente/exportar/pdf");
  }
}
