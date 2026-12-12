"use client";

import { useEffect, useState } from "react";

import { Profesor3D, type Gesto } from "@/components/pizarra/profesor-3d";
import { ETIQUETA_ESTADO, estadoPedagogico, type EstadoPedagogico } from "@/lib/leccion/avatar";
import type { EstadoAvatar } from "@/public/pseLight";
import { cn } from "@/lib/utils";

/**
 * EL TUTOR DE LA LECCIÓN = EL PROFESOR NUEVO (observación del cliente:
 * «ese avatar ya no es. Debes colocar el nuevo Avatar»).
 *
 * La lección mostraba todavía la carita SVG de la primera fase; la pizarra 3D
 * ya tenía al profesor nuevo (personaje GLB con su respaldo 2D). Ahora la
 * lección usa ese mismo profesor, con la misma preferencia 3D/2D que el alumno
 * eligió en la pizarra (`pz-profesor`), y con la misma voz masculina de
 * siempre.
 *
 * El motor de la lección sigue emitiendo sus estados (los de PSE Light y los
 * cinco pedagógicos); aquí se traducen a los gestos del profesor.
 */

const GESTO: Record<EstadoPedagogico, Gesto> = {
  IDLE: "espera",
  EXPLICANDO: "explica",
  CELEBRANDO: "pista",
  APOYO: "pista",
  PENSANDO: "espera",
};

/** El gesto del profesor para un estado de la lección (exportado para la QA). */
export function gestoDeLeccion(modo: EstadoPedagogico, hablando: boolean, turnoDelAlumno: boolean): Gesto {
  if (turnoDelAlumno) return hablando ? "pregunta" : "espera";
  if (hablando && modo === "IDLE") return "explica";
  return GESTO[modo];
}

const CLAVE_MODO = "pz-profesor";

export function TutorLeccion({
  estado,
  hablando,
  etiqueta,
  turnoDelAlumno = false,
  compacto = false,
  className,
}: {
  estado: EstadoAvatar | EstadoPedagogico;
  hablando: boolean;
  /** Qué se lee bajo el profesor, cuando hay algo más concreto que su estado. */
  etiqueta?: string;
  /** Le ha dejado la palabra al alumno: gesto de pregunta y luego espera. */
  turnoDelAlumno?: boolean;
  /** Sin botón 3D/2D (en el modo proyección, que se ve desde lejos). */
  compacto?: boolean;
  className?: string;
}) {
  const modo = estadoPedagogico(estado);
  const rotulo = etiqueta?.trim() || ETIQUETA_ESTADO[modo];

  // `null` hasta leer la preferencia: quien eligió 2D no descarga el 3D.
  const [vista, setVista] = useState<"3d" | "2d" | null>(null);
  useEffect(() => {
    let guardado: string | null = null;
    try {
      guardado = localStorage.getItem(CLAVE_MODO);
    } catch {
      // Sin almacenamiento: 3D.
    }
    setVista(guardado === "2d" ? "2d" : "3d");
  }, []);
  const alternar = () =>
    setVista((v) => {
      const otra = v === "2d" ? "3d" : "2d";
      try {
        localStorage.setItem(CLAVE_MODO, otra);
      } catch {
        // Sin almacenamiento: vale para esta visita.
      }
      return otra;
    });

  return (
    <div className={cn("flex w-full flex-col items-center gap-2", className)} data-testid="tutor-leccion" data-estado={modo}>
      <Profesor3D
        modo={vista}
        hablando={hablando}
        gesto={gestoDeLeccion(modo, hablando, turnoDelAlumno)}
        objetivo={null}
        className="h-56 w-full overflow-hidden rounded-lg border bg-gradient-to-b from-sky-50 to-white dark:from-slate-800 dark:to-slate-900"
      />
      <p className="text-center text-sm font-medium text-muted-foreground" role="status" aria-live="polite">
        {rotulo}
      </p>
      {!compacto && (
        <button
          type="button"
          onClick={alternar}
          aria-pressed={vista === "2d"}
          className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          data-testid="modo-tutor"
        >
          {vista === "2d" ? "Ver profesor en 3D" : "Ver profesor en 2D"}
        </button>
      )}
    </div>
  );
}
