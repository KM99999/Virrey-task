import { Suspense } from "react";
import type { Metadata } from "next";

import { Info } from "lucide-react";

import { FormularioLogin } from "@/components/formulario-login";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const metadata: Metadata = { title: "Iniciar sesión" };

export default async function PaginaLogin({
  searchParams,
}: {
  searchParams: Promise<{ aviso?: string | string[] }>;
}) {
  // Quien llega desde un enlace antiguo de registro ve por qué no puede
  // crearse la cuenta (T10: login cerrado, sólo cuentas asignadas).
  const { aviso } = await searchParams;
  const registroCerrado = aviso === "registro-cerrado";

  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Iniciar sesión</CardTitle>
          <CardDescription>
            Accede con tu correo y contraseña.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {registroCerrado && (
            <Alert data-aviso="registro-cerrado">
              <Info className="h-4 w-4" />
              <AlertDescription>
                El registro público está cerrado. Tu cuenta la crea tu colegio:
                pide acceso a tu docente o coordinador.
              </AlertDescription>
            </Alert>
          )}
          {/* useSearchParams obliga a un límite de Suspense en Next 15. */}
          <Suspense fallback={<p className="text-sm text-muted-foreground">Cargando…</p>}>
            <FormularioLogin />
          </Suspense>
        </CardContent>
        {/* Sin «¿No tienes cuenta?» ni «Mira los tutoriales» (ronda 7,
            10/12/2026): el registro está cerrado (T10) y /ayuda se abre desde
            la cabecera, ya con sesión. */}
      </Card>
    </main>
  );
}
