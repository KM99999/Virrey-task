import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { exigirSuperadmin } from "@/lib/admin/api";
import { columnasInstitucion, institucionSchema } from "@/lib/admin/instituciones";
import { conflicto, fallo, leerCuerpo, noEncontrado } from "@/lib/docente/api";
import { SELECCION_INSTITUCION } from "@/lib/instituciones/datos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/instituciones/[id]: edición de un colegio —nombre, código,
 * ubicación y dirección—. Recibe el formulario completo: lo que llega vacío
 * se borra (ver `institucionSchema`). El logo tiene su propia ruta.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const permiso = await exigirSuperadmin();
  if (!permiso.ok) return permiso.respuesta;
  const { id } = await params;

  const cuerpo = await leerCuerpo(req, institucionSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const datos = cuerpo.datos;

  try {
    const existe = await prisma.institucion.findUnique({ where: { id }, select: { id: true } });
    if (!existe) return noEncontrado("El colegio");
    const institucion = await prisma.institucion.update({
      where: { id },
      data: columnasInstitucion(datos),
      select: SELECCION_INSTITUCION,
    });
    return NextResponse.json({ institucion });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return conflicto(`Ya existe un colegio con el código "${datos.codigoModular}".`);
    }
    return fallo(e, "admin/instituciones:editar");
  }
}
