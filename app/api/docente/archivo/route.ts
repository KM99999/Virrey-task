import { NextResponse } from "next/server";
import { z } from "zod";

import { prisma } from "@/lib/prisma";
import { exigirDocente, fallo, leerCuerpo, noEncontrado, puedeEscribirEnInstitucion } from "@/lib/docente/api";
import { puedeEscribirEjercicio } from "@/lib/docente/bancos";
import { archivarTema, restaurarTema } from "@/lib/docente/uso-contenido";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const esquema = z.object({
  tipo: z.enum(["tema", "procedimiento", "ficha"]),
  id: z.string().trim().min(1).max(64),
  accion: z.enum(["archivar", "restaurar"]),
});

const NOMBRE = { tema: "El tema", procedimiento: "El procedimiento", ficha: "La ficha" } as const;

/**
 * POST /api/docente/archivo — ARCHIVAR o RESTAURAR un tema, un procedimiento o
 * una ficha de método (ronda 6). Archivar lo retira del curso —los alumnos
 * dejan de verlo— sin tocar su historial: intentos, tareas y notas siguen
 * donde estaban. Restaurar lo devuelve al estado que tenía (publicado o
 * borrador), sin volver a pasar por la verificación de publicar, porque es el
 * mismo contenido que ya la pasó.
 *
 * Mismos permisos que editar cada cosa: el tema, quien puede escribir en su
 * colegio; el procedimiento y la ficha, quien puede escribir en su banco.
 */
export async function POST(req: Request) {
  const permiso = await exigirDocente({ escritura: true });
  if (!permiso.ok) return permiso.respuesta;
  const cuerpo = await leerCuerpo(req, esquema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const { tipo, id, accion } = cuerpo.datos;
  const quien = permiso.quien;

  try {
    if (tipo === "tema") {
      const tema = await prisma.nodoConocimiento.findUnique({ where: { id }, select: { titulo: true, estado: true, institucionId: true } });
      if (!tema || !puedeEscribirEnInstitucion(quien, tema.institucionId)) return noEncontrado(NOMBRE.tema);
      if ((accion === "archivar") === (tema.estado === "ARCHIVADO")) return NextResponse.json({ id, estado: tema.estado, cambiados: 0 });
      const cambiados = await prisma.$transaction((tx) => (accion === "archivar" ? archivarTema(tx, id) : restaurarTema(tx, id)), {
        maxWait: 10_000,
        timeout: 30_000,
      });
      await auditar(quien.usuarioId, accion, "NodoConocimiento", id, tema.titulo);
      const final = await prisma.nodoConocimiento.findUnique({ where: { id }, select: { estado: true } });
      return NextResponse.json({ id, estado: final?.estado, cambiados });
    }

    const fila =
      tipo === "procedimiento"
        ? await prisma.procedimiento.findUnique({ where: { id }, select: { titulo: true, estado: true, estadoAntesDeArchivar: true, ambito: true, autorId: true, institucionId: true } })
        : await prisma.fichaMetodo.findUnique({ where: { id }, select: { titulo: true, estado: true, estadoAntesDeArchivar: true, ambito: true, autorId: true, institucionId: true, publicadaVersion: true } });
    if (!fila || !puedeEscribirEjercicio(quien, fila)) return noEncontrado(NOMBRE[tipo]);
    if ((accion === "archivar") === (fila.estado === "ARCHIVADO")) return NextResponse.json({ id, estado: fila.estado, cambiados: 0 });

    let estado = accion === "archivar" ? ("ARCHIVADO" as const) : (fila.estadoAntesDeArchivar ?? "BORRADOR");
    // Una ficha sólo puede volver a «publicada» si tiene una versión publicada.
    if (estado === "PUBLICADO" && "publicadaVersion" in fila && fila.publicadaVersion === null) estado = "BORRADOR";
    const data =
      accion === "archivar"
        ? { estado, estadoAntesDeArchivar: fila.estado, archivadoEn: new Date() }
        : { estado, estadoAntesDeArchivar: null, archivadoEn: null };
    if (tipo === "procedimiento") await prisma.procedimiento.update({ where: { id }, data });
    else await prisma.fichaMetodo.update({ where: { id }, data });
    await auditar(quien.usuarioId, accion, tipo === "procedimiento" ? "Procedimiento" : "FichaMetodo", id, fila.titulo);
    return NextResponse.json({ id, estado, cambiados: 1 });
  } catch (e) {
    return fallo(e, "docente/archivo");
  }
}

async function auditar(usuarioId: string, accion: "archivar" | "restaurar", entidad: string, entidadId: string, titulo: string) {
  await prisma.logAuditoria.create({
    data: { usuarioId, accion: accion === "archivar" ? "CONTENIDO_ARCHIVADO" : "CONTENIDO_RESTAURADO", entidad, entidadId, datosNuevos: { titulo } },
  });
}
