import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { fallo, leerCuerpo } from "@/lib/docente/api";
import { exigirGestor } from "@/lib/gestor/api";
import { contrasenaInicial, importarGestorSchema, leerCsvAlumnos, MAX_FILAS_IMPORTACION } from "@/lib/gestor/esquemas";
import { cifrar, crearAlumno, matricularEnAula } from "@/lib/gestor/servidor";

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
 * Cada fila va en su propia transacción: una fila mala no deshace las buenas, y
 * la respuesta dice qué pasó con cada una. Las contraseñas generadas se
 * devuelven UNA vez, para que el gestor descargue las credenciales.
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
      try {
        const existente = await prisma.usuario.findUnique({ where: { email: fila.email }, select: { id: true, rol: true } });
        if (existente) {
          if (existente.rol !== "ESTUDIANTE") {
            resultados.push({ ...base, estado: "error", error: "Ese correo es de una cuenta que no es de alumno." });
            continue;
          }
          const nueva = await prisma.$transaction((tx) => matricularEnAula(tx, existente.id, aula, usuarioId));
          resultados.push({ ...base, estado: nueva ? "matriculado" : "ya-matriculado", aula: aula.nombre });
          continue;
        }
        const password = fila.password ?? contrasenaInicial();
        const passwordHash = await cifrar(password);
        await prisma.$transaction(async (tx) => {
          const alumno = await crearAlumno(tx, { nombre: fila.nombre, email: fila.email, passwordHash }, aula, usuarioId);
          await matricularEnAula(tx, alumno.id, aula, usuarioId);
        });
        resultados.push({ ...base, estado: "creado", aula: aula.nombre, password, generada: fila.password === null });
      } catch (e) {
        resultados.push({ ...base, estado: "error", error: e instanceof Error && /Unique/i.test(e.message) ? "Ese correo ya se registró mientras se importaba." : "No se pudo guardar esta fila." });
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
