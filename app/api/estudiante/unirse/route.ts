import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { explicarFalloDeBaseDeDatos } from "@/lib/errores-bd";
import { unirseSchema } from "@/lib/docente/aulas";
import { permiteIntento, segundosParaReintentar } from "@/lib/seguridad/limite-tasa";
import { CupoAgotadoError, MENSAJE_PLAZO_AGOTADO, cuerpoCupoAgotadoAlumno, esPlazoDeTransaccionAgotado, reservarCupo } from "@/lib/instituciones/capacidad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * EL ALUMNO SE MATRICULA CON UN CÓDIGO (HITO 3).
 *
 * El código lo reparte el docente —de la pizarra del aula física, o por
 * enlace `/estudiante/unirse?codigo=…`—. Aquí sólo se valida y se crea la
 * matrícula; la jerarquía entera (colegio, aula, docente) ya existe, el
 * alumno se limita a engancharse a ella.
 */
export async function POST(req: Request) {
  const sesion = await auth();
  if (!sesion?.user) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }
  if (sesion.user.rol !== "ESTUDIANTE") {
    return NextResponse.json(
      { error: "Sólo un alumno puede matricularse en un aula." },
      { status: 403 },
    );
  }

  // Tope de 5 intentos por minuto (corrección HITO 4): sin esto, un código de
  // acceso alfanumérico corto se puede barrer por fuerza bruta probando
  // combinaciones. Se cuenta POR ALUMNO en sesión, no por IP —la ruta ya
  // exige sesión, así que es la identidad más fiable que hay, y evita que una
  // red compartida (un aula de verdad, con varios alumnos detrás del mismo
  // NAT del colegio) se castigue entre sí por error.
  const limite = permiteIntento(`unirse:${sesion.user.id}`, 5, 60_000);
  if (!limite.permitido) {
    return NextResponse.json(
      { error: "Demasiados intentos. Espera un momento antes de volver a probar un código." },
      { status: 429, headers: { "Retry-After": String(segundosParaReintentar(limite.reintentarEnMs)) } },
    );
  }

  let cuerpo: unknown;
  try {
    cuerpo = await req.json();
  } catch {
    return NextResponse.json({ error: "El cuerpo de la petición no es JSON válido." }, { status: 400 });
  }

  const parsed = unirseSchema.safeParse(cuerpo);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Código no válido." },
      { status: 400 },
    );
  }

  try {
    const aula = await prisma.aula.findUnique({
      where: { codigoAcceso: parsed.data.codigoAcceso },
      include: { institucion: { select: { nombre: true } }, docente: { select: { nombre: true } } },
    });

    if (!aula || !aula.activa) {
      return NextResponse.json(
        { error: "Ese código no corresponde a ningún aula activa. Revísalo con tu profesor." },
        { status: 404 },
      );
    }

    const yaMatriculado = await prisma.matricula.findUnique({
      where: { aulaId_estudianteId: { aulaId: aula.id, estudianteId: sesion.user.id } },
    });
    if (yaMatriculado) {
      return NextResponse.json(
        { error: "Ya estás matriculado en esta aula." },
        { status: 409 },
      );
    }

    // `origen` explícito, aunque coincida con el default del esquema: deja a
    // la vista, sin tener que ir a mirar `schema.prisma`, que ÉSTA es la
    // única vía que de verdad produce CODIGO_INVITACION (ver `OrigenMatricula`).
    // T11: matrícula y grado en UNA transacción con la plaza reservada
    // (colegio bloqueado): un código de aula no es una puerta trasera al tope.
    const estudianteId = sesion.user.id;
    await prisma.$transaction(async (tx) => {
      await reservarCupo(tx, aula.institucionId, { existentes: [estudianteId] });
      await tx.matricula.create({
        data: { aulaId: aula.id, estudianteId, origen: "CODIGO_INVITACION" },
      });

      // Mismo autocompletado de grado que `POST /api/admin/matriculas`: si el
      // aula declara etapa y el alumno todavía no tiene una propia, se la
      // completa con la del aula a la que se acaba de unir.
      if (aula.etapa) {
        await tx.perfilEstudiante.updateMany({
          where: { usuarioId: estudianteId, etapa: null },
          data: { etapa: aula.etapa, curso: aula.grado },
        });
      }
    });

    return NextResponse.json(
      {
        ok: true,
        aula: {
          nombre: aula.nombre,
          grado: aula.grado,
          seccion: aula.seccion,
          institucion: aula.institucion.nombre,
          docente: aula.docente?.nombre ?? "Sin asignar",
        },
      },
      { status: 201 },
    );
  } catch (e) {
    if (e instanceof CupoAgotadoError) return NextResponse.json(cuerpoCupoAgotadoAlumno(), { status: 409 });
    if (esPlazoDeTransaccionAgotado(e)) {
      return NextResponse.json({ error: MENSAJE_PLAZO_AGOTADO, codigo: "tiempo_agotado" }, { status: 503 });
    }
    // Dos peticiones simultáneas del mismo alumno a la misma aula: la segunda
    // choca con @@unique([aulaId, estudianteId]). Es el mismo caso que el
    // «ya matriculado» de arriba, no un fallo del servidor.
    if ((e as { code?: unknown } | null)?.code === "P2002") {
      return NextResponse.json({ error: "Ya estás matriculado en esta aula." }, { status: 409 });
    }
    const infra = explicarFalloDeBaseDeDatos(e);
    if (infra) {
      console.error(`[estudiante/unirse] ${infra.registro}`);
      return NextResponse.json({ error: infra.mensaje }, { status: infra.status });
    }
    console.error("[estudiante/unirse] fallo al matricular:", e);
    return NextResponse.json({ error: "No se pudo completar la matrícula." }, { status: 500 });
  }
}
