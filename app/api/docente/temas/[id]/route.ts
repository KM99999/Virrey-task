import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import {
  conflicto,
  exigirDocente,
  fallo,
  leerCuerpo,
  noEncontrado,
  puedeEscribirEnInstitucion,
  puedeLeerDeInstitucion,
} from "@/lib/docente/api";
import { dondeEjerciciosVisibles, seleccionTema } from "@/lib/docente/bancos";
import { editaPublicado, esTemaImportado, importadoPublicado } from "@/lib/docente/importado";
import { puedeSerPadre, temaActualizacionSchema, type Estado, type Motor } from "@/lib/docente/curriculo";
import { normalizarEtiquetas, reglasParaGuardar } from "@/lib/docente/temas";
import { normalizarLatex } from "@/lib/matematicas";
import { camposDeValidacion, pasosJson } from "@/lib/docente/ejercicios";
import { validarEjercicio } from "@/lib/docente/validador";
import type { Parametro } from "@/lib/docente/parametros";
import { motivoParaArchivar, tieneActividad, usoDeTemas } from "@/lib/docente/uso-contenido";
import { motivoParaNoBorrarTema } from "@/lib/docente/borrado-tema";
import { borrarSiHuerfanas } from "@/lib/imagenes/almacen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Un tema concreto: consultarlo entero, editarlo o borrarlo. */

type Contexto = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Contexto) {
  const permiso = await exigirDocente();
  if (!permiso.ok) return permiso.respuesta;

  const { id } = await params;
  try {
    const tema = await prisma.nodoConocimiento.findUnique({
      where: { id },
      select: {
        // El recuento de ejercicios sigue la misma regla de visibilidad.
        ...seleccionTema(permiso.quien),
        reglas: { orderBy: { orden: "asc" } },
        // Sólo los ejercicios que quien pregunta puede ver: el catálogo que le
        // alcanza y SU banco privado. Los ejercicios privados de otro docente
        // cuelgan del mismo tema, pero no son suyos (ni su enunciado ni su
        // respuesta). Misma regla que el listado de ejercicios.
        ejercicios: {
          where: dondeEjerciciosVisibles(permiso.quien),
          orderBy: { creadoEn: "desc" },
          select: {
            id: true,
            enunciado: true,
            respuestaCorrecta: true,
            nivel: true,
            estado: true,
            validado: true,
            plantilla: true,
          },
        },
      },
    });
    if (!tema) return noEncontrado("El tema");
    if (!puedeLeerDeInstitucion(permiso.quien, tema.institucionId)) {
      return noEncontrado("El tema");
    }
    return NextResponse.json({ tema });
  } catch (e) {
    return fallo(e, "docente/temas:consultar");
  }
}

export async function PATCH(req: Request, { params }: Contexto) {
  const permiso = await exigirDocente({ escritura: true });
  if (!permiso.ok) return permiso.respuesta;

  const { id } = await params;
  const cuerpo = await leerCuerpo(req, temaActualizacionSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const datos = cuerpo.datos;

  try {
    const actual = await prisma.nodoConocimiento.findUnique({
      where: { id },
      select: {
        id: true,
        clave: true,
        motor: true,
        estado: true,
        etapa: true,
        cursoMin: true,
        institucionId: true,
      },
    });
    if (!actual) return noEncontrado("El tema");
    // Aislamiento curricular (cierre HITO 4): 404, no 403 —igual que en
    // materias—.
    if (!puedeEscribirEnInstitucion(permiso.quien, actual.institucionId)) {
      return noEncontrado("El tema");
    }
    // Cierre Hito 1 (F2): lo importado y publicado no se edita en su sitio (ver lib/docente/importado.ts).
    if (esTemaImportado(actual) && editaPublicado(actual.estado, datos)) {
      return importadoPublicado("tema");
    }

    // ── Nunca un tema puede ser su propio antepasado ─────────────────────────
    // Es un error fácil de cometer al reorganizar el temario y muy difícil de
    // reparar después: el árbol se queda sin raíz, el listado entra en bucle y
    // la lección no encuentra por dónde empezar.
    if (datos.padreId !== undefined && datos.padreId) {
      const todos = await prisma.nodoConocimiento.findMany({
        select: { id: true, padreId: true, institucionId: true },
      });
      const nuevoPadre = todos.find((n) => n.id === datos.padreId);
      if (!nuevoPadre) return noEncontrado("El tema padre");
      // El padre nuevo también tiene que ser legible: propio colegio o
      // catálogo base, nunca el de otra institución.
      if (!puedeLeerDeInstitucion(permiso.quien, nuevoPadre.institucionId)) {
        return noEncontrado("El tema padre");
      }
      if (!puedeSerPadre(todos, id, datos.padreId)) {
        return conflicto(
          "Ese tema no puede ser el padre: es el propio tema o uno de sus subtemas, y el temario quedaría en bucle.",
        );
      }
    }

    if (datos.materiaId) {
      const materia = await prisma.materia.findUnique({ where: { id: datos.materiaId } });
      if (!materia || !puedeLeerDeInstitucion(permiso.quien, materia.institucionId)) {
        return noEncontrado("La asignatura");
      }
    }

    const motor = (datos.motor !== undefined ? (datos.motor ?? null) : actual.motor) as Motor | null;
    const estado: Estado = (datos.estado ?? actual.estado) as Estado;
    const cambiaMotor = motor !== actual.motor;

    const tema = await prisma.$transaction(async (tx) => {
      const actualizado = await tx.nodoConocimiento.update({
        where: { id },
        data: {
          ...(datos.titulo !== undefined ? { titulo: datos.titulo } : {}),
          ...(datos.descripcion !== undefined ? { descripcion: datos.descripcion ?? null } : {}),
          ...(datos.materiaId !== undefined ? { materiaId: datos.materiaId ?? null } : {}),
          ...(datos.padreId !== undefined ? { padreId: datos.padreId ?? null } : {}),
          ...(datos.motor !== undefined ? { motor } : {}),
          ...(datos.nivel !== undefined ? { nivel: datos.nivel ?? null } : {}),
          ...(datos.etapa !== undefined ? { etapa: datos.etapa ?? null } : {}),
          ...(datos.cursoMin !== undefined ? { cursoMin: datos.cursoMin ?? null } : {}),
          ...(datos.orden !== undefined ? { orden: datos.orden } : {}),
          ...(datos.estado !== undefined ? { estado } : {}),
          ...(datos.objetivos !== undefined ? { objetivos: datos.objetivos } : {}),
          ...(datos.etiquetas !== undefined
            ? { etiquetas: normalizarEtiquetas(datos.etiquetas) }
            : {}),
          // La clave NO se regenera al renombrar: es la referencia estable del
          // tema y hay contenido y enlaces que ya la citan.
        },
        select: seleccionTema(permiso.quien),
      });

      // ── Reglas: el formulario manda el juego completo ───────────────────────
      // Se conserva la fila de las que ya existían (por su id) para no cambiarles
      // la clave, se crean las nuevas y se borran las que el docente ha quitado.
      if (datos.reglas !== undefined) {
        const enviadas = datos.reglas ?? [];
        const conservar = enviadas.map((r) => r.id).filter(Boolean) as string[];

        await tx.reglaMatematica.deleteMany({
          where: { nodoId: id, ...(conservar.length ? { id: { notIn: conservar } } : {}) },
        });

        for (const [indice, regla] of enviadas.entries()) {
          if (!regla.id) continue;
          await tx.reglaMatematica.update({
            where: { id: regla.id },
            data: {
              tipo: regla.tipo ?? "REGLA",
              nombre: regla.nombre,
              // Mismas garantías que al crear: la barra duplicada se corrige y
              // sin motor no queda ninguna regla marcada como practicable.
              enunciado: normalizarLatex(regla.enunciado),
              descripcion: regla.descripcion,
              ejemplo: regla.ejemplo ? normalizarLatex(regla.ejemplo) : null,
              nivel: regla.nivel ?? null,
              practicable: motor ? (regla.practicable ?? false) : false,
              orden: regla.orden ?? indice,
              tema: motor,
              estado,
            },
          });
        }

        const nuevas = enviadas.filter((r) => !r.id);
        if (nuevas.length > 0) {
          const ocupadas = (await tx.reglaMatematica.findMany({ select: { clave: true } })).map(
            (r) => r.clave,
          );
          await tx.reglaMatematica.createMany({
            data: reglasParaGuardar(nuevas, {
              clave: actual.clave,
              nodoId: id,
              motor,
              estado,
              autorId: permiso.quien.usuarioId,
              ocupadas,
            }),
          });
        }
      } else if (cambiaMotor || datos.estado !== undefined) {
        // Aunque no se toquen las reglas, siguen al tema: si cambia de motor o
        // se despublica, sus reglas no pueden quedarse apuntando al motor viejo
        // ni visibles en una lección de la que el tema ya no forma parte.
        await tx.reglaMatematica.updateMany({
          where: { nodoId: id },
          data: { tema: motor, estado },
        });

        // Y si el tema se quedó SIN motor, ninguna de sus reglas puede seguir
        // marcada como practicable: ya no hay quien califique esa práctica.
        if (!motor) {
          await tx.reglaMatematica.updateMany({
            where: { nodoId: id },
            data: { practicable: false },
          });
        }
      }

      return actualizado;
    });

    // ── El motor ha cambiado: hay que volver a verificar el banco ─────────────
    // Un ejercicio verificado con "ecuaciones lineales" no está verificado si
    // ahora el tema se corrige con "fracciones". Dejarlo marcado como validado
    // sería exactamente la mentira que el validador existe para impedir, así que
    // se revalida ejercicio a ejercicio con el motor nuevo.
    let revalidados = 0;
    if (cambiaMotor) {
      const ejercicios = await prisma.ejercicio.findMany({
        where: { nodoId: id },
        take: 300,
      });
      for (const e of ejercicios) {
        const informe = validarEjercicio({
          enunciado: e.enunciado,
          respuestaCorrecta: e.plantilla ? null : e.respuestaCorrecta,
          respuestaFormula: e.respuestaFormula,
          plantilla: e.plantilla,
          parametros: (e.parametros ?? []) as unknown as Parametro[],
          motor,
          pistas: e.pistas,
        });
        const campos = camposDeValidacion(informe);
        await prisma.ejercicio.update({
          where: { id: e.id },
          data: {
            motor,
            validado: campos.validado,
            validadoEn: campos.validadoEn,
            informeValidacion: campos.informeValidacion as unknown as object,
            pasos: pasosJson(informe.muestras[0]?.enunciado ?? e.enunciado, motor),
            // La respuesta sólo se reescribe cuando el motor nuevo la calcula:
            // en otro caso se conserva la que escribió el docente.
            ...(campos.respuestaCorrecta ? { respuestaCorrecta: campos.respuestaCorrecta } : {}),
          },
        });
        revalidados++;
      }
    }

    return NextResponse.json({ tema, revalidados });
  } catch (e) {
    return fallo(e, "docente/temas:editar");
  }
}

/**
 * Borrado de un tema.
 *
 * Se niega cuando borrar destruiría información que no es del docente: cuando
 * cuelgan subtemas (se perderían de vista), cuando algún alumno ya ha
 * practicado sus ejercicios (se perdería su historial) y, desde R7, cuando el
 * tema arrastraría contenido que quien borra no podría borrar por separado o
 * dejaría procedimientos y fichas sin tema (`lib/docente/borrado-tema.ts`).
 * Para eso está ARCHIVADO, que retira el tema sin romper nada, y así se le dice.
 */
export async function DELETE(_req: Request, { params }: Contexto) {
  const permiso = await exigirDocente({ escritura: true });
  if (!permiso.ok) return permiso.respuesta;

  const { id } = await params;

  try {
    const tema = await prisma.nodoConocimiento.findUnique({
      where: { id },
      select: {
        id: true,
        titulo: true,
        clave: true,
        estado: true,
        institucionId: true,
        _count: { select: { hijos: true, ejercicios: true } },
      },
    });
    if (!tema) return noEncontrado("El tema");
    if (!puedeEscribirEnInstitucion(permiso.quien, tema.institucionId)) {
      return noEncontrado("El tema");
    }
    // Cierre Hito 1 (F2): lo importado y publicado no se edita en su sitio (ver lib/docente/importado.ts).
    if (esTemaImportado(tema) && tema.estado === "PUBLICADO") {
      return importadoPublicado("tema", "borrar");
    }

    if (tema._count.hijos > 0) {
      return conflicto(
        `"${tema.titulo}" tiene ${tema._count.hijos} subtema(s). Muévelos o bórralos antes, o archiva el tema.`,
      );
    }

    // Ronda 6: con CUALQUIER actividad de alumnos (intentos, errores, tutoría)
    // o tareas que lo usen —el tema o uno de sus ejercicios—, no se elimina: se
    // archiva. Mismo criterio que muestra la pantalla (`lib/docente/uso-contenido`).
    const uso = (await usoDeTemas([id])).get(id);
    if (uso && tieneActividad(uso)) return conflicto(motivoParaArchivar(tema.titulo, uso));

    // R7: qué arrastra el borrado se decide DENTRO de la transacción y con el
    // tema bloqueado. `FOR UPDATE` choca con el `FOR KEY SHARE` que toma la
    // clave foránea al insertar (o mover) un ejercicio, procedimiento, ficha o
    // subtema hacia este tema: nada nuevo puede colgarse de él entre la
    // comprobación y el borrado (antes, un ejercicio privado creado en ese
    // hueco se borraba sin mirar de quién era). Sólo se borran los ejercicios
    // revisados, por id; si algo no se puede llevar por delante, no se borra
    // nada (ver lib/docente/borrado-tema.ts).
    type Borrado = { motivo: string } | { motivo?: undefined; borrados: number; imagenes: (string | null)[] };
    const resultado = await prisma.$transaction(async (tx): Promise<Borrado> => {
      await tx.$queryRaw`SELECT "id" FROM "nodos_conocimiento" WHERE "id" = ${id} FOR UPDATE`;
      const hijos = await tx.nodoConocimiento.count({ where: { padreId: id } });
      if (hijos > 0) {
        return { motivo: `"${tema.titulo}" tiene ${hijos} subtema(s). Muévelos o bórralos antes, o archiva el tema.` };
      }
      const ejercicios = await tx.ejercicio.findMany({
        where: { nodoId: id },
        select: { id: true, ambito: true, autorId: true, institucionId: true, metadatos: true, informeValidacion: true, imagenUrl: true },
      });
      const procedimientos = await tx.procedimiento.count({ where: { nodoId: id } });
      const fichas = await tx.fichaMetodo.count({ where: { nodoId: id } });
      const motivo = motivoParaNoBorrarTema(permiso.quien, tema.titulo, ejercicios, { procedimientos, fichas });
      if (motivo) return { motivo };

      await tx.ejercicio.deleteMany({ where: { nodoId: id, id: { in: ejercicios.map((e) => e.id) } } });
      await tx.nodoConocimiento.delete({ where: { id } });
      return { borrados: ejercicios.length, imagenes: ejercicios.map((e) => e.imagenUrl) };
    });
    if (resultado.motivo !== undefined) return conflicto(resultado.motivo);
    await borrarSiHuerfanas(resultado.imagenes);

    return NextResponse.json({ borrado: true, ejercicios: resultado.borrados });
  } catch (e) {
    return fallo(e, "docente/temas:borrar");
  }
}
