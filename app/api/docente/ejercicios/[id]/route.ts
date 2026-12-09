import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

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
import { puedeEscribirEjercicio } from "@/lib/docente/bancos";
import { editaPublicado, esContenidoImportado, importadoPublicado } from "@/lib/docente/importado";
import { cambioDeContenido } from "@/lib/docente/calificacion";
import { OPCIONES_TX } from "@/lib/docente/evaluacion-servidor";
import { ejercicioActualizacionSchema, type Motor } from "@/lib/docente/curriculo";
import { resolverAlcancePropio } from "@/lib/docente/alcance";
import {
  SELECCION_EJERCICIO,
  camposDeValidacion,
  pasosJson,
} from "@/lib/docente/ejercicios";
import type { Parametro } from "@/lib/docente/parametros";
import { validarEjercicio } from "@/lib/docente/validador";
import { borrarSiHuerfanas, imagenPropia } from "@/lib/imagenes/almacen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Un ejercicio del banco: editarlo o retirarlo. */

type Contexto = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Contexto) {
  const permiso = await exigirDocente({ escritura: true });
  if (!permiso.ok) return permiso.respuesta;

  const { id } = await params;
  const cuerpo = await leerCuerpo(req, ejercicioActualizacionSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const datos = cuerpo.datos;

  try {
    const actual = await prisma.ejercicio.findUnique({ where: { id } });
    if (!actual) return noEncontrado("El ejercicio");
    // Aislamiento curricular (HITO 4) y bancos privados (PMV 3 · HITO 1): 404,
    // no 403 —igual que en materias y temas—. Un ejercicio del banco privado de
    // OTRO docente responde exactamente igual que uno que no existe.
    if (!puedeEscribirEjercicio(permiso.quien, actual)) {
      return noEncontrado("El ejercicio");
    }
    // Cierre Hito 1 (F2): lo importado y publicado no se edita en su sitio (ver lib/docente/importado.ts).
    if (esContenidoImportado(actual) && editaPublicado(actual.estado, datos)) {
      return importadoPublicado("ejercicio");
    }
    if (datos.imagenUrl && datos.imagenUrl !== actual.imagenUrl && !imagenPropia(datos.imagenUrl)) {
      return NextResponse.json({ error: "La imagen del enunciado tiene que subirse desde el editor." }, { status: 400 });
    }
    const imagenNueva = datos.imagenUrl !== undefined ? (datos.imagenUrl ?? null) : actual.imagenUrl;

    // Si el ejercicio cambia de tema, cambia de motor con él.
    const nodoId = datos.nodoId ?? actual.nodoId;
    let motor = actual.motor as Motor | null;
    let institucionId = actual.institucionId;
    // El alcance curricular vuelve a leerse del tema en cada edición: si el
    // tema cambió de etapa, sus ejercicios la siguen.
    let alcance: { etapa: typeof actual.etapa; cursoMin: number | null } = {
      etapa: actual.etapa,
      cursoMin: actual.cursoMin,
    };
    if (nodoId) {
      const tema = await prisma.nodoConocimiento.findUnique({
        where: { id: nodoId },
        select: { motor: true, etapa: true, cursoMin: true, institucionId: true },
      });
      if (!tema) return noEncontrado("El tema");
      // El tema (el actual o el nuevo, si se está reasignando) también tiene
      // que ser escribible: mover un ejercicio a un tema ajeno sería otra
      // forma de fuga, y dejarlo en un tema que ya no es tuyo, también.
      // En el banco PRIVADO basta con poder leer el tema destino; en el
      // catálogo, con poder escribirlo (la misma regla que al crear).
      const temaPermitido =
        actual.ambito === "DOCENTE"
          ? puedeLeerDeInstitucion(permiso.quien, tema.institucionId)
          : puedeEscribirEnInstitucion(permiso.quien, tema.institucionId);
      if (!temaPermitido) {
        return noEncontrado("El tema");
      }
      motor = tema.motor as Motor | null;
      institucionId = tema.institucionId;

      // Si la petición trae alcance propio se valida contra el tema; si no lo
      // trae, se conserva el que ya tuviera el ejercicio (que puede ser nulo,
      // es decir, heredado).
      const pedido =
        datos.etapa !== undefined || datos.cursoMin !== undefined
          ? { etapa: datos.etapa ?? null, cursoMin: datos.cursoMin ?? null }
          : { etapa: actual.etapa, cursoMin: actual.cursoMin };
      const resuelto = resolverAlcancePropio(pedido, tema);
      if (!resuelto.ok) return conflicto(resuelto.error);
      alcance = { etapa: resuelto.etapa, cursoMin: resuelto.cursoMin };
    }

    // ── Se revalida SIEMPRE, aunque el cambio parezca inocente ───────────────
    // Tocar sólo el rango de un parámetro basta para que una plantilla que
    // cuadraba deje de cuadrar. Revalidar únicamente cuando cambia el enunciado
    // dejaría ejercicios marcados como verificados que ya no lo están.
    //
    // Y hay un caso que merece su propia regla: si CAMBIA EL ENUNCIADO y quien
    // edita no manda respuesta, la guardada ya no es la respuesta de este
    // ejercicio, sino la del anterior. Compararla sería rechazar la edición por
    // un dato que el propio servidor sabe caduco. Con motor se recalcula; sin
    // motor se conserva, porque no hay nada con qué recalcularla.
    const fusionado = {
      enunciado: datos.enunciado ?? actual.enunciado,
      plantilla: datos.plantilla ?? actual.plantilla,
      respuestaFormula:
        datos.respuestaFormula !== undefined ? datos.respuestaFormula : actual.respuestaFormula,
      parametros: (datos.parametros ?? (actual.parametros as unknown)) as Parametro[],
      pistas: datos.pistas ?? actual.pistas,
      nivel: datos.nivel ?? actual.nivel,
      estado: datos.estado ?? actual.estado,
    };

    const cambiaEnunciado =
      datos.enunciado !== undefined && datos.enunciado.trim() !== actual.enunciado;

    const respuestaDeclarada =
      datos.respuestaCorrecta !== undefined
        ? datos.respuestaCorrecta
        : cambiaEnunciado && motor
          ? null
          : actual.respuestaCorrecta;

    const informe = validarEjercicio({
      enunciado: fusionado.enunciado,
      // En una plantilla la verdad la da la fórmula, no la respuesta guardada:
      // pasarla haría comparar la respuesta de una combinación contra otra.
      respuestaCorrecta: fusionado.plantilla ? null : respuestaDeclarada,
      respuestaFormula: fusionado.respuestaFormula,
      plantilla: fusionado.plantilla,
      parametros: fusionado.parametros ?? [],
      motor,
      pistas: fusionado.pistas,
    });

    if (!informe.valido) {
      return NextResponse.json(
        { error: informe.errores[0] ?? "El ejercicio no supera la validación.", informe },
        { status: 422 },
      );
    }

    const campos = camposDeValidacion(informe);

    // BORRADORES DE IA (PMV 3 · HITO 1). Un ejercicio generado por IA sólo
    // llega a PUBLICADO si (a) lo pide una persona —esta ruta es la única que
    // publica, y exige sesión de docente— y (b) el motor determinista del
    // servidor lo VERIFICA. Lo que la IA escribió y el servidor no puede
    // comprobar se queda en borrador: es la misma regla que ya aplica el resto
    // de la plataforma (la matemática la decide el motor, no el modelo).
    const publicaBorradorIA =
      actual.origen === "IA" && fusionado.estado === "PUBLICADO" && actual.estado !== "PUBLICADO";
    if (publicaBorradorIA && !campos.validado) {
      return NextResponse.json(
        {
          error:
            "Este borrador lo generó la IA y el servidor no ha podido verificarlo: corrígelo hasta que el validador lo dé por bueno antes de publicarlo.",
          informe,
        },
        { status: 422 },
      );
    }

    const ejercicio = await prisma.$transaction(async (tx) => {
    // VERSIONES (PMV 3 · HITO 1): si cambia el CONTENIDO (enunciado, respuesta o
    // pistas) la versión sube y la que se reemplaza queda en el historial. Las
    // tareas ya asignadas no se enteran: llevan su copia congelada.
    // El gráfico del enunciado es contenido: cambiarlo también sube la versión.
    const subeVersion =
      cambioDeContenido(actual, {
        enunciado: fusionado.enunciado,
        respuestaCorrecta: campos.respuestaCorrecta,
        pistas: fusionado.pistas,
      }) || imagenNueva !== actual.imagenUrl;
    if (subeVersion) {
      await tx.ejercicioVersion.create({
        data: {
          ejercicioId: id,
          version: actual.version,
          enunciado: actual.enunciado,
          respuestaCorrecta: actual.respuestaCorrecta,
          pasos: actual.pasos as Prisma.InputJsonValue,
          pistas: actual.pistas,
          imagenUrl: actual.imagenUrl,
          creadoPorId: permiso.quien.usuarioId,
        },
      });
    }
    return tx.ejercicio.update({
      where: { id },
      data: {
        ...(subeVersion ? { version: { increment: 1 } } : {}),
        ...(datos.nodoId !== undefined ? { nodoId: datos.nodoId } : {}),
        motor,
        institucionId,
        etapa: alcance.etapa,
        cursoMin: alcance.cursoMin,
        nivel: fusionado.nivel,
        enunciado: fusionado.enunciado,
        respuestaCorrecta: campos.respuestaCorrecta,
        plantilla: fusionado.plantilla,
        ...(datos.parametros !== undefined
          ? { parametros: datos.parametros as unknown as Prisma.InputJsonValue }
          : {}),
        ...(datos.respuestaFormula !== undefined
          ? { respuestaFormula: datos.respuestaFormula ?? null }
          : {}),
        ...(datos.pistas !== undefined ? { pistas: datos.pistas } : {}),
        imagenUrl: imagenNueva,
        ...(datos.estado !== undefined ? { estado: datos.estado } : {}),
        // Constancia de la revisión humana de un borrador de IA.
        ...(publicaBorradorIA
          ? { revisadoPorId: permiso.quien.usuarioId, revisadoEn: new Date() }
          : {}),
        pasos: pasosJson(informe.muestras[0]?.enunciado ?? fusionado.enunciado, motor),
        validado: campos.validado,
        validadoEn: campos.validadoEn,
        informeValidacion: campos.informeValidacion as unknown as Prisma.InputJsonValue,
      },
      select: SELECCION_EJERCICIO,
    });
    }, OPCIONES_TX);

    // La imagen reemplazada sigue en la versión anterior del historial, así que
    // normalmente se conserva; sólo se borra si de verdad nadie la usa.
    if (actual.imagenUrl && imagenNueva !== actual.imagenUrl) await borrarSiHuerfanas([actual.imagenUrl]);

    return NextResponse.json({ ejercicio, informe });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return conflicto(
        "Ya existe en el banco un ejercicio con ese enunciado para el mismo motor y nivel.",
      );
    }
    return fallo(e, "docente/ejercicios:editar");
  }
}

/**
 * Borrado de un ejercicio.
 *
 * Si algún alumno ya lo ha respondido, no se borra: su historial de progreso
 * quedaría apuntando a un ejercicio que nadie puede leer, y el informe del
 * HITO 4 tendría filas sin enunciado. Se le ofrece archivarlo, que lo retira
 * del banco activo sin tocar el pasado.
 */
export async function DELETE(_req: Request, { params }: Contexto) {
  const permiso = await exigirDocente({ escritura: true });
  if (!permiso.ok) return permiso.respuesta;

  const { id } = await params;

  try {
    const ejercicio = await prisma.ejercicio.findUnique({
      where: { id },
      select: {
        id: true,
        institucionId: true,
        ambito: true,
        autorId: true,
        imagenUrl: true,
        estado: true,
        metadatos: true,
        informeValidacion: true,
        _count: { select: { progreso: true } },
      },
    });
    if (!ejercicio) return noEncontrado("El ejercicio");
    if (!puedeEscribirEjercicio(permiso.quien, ejercicio)) {
      return noEncontrado("El ejercicio");
    }
    // Cierre Hito 1 (F2): lo importado y publicado no se edita en su sitio (ver lib/docente/importado.ts).
    if (esContenidoImportado(ejercicio) && ejercicio.estado === "PUBLICADO") {
      return importadoPublicado("ejercicio", "borrar");
    }

    if (ejercicio._count.progreso > 0) {
      return conflicto(
        `Este ejercicio ya lo han respondido ${ejercicio._count.progreso} vez/veces. Archívalo en lugar de borrarlo para no romper el historial de los alumnos.`,
      );
    }

    await prisma.ejercicio.delete({ where: { id } });
    await borrarSiHuerfanas([ejercicio.imagenUrl]);
    return NextResponse.json({ borrado: true });
  } catch (e) {
    return fallo(e, "docente/ejercicios:borrar");
  }
}
