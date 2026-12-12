import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { conflicto, fallo, leerCuerpo, noEncontrado } from "@/lib/docente/api";
import { aulaDelColegio, exigirGestor } from "@/lib/gestor/api";
import { matricularGestorSchema } from "@/lib/gestor/esquemas";
import { matricularEnAula } from "@/lib/gestor/servidor";
import { CupoAgotadoError, MENSAJE_PLAZO_AGOTADO, cuerpoCupoAgotado, esPlazoDeTransaccionAgotado, reservarCupo } from "@/lib/instituciones/capacidad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/gestor/matriculas — matricula en un aula del colegio a un alumno
 * que YA tiene cuenta, por su correo. El gestor no ve la lista de alumnos de
 * toda la plataforma: tiene que saber el correo, igual que el alumno tendría
 * que saber el código del aula.
 */
export async function POST(req: Request) {
  const permiso = await exigirGestor();
  if (!permiso.ok) return permiso.respuesta;
  const cuerpo = await leerCuerpo(req, matricularGestorSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const d = cuerpo.datos;

  try {
    const aula = await aulaDelColegio(d.aulaId, permiso.quien.institucionId);
    if (!aula) return noEncontrado("Esa aula");
    if (!aula.activa) return conflicto("Esa aula está inactiva: no admite matrículas nuevas.");
    const alumno = await prisma.usuario.findUnique({ where: { email: d.email }, select: { id: true, nombre: true, rol: true } });
    if (!alumno) return noEncontrado("Una cuenta con ese correo");
    if (alumno.rol !== "ESTUDIANTE") return conflicto("Ese correo no es de una cuenta de alumno.");

    // T11: si el alumno aún no es del colegio, pide plaza (colegio bloqueado).
    const nueva = await prisma.$transaction(async (tx) => {
      await reservarCupo(tx, permiso.quien.institucionId, { existentes: [alumno.id] });
      return matricularEnAula(tx, alumno.id, aula, permiso.quien.usuarioId);
    });
    if (!nueva) return conflicto(`${alumno.nombre} ya está matriculado en ${aula.nombre}.`);
    return NextResponse.json({ alumno: alumno.nombre, aula: aula.nombre }, { status: 201 });
  } catch (e) {
    if (e instanceof CupoAgotadoError) return NextResponse.json(cuerpoCupoAgotado(e), { status: 409 });
    if (esPlazoDeTransaccionAgotado(e)) {
      return NextResponse.json({ error: MENSAJE_PLAZO_AGOTADO, codigo: "tiempo_agotado" }, { status: 503 });
    }
    return fallo(e, "gestor/matriculas:crear");
  }
}
