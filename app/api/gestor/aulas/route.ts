import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { fallo, leerCuerpo } from "@/lib/docente/api";
import { generarCodigoAcceso } from "@/lib/docente/codigo-acceso";
import { exigirGestor } from "@/lib/gestor/api";
import { aulaGestorSchema } from "@/lib/gestor/esquemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/gestor/aulas — un aula nueva en el colegio del gestor (el colegio
 * sale de su cuenta, nunca del cuerpo). Nace sin docente, como en /admin/aulas.
 */
export async function POST(req: Request) {
  const permiso = await exigirGestor();
  if (!permiso.ok) return permiso.respuesta;
  const cuerpo = await leerCuerpo(req, aulaGestorSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const d = cuerpo.datos;

  try {
    let aula = null;
    for (let intento = 0; intento < 5 && !aula; intento++) {
      try {
        aula = await prisma.aula.create({
          data: {
            nombre: d.nombre,
            etapa: d.etapa,
            grado: d.grado,
            seccion: d.seccion,
            codigoAcceso: generarCodigoAcceso(),
            institucionId: permiso.quien.institucionId,
          },
          select: { id: true, nombre: true, codigoAcceso: true },
        });
      } catch (e: unknown) {
        const colision = typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";
        if (!colision || intento === 4) throw e;
      }
    }
    await prisma.logAuditoria.create({
      data: { usuarioId: permiso.quien.usuarioId, accion: "AULA_CREADA", entidad: "Aula", entidadId: aula!.id, datosNuevos: { ...d, por: "GESTOR" } },
    });
    return NextResponse.json({ aula }, { status: 201 });
  } catch (e) {
    return fallo(e, "gestor/aulas:crear");
  }
}
