import NextAuth from "next-auth";
import { NextResponse } from "next/server";

import { authConfig } from "@/auth.config";
import { INICIO_POR_ROL, puedeAcceder, zonaDe } from "@/lib/rbac";

// El middleware corre en el edge: usa sólo authConfig, sin Prisma ni bcrypt.
const { auth } = NextAuth(authConfig);

export default auth((req) => {
  const { pathname } = req.nextUrl;
  const usuario = req.auth?.user;
  const zona = zonaDe(pathname);

  // Registro público CERRADO (T10): /registro ya no existe para nadie. Con o
  // sin sesión se va al login, que enseña el aviso de contacto (o, con sesión,
  // reenvía a la zona del rol).
  if (pathname === "/registro" || pathname.startsWith("/registro/")) {
    const destino = new URL("/login", req.nextUrl);
    destino.searchParams.set("aviso", "registro-cerrado");
    return NextResponse.redirect(destino);
  }

  // Ruta pública: pasa.
  if (!zona) {
    // Salvo /login, que no tiene sentido con la sesión ya abierta.
    if (pathname === "/login" && usuario) {
      return NextResponse.redirect(
        new URL(INICIO_POR_ROL[usuario.rol], req.nextUrl),
      );
    }
    return NextResponse.next();
  }

  // Zona protegida sin sesión: al login, recordando a dónde quería ir.
  if (!usuario) {
    const destino = new URL("/login", req.nextUrl);
    destino.searchParams.set("volverA", pathname);
    return NextResponse.redirect(destino);
  }

  // Zona protegida con un rol que no corresponde: se le devuelve a SU zona, no
  // se le muestra un 403 anónimo que no le dice qué hacer.
  if (!puedeAcceder(usuario.rol, pathname)) {
    return NextResponse.redirect(
      new URL(INICIO_POR_ROL[usuario.rol], req.nextUrl),
    );
  }

  return NextResponse.next();
});

export const config = {
  // Se excluyen assets estáticos y la propia API de autenticación.
  matcher: ["/((?!api/auth|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
