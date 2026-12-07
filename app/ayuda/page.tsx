import type { Rol } from "@prisma/client";
import type { Metadata } from "next";
import Link from "next/link";

import { auth } from "@/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ETIQUETA_ROL, INICIO_POR_ROL } from "@/lib/rbac";
import { MANUAL, recomendadoPara, rutaPoster, rutaSubtitulos, rutaVideo, tutorialesPara, type Tutorial } from "@/lib/ayuda/tutoriales";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Ayuda y tutoriales · MentorIA Math" };
export const dynamic = "force-dynamic";

function TarjetaVideo({ t, recomendado }: { t: Tutorial; recomendado: boolean }) {
  return (
    <Card
      id={t.clave}
      className={cn("scroll-mt-6 overflow-hidden", recomendado && "border-2 border-blue-600 shadow-md shadow-blue-600/10")}
      data-testid="tutorial"
      data-numero={t.numero}
      data-recomendado={recomendado ? "si" : undefined}
    >
      <video
        controls
        preload="none"
        poster={rutaPoster(t)}
        className="aspect-video w-full bg-black"
        aria-label={`Video ${t.numero}: ${t.titulo}`}
      >
        <source src={rutaVideo(t)} type="video/mp4" />
        {/* Subtítulos disponibles pero apagados al empezar (botón CC del reproductor):
            así no se amontonan con los textos de la propia plataforma que salen en el video. */}
        <track kind="subtitles" srcLang="es" label="Español" src={rutaSubtitulos(t)} />
        Tu navegador no puede reproducir este video. <a href={rutaVideo(t)}>Descárgalo aquí</a>.
      </video>
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="neutro">Video {t.numero}</Badge>
          <Badge variant="contorno">{ETIQUETA_ROL[t.rol]}</Badge>
          {recomendado && (
            <Badge className="border-transparent bg-blue-600 text-white" data-testid="recomendado">
              Recomendado para tu rol
            </Badge>
          )}
          <span className="text-xs text-muted-foreground">{t.duracion}</span>
        </div>
        <CardTitle className="text-lg">{t.titulo}</CardTitle>
        <CardDescription>{t.descripcion}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
          {t.temas.map((tema) => (
            <li key={tema} className="rounded-full border px-2 py-0.5">
              {tema}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Cómo se presenta la lista según los videos que ve cada uno. */
function presentacion(rol: Rol | null): string {
  if (rol === "SUPERADMIN") return "En orden, del 1 al 6: el recorrido completo del administrador, la dirección, los docentes y los estudiantes.";
  if (rol === "ESTUDIANTE" || rol === null) return "Los videos para estudiantes, en orden: desde crear tu cuenta hasta estudiar, practicar y resolver tus tareas.";
  return "En orden: el recorrido de la dirección, los docentes y los estudiantes.";
}

/**
 * /ayuda — la capacitación incrustada en la plataforma: los videotutoriales
 * (con subtítulos) y el manual de usuario en PDF y Word. Cada rol ve sólo los
 * videos que le corresponden (tutorialesPara), siempre en orden porque siguen
 * un mismo caso práctico; los de su propio rol van con un borde azul y la
 * etiqueta «Recomendado para tu rol».
 */
export default async function PaginaAyuda() {
  const sesion = await auth();
  const rol = sesion?.user?.rol ?? null;
  const tutoriales = tutorialesPara(rol);
  const hayRecomendados = tutoriales.some((t) => recomendadoPara(t, rol));

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">Ayuda y tutoriales</h1>
        <p className="text-muted-foreground">
          Videotutoriales cortos y el manual de usuario de MentorIA Math. Todo el recorrido sigue un mismo caso práctico de
          Geometría Analítica: la pendiente y la ecuación de la recta.
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button asChild>
            <a href={MANUAL.pdf} download data-testid="manual-pdf">
              Descargar el manual (PDF)
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href={MANUAL.docx} download data-testid="manual-docx">
              Descargar el manual (Word)
            </a>
          </Button>
          {rol && (
            <Button asChild variant="ghost">
              <Link href={INICIO_POR_ROL[rol]}>Volver a mi panel</Link>
            </Button>
          )}
        </div>
      </div>

      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold">Videotutoriales</h2>
          <p className="text-sm text-muted-foreground">
            {presentacion(rol)}
            {rol && hayRecomendados && (
              <>
                {" "}
                Los de tu rol ({ETIQUETA_ROL[rol]}) van marcados como <span className="font-medium text-blue-700">Recomendado para tu rol</span>.
              </>
            )}
          </p>
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          {tutoriales.map((t) => (
            <TarjetaVideo key={t.clave} t={t} recomendado={recomendadoPara(t, rol)} />
          ))}
        </div>
      </section>
    </div>
  );
}
