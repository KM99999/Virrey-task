import type { Rol } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { institucionDeUsuario, SELECCION_INSTITUCION, type InstitucionVisible } from "@/lib/instituciones/datos";
import { logoParaPdf } from "@/lib/instituciones/logo";
import type { ColegioDelReporte } from "@/lib/reportes/pdf";

async function paraElMembrete(inst: InstitucionVisible | null): Promise<ColegioDelReporte | null> {
  if (!inst) return null;
  return {
    nombre: inst.nombre,
    codigoModular: inst.codigoModular,
    direccion: inst.direccion,
    distrito: inst.distrito,
    provincia: inst.provincia,
    departamento: inst.departamento,
    logo: await logoParaPdf(inst),
  };
}

/** El colegio del membrete de un reporte de director: el suyo. */
export async function colegioPorId(institucionId: string): Promise<ColegioDelReporte | null> {
  const inst = await prisma.institucion.findUnique({ where: { id: institucionId }, select: SELECCION_INSTITUCION });
  return paraElMembrete(inst);
}

/**
 * El colegio del membrete de la libreta de un docente: el de su cuenta o, si
 * no tiene (un superadmin que entra al panel docente), el de sus aulas.
 */
export async function colegioDeDocente(usuarioId: string, rol: Rol): Promise<ColegioDelReporte | null> {
  const propia = await institucionDeUsuario(usuarioId, rol);
  if (propia) return paraElMembrete(propia);
  const aula = await prisma.aula.findFirst({
    where: { docenteId: usuarioId },
    orderBy: { creadoEn: "asc" },
    select: { institucion: { select: SELECCION_INSTITUCION } },
  });
  return paraElMembrete(aula?.institucion ?? null);
}
