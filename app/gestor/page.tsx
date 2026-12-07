import type { Metadata } from "next";

import { auth } from "@/auth";
import { Cabecera } from "@/components/cabecera";
import { PanelGestor } from "@/components/gestor/panel-gestor";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { prisma } from "@/lib/prisma";
import { resumenDelColegio } from "@/lib/gestor/servidor";

export const metadata: Metadata = { title: "Gestión académica" };
export const dynamic = "force-dynamic";

/**
 * /gestor — PANEL DEL GESTOR ACADÉMICO (observación del cliente). El middleware
 * ya limita la zona a GESTOR y SUPERADMIN (`lib/rbac.ts`); el colegio se lee de
 * la base de datos, no de la sesión, igual que en `lib/gestor/api.ts`.
 */
export default async function PaginaGestor() {
  const sesion = await auth();
  const usuario = sesion?.user?.id
    ? await prisma.usuario.findUnique({ where: { id: sesion.user.id }, select: { institucionId: true } })
    : null;

  return (
    <div className="min-h-screen">
      <Cabecera />
      <main className="mx-auto max-w-6xl px-6 py-8">
        {usuario?.institucionId ? (
          <PanelGestor inicial={await resumenDelColegio(usuario.institucionId)} />
        ) : (
          <Card className="mx-auto max-w-3xl">
            <CardHeader>
              <CardTitle>Sin colegio asignado</CardTitle>
              <CardDescription>
                Tu cuenta de gestor académico todavía no está vinculada a ningún colegio. Pide al administrador de la plataforma que te asigne uno.
              </CardDescription>
            </CardHeader>
          </Card>
        )}
      </main>
    </div>
  );
}
