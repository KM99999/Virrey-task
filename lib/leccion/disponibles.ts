import type { Prisma, Tema } from "@prisma/client";

import { prisma } from "../prisma.ts";
import { cubreAlAlumno, type CursoDelAlumno } from "../curriculo/etapas.ts";
import { TEMAS_LECCION, type TemaLeccion } from "./temas.ts";

/**
 * QUÉ TEMAS PUEDE VER ESTE ALUMNO EN LA LECCIÓN.
 *
 * POR QUÉ EXISTE
 * La vista de lección pintaba sus tarjetas a partir de `TEMAS_LECCION`, la
 * lista de los cinco motores escrita en el código, sin mirar quién estaba
 * delante. Con la taxonomía curricular en marcha eso quedó incoherente: un
 * alumno de 6.º de primaria hacía un diagnóstico de primaria —sin derivadas— y
 * al entrar en la lección se encontraba con Ecuaciones lineales, Factorización
 * y Derivadas, que el currículo marca para Secundaria y Superior.
 *
 * La lista ya no se escribe en el código: se pregunta al CURRÍCULO. Un motor se
 * ofrece si existe al menos un tema PUBLICADO que lo use y cuyo alcance cubra a
 * este alumno. Así, lo que el docente clasifica es exactamente lo que el alumno
 * recibe, y lo que se publica para Superior no baja a primaria.
 *
 * RONDA 7 (10/12/2026, «sólo los temas realmente activos en la base»):
 *  - Cada tarjeta de motor lleva el TÍTULO Y LA DESCRIPCIÓN DEL TEMA de la base
 *    (p. ej. «Aritmética básica»), no los del código: lo que ve el alumno es lo
 *    que el administrador ve —y puede borrar— en su lista de temas.
 *  - Los temas SIN MOTOR (p. ej. «Conjuntos») también salen, con sus subtemas:
 *    no tienen lección con corrección automática, así que su tarjeta lleva a
 *    las explicaciones que el profesor publique para ese tema en la pizarra.
 *  - Sólo cuentan los temas del catálogo base o del colegio del alumno (el de
 *    alguna de sus aulas): el temario de otro colegio no existe para él.
 */

/** Un tema sin motor, tal como se le ofrece al alumno. */
export interface TemaSinMotor {
  id: string;
  titulo: string;
  descripcion: string | null;
  /** Los subtemas publicados que le corresponden, en orden. */
  subtemas: string[];
}

export interface TemasDisponibles {
  /** Los temas con motor que se le pueden ofrecer, en el orden del temario. */
  temas: TemaLeccion[];
  /** Los temas sin motor (raíz) que le corresponden, en orden. */
  sinMotor: TemaSinMotor[];
  /** ¿Se pudo consultar el currículo? Si no, no se ofrece ningún tema. */
  consultado: boolean;
}

/** Temas del catálogo base o del colegio del alumno (de alguna de sus aulas). */
function delAlumno(estudianteId: string | undefined): Prisma.NodoConocimientoWhereInput {
  if (!estudianteId) return {};
  return {
    OR: [
      { institucionId: null },
      { institucion: { aulas: { some: { matriculas: { some: { estudianteId } } } } } },
    ],
  };
}

/**
 * Los temas que el currículo publica para este alumno.
 *
 * Devuelve `consultado: false` cuando la base no responde, y en ese caso SIN
 * temas (10/12/2026): antes se ofrecían los cinco de `TEMAS_LECCION` como
 * respaldo, pero el alumno sólo debe ver temas realmente activos en la base,
 * nunca una lista escrita en el código. La pantalla avisa del fallo.
 */
export async function temasDisponiblesPara(alumno: CursoDelAlumno, estudianteId?: string): Promise<TemasDisponibles> {
  try {
    const publicados = await prisma.nodoConocimiento.findMany({
      where: { estado: "PUBLICADO", ...delAlumno(estudianteId) },
      orderBy: [{ orden: "asc" }, { titulo: "asc" }],
      select: { id: true, titulo: true, descripcion: true, motor: true, etapa: true, cursoMin: true, padreId: true },
    });
    const suyos = publicados.filter((n) => cubreAlAlumno({ etapa: n.etapa, cursoMin: n.cursoMin }, alumno));

    // Con motor: una tarjeta por motor, con el nombre del primer tema RAÍZ que
    // lo usa (si sólo lo usa un subtema, el del subtema).
    const nombrePorMotor = new Map<Tema, { titulo: string; descripcion: string | null }>();
    for (const n of [...suyos.filter((x) => !x.padreId), ...suyos.filter((x) => x.padreId)]) {
      if (n.motor && !nombrePorMotor.has(n.motor)) nombrePorMotor.set(n.motor, { titulo: n.titulo, descripcion: n.descripcion });
    }
    const temas = TEMAS_LECCION.filter((t) => nombrePorMotor.has(t.tema)).map((t) => {
      const delTema = nombrePorMotor.get(t.tema)!;
      return { ...t, titulo: delTema.titulo, descripcion: delTema.descripcion?.trim() || t.descripcion };
    });

    // Sin motor: los temas raíz, con sus subtemas publicados que le tocan.
    const sinMotor = suyos
      .filter((n) => !n.padreId && !n.motor)
      .map((n) => ({
        id: n.id,
        titulo: n.titulo,
        descripcion: n.descripcion,
        subtemas: suyos.filter((h) => h.padreId === n.id).map((h) => h.titulo),
      }));

    return { temas, sinMotor, consultado: true };
  } catch (e) {
    console.error("[leccion] no se pudo leer el currículo para filtrar los temas:", e);
    return { temas: [], sinMotor: [], consultado: false };
  }
}

/**
 * ¿Puede este alumno abrir una lección de este motor?
 *
 * Lo usa `/api/sesion` antes de registrar nada. La interfaz ya no le ofrece las
 * tarjetas que no le tocan, pero una comprobación que sólo vive en la interfaz
 * no es una comprobación: basta con repetir la petición a mano para saltarla.
 */
export async function puedeAbrirTema(alumno: CursoDelAlumno, motor: Tema, estudianteId?: string): Promise<boolean> {
  const { temas } = await temasDisponiblesPara(alumno, estudianteId);
  return temas.some((t) => t.tema === motor);
}

/** Los ids de un tema y de todos sus descendientes (para filtrar lo que cuelga de él). */
export async function idsDelSubarbol(raizId: string): Promise<string[]> {
  const todos = await prisma.nodoConocimiento.findMany({ select: { id: true, padreId: true } });
  const ids = [raizId];
  for (let i = 0; i < ids.length; i++) for (const n of todos) if (n.padreId === ids[i] && !ids.includes(n.id)) ids.push(n.id);
  return ids;
}
