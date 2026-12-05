import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { exigirSuperadmin } from "@/lib/admin/api";
import { fallo, noEncontrado } from "@/lib/docente/api";
import { guardarLogo, quitarLogo, validarLogo, type ArchivoLogo } from "@/lib/instituciones/logo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const error = (mensaje: string, status = 400) => NextResponse.json({ error: mensaje }, { status });

async function leerArchivo(valor: FormDataEntryValue | null): Promise<Uint8Array | null> {
  if (!valor || typeof valor === "string") return null;
  return new Uint8Array(await valor.arrayBuffer());
}

/**
 * POST /api/admin/instituciones/[id]/logo — sube o REEMPLAZA el logo
 * (multipart/form-data): `logo` (PNG, JPG o SVG, máx. 2 MB) y, si es SVG,
 * `pdf` (su copia en PNG para los reportes, que dibuja el navegador).
 * El tipo se comprueba por el contenido del archivo, no por su nombre.
 *
 * DELETE — quita el logo (vuelve el icono institucional por defecto).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const permiso = await exigirSuperadmin();
  if (!permiso.ok) return permiso.respuesta;
  const { id } = await params;

  let formulario: FormData;
  try {
    formulario = await req.formData();
  } catch {
    return error("Envía el logo como formulario (multipart/form-data) en el campo «logo».");
  }

  const bytes = await leerArchivo(formulario.get("logo"));
  if (!bytes) return error("Falta el archivo del logo.");
  const v = validarLogo(bytes);
  if (!v.ok) return error(v.error);
  const original: ArchivoLogo = { bytes, tipo: v.tipo };

  let paraPdf: ArchivoLogo | null = null;
  if (v.tipo === "image/svg+xml") {
    const png = await leerArchivo(formulario.get("pdf"));
    if (png) {
      const vp = validarLogo(png);
      if (vp.ok && vp.tipo === "image/png") paraPdf = { bytes: png, tipo: "image/png" };
    }
  }

  try {
    const existe = await prisma.institucion.findUnique({ where: { id }, select: { id: true } });
    if (!existe) return noEncontrado("El colegio");
    const logo = await guardarLogo(id, original, paraPdf);
    return NextResponse.json({ ...logo, tipo: original.tipo, paraPdf: Boolean(paraPdf) || original.tipo !== "image/svg+xml" });
  } catch (e) {
    return fallo(e, "admin/instituciones:logo");
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const permiso = await exigirSuperadmin();
  if (!permiso.ok) return permiso.respuesta;
  const { id } = await params;

  try {
    const existe = await prisma.institucion.findUnique({ where: { id }, select: { id: true } });
    if (!existe) return noEncontrado("El colegio");
    await quitarLogo(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fallo(e, "admin/instituciones:quitar-logo");
  }
}
