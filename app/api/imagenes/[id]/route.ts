import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/imagenes/[id] — una imagen de apoyo guardada en la base de datos
 * (cuando no hay Supabase Storage; ver lib/imagenes/almacen.ts). El id es
 * imposible de adivinar y cada subida tiene el suyo, así que puede cachearse
 * para siempre. Sólo PNG/JPG/WebP validados por contenido al subirlos.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-z0-9]{10,40}$/.test(id)) return NextResponse.json({ error: "Imagen no encontrada." }, { status: 404 });
  const fila = await prisma.imagenContenido.findUnique({ where: { id }, select: { tipo: true, datos: true } });
  if (!fila) return NextResponse.json({ error: "Imagen no encontrada." }, { status: 404 });

  return new NextResponse(new Uint8Array(fila.datos), {
    headers: {
      "Content-Type": fila.tipo,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
