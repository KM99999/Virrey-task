import { redirect } from "next/navigation";
import type { Metadata } from "next";

import { auth } from "@/auth";
import { Cabecera } from "@/components/cabecera";
import { NavegacionAdmin } from "@/components/admin/navegacion";
import { RevisionCurricular } from "@/components/admin/revision/revision-curricular";
import { cargarCapitulo, listarCapitulos } from "@/lib/revision/fuentes";

export const metadata: Metadata = { title: "Revisión curricular · Administración" };
export const dynamic = "force-dynamic";

/**
 * Revisión curricular (T8, primera versión demostrable): tres pestañas
 * —Metadatos CNEB, Métodos / Procedimientos, Ejercicios— sobre un capítulo.
 *
 * Sólo SUPERADMIN: lo comprueba el middleware (`/admin`) y, otra vez, esta
 * página en el servidor antes de leer nada. No publica ni escribe en la base
 * de datos; ver `lib/revision/*` e `ingesta/T8_1_FLUJO_VALIDACION_PUBLICACION.md`.
 */
export default async function PaginaRevisionCurricular({
  searchParams,
}: {
  searchParams: Promise<{ capitulo?: string | string[] }>;
}) {
  const sesion = await auth();
  if (!sesion?.user || sesion.user.rol !== "SUPERADMIN") redirect("/login");

  const { capitulo } = await searchParams;
  const opciones = await listarCapitulos();
  const pedido = typeof capitulo === "string" ? capitulo : opciones[0]?.id;
  const seleccionado = pedido ? await cargarCapitulo(pedido) : null;

  return (
    <div className="min-h-screen">
      <Cabecera />
      <NavegacionAdmin />
      <main className="mx-auto max-w-6xl space-y-6 px-6 py-10">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold tracking-tight">Revisión curricular</h1>
          <p className="text-muted-foreground">
            Revisa un capítulo antes de que llegue a los alumnos: metadatos CNEB, métodos y procedimientos, y ejercicios con
            su vista previa matemática y su validación. Desde esta pantalla no se publica nada.
          </p>
        </div>
        <RevisionCurricular
          key={seleccionado?.id ?? "ninguno"}
          opciones={opciones}
          capitulo={seleccionado}
          pedido={typeof capitulo === "string" ? capitulo : null}
        />
      </main>
    </div>
  );
}
