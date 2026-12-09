import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { fallo, leerCuerpo } from "@/lib/docente/api";
import { exigirGestor } from "@/lib/gestor/api";
import { contrasenaInicial, importarGestorSchema, leerCsvAlumnos, MAX_FILAS_IMPORTACION } from "@/lib/gestor/esquemas";
import { cifrar, crearAlumno, matricularEnAula } from "@/lib/gestor/servidor";
import { CupoAgotadoError, cuerpoCupoAgotado, reservarCupo } from "@/lib/instituciones/capacidad";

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
            const salida: Resultado[] = [];
            for (const plan of planes) {
              if (plan.tipo === "matricular") {
                const nueva = await matricularEnAula(tx, plan.estudianteId, plan.aula, usuarioId);
                salida.push({ ...plan.base, estado: nueva ? "matriculado" : "ya-matriculado", aula: plan.aula.nombre });
              } else {
                const c = claves.get(plan.base.linea)!;
                const alumno = await crearAlumno(tx, { nombre: plan.fila.nombre, email: plan.fila.email, passwordHash: c.passwordHash }, plan.aula, usuarioId);
                await matricularEnAula(tx, alumno.id, plan.aula, usuarioId);
                salida.push({ ...plan.base, estado: "creado", aula: plan.aula.nombre, password: c.password, generada: c.generada });
              }
            }
            return salida;
          },
          // Un lote de 200 filas son ~1000 consultas: el plazo por defecto (5 s)
          // no basta. El colegio queda bloqueado mientras dura (sólo ESE colegio).
          { maxWait: 10_000, timeout: 50_000 },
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
