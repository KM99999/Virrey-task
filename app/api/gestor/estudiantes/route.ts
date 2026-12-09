import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { conflicto, fallo, leerCuerpo, noEncontrado } from "@/lib/docente/api";
import { aulaDelColegio, exigirGestor } from "@/lib/gestor/api";
import { crearEstudianteGestorSchema } from "@/lib/gestor/esquemas";
import { cifrar, crearAlumno, matricularEnAula } from "@/lib/gestor/servidor";
import { CupoAgotadoError, MENSAJE_PLAZO_AGOTADO, cuerpoCupoAgotado, esPlazoDeTransaccionAgotado, reservarCupo } from "@/lib/instituciones/capacidad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/gestor/estudiantes — crea la cuenta del alumno y lo matricula en un aula del colegio. */
export async function POST(req: Request) {
  const permiso = await exigirGestor();
  if (!permiso.ok) return permiso.respuesta;
  const cuerpo = await leerCuerpo(req, crearEstudianteGestorSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const d = cuerpo.datos;

  try {
    const aula = await aulaDelColegio(d.aulaId, permiso.quien.institucionId);
    if (!aula) return noEncontrado("Esa aula");
    if (!aula.activa) return conflicto("Esa aula está inactiva: no admite matrículas nuevas.");
    const passwordHash = await cifrar(d.password);

    const alumno = await prisma.$transaction(async (tx) => {
      // T11: la plaza se reserva con el colegio bloqueado, antes de escribir.
      await reservarCupo(tx, permiso.quien.institucionId, { nuevasCuentas: 1 });
      const creado = await crearAlumno(tx, { nombre: d.nombre, email: d.email, passwordHash }, aula, permiso.quien.usuarioId);
      await matricularEnAula(tx, creado.id, aula, permiso.quien.usuarioId);
      return creado;
    });
    return NextResponse.json({ alumno, aula: aula.nombre }, { status: 201 });
  } catch (e) {
    if (e instanceof CupoAgotadoError) return NextResponse.json(cuerpoCupoAgotado(e), { status: 409 });
    if (esPlazoDeTransaccionAgotado(e)) {
      return NextResponse.json({ error: MENSAJE_PLAZO_AGOTADO, codigo: "tiempo_agotado" }, { status: 503 });
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return NextResponse.json(
        { error: "Ya existe una cuenta con ese correo. Si es un alumno, usa «Matricular alumno existente»." },
        { status: 409 },
      );
    }
    return fallo(e, "gestor/estudiantes:crear");
  }
}
