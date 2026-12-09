import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { exigirSuperadmin } from "@/lib/admin/api";
import { capacidadSchema } from "@/lib/admin/instituciones";
import { fallo, leerCuerpo, noEncontrado } from "@/lib/docente/api";
import {
  ColegioInexistenteError,
  bloquearColegio,
  contarAlumnosDelColegio,
  maximoEfectivo,
  plazasDisponibles,
} from "@/lib/instituciones/capacidad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

class ReduccionSinConfirmar extends Error {
  constructor(readonly ocupadas: number, readonly maximo: number) {
    super("confirmar_reduccion");
  }
}

/**
 * PUT /api/admin/instituciones/[id]/capacidad — fija el tope de alumnos del
 * colegio (T11.1). Sólo SUPERADMIN.
 *
 * En UNA transacción y con la fila del colegio bloqueada (el mismo
 * `FOR UPDATE` que toman las matrículas): se cuenta, se decide y se guarda,
 * así que el recuento con el que se avisa es el real en ese instante.
 *
 * Bajar el tope por debajo del uso exige `confirmarReduccion: true`; sin él,
 * 409 `confirmar_reduccion` con las cifras. Con él se guarda: NO se borra ni
 * suspende a nadie; las matrículas nuevas quedan bloqueadas hasta que vuelva
 * a haber plazas. Cada cambio queda en la auditoría.
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const permiso = await exigirSuperadmin();
  if (!permiso.ok) return permiso.respuesta;
  const { id } = await params;

  const cuerpo = await leerCuerpo(req, capacidadSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const { maxAlumnos, confirmarReduccion } = cuerpo.datos;

  try {
    const resultado = await prisma.$transaction(async (tx) => {
      const colegio = await bloquearColegio(tx, id);
      const ocupadas = await contarAlumnosDelColegio(tx, id);
      if (maxAlumnos !== null && maxAlumnos < ocupadas && !confirmarReduccion) {
        throw new ReduccionSinConfirmar(ocupadas, maxAlumnos);
      }
      if (colegio.maxAlumnos !== maxAlumnos) {
        await tx.institucion.update({ where: { id }, data: { maxAlumnos } });
        await tx.logAuditoria.create({
          data: {
            usuarioId: permiso.quien.usuarioId,
            accion: "CAPACIDAD_MODIFICADA",
            entidad: "Institucion",
            entidadId: id,
            datosPrevios: { maxAlumnos: colegio.maxAlumnos },
            datosNuevos: { maxAlumnos, alumnosMatriculados: ocupadas },
          },
        });
      }
      return { ocupadas, cambiado: colegio.maxAlumnos !== maxAlumnos };
    });

    const maximo = maximoEfectivo(maxAlumnos);
    return NextResponse.json({
      capacidad: { alumnos: resultado.ocupadas, maximo, disponibles: plazasDisponibles(maximo, resultado.ocupadas) },
      excedido: maximo !== null && resultado.ocupadas > maximo,
      cambiado: resultado.cambiado,
    });
  } catch (e) {
    if (e instanceof ColegioInexistenteError) return noEncontrado("El colegio");
    if (e instanceof ReduccionSinConfirmar) {
      return NextResponse.json(
        {
          error: `El colegio tiene ${e.ocupadas} alumno(s) matriculado(s) y el nuevo tope es ${e.maximo}. Se guardará igualmente si lo confirmas: nadie pierde su matrícula, pero no se admitirán matrículas nuevas hasta que haya plazas.`,
          codigo: "confirmar_reduccion",
          capacidad: { alumnos: e.ocupadas, maximo: e.maximo, disponibles: 0 },
        },
        { status: 409 },
      );
    }
    return fallo(e, "admin/instituciones:capacidad");
  }
}
