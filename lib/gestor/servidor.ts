import bcrypt from "bcryptjs";
import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { contarAlumnosDelColegio, maximoEfectivo, plazasDisponibles } from "@/lib/instituciones/capacidad";

/**
 * Lo que el gestor académico hace contra la base de datos, en un solo sitio:
 * lo usan el alta individual, la matrícula por correo y la importación CSV, y
 * las tres tienen que dejar exactamente el mismo rastro.
 */

type Tx = Prisma.TransactionClient;

interface AulaParaMatricular {
  id: string;
  etapa: "PRIMARIA" | "SECUNDARIA" | "SUPERIOR" | null;
  grado: number;
}

/**
 * Matricula a un alumno en un aula: la matrícula, el grado del perfil si aún
 * no tenía (misma regla que `POST /api/admin/matriculas`) y su auditoría.
 * Devuelve `false` si ya estaba matriculado en esa aula.
 */
export async function matricularEnAula(tx: Tx, estudianteId: string, aula: AulaParaMatricular, gestorId: string): Promise<boolean> {
  const ya = await tx.matricula.findUnique({ where: { aulaId_estudianteId: { aulaId: aula.id, estudianteId } }, select: { id: true } });
  if (ya) return false;
  const creada = await tx.matricula.create({
    data: { aulaId: aula.id, estudianteId, origen: "GESTOR", creadoPorId: gestorId },
  });
  if (aula.etapa) {
    await tx.perfilEstudiante.updateMany({ where: { usuarioId: estudianteId, etapa: null }, data: { etapa: aula.etapa, curso: aula.grado } });
  }
  await tx.logAuditoria.create({
    data: {
      usuarioId: gestorId,
      accion: "MATRICULA_CREADA",
      entidad: "Matricula",
      entidadId: creada.id,
      datosNuevos: { estudianteId, aulaId: aula.id, origen: "GESTOR" },
    },
  });
  return true;
}

/** Crea una cuenta de alumno (con su perfil, del grado del aula) y la deja auditada. */
export async function crearAlumno(
  tx: Tx,
  datos: { nombre: string; email: string; passwordHash: string },
  aula: AulaParaMatricular,
  gestorId: string,
) {
  const alumno = await tx.usuario.create({
    data: {
      nombre: datos.nombre,
      email: datos.email,
      passwordHash: datos.passwordHash,
      rol: "ESTUDIANTE",
      perfilEstudiante: { create: { etapa: aula.etapa ?? null, curso: aula.etapa ? aula.grado : null, metadatos: {} } },
    },
    select: { id: true, nombre: true, email: true },
  });
  await tx.logAuditoria.create({
    data: { usuarioId: gestorId, accion: "USUARIO_CREADO", entidad: "Usuario", entidadId: alumno.id, datosNuevos: { rol: "ESTUDIANTE", email: alumno.email, por: "GESTOR" } },
  });
  return alumno;
}

export const cifrar = (password: string) => bcrypt.hash(password, 10);

/**
 * Lo que ve el gestor: el colegio, sus aulas, sus docentes y los alumnos de
 * sus aulas. NADA de notas, intentos, progreso ni diagnósticos: la consulta no
 * los pide, así que no pueden filtrarse por descuido en la respuesta.
 */
export async function resumenDelColegio(institucionId: string) {
  const [fila, aulas, docentes, matriculas, ocupadas] = await Promise.all([
    prisma.institucion.findUnique({ where: { id: institucionId }, select: { id: true, nombre: true, codigoModular: true, logoUrl: true, maxAlumnos: true } }),
    prisma.aula.findMany({
      where: { institucionId },
      orderBy: [{ activa: "desc" }, { etapa: "asc" }, { grado: "asc" }, { seccion: "asc" }],
      select: {
        id: true,
        nombre: true,
        etapa: true,
        grado: true,
        seccion: true,
        codigoAcceso: true,
        activa: true,
        docenteId: true,
        docente: { select: { nombre: true } },
        _count: { select: { matriculas: true } },
      },
    }),
    prisma.usuario.findMany({
      where: { institucionId, rol: "DOCENTE" },
      orderBy: { nombre: "asc" },
      select: { id: true, nombre: true, email: true, activo: true, _count: { select: { aulasComoDocente: true } } },
    }),
    prisma.matricula.findMany({
      where: { aula: { institucionId } },
      orderBy: { estudiante: { nombre: "asc" } },
      select: {
        aula: { select: { id: true, nombre: true } },
        estudiante: { select: { id: true, nombre: true, email: true, activo: true } },
      },
      take: 10_000,
    }),
    // T11.1: misma regla que el tope (alumnos distintos con matrícula).
    contarAlumnosDelColegio(prisma, institucionId),
  ]);
  const colegio = fila ? { id: fila.id, nombre: fila.nombre, codigoModular: fila.codigoModular, logoUrl: fila.logoUrl } : null;
  const maximo = maximoEfectivo(fila?.maxAlumnos);

  const alumnos = new Map<string, { id: string; nombre: string; email: string; activo: boolean; aulas: { id: string; nombre: string }[] }>();
  for (const m of matriculas) {
    const a = alumnos.get(m.estudiante.id) ?? { ...m.estudiante, aulas: [] };
    a.aulas.push(m.aula);
    alumnos.set(m.estudiante.id, a);
  }

  return {
    colegio,
    /** Plazas del colegio (sólo lectura para el gestor; las fija el SUPERADMIN). */
    capacidad: { alumnos: ocupadas, maximo, disponibles: plazasDisponibles(maximo, ocupadas) },
    aulas: aulas.map((a) => ({
      id: a.id,
      nombre: a.nombre,
      etapa: a.etapa,
      grado: a.grado,
      seccion: a.seccion,
      codigoAcceso: a.codigoAcceso,
      activa: a.activa,
      docenteId: a.docenteId,
      docente: a.docente?.nombre ?? null,
      alumnos: a._count.matriculas,
    })),
    docentes: docentes.map((d) => ({ id: d.id, nombre: d.nombre, email: d.email, activo: d.activo, aulas: d._count.aulasComoDocente })),
    estudiantes: [...alumnos.values()],
  };
}
export type ResumenGestor = Awaited<ReturnType<typeof resumenDelColegio>>;
