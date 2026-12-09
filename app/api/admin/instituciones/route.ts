import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { exigirSuperadmin } from "@/lib/admin/api";
import { columnasInstitucion, institucionSchema } from "@/lib/admin/instituciones";
import { conflicto, fallo, leerCuerpo } from "@/lib/docente/api";
import { SELECCION_INSTITUCION } from "@/lib/instituciones/datos";
import { almacenLogos } from "@/lib/instituciones/logo";
import { alumnosPorColegio, maximoEfectivo, plazasDisponibles } from "@/lib/instituciones/capacidad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * COLEGIOS (cierre HITO 4, ampliado con ubicación, dirección y logo).
 *
 * GET: el listado completo para el módulo de Colegios (/admin/colegios), con
 * cuántos usuarios y aulas tiene cada uno y su capacidad (T11, sólo lectura):
 * alumnos distintos matriculados, `max_alumnos` y plazas libres. Los selectores de institución de
 * /admin/usuarios siguen usando la lista corta de `GET /api/admin/usuarios`.
 *
 * POST: alta. El logo se sube aparte, una vez creado el colegio —ver
 * `POST /api/admin/instituciones/[id]/logo`—, porque viaja como archivo.
 */
export async function GET() {
  const permiso = await exigirSuperadmin();
  if (!permiso.ok) return permiso.respuesta;

  try {
    const [filas, alumnos] = await Promise.all([
      prisma.institucion.findMany({
        orderBy: { nombre: "asc" },
        select: { ...SELECCION_INSTITUCION, maxAlumnos: true, fechaExpiracion: true, _count: { select: { usuarios: true, aulas: true } } },
      }),
      alumnosPorColegio(prisma),
    ]);
    const instituciones = filas.map(({ maxAlumnos, ...c }) => {
      const maximo = maximoEfectivo(maxAlumnos);
      const ocupadas = alumnos.get(c.id) ?? 0;
      return { ...c, capacidad: { alumnos: ocupadas, maximo, disponibles: plazasDisponibles(maximo, ocupadas) } };
    });
    return NextResponse.json({ instituciones, almacen: almacenLogos() });
  } catch (e) {
    return fallo(e, "admin/instituciones:listar");
  }
}

export async function POST(req: Request) {
  const permiso = await exigirSuperadmin();
  if (!permiso.ok) return permiso.respuesta;

  const cuerpo = await leerCuerpo(req, institucionSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const datos = cuerpo.datos;

  try {
    const institucion = await prisma.institucion.create({
      data: columnasInstitucion(datos),
      select: SELECCION_INSTITUCION,
    });
    return NextResponse.json({ institucion }, { status: 201 });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return conflicto(`Ya existe un colegio con el código "${datos.codigoModular}".`);
    }
    return fallo(e, "admin/instituciones:crear");
  }
}
