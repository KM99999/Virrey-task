import type { Prisma } from "@prisma/client";

/**
 * CAPACIDAD DEL COLEGIO (T11 — IC §D «Control de Licencias»: «validando no
 * exceder max_alumnos»).
 *
 * Reglas aprobadas:
 *   · `max_alumnos` NULL → sin límite; 0 → ninguna plaza; n > 0 → como máximo
 *     n alumnos DISTINTOS. Un valor negativo no puede existir (CHECK en la
 *     base); si apareciera, se trata como 0 (lo seguro).
 *   · Cuenta: cuentas ESTUDIANTE distintas con al menos una `Matricula` en un
 *     aula del colegio. Varias aulas del mismo colegio = 1 plaza; un alumno en
 *     dos colegios ocupa 1 plaza en cada uno. Una cuenta suspendida sigue
 *     ocupando plaza mientras conserve la matrícula; borrar la matrícula la
 *     libera. El estado del aula (activa/inactiva) no cambia nada: la
 *     matrícula sigue existiendo. No cuentan docentes, directores, gestores
 *     ni administradores.
 *
 * Cómo se garantiza: TODA vía que crea una matrícula llama a `reservarCupo`
 * DENTRO de la misma transacción que la escribe. `reservarCupo` bloquea la
 * fila del colegio (`SELECT … FOR UPDATE`), cuenta, decide, y el bloqueo dura
 * hasta el commit o el rollback: dos peticiones simultáneas del mismo colegio
 * se ponen en fila y la segunda cuenta ya con lo que escribió la primera.
 * Colegios distintos no se bloquean entre sí.
 */

type Tx = Prisma.TransactionClient;

export interface EvaluacionCupo {
  cabe: boolean;
  /** `null` = sin límite. */
  maximo: number | null;
  ocupadas: number;
  /** Plazas NUEVAS que pide la operación (alumnos que aún no son del colegio). */
  solicitadas: number;
  /** `null` = sin límite. Nunca negativo. */
  disponibles: number | null;
}

/** Lo que significa el valor guardado, con los inválidos llevados a lo seguro. */
export function maximoEfectivo(valor: number | null | undefined): number | null {
  if (valor === null || valor === undefined) return null;
  if (!Number.isFinite(valor) || valor < 0) return 0;
  return Math.floor(valor);
}

export function plazasDisponibles(maximo: number | null, ocupadas: number): number | null {
  return maximo === null ? null : Math.max(0, maximo - ocupadas);
}

/** Decisión pura: ¿caben `solicitadas` plazas nuevas? Pedir 0 siempre cabe. */
export function evaluarCupo(maximoGuardado: number | null | undefined, ocupadas: number, solicitadas: number): EvaluacionCupo {
  const maximo = maximoEfectivo(maximoGuardado);
  const disponibles = plazasDisponibles(maximo, ocupadas);
  const cabe = solicitadas <= 0 || disponibles === null || solicitadas <= disponibles;
  return { cabe, maximo, ocupadas, solicitadas: Math.max(0, solicitadas), disponibles };
}

export class CupoAgotadoError extends Error {
  constructor(
    readonly institucion: string,
    readonly evaluacion: EvaluacionCupo,
  ) {
    super("capacidad_excedida");
    this.name = "CupoAgotadoError";
  }
}

export class ColegioInexistenteError extends Error {
  constructor() {
    super("institucion_inexistente");
    this.name = "ColegioInexistenteError";
  }
}

/**
 * ¿Es este fallo el plazo agotado de una transacción interactiva de Prisma
 * (P2028)? Se comprueba por el código, sin importar Prisma en tiempo de
 * ejecución, para que este módulo siga siendo puro.
 */
export const MENSAJE_PLAZO_AGOTADO =
  "El colegio está procesando otra matrícula o importación y la operación tardó demasiado. No se guardó nada: vuelve a intentarlo en unos segundos.";

export function esPlazoDeTransaccionAgotado(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2028";
}

/**
 * Cuerpo JSON (409) para quien administra el colegio: dice cuántas plazas hay,
 * cuántas están ocupadas y cuántas pedía la operación. `error` lleva el texto
 * legible (es lo que enseñan las pantallas, vía `pedir`); `codigo`, la marca
 * estable para programas y pruebas.
 */
export function cuerpoCupoAgotado(e: CupoAgotadoError) {
  const { maximo, ocupadas, solicitadas, disponibles } = e.evaluacion;
  const mensaje =
    maximo === 0
      ? `${e.institucion} no tiene plazas de alumno contratadas (límite 0). No se matriculó a nadie.`
      : `${e.institucion} no tiene plazas suficientes: ${ocupadas} de ${maximo} ocupadas, quedan ${disponibles ?? 0} y la operación necesita ${solicitadas}. No se matriculó a nadie.`;
  return {
    error: mensaje,
    codigo: "capacidad_excedida",
    capacidad: { maximo, ocupadas, disponibles, solicitadas },
  } as const;
}

/** Versión para el ALUMNO que se une con un código: sin cifras del colegio. */
export function cuerpoCupoAgotadoAlumno() {
  return {
    error: "Esta aula no admite más alumnos por ahora: el colegio no tiene plazas libres. Avisa a tu profesor.",
    codigo: "capacidad_excedida",
  } as const;
}

/** Alumnos distintos que ocupan plaza en el colegio (ver reglas arriba). */
export async function contarAlumnosDelColegio(tx: Pick<Tx, "$queryRaw">, institucionId: string): Promise<number> {
  const filas = await tx.$queryRaw<{ n: number }[]>`
    SELECT COUNT(DISTINCT m."estudianteId")::int AS n
    FROM "matriculas" m
    JOIN "aulas" a ON a."id" = m."aulaId"
    JOIN "usuarios" u ON u."id" = m."estudianteId"
    WHERE a."institucionId" = ${institucionId} AND u."rol" = 'ESTUDIANTE'`;
  return filas[0]?.n ?? 0;
}

/**
 * Bloquea la fila del colegio hasta el final de la transacción y devuelve su
 * nombre y su tope. Lanza si el colegio no existe.
 */
export async function bloquearColegio(tx: Tx, institucionId: string): Promise<{ nombre: string; maxAlumnos: number | null }> {
  const filas = await tx.$queryRaw<{ nombre: string; max_alumnos: number | null }[]>`
    SELECT "nombre", "max_alumnos" FROM "instituciones" WHERE "id" = ${institucionId} FOR UPDATE`;
  if (filas.length === 0) throw new ColegioInexistenteError();
  return { nombre: filas[0].nombre, maxAlumnos: filas[0].max_alumnos };
}

/**
 * Reserva plazas para una operación que va a matricular, DENTRO de su
 * transacción y ANTES de escribir:
 *   · `nuevasCuentas`: alumnos que se crean ahora (aún no tienen matrícula);
 *   · `existentes`: ids de cuentas de alumno que se van a matricular; las que
 *     ya son del colegio (o se repiten) no piden plaza.
 * Lanza `CupoAgotadoError` si no caben, y entonces la transacción entera se
 * deshace: no queda nada escrito.
 */
export async function reservarCupo(
  tx: Tx,
  institucionId: string,
  { nuevasCuentas = 0, existentes = [] }: { nuevasCuentas?: number; existentes?: string[] },
): Promise<EvaluacionCupo> {
  const colegio = await bloquearColegio(tx, institucionId);
  const ocupadas = await contarAlumnosDelColegio(tx, institucionId);

  const candidatos = [...new Set(existentes)];
  let yaDelColegio = 0;
  if (candidatos.length > 0) {
    const ya = await tx.matricula.findMany({
      where: { estudianteId: { in: candidatos }, aula: { institucionId } },
      select: { estudianteId: true },
      distinct: ["estudianteId"],
    });
    yaDelColegio = ya.length;
  }

  const evaluacion = evaluarCupo(colegio.maxAlumnos, ocupadas, nuevasCuentas + candidatos.length - yaDelColegio);
  if (!evaluacion.cabe) throw new CupoAgotadoError(colegio.nombre, evaluacion);
  return evaluacion;
}

/**
 * Uso de cada colegio para la vista del administrador (sólo lectura, sin
 * bloqueo): alumnos distintos por colegio, en una sola consulta.
 */
export async function alumnosPorColegio(db: Pick<Tx, "$queryRaw">): Promise<Map<string, number>> {
  const filas = await db.$queryRaw<{ institucionId: string; n: number }[]>`
    SELECT a."institucionId" AS "institucionId", COUNT(DISTINCT m."estudianteId")::int AS n
    FROM "matriculas" m
    JOIN "aulas" a ON a."id" = m."aulaId"
    JOIN "usuarios" u ON u."id" = m."estudianteId"
    WHERE u."rol" = 'ESTUDIANTE'
    GROUP BY a."institucionId"`;
  return new Map(filas.map((f) => [f.institucionId, f.n]));
}
