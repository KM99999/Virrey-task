import type { Rol } from "@prisma/client";

import { prisma } from "@/lib/prisma";

/** Lo que se muestra del colegio en la cabecera y se imprime en los reportes. */
export const SELECCION_INSTITUCION = {
  id: true,
  nombre: true,
  codigoModular: true,
  ubigeo: true,
  departamento: true,
  provincia: true,
  distrito: true,
  direccion: true,
  logoUrl: true,
  logoPdfUrl: true,
} as const;

export interface InstitucionVisible {
  id: string;
  nombre: string;
  codigoModular: string | null;
  ubigeo: string | null;
  departamento: string | null;
  provincia: string | null;
  distrito: string | null;
  direccion: string | null;
  logoUrl: string | null;
  logoPdfUrl: string | null;
}

/**
 * El colegio de un usuario. Director, docente (y un superadmin vinculado) lo
 * tienen en su cuenta; el alumno no —lo tiene por el aula en que está
 * matriculado—, así que para él es el de su matrícula más reciente.
 *
 * Se consulta en la base de datos, no se toma de la sesión: si el
 * administrador cambia el colegio o su logo, se ve en la siguiente página.
 */
export async function institucionDeUsuario(usuarioId: string, rol: Rol): Promise<InstitucionVisible | null> {
  if (rol === "ESTUDIANTE") {
    const matricula = await prisma.matricula.findFirst({
      where: { estudianteId: usuarioId },
      orderBy: { creadoEn: "desc" },
      select: { aula: { select: { institucion: { select: SELECCION_INSTITUCION } } } },
    });
    return matricula?.aula.institucion ?? null;
  }
  const usuario = await prisma.usuario.findUnique({
    where: { id: usuarioId },
    select: { institucion: { select: SELECCION_INSTITUCION } },
  });
  return usuario?.institucion ?? null;
}
