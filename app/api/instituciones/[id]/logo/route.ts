import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/instituciones/[id]/logo — el logo de un colegio cuando se guarda
 * en la base de datos (sin Supabase Storage; ver lib/instituciones/logo.ts).
 *
 * Público, como lo es cualquier logo: se ve en la cabecera de todos los
 * usuarios del colegio. La URL lleva `?v=` con el momento de la subida, así
 * que puede cachearse para siempre: al reemplazar el logo cambia la URL.
 * Un SVG se sirve con una CSP que le impide ejecutar nada aunque se abra suelto.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fila = await prisma.logoInstitucion.findUnique({ where: { institucionId: id }, select: { tipo: true, datos: true } });
  if (!fila) return NextResponse.json({ error: "Este colegio no tiene logo." }, { status: 404 });

  return new NextResponse(new Uint8Array(fila.datos), {
    headers: {
      "Content-Type": fila.tipo,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
    },
  });
}
