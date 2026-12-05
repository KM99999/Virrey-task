import { redirect } from "next/navigation";
import type { Metadata } from "next";

import { auth } from "@/auth";
import { Cabecera } from "@/components/cabecera";
import { NavegacionAdmin } from "@/components/admin/navegacion";
import { GestorColegios } from "@/components/admin/gestor-colegios";

export const metadata: Metadata = { title: "Colegios · Administración" };
export const dynamic = "force-dynamic";

/**
 * Registro y edición de colegios: nombre, código del Ministerio, ubicación
 * (Ubigeo: departamento, provincia y distrito), dirección exacta y logo. El
 * logo y el nombre se muestran en la cabecera de los usuarios del colegio y
 * en el membrete de sus reportes PDF.
 */
export default async function PaginaColegios({ searchParams }: { searchParams: Promise<{ nuevo?: string }> }) {
  const sesion = await auth();
  if (!sesion?.user || sesion.user.rol !== "SUPERADMIN") redirect("/login");
  const { nuevo } = await searchParams;

  return (
    <div className="min-h-screen">
      <Cabecera />
      <NavegacionAdmin />
      <main className="mx-auto max-w-6xl space-y-6 px-6 py-10">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold tracking-tight">Colegios</h1>
          <p className="text-muted-foreground">
            Registra cada institución con su ubicación, su dirección y su logo: se verán en la cabecera de sus
            usuarios y en el membrete de sus reportes.
          </p>
        </div>

        <GestorColegios abrirAlta={nuevo === "1"} />
      </main>
    </div>
  );
}
