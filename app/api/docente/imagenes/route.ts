import { NextResponse } from "next/server";

import { exigirDocente, fallo } from "@/lib/docente/api";
import { guardarImagen } from "@/lib/imagenes/almacen";
import { TAMANO_MAXIMO_IMAGEN, validarImagen } from "@/lib/imagenes/validar";
import { permiteIntento } from "@/lib/seguridad/limite-tasa";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/docente/imagenes — sube UNA imagen de apoyo (campo `imagen` de un
 * multipart/form-data) y devuelve su URL. El editor la enseña en vista previa
 * y sólo queda vinculada al procedimiento o al ejercicio cuando el docente
 * guarda. PNG, JPG o WebP de hasta 2 MB, comprobado por el contenido.
 */
export async function POST(req: Request) {
  const permiso = await exigirDocente({ escritura: true });
  if (!permiso.ok) return permiso.respuesta;

  const tasa = permiteIntento(`imagenes:${permiso.quien.usuarioId}`, 60, 10 * 60_000);
  if (!tasa.permitido) return NextResponse.json({ error: "Demasiadas subidas seguidas. Espera un momento." }, { status: 429 });

  // Un cuerpo enorme se corta antes de leerlo entero.
  const largo = Number(req.headers.get("content-length") ?? 0);
  if (largo > TAMANO_MAXIMO_IMAGEN + 64 * 1024) {
    return NextResponse.json({ error: "La imagen pesa más de 2 MB. Redúcela e inténtalo de nuevo." }, { status: 413 });
  }

  let archivo: FormDataEntryValue | null;
  try {
    archivo = (await req.formData()).get("imagen");
  } catch {
    return NextResponse.json({ error: "Envía la imagen como formulario (campo «imagen»)." }, { status: 400 });
  }
  if (!archivo || typeof archivo === "string") return NextResponse.json({ error: "Falta la imagen." }, { status: 400 });

  try {
    const bytes = new Uint8Array(await archivo.arrayBuffer());
    const v = validarImagen(bytes);
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 422 });
    const url = await guardarImagen(bytes, v.tipo, { usuarioId: permiso.quien.usuarioId, institucionId: permiso.quien.institucionId ?? null });
    return NextResponse.json({ url, tipo: v.tipo, bytes: bytes.length }, { status: 201 });
  } catch (e) {
    return fallo(e, "docente/imagenes:subir");
  }
}
