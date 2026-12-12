import { NextResponse } from "next/server";

import { fallo } from "@/lib/docente/api";
import { exigirGestor } from "@/lib/gestor/api";
import { resumenDelColegio } from "@/lib/gestor/servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/gestor/resumen — aulas, docentes y alumnos del colegio (sin notas). */
export async function GET() {
  const permiso = await exigirGestor();
  if (!permiso.ok) return permiso.respuesta;
  try {
    return NextResponse.json(await resumenDelColegio(permiso.quien.institucionId));
  } catch (e) {
    return fallo(e, "gestor/resumen");
  }
}
