import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { conflicto, fallo, leerCuerpo, noEncontrado } from "@/lib/docente/api";
import { alumnoSoloDelColegio, exigirGestor } from "@/lib/gestor/api";
import { estadoUsuarioGestorSchema } from "@/lib/gestor/esquemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/gestor/usuarios/[id]/estado — suspender o reactivar la cuenta de un
 * docente del colegio, o de un alumno que sólo estudia en este colegio. Nunca
 * la de un director, otro gestor o el administrador.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const permiso = await exigirGestor();
  if (!permiso.ok) return permiso.respuesta;
  const { id } = await params;
  const cuerpo = await leerCuerpo(req, estadoUsuarioGestorSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;

  try {
    const usuario = await prisma.usuario.findUnique({ where: { id }, select: { id: true, rol: true, institucionId: true, activo: true } });
    if (!usuario) return noEncontrado("Esa cuenta");
    const propio =
      usuario.rol === "DOCENTE"
        ? usuario.institucionId === permiso.quien.institucionId
        : usuario.rol === "ESTUDIANTE"
          ? await alumnoSoloDelColegio(id, permiso.quien.institucionId)
          : false;
    if (!propio) {
      return usuario.rol === "ESTUDIANTE"
        ? conflicto("Ese alumno también estudia en otro colegio: sólo el administrador puede suspender su cuenta.")
        : noEncontrado("Esa cuenta");
    }
    await prisma.$transaction([
      prisma.usuario.update({ where: { id }, data: { activo: cuerpo.datos.activo } }),
      prisma.logAuditoria.create({
        data: {
          usuarioId: permiso.quien.usuarioId,
          accion: cuerpo.datos.activo ? "USUARIO_ACTIVADO" : "USUARIO_SUSPENDIDO",
          entidad: "Usuario",
          entidadId: id,
          datosPrevios: { activo: usuario.activo },
          datosNuevos: { activo: cuerpo.datos.activo, por: "GESTOR" },
        },
      }),
    ]);
    return NextResponse.json({ id, activo: cuerpo.datos.activo });
  } catch (e) {
    return fallo(e, "gestor/usuarios:estado");
  }
}
