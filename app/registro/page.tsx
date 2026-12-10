import Link from "next/link";
import type { Metadata } from "next";

import { FormularioRegistro } from "@/components/formulario-registro";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { MENSAJE_REGISTRO_CERRADO, registroPublicoAbierto } from "@/lib/registro";

export const metadata: Metadata = { title: "Crear cuenta" };
// La variable se lee en cada petición, no al compilar.
export const dynamic = "force-dynamic";

export default function PaginaRegistro() {
  // Registro público cerrado (10/12/2026): quien llegue por la URL directa ve
  // el aviso, no el formulario. La API también lo rechaza (403).
  if (!registroPublicoAbierto()) {
    return (
      <main className="flex min-h-screen items-center justify-center px-6 py-12">
        <Card className="w-full max-w-md" data-testid="registro-cerrado">
          <CardHeader>
            <CardTitle>Registro cerrado</CardTitle>
            <CardDescription>{MENSAJE_REGISTRO_CERRADO}</CardDescription>
          </CardHeader>
          <CardFooter>
            <Button asChild>
              <Link href="/login">Iniciar sesión</Link>
            </Button>
          </CardFooter>
        </Card>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Crear cuenta de estudiante</CardTitle>
          <CardDescription>
            Al terminar harás una evaluación de cinco preguntas para situar tu
            nivel de partida.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FormularioRegistro />
        </CardContent>
        <CardFooter>
          <p className="text-sm text-muted-foreground">
            ¿Ya tienes cuenta?{" "}
            <Link href="/login" className="font-medium text-primary hover:underline">
              Inicia sesión
            </Link>
          </p>
        </CardFooter>
      </Card>
    </main>
  );
}
