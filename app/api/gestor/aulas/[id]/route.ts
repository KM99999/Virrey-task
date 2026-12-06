import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { conflicto, fallo, leerCuerpo, noEncontrado } from "@/lib/docente/api";
import { aulaDelColegio, exigirGestor } from "@/lib/gestor/api";
import { editarAulaGestorSchema } from "@/lib/gestor/esquemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PATCH /api/gestor/aulas/[id] — asignar o quitar el docente del aula, o
 * activarla/desactivarla. Sólo aulas y docentes de SU colegio: un aula de otro
 * colegio responde 404, como si no existiera.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const permiso = await exigirGestor();
  if (!permiso.ok) return permiso.respuesta;
  const { id } = await params;
  const cuerpo = await leerCuerpo(req, editarAulaGestorSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const { docenteId, activa } = cuerpo.datos;

  try {
    const aula = await aulaDelColegio(id, permiso.quien.institucionId);
    if (!aula) return noEncontrado("Esa aula");

    if (docenteId) {
      const docente = await prisma.usuario.findUnique({ where: { id: docenteId }, select: { rol: true, institucionId: true, activo: true } });
      if (!docente || docente.institucionId !== permiso.quien.institucionId) return noEncontrado("Ese docente");
      if (docente.rol !== "DOCENTE") return conflicto("El titular del aula tiene que ser un docente del colegio.");
      if (!docente.activo) return conflicto("Esa cuenta de docente está suspendida.");
    }

    const actualizada = await prisma.aula.update({
      where: { id },
      data: { ...(docenteId !== undefined ? { docenteId } : {}), ...(activa !== undefined ? { activa } : {}) },
      select: { id: true, activa: true, docenteId: true, docente: { select: { nombre: true } } },
    });
    await prisma.logAuditoria.create({
      data: { usuarioId: permiso.quien.usuarioId, accion: "AULA_MODIFICADA", entidad: "Aula", entidadId: id, datosNuevos: { docenteId, activa, por: "GESTOR" } },
    });
    return NextResponse.json({ aula: { ...actualizada, docente: actualizada.docente?.nombre ?? null } });
  } catch (e) {
    return fallo(e, "gestor/aulas:editar");
  }
}
