import type { EstadoContenido, Prisma, TipoContenidoUsado } from "@prisma/client";

import { prisma } from "@/lib/prisma";

/**
 * BORRAR O ARCHIVAR (observación del cliente, ronda 6):
 *
 *   «Si un Tema, Procedimiento o Método no tiene actividad de alumnos todavía,
 *    permitir eliminarlo por completo. Si ya tiene alumnos o tareas vinculadas,
 *    permitir Archivarlo / Desactivarlo (para que no aparezca en el curso, pero
 *    sin perder el historial de notas).»
 *
 * Este módulo decide UNA cosa —¿tiene actividad?— con los mismos datos en las
 * tres pantallas y en las tres rutas DELETE, y aplica el archivado/restauración
 * de forma reversible: se guarda el estado anterior (`estadoAntesDeArchivar`) y
 * el momento (`archivadoEn`), y restaurar devuelve exactamente lo que había.
 */

export interface UsoContenido {
  /** Alumnos distintos que ya lo usaron (practicaron, abrieron, comprobaron). */
  alumnos: number;
  /** Tareas que lo incluyen (el tema, uno de sus ejercicios, o la ficha). */
  tareas: number;
}

export const SIN_USO: UsoContenido = { alumnos: 0, tareas: 0 };

export function tieneActividad(u: UsoContenido | undefined): boolean {
  return Boolean(u && (u.alumnos > 0 || u.tareas > 0));
}

/** Texto para el 409 de un DELETE con actividad: dice qué hay y qué hacer. */
export function motivoParaArchivar(titulo: string, u: UsoContenido): string {
  const partes = [
    u.alumnos > 0 ? `${u.alumnos} alumno(s) con actividad` : null,
    u.tareas > 0 ? `${u.tareas} tarea(s) vinculada(s)` : null,
  ].filter(Boolean);
  return `"${titulo}" ya tiene ${partes.join(" y ")}. No se puede eliminar sin perder ese historial: archívalo —deja de aparecer en el curso y las notas se conservan—.`;
}

function contar(pares: Iterable<[string, string]>): Map<string, number> {
  const conjuntos = new Map<string, Set<string>>();
  for (const [clave, valor] of pares) {
    if (!conjuntos.has(clave)) conjuntos.set(clave, new Set());
    conjuntos.get(clave)!.add(valor);
  }
  return new Map([...conjuntos].map(([k, s]) => [k, s.size]));
}

function combinar(ids: readonly string[], alumnos: Map<string, number>, tareas: Map<string, number>): Map<string, UsoContenido> {
  return new Map(ids.map((id) => [id, { alumnos: alumnos.get(id) ?? 0, tareas: tareas.get(id) ?? 0 }]));
}

/**
 * Uso de cada tema (sólo el propio tema; los subtemas cuentan por su cuenta y,
 * de todos modos, un tema con subtemas no se puede eliminar).
 */
export async function usoDeTemas(ids: readonly string[]): Promise<Map<string, UsoContenido>> {
  if (ids.length === 0) return new Map();
  const nodoId = { in: [...ids] };
  const [progreso, errores, tutorias, tareasDirectas, ejercicios] = await Promise.all([
    prisma.registroProgreso.findMany({ where: { nodoId }, distinct: ["nodoId", "perfilId"], select: { nodoId: true, perfil: { select: { usuarioId: true } } } }),
    prisma.registroError.findMany({ where: { nodoId }, distinct: ["nodoId", "perfilId"], select: { nodoId: true, perfil: { select: { usuarioId: true } } } }),
    prisma.sesionTutoria.findMany({ where: { nodoId }, distinct: ["nodoId", "estudianteId"], select: { nodoId: true, estudianteId: true } }),
    prisma.tarea.findMany({ where: { nodoId }, select: { id: true, nodoId: true } }),
    prisma.ejercicio.findMany({ where: { nodoId }, select: { id: true, nodoId: true } }),
  ]);
  const temaDeEjercicio = new Map(ejercicios.map((e) => [e.id, e.nodoId!]));
  const idsEjercicios = [...temaDeEjercicio.keys()];
  const [congelados, antiguas] = idsEjercicios.length
    ? await Promise.all([
        prisma.tareaEjercicio.findMany({ where: { ejercicioId: { in: idsEjercicios } }, select: { tareaId: true, ejercicioId: true } }),
        // Tareas anteriores a la congelación: sólo guardaban los ids.
        prisma.tarea.findMany({ where: { ejercicioIds: { hasSome: idsEjercicios } }, select: { id: true, ejercicioIds: true } }),
      ])
    : [[], []];

  const alumnos = contar([
    ...progreso.map((r) => [r.nodoId!, r.perfil.usuarioId] as [string, string]),
    ...errores.map((r) => [r.nodoId!, r.perfil.usuarioId] as [string, string]),
    ...tutorias.map((r) => [r.nodoId!, r.estudianteId] as [string, string]),
  ]);
  const tareas = contar([
    ...tareasDirectas.map((t) => [t.nodoId!, t.id] as [string, string]),
    ...congelados.map((c) => [temaDeEjercicio.get(c.ejercicioId!)!, c.tareaId] as [string, string]),
    ...antiguas.flatMap((t) => t.ejercicioIds.filter((e) => temaDeEjercicio.has(e)).map((e) => [temaDeEjercicio.get(e)!, t.id] as [string, string])),
  ]);
  return combinar(ids, alumnos, tareas);
}

/** Uso de cada procedimiento: alumnos que lo abrieron/respondieron o a los que el tutor se lo abrió de repaso. */
export async function usoDeProcedimientos(ids: readonly string[]): Promise<Map<string, UsoContenido>> {
  if (ids.length === 0) return new Map();
  const [vistos, repasos] = await Promise.all([
    prisma.actividadContenido.findMany({ where: { tipo: "PROCEDIMIENTO", contenidoId: { in: [...ids] } }, select: { contenidoId: true, estudianteId: true } }),
    prisma.$queryRaw<{ id: string; estudianteId: string }[]>`
      SELECT DISTINCT e."detalle"->>'procedimientoId' AS "id", s."estudianteId"
      FROM "eventos_tutoria" e JOIN "sesiones_tutoria" s ON s."id" = e."sesionId"
      WHERE e."detalle"->>'procedimientoId' = ANY(${[...ids]})`,
  ]);
  const alumnos = contar([...vistos.map((v) => [v.contenidoId, v.estudianteId] as [string, string]), ...repasos.map((r) => [r.id, r.estudianteId] as [string, string])]);
  return combinar(ids, alumnos, new Map());
}

/** Uso de cada ficha de método: alumnos que la usaron para comprobar y tareas que la asignan. */
export async function usoDeFichas(ids: readonly string[]): Promise<Map<string, UsoContenido>> {
  if (ids.length === 0) return new Map();
  const [vistos, tareasConFicha] = await Promise.all([
    prisma.actividadContenido.findMany({ where: { tipo: "FICHA", contenidoId: { in: [...ids] } }, select: { contenidoId: true, estudianteId: true } }),
    prisma.tarea.findMany({ where: { fichaId: { in: [...ids] } }, select: { id: true, fichaId: true } }),
  ]);
  const alumnos = contar(vistos.map((v) => [v.contenidoId, v.estudianteId] as [string, string]));
  const tareas = contar(tareasConFicha.map((t) => [t.fichaId!, t.id] as [string, string]));
  return combinar(ids, alumnos, tareas);
}

/**
 * Deja constancia de que un ALUMNO usó un procedimiento o una ficha. Una sola
 * sentencia: sólo inserta si la cuenta es de verdad de un estudiante (un
 * superadmin que prueba la vista de alumno no "usa" el contenido) y, si ya
 * existía, suma una vez más. Nunca rompe la petición del alumno.
 */
export async function registrarUso(tipo: TipoContenidoUsado, contenidoId: string, usuarioId: string): Promise<void> {
  try {
    await prisma.$executeRaw`
      INSERT INTO "actividad_contenido" ("id", "tipo", "contenidoId", "estudianteId")
      SELECT gen_random_uuid()::text, ${tipo}::"TipoContenidoUsado", ${contenidoId}, u."id"
      FROM "usuarios" u WHERE u."id" = ${usuarioId} AND u."rol" = 'ESTUDIANTE'
      ON CONFLICT ("tipo", "contenidoId", "estudianteId")
      DO UPDATE SET "veces" = "actividad_contenido"."veces" + 1, "ultimaVez" = CURRENT_TIMESTAMP`;
  } catch (e) {
    console.error("[uso-contenido] no se pudo registrar el uso", e);
  }
}

// ── Archivar / restaurar ─────────────────────────────────────────────────────

export type TipoArchivable = "tema" | "procedimiento" | "ficha";

/** Ids del tema y de todos sus descendientes. */
export async function subarbol(tx: Prisma.TransactionClient, raizId: string): Promise<string[]> {
  const todos = await tx.nodoConocimiento.findMany({ select: { id: true, padreId: true } });
  const hijos = new Map<string, string[]>();
  for (const n of todos) if (n.padreId) hijos.set(n.padreId, [...(hijos.get(n.padreId) ?? []), n.id]);
  const salida: string[] = [];
  const pila = [raizId];
  while (pila.length) {
    const id = pila.pop()!;
    if (salida.includes(id)) continue;
    salida.push(id);
    pila.push(...(hijos.get(id) ?? []));
  }
  return salida;
}

/**
 * Archiva un tema con todo lo que cuelga de él —subtemas, sus procedimientos
 * y sus fichas—, para que nada de ese tema siga apareciendo en el curso. Todo
 * queda marcado con el MISMO `archivadoEn`, que es lo que permite restaurar
 * exactamente lo que se archivó junto (y no lo que ya estaba archivado antes).
 */
export async function archivarTema(tx: Prisma.TransactionClient, id: string, cuando = new Date()): Promise<number> {
  const ids = await subarbol(tx, id);
  const nodos = await tx.nodoConocimiento.findMany({ where: { id: { in: ids }, estado: { not: "ARCHIVADO" } }, select: { id: true, estado: true } });
  for (const n of nodos) {
    await tx.nodoConocimiento.update({ where: { id: n.id }, data: { estado: "ARCHIVADO", estadoAntesDeArchivar: n.estado, archivadoEn: cuando } });
  }
  // Las reglas siguen al estado de su tema (igual que en el PATCH del tema).
  await tx.reglaMatematica.updateMany({ where: { nodoId: { in: nodos.map((n) => n.id) } }, data: { estado: "ARCHIVADO" } });
  for (const modelo of ["procedimiento", "fichaMetodo"] as const) {
    const filas =
      modelo === "procedimiento"
        ? await tx.procedimiento.findMany({ where: { nodoId: { in: ids }, estado: { not: "ARCHIVADO" } }, select: { id: true, estado: true } })
        : await tx.fichaMetodo.findMany({ where: { nodoId: { in: ids }, estado: { not: "ARCHIVADO" } }, select: { id: true, estado: true } });
    for (const f of filas) {
      const data = { estado: "ARCHIVADO" as const, estadoAntesDeArchivar: f.estado, archivadoEn: cuando };
      if (modelo === "procedimiento") await tx.procedimiento.update({ where: { id: f.id }, data });
      else await tx.fichaMetodo.update({ where: { id: f.id }, data });
    }
  }
  return nodos.length;
}

/** Deshace `archivarTema`: devuelve a su estado anterior lo que se archivó a la vez que el tema. */
export async function restaurarTema(tx: Prisma.TransactionClient, id: string): Promise<number> {
  const tema = await tx.nodoConocimiento.findUnique({ where: { id }, select: { archivadoEn: true, estadoAntesDeArchivar: true } });
  if (!tema) return 0;
  const ids = await subarbol(tx, id);
  // Un tema archivado con el PATCH antiguo no tiene `archivadoEn`: se restaura sólo él.
  const mismoLote = (filaId: string, archivadoEn: Date | null) =>
    filaId === id || (tema.archivadoEn !== null && archivadoEn !== null && archivadoEn.getTime() === tema.archivadoEn.getTime());

  const nodos = await tx.nodoConocimiento.findMany({ where: { id: { in: ids }, estado: "ARCHIVADO" }, select: { id: true, archivadoEn: true, estadoAntesDeArchivar: true } });
  let n = 0;
  for (const nodo of nodos.filter((x) => mismoLote(x.id, x.archivadoEn))) {
    const estado: EstadoContenido = nodo.estadoAntesDeArchivar ?? "BORRADOR";
    await tx.nodoConocimiento.update({ where: { id: nodo.id }, data: { estado, estadoAntesDeArchivar: null, archivadoEn: null } });
    await tx.reglaMatematica.updateMany({ where: { nodoId: nodo.id }, data: { estado } });
    n++;
  }
  if (tema.archivadoEn) {
    const enLote = { nodoId: { in: ids }, estado: "ARCHIVADO" as const, archivadoEn: tema.archivadoEn };
    for (const p of await tx.procedimiento.findMany({ where: enLote, select: { id: true, estadoAntesDeArchivar: true } })) {
      await tx.procedimiento.update({ where: { id: p.id }, data: { estado: p.estadoAntesDeArchivar ?? "BORRADOR", estadoAntesDeArchivar: null, archivadoEn: null } });
    }
    for (const f of await tx.fichaMetodo.findMany({ where: enLote, select: { id: true, estadoAntesDeArchivar: true } })) {
      await tx.fichaMetodo.update({ where: { id: f.id }, data: { estado: f.estadoAntesDeArchivar ?? "BORRADOR", estadoAntesDeArchivar: null, archivadoEn: null } });
    }
  }
  return n;
}
