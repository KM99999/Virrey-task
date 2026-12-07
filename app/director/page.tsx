import type { Metadata } from "next";
import Link from "next/link";

import { auth } from "@/auth";
import { Cabecera } from "@/components/cabecera";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { prisma } from "@/lib/prisma";
import { obtenerResumenInstitucional } from "@/lib/director/datos";

export const metadata: Metadata = { title: "Panel institucional" };
export const dynamic = "force-dynamic";

/**
 * /director — PANEL INSTITUCIONAL (HITO 3).
 *
 * «Vista protegida exclusiva para usuarios con role === DIRECTOR.» El
 * middleware ya corta el acceso por zona (`lib/rbac.ts`); aquí además se
 * comprueba que la cuenta tenga un colegio asignado, porque sin institución
 * no hay nada que resumir —y decirlo es mejor que enseñar una tabla vacía
 * que parece un colegio sin una sola aula—.
 *
 * El cálculo en sí —qué cuenta como "esperado" y cómo sale la tasa de
 * entrega— vive en `lib/director/resumen.ts`, separado de esta consulta y
 * comprobado aparte con datos de mentira (ver qa/hito3.mjs).
 */
export default async function PaginaDirector() {
  const sesion = await auth();
  const institucionId = sesion?.user?.institucionId ?? null;

  if (!institucionId) {
    // Un SUPERADMIN que entra aquí a PREVISUALIZAR el panel (p. ej. desde el
    // enlace "Panel Directivo" en /admin) ES el propio administrador de la
    // plataforma —decirle "pídeselo al administrador" sería un callejón sin
    // salida circular—. Para esa cuenta, el enlace va directo a donde SÍ
    // puede resolverlo él mismo: /admin/usuarios, vinculándose una
    // institución en su propia fila.
    const esSuperadmin = sesion?.user?.rol === "SUPERADMIN";
    return (
      <div className="min-h-screen">
        <Cabecera />
        <main className="mx-auto max-w-3xl px-6 py-10">
          <Card>
            <CardHeader>
              <CardTitle>Sin colegio asignado</CardTitle>
              <CardDescription>
                {esSuperadmin
                  ? "Esta cuenta de administrador todavía no está vinculada a ningún colegio, así que no hay cifras institucionales que mostrar aquí todavía."
                  : "Tu cuenta de director todavía no está vinculada a ningún colegio. Pide al administrador de la plataforma que te asigne uno para ver aquí sus cifras."}
              </CardDescription>
            </CardHeader>
            {esSuperadmin && (
              <CardContent>
                <Button asChild>
                  <Link href="/admin/usuarios">Vincularme a una institución</Link>
                </Button>
              </CardContent>
            )}
          </Card>
        </main>
      </div>
    );
  }

  const [institucion, resumen] = await Promise.all([
    prisma.institucion.findUnique({ where: { id: institucionId }, select: { nombre: true } }),
    obtenerResumenInstitucional(institucionId),
  ]);

  return (
    <div className="min-h-screen">
      <Cabecera />
      <main className="mx-auto max-w-6xl space-y-6 px-6 py-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <h1 className="text-3xl font-bold tracking-tight">Panel institucional</h1>
            <p className="text-muted-foreground">{institucion?.nombre ?? "Tu colegio"}</p>
          </div>
          <div className="flex gap-2">
            <Button asChild variant="outline" size="sm">
              <a href="/api/director/exportar/pdf">Descargar PDF</a>
            </Button>
            <Button asChild variant="outline" size="sm">
              <a href="/api/director/exportar/excel">Descargar Excel</a>
            </Button>
            <Button asChild variant="outline" size="sm">
              <a href="/api/director/exportar/libreta" data-testid="libretas-colegio">Libretas (PDF)</a>
            </Button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Total alumnos</CardDescription>
              <CardTitle className="text-3xl tabular-nums">{resumen.totalAlumnos}</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Total aulas</CardDescription>
              <CardTitle className="text-3xl tabular-nums">{resumen.totalAulas}</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Docentes activos</CardDescription>
              <CardTitle className="text-3xl tabular-nums">{resumen.totalDocentes}</CardTitle>
            </CardHeader>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Rendimiento por grado</CardTitle>
            <CardDescription>
              Comparativo de aciertos y entrega entre grados —la tabla de abajo compara entre
              secciones dentro de cada uno.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {resumen.porGrado.length === 0 ? (
              <p className="text-sm text-muted-foreground">Todavía no hay aulas en este colegio.</p>
            ) : (
              resumen.porGrado.map((g) => (
                <div key={g.grado} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-medium">
                      {g.grado}.º grado{" "}
                      <span className="font-normal text-muted-foreground">
                        {`(${g.aulas} ${g.aulas === 1 ? "sección" : "secciones"}, ${g.matriculas} ${g.matriculas === 1 ? "alumno" : "alumnos"})`}
                      </span>
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {g.tasaAciertos == null ? "Sin datos de aciertos" : `${g.tasaAciertos}% de aciertos`}
                      {" · "}
                      {g.tasaEntrega == null ? "sin datos de entrega" : `${g.tasaEntrega}% de entrega`}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.max(2, Math.min(100, g.tasaAciertos ?? 0))}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Aulas del colegio</CardTitle>
            <CardDescription>
              Grado y sección, docente a cargo, alumnos matriculados y tareas entregadas.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {resumen.aulas.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Todavía no hay aulas en este colegio. Un docente las crea desde su panel.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-4 font-medium">Aula</th>
                      <th className="py-2 pr-4 font-medium">Docente a cargo</th>
                      <th className="py-2 pr-4 font-medium">Alumnos</th>
                      <th className="py-2 pr-4 font-medium">Tareas</th>
                      <th className="py-2 pr-4 font-medium">Entregas</th>
                      <th className="py-2 pr-4 font-medium">Rendimiento</th>
                      <th className="py-2 pr-4 font-medium">Libreta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resumen.aulas.map((a) => (
                      <tr key={a.id} className="border-b last:border-0">
                        <td className="py-2.5 pr-4">
                          <span className="font-medium">
                            {a.grado}.º {a.seccion}
                          </span>{" "}
                          <span className="text-muted-foreground">— {a.nombre}</span>
                        </td>
                        <td className="py-2.5 pr-4">{a.docenteNombre}</td>
                        <td className="py-2.5 pr-4">{a.matriculas}</td>
                        <td className="py-2.5 pr-4">{a.tareasCreadas}</td>
                        <td className="py-2.5 pr-4">
                          {a.tasaEntrega === null ? (
                            <Badge variant="contorno">Sin datos</Badge>
                          ) : (
                            <Badge variant={a.tasaEntrega >= 70 ? "exito" : "aviso"}>
                              {a.tasaEntrega}%
                            </Badge>
                          )}
                        </td>
                        <td className="py-2.5 pr-4">
                          {a.tasaAciertos === null ? (
                            <Badge variant="contorno">Sin datos</Badge>
                          ) : (
                            <Badge variant={a.tasaAciertos >= 70 ? "exito" : "aviso"}>
                              {a.tasaAciertos}%
                            </Badge>
                          )}
                        </td>
                        <td className="py-2.5 pr-4">
                          <a
                            href={`/api/director/exportar/libreta?aulaId=${a.id}`}
                            className="text-primary underline-offset-4 hover:underline"
                            data-testid="libreta-aula"
                          >
                            PDF
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Temas con mayor tasa de error</CardTitle>
            <CardDescription>
              {resumen.temasConMasErrores.length === 0
                ? "Aún no hay errores registrados en todo el colegio."
                : "En qué se atasca el colegio, de lo más frecuente a lo menos, de cualquier aula."}
            </CardDescription>
          </CardHeader>
          {resumen.temasConMasErrores.length > 0 && (
            <CardContent className="space-y-3">
              {resumen.temasConMasErrores.map((d) => (
                <div key={`${d.tema}-${d.tipoError}`} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span>
                      {d.tema.toLowerCase().replace(/_/g, " ")}
                      <span className="text-muted-foreground">
                        {" · "}
                        {d.tipoError.replace(/_/g, " ")}
                      </span>
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {d.peso}% ({d.ocurrencias})
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.max(2, Math.min(100, d.peso))}%` }}
                    />
                  </div>
                </div>
              ))}
            </CardContent>
          )}
        </Card>
      </main>
    </div>
  );
}
