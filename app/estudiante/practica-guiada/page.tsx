import type { Metadata } from "next";

import { PracticaGuiadaVista } from "@/components/estudiante/practica-guiada";

export const metadata: Metadata = { title: "Practicar paso a paso · MentorIA Math" };
export const dynamic = "force-dynamic";

/** /estudiante/practica-guiada — resolver una ecuación paso a paso con un tutor que valida cada paso. */
export default function PaginaPracticaGuiada() {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">Practicar paso a paso</h1>
        <p className="text-muted-foreground">
          Resuelve una ecuación paso a paso. Elige el modo: con el tutor acompañándote (guiada), por tu cuenta (libre), sin
          ayudas (evaluación) o viendo la solución explicada (explicación).
        </p>
      </div>
      <PracticaGuiadaVista />
    </div>
  );
}
