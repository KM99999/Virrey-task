import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";

import { Info } from "lucide-react";

import { FormularioLogin } from "@/components/formulario-login";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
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
        <CardFooter className="flex-col items-start gap-1">
          <p className="text-sm text-muted-foreground" data-aviso="sin-cuenta">
            ¿No tienes cuenta? Pide acceso a tu docente o coordinador: las
            cuentas las crea tu colegio.
          </p>
          <p className="text-sm text-muted-foreground">
            ¿Primera vez?{" "}
            <Link href="/ayuda" className="font-medium text-primary hover:underline">
              Mira los tutoriales
            </Link>
          </p>
        </CardFooter>
      </Card>
    </main>
  );
}
