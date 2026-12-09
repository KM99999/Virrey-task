import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { fallo, leerCuerpo } from "@/lib/docente/api";
import { exigirGestor } from "@/lib/gestor/api";
import { contrasenaInicial, importarGestorSchema, leerCsvAlumnos, MAX_FILAS_IMPORTACION } from "@/lib/gestor/esquemas";
import { cifrar } from "@/lib/gestor/servidor";
import { CupoAgotadoError, cuerpoCupoAgotado, esPlazoDeTransaccionAgotado, reservarCupo } from "@/lib/instituciones/capacidad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Cifrar contraseñas es lento a propósito (bcrypt): 200 filas necesitan su tiempo.
export const maxDuration = 60;

type Resultado =
  | { linea: number; email: string; nombre: string; estado: "creado"; aula: string; password: string; generada: boolean }
  | { linea: number; email: string; nombre: string; estado: "matriculado" | "ya-matriculado"; aula: string }
  | { linea: number; email: string; nombre: string; estado: "error"; error: string };

/**
 * POST /api/gestor/importar — importa alumnos desde un CSV (nombre, correo,
 * contraseña opcional, aula opcional: código de acceso o nombre).
 *
 *   · correo nuevo            → se crea la cuenta y se matricula;
 *   · correo de un alumno     → se matricula (su contraseña no se toca);
 *   · correo de otro rol      → error en esa fila, sin tocar nada.
 *
 * Las filas que no se pueden importar (aula inexistente o inactiva, correo de
 * otro rol, formato) se informan como error y no impiden importar las demás;
 * la respuesta dice qué pasó con cada una. Las contraseñas generadas se
 * devuelven UNA vez, para que el gestor descargue las credenciales.
 *
 * CAPACIDAD (T11): el lote se PLANIFICA entero antes de escribir nada; luego
 * todas las filas válidas se escriben en UNA transacción que primero reserva
 * las plazas con el colegio bloqueado. Si el lote no cabe en `max_alumnos`,
 * se rechaza entero (409) y no se crea ni matricula a nadie: no se recorta el
 * lote en silencio. Cuentan como plazas nuevas sólo los alumnos que aún no
 * son del colegio (los ya matriculados en otra aula del colegio no; un correo
 * repetido en el archivo ya es error de fila y no se cuenta dos veces). Si
 * algo falla a mitad de la escritura (p. ej. un correo que otra persona
 * registró mientras tanto), se deshace el lote entero.
 */
export async function POST(req: Request) {
  const permiso = await exigirGestor();
  if (!permiso.ok) return permiso.respuesta;
  const cuerpo = await leerCuerpo(req, importarGestorSchema);
  if (!cuerpo.ok) return cuerpo.respuesta;
  const { institucionId, usuarioId } = permiso.quien;

  try {
    const { filas, errores } = leerCsvAlumnos(cuerpo.datos.csv);
    if (filas.length + errores.length === 0) return NextResponse.json({ error: "El archivo no tiene filas de alumnos." }, { status: 400 });
    if (filas.length > MAX_FILAS_IMPORTACION) {
      return NextResponse.json({ error: `Como máximo ${MAX_FILAS_IMPORTACION} alumnos por archivo; divide el archivo e impórtalo en partes.` }, { status: 400 });
    }

    const aulas = await prisma.aula.findMany({
      where: { institucionId },
      select: { id: true, nombre: true, codigoAcceso: true, activa: true, etapa: true, grado: true },
    });
    const porDefecto = cuerpo.datos.aulaId ? aulas.find((a) => a.id === cuerpo.datos.aulaId) ?? null : null;
    if (cuerpo.datos.aulaId && !porDefecto) return NextResponse.json({ error: "Esa aula no es de tu colegio." }, { status: 404 });
    const buscarAula = (texto: string | null) => {
      if (!texto) return porDefecto;
      const t = texto.trim().toLowerCase();
      return aulas.find((a) => a.codigoAcceso.toLowerCase() === t) ?? aulas.find((a) => a.nombre.trim().toLowerCase() === t) ?? null;
    };

    const resultados: Resultado[] = errores.map((e) => ({ linea: e.linea, email: "", nombre: "", estado: "error" as const, error: e.error }));

    // ── 1. Planificar (sin escribir) ──────────────────────────────────────
    type Plan =
      | { tipo: "crear"; base: { linea: number; email: string; nombre: string }; fila: (typeof filas)[number]; aula: NonNullable<ReturnType<typeof buscarAula>> }
      | { tipo: "matricular"; base: { linea: number; email: string; nombre: string }; estudianteId: string; aula: NonNullable<ReturnType<typeof buscarAula>> };
    const planes: Plan[] = [];
    const existentes = new Map(
      (
        await prisma.usuario.findMany({
          where: { email: { in: filas.map((f) => f.email) } },
          select: { id: true, rol: true, email: true },
        })
      ).map((u) => [u.email, u]),
    );
    for (const fila of filas) {
      const base = { linea: fila.linea, email: fila.email, nombre: fila.nombre };
      const aula = buscarAula(fila.aula);
      if (!aula) {
        resultados.push({ ...base, estado: "error", error: fila.aula ? `No hay ningún aula «${fila.aula}» en el colegio.` : "La fila no dice el aula y no elegiste una por defecto." });
        continue;
      }
      if (!aula.activa) {
        resultados.push({ ...base, estado: "error", error: `El aula ${aula.nombre} está inactiva.` });
        continue;
      }
      const existente = existentes.get(fila.email);
      if (existente && existente.rol !== "ESTUDIANTE") {
        resultados.push({ ...base, estado: "error", error: "Ese correo es de una cuenta que no es de alumno." });
        continue;
      }
      planes.push(existente ? { tipo: "matricular", base, estudianteId: existente.id, aula } : { tipo: "crear", base, fila, aula });
    }

    // ── 2. Cifrar fuera de la transacción (bcrypt es lento a propósito) ────
    const claves = new Map<number, { password: string; passwordHash: string; generada: boolean }>();
    for (const plan of planes) {
      if (plan.tipo !== "crear") continue;
      const password = plan.fila.password ?? contrasenaInicial();
      claves.set(plan.base.linea, { password, passwordHash: await cifrar(password), generada: plan.fila.password === null });
    }

    // ── 3. Reservar plazas y escribir: todo o nada ────────────────────────
    if (planes.length > 0) {
      try {
        const escritos = await prisma.$transaction(
          async (tx) => {
            await reservarCupo(tx, institucionId, {
              nuevasCuentas: planes.filter((p) => p.tipo === "crear").length,
              existentes: planes.flatMap((p) => (p.tipo === "matricular" ? [p.estudianteId] : [])),
            });
            // Escritura POR CONJUNTOS (T11.1): un número fijo de consultas sea
            // cual sea el tamaño del lote, en vez de ~6 por fila, para tener el
            // colegio bloqueado el menor tiempo posible. Deja exactamente lo
            // mismo que `crearAlumno` + `matricularEnAula` fila a fila: cuenta,
            // perfil con el grado del aula, matrícula GESTOR, grado del perfil
            // de los alumnos existentes que aún no lo tenían y la auditoría.
            const crear = planes.flatMap((p) => (p.tipo === "crear" ? [p] : []));
            const matricular = planes.flatMap((p) => (p.tipo === "matricular" ? [p] : []));
            const clavePar = (aulaId: string, estudianteId: string) => `${aulaId}|${estudianteId}`;

            const yaMatriculados = new Set(
              matricular.length === 0
                ? []
                : (
                    await tx.matricula.findMany({
                      where: { OR: matricular.map((p) => ({ aulaId: p.aula.id, estudianteId: p.estudianteId })) },
                      select: { aulaId: true, estudianteId: true },
                    })
                  ).map((m) => clavePar(m.aulaId, m.estudianteId)),
            );

            const nuevos =
              crear.length === 0
                ? []
                : await tx.usuario.createManyAndReturn({
                    data: crear.map((p) => ({ nombre: p.fila.nombre, email: p.fila.email, passwordHash: claves.get(p.base.linea)!.passwordHash, rol: "ESTUDIANTE" as const })),
                    select: { id: true, email: true },
                  });
            const idPorEmail = new Map(nuevos.map((u) => [u.email, u.id]));
            if (crear.length > 0) {
              await tx.perfilEstudiante.createMany({
                data: crear.map((p) => ({ usuarioId: idPorEmail.get(p.fila.email)!, etapa: p.aula.etapa ?? null, curso: p.aula.etapa ? p.aula.grado : null, metadatos: {} })),
              });
            }

            const aMatricular = [
              ...crear.map((p) => ({ aula: p.aula, estudianteId: idPorEmail.get(p.fila.email)!, existente: false })),
              ...matricular.filter((p) => !yaMatriculados.has(clavePar(p.aula.id, p.estudianteId))).map((p) => ({ aula: p.aula, estudianteId: p.estudianteId, existente: true })),
            ];
            const matriculas =
              aMatricular.length === 0
                ? []
                : await tx.matricula.createManyAndReturn({
                    data: aMatricular.map((m) => ({ aulaId: m.aula.id, estudianteId: m.estudianteId, origen: "GESTOR" as const, creadoPorId: usuarioId })),
                    select: { id: true, aulaId: true, estudianteId: true },
                  });

            // Grado del perfil (regla de matricularEnAula): sólo alumnos que YA
            // existían, sólo si el aula declara etapa y el perfil no tiene una.
            const porAula = new Map<string, { aula: (typeof aMatricular)[number]["aula"]; ids: string[] }>();
            for (const m of aMatricular) {
              if (!m.existente || !m.aula.etapa) continue;
              const g = porAula.get(m.aula.id) ?? { aula: m.aula, ids: [] };
              g.ids.push(m.estudianteId);
              porAula.set(m.aula.id, g);
            }
            for (const { aula, ids } of porAula.values()) {
              await tx.perfilEstudiante.updateMany({ where: { usuarioId: { in: ids }, etapa: null }, data: { etapa: aula.etapa, curso: aula.grado } });
            }

            const auditoria = [
              ...nuevos.map((u) => ({ usuarioId, accion: "USUARIO_CREADO", entidad: "Usuario", entidadId: u.id, datosNuevos: { rol: "ESTUDIANTE", email: u.email, por: "GESTOR" } })),
              ...matriculas.map((m) => ({ usuarioId, accion: "MATRICULA_CREADA", entidad: "Matricula", entidadId: m.id, datosNuevos: { estudianteId: m.estudianteId, aulaId: m.aulaId, origen: "GESTOR" } })),
            ];
            if (auditoria.length > 0) await tx.logAuditoria.createMany({ data: auditoria });

            const salida: Resultado[] = planes.map((plan) => {
              if (plan.tipo === "matricular") {
                const ya = yaMatriculados.has(clavePar(plan.aula.id, plan.estudianteId));
                return { ...plan.base, estado: ya ? ("ya-matriculado" as const) : ("matriculado" as const), aula: plan.aula.nombre };
              }
              const c = claves.get(plan.base.linea)!;
              return { ...plan.base, estado: "creado" as const, aula: plan.aula.nombre, password: c.password, generada: c.generada };
            });
            return salida;
          },
          // Escritura por conjuntos: ~10 consultas sea cual sea el lote. El plazo
          // amplio cubre la espera por el bloqueo si otra matrícula del MISMO
          // colegio lo tiene; colegios distintos no se esperan entre sí.
          { maxWait: 10_000, timeout: 30_000 },
        );
        resultados.push(...escritos);
      } catch (e) {
        if (e instanceof CupoAgotadoError) {
          return NextResponse.json(
            {
              ...cuerpoCupoAgotado(e),
              filasValidas: planes.length,
              alumnosNuevosEnElLote: e.evaluacion.solicitadas,
              erroresDeFila: resultados,
            },
            { status: 409 },
          );
        }
        if (esPlazoDeTransaccionAgotado(e)) {
          return NextResponse.json(
            { error: "La importación tardó demasiado y se deshizo entera: no se importó a nadie. Vuelve a intentarlo en unos segundos o divide el archivo.", codigo: "tiempo_agotado" },
            { status: 503 },
          );
        }
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
          return NextResponse.json(
            { error: "Un correo del archivo se registró mientras se importaba. No se importó nada: vuelve a importar el archivo." },
            { status: 409 },
          );
        }
        throw e;
      }
    }

    resultados.sort((a, b) => a.linea - b.linea);
    const cuenta = (estado: Resultado["estado"]) => resultados.filter((r) => r.estado === estado).length;
    return NextResponse.json({
      resultados,
      resumen: { creados: cuenta("creado"), matriculados: cuenta("matriculado"), yaMatriculados: cuenta("ya-matriculado"), errores: cuenta("error") },
    });
  } catch (e) {
    return fallo(e, "gestor/importar");
  }
}
