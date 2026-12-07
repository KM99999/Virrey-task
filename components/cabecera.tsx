import Link from "next/link";

import { auth, signOut } from "@/auth";
import { VolverAdmin } from "@/components/admin/volver-admin";
import { LogoColegio } from "@/components/logo-colegio";
import { Button } from "@/components/ui/button";
import { institucionDeUsuario, type InstitucionVisible } from "@/lib/instituciones/datos";
import { ETIQUETA_ROL, INICIO_POR_ROL } from "@/lib/rbac";

/**
 * El colegio del usuario (logo y nombre) para la cabecera. Director, docente
 * y alumno lo ven siempre; el superadministrador, no —su panel abarca todos
 * los colegios—. Un fallo al consultarlo deja la cabecera sin colegio, nunca
 * la página sin cabecera.
 */
async function colegioDe(id: string, rol: Parameters<typeof institucionDeUsuario>[1]): Promise<InstitucionVisible | null> {
  if (rol === "SUPERADMIN") return null;
  try {
    return await institucionDeUsuario(id, rol);
  } catch {
    return null;
  }
}

export async function Cabecera() {
  const sesion = await auth();
  if (!sesion?.user) return null;

  const { name, rol } = sesion.user;
  const colegio = await colegioDe(sesion.user.id, rol);

  return (
    <header className="border-b">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <Link href={INICIO_POR_ROL[rol]} className="shrink-0 font-semibold tracking-tight">
            MentorIA Math
          </Link>
          {colegio && (
            <div className="flex min-w-0 items-center gap-2 border-l pl-3" data-testid="colegio-cabecera">
              <LogoColegio url={colegio.logoUrl} nombre={colegio.nombre} className="h-9 w-9" />
              <span className="truncate text-sm font-medium text-muted-foreground">{colegio.nombre}</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-4">
          {rol === "SUPERADMIN" && <VolverAdmin />}
          {/* «Ayuda» va a la altura del nombre (misma línea base), no centrado
              entre el nombre y el rol; «Salir» sí queda centrado con el bloque. */}
          <div className="flex items-baseline gap-4">
            <Link href="/ayuda" className="text-sm font-medium text-muted-foreground hover:text-foreground" data-testid="enlace-ayuda">
              Ayuda
            </Link>
            <div className="text-right text-sm leading-tight" data-testid="usuario-cabecera">
              <p className="font-medium">{name}</p>
              <p className="text-muted-foreground">{ETIQUETA_ROL[rol]}</p>
            </div>
          </div>
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/login" });
            }}
          >
            <Button type="submit" variant="outline" size="sm">
              Salir
            </Button>
          </form>
        </div>
      </div>
    </header>
  );
}
