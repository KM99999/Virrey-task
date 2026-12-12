import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { fallo, leerCuerpo } from "@/lib/docente/api";
import { exigirGestor } from "@/lib/gestor/api";
import { crearDocenteGestorSchema } from "@/lib/gestor/esquemas";
import { cifrar } from "@/lib/gestor/servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/gestor/docentes — registra un docente del colegio del gestor. */
export async function POST(req: Request) {
  const permiso = await exigirGestor();
  if (!permiso.ok) return permiso.respuesta;
  const cuerpo = await leerCuerpo(req, crearDocenteGestorSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const d = cuerpo.datos;

  try {
    const docente = await prisma.usuario.create({
      data: { nombre: d.nombre, email: d.email, passwordHash: await cifrar(d.password), rol: "DOCENTE", institucionId: permiso.quien.institucionId },
      select: { id: true, nombre: true, email: true, activo: true },
    });
    await prisma.logAuditoria.create({
      data: { usuarioId: permiso.quien.usuarioId, accion: "USUARIO_CREADO", entidad: "Usuario", entidadId: docente.id, datosNuevos: { rol: "DOCENTE", email: docente.email, por: "GESTOR" } },
    });
    return NextResponse.json({ docente }, { status: 201 });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return NextResponse.json({ error: "Ya existe una cuenta con ese correo electrónico." }, { status: 409 });
    }
    return fallo(e, "gestor/docentes:crear");
  }
}
