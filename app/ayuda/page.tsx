import type { Metadata } from "next";
import Link from "next/link";

import { auth } from "@/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ETIQUETA_ROL, INICIO_POR_ROL } from "@/lib/rbac";
import { MANUAL, ordenarPara, rutaPoster, rutaSubtitulos, rutaVideo, type Tutorial } from "@/lib/ayuda/tutoriales";

export const metadata: Metadata = { title: "Ayuda y tutoriales · MentorIA Math" };
export const dynamic = "force-dynamic";

function TarjetaVideo({ t }: { t: Tutorial }) {
  return (
    <Card id={t.clave} className="scroll-mt-6 overflow-hidden" data-testid="tutorial">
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

/**
 * /ayuda — la capacitación incrustada en la plataforma: los seis videotutoriales
 * (con subtítulos) y el manual de usuario en PDF y Word. Cada usuario ve primero
 * los de su rol; sin sesión, se ven todos.
 */
export default async function PaginaAyuda() {
  const sesion = await auth();
  const rol = sesion?.user?.rol ?? null;
  const { propios, otros } = ordenarPara(rol);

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
        <h2 className="text-xl font-semibold">{rol && otros.length ? `Para ti (${ETIQUETA_ROL[rol]})` : "Videotutoriales"}</h2>
        <div className="grid gap-6 md:grid-cols-2">
          {propios.map((t) => (
            <TarjetaVideo key={t.clave} t={t} />
          ))}
        </div>
      </section>

      {otros.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">Los demás roles</h2>
          <p className="text-sm text-muted-foreground">Para entender el recorrido completo: lo que hacen el administrador, la dirección, los docentes y los estudiantes.</p>
          <div className="grid gap-6 md:grid-cols-2">
            {otros.map((t) => (
              <TarjetaVideo key={t.clave} t={t} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
