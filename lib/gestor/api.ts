import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

/**
 * Quién entra en /api/gestor: el GESTOR ACADÉMICO de un colegio (o el
 * SUPERADMIN, si tiene un colegio asignado, para poder probarlo).
 *
 * El rol, el estado de la cuenta y el colegio se leen de la BASE DE DATOS en
 * cada petición, no de la sesión: la sesión es un JWT que dura hasta que se
 * cierra, y si el administrador suspende al gestor o le cambia de colegio, eso
 * tiene que valer en la petición siguiente, no al día siguiente. Este rol
 * administra cuentas ajenas; no puede quedarse con poder viejo en el bolsillo.
 *
 * Lo que este rol NO puede (calificaciones, progreso, libretas en PDF) no se
 * prohíbe aquí: sencillamente ninguna ruta de notas lo admite, porque todas
 * comprueban una lista de roles PERMITIDOS en la que GESTOR no está.
 */
export interface AutorizacionGestor {
  usuarioId: string;
  nombre: string;
  institucionId: string;
}

type Resultado = { ok: true; quien: AutorizacionGestor } | { ok: false; respuesta: NextResponse };

const respuesta = (error: string, status: number) => ({ ok: false as const, respuesta: NextResponse.json({ error }, { status }) });

export async function exigirGestor(): Promise<Resultado> {
  const sesion = await auth();
  if (!sesion?.user?.id) return respuesta("No autenticado.", 401);

  const usuario = await prisma.usuario.findUnique({
    where: { id: sesion.user.id },
    select: { id: true, nombre: true, rol: true, activo: true, institucionId: true },
  });
  if (!usuario || !usuario.activo) return respuesta("Tu cuenta no está activa.", 401);
  if (usuario.rol !== "GESTOR" && usuario.rol !== "SUPERADMIN") {
    return respuesta("Sólo el gestor académico del colegio puede hacer esto.", 403);
  }
  if (!usuario.institucionId) {
    return respuesta("Tu cuenta todavía no está asignada a ningún colegio. Pide al administrador que te vincule a uno.", 409);
  }
  return { ok: true, quien: { usuarioId: usuario.id, nombre: usuario.nombre, institucionId: usuario.institucionId } };
}

/** Un aula del colegio del gestor, o `null` si no existe o es de otro colegio. */
export async function aulaDelColegio(aulaId: string, institucionId: string) {
  const aula = await prisma.aula.findUnique({
    where: { id: aulaId },
    select: { id: true, nombre: true, activa: true, etapa: true, grado: true, institucionId: true },
  });
  return aula && aula.institucionId === institucionId ? aula : null;
}

/**
 * ¿Es este alumno «del colegio» a efectos de administrar su cuenta? Sólo si
 * TODAS sus matrículas son de aulas de este colegio (y tiene alguna). Un
 * alumno que también estudia en otro colegio no lo puede suspender un gestor
 * que sólo responde de uno de los dos.
 */
export async function alumnoSoloDelColegio(estudianteId: string, institucionId: string): Promise<boolean> {
  const matriculas = await prisma.matricula.findMany({
    where: { estudianteId },
    select: { aula: { select: { institucionId: true } } },
  });
  return matriculas.length > 0 && matriculas.every((m) => m.aula.institucionId === institucionId);
}
