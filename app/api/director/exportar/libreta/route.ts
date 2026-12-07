import { NextResponse } from "next/server";

import { fallo, noEncontrado } from "@/lib/docente/api";
import { exigirDirector } from "@/lib/director/api";
import { filtroDesdeUrl, obtenerReporteDeAulas } from "@/lib/docente/exportar";
import { prisma } from "@/lib/prisma";
import { colegioPorId } from "@/lib/reportes/colegio";
import { pdfDocente } from "@/lib/reportes/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/director/exportar/libreta[?aulaId=] — la LIBRETA OFICIAL de
 * calificaciones que emite el director (ronda 6: "el Director se enfoca en
 * indicadores académicos y libretas oficiales"): la de un aula, o con
 * `aulaId` ausente, las de todas las aulas del colegio en un solo PDF.
 * Siempre acotada a `institucionId` (ver `exigirDirector`): un aula de otro
 * colegio responde 404 aunque exista.
 */
export async function GET(req: Request) {
  const permiso = await exigirDirector();
  if (!permiso.ok) return permiso.respuesta;
  const { institucionId } = permiso.quien;
  const { aulaId } = filtroDesdeUrl(req.url);

  try {
    let titulo: string;
    if (aulaId) {
      const aula = await prisma.aula.findFirst({
        where: { id: aulaId, institucionId },
        select: { docente: { select: { nombre: true } } },
      });
      if (!aula) return noEncontrado("Esa aula");
      titulo = aula.docente?.nombre ?? "aula sin docente asignado";
    } else {
      titulo = "todas las aulas";
    }
    const [aulas, colegio] = await Promise.all([
      obtenerReporteDeAulas({ institucionId, ...(aulaId ? { id: aulaId } : {}) }),
      colegioPorId(institucionId),
    ]);
    const buffer = await pdfDocente(titulo, aulas, colegio);
    const archivo = aulaId && aulas[0] ? `libreta-${aulas[0].grado}-${aulas[0].seccion}`.replace(/[^\w-]+/g, "") : "libretas-del-colegio";
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${archivo}.pdf"`,
      },
    });
  } catch (e) {
    return fallo(e, "GET /api/director/exportar/libreta");
  }
}
