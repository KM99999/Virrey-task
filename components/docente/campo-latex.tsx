"use client";

import { useRef } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { insertarPlantilla, PLANTILLAS_LATEX } from "@/lib/docente/plantillas-latex";
import { cn } from "@/lib/utils";

interface Props {
  id: string;
  etiqueta: string;
  value: string;
  onChange: (valor: string) => void;
  disabled?: boolean;
  className?: string;
  inputClassName?: string;
}

/**
 * Un campo de LaTeX con su fila de botones rápidos (Fracciones, Potencia,
 * Raíz, funciones trigonométricas, Derivadas, Integrales) junto al título.
 * Cada botón inserta su plantilla donde está el cursor y lo deja dentro del
 * primer hueco; el campo empieza vacío, sin ejemplos ni ayuda de sintaxis.
 */
export function CampoLatex({ id, etiqueta, value, onChange, disabled, className, inputClassName }: Props) {
  const entrada = useRef<HTMLInputElement>(null);
  // La última selección conocida: al pulsar un botón el campo puede no
  // tener el foco, y entonces se inserta donde estaba el cursor (o al final).
  const seleccion = useRef<{ inicio: number; fin: number } | null>(null);

  const recordar = () => {
    const el = entrada.current;
    if (el && el.selectionStart !== null) seleccion.current = { inicio: el.selectionStart, fin: el.selectionEnd ?? el.selectionStart };
  };

  const insertar = (plantilla: string) => {
    const s = seleccion.current ?? { inicio: value.length, fin: value.length };
    const r = insertarPlantilla(value, s.inicio, s.fin, plantilla);
    onChange(r.texto);
    seleccion.current = { inicio: r.cursor, fin: r.cursor };
    requestAnimationFrame(() => {
      const el = entrada.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(r.cursor, r.cursor);
    });
  };

  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Label htmlFor={id}>{etiqueta}</Label>
        <div role="toolbar" aria-label={`Insertar notación en «${etiqueta}»`} className="flex flex-wrap gap-1" data-testid={`botones-latex-${id}`}>
          {PLANTILLAS_LATEX.map((p) => (
            <button
              key={p.clave}
              type="button"
              title={`Inserta ${p.plantilla}`}
              disabled={disabled}
              // Sin robar el foco: la selección del campo sigue donde estaba.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertar(p.plantilla)}
              className="rounded-full border border-slate-300 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
              data-testid={`latex-${p.clave}`}
            >
              {p.etiqueta}
            </button>
          ))}
        </div>
      </div>
      <Input
        ref={entrada}
        id={id}
        value={value}
        disabled={disabled}
        spellCheck={false}
        autoComplete="off"
        className={cn("font-mono", inputClassName)}
        onChange={(e) => {
          onChange(e.target.value);
          seleccion.current = { inicio: e.target.selectionStart ?? e.target.value.length, fin: e.target.selectionEnd ?? e.target.value.length };
        }}
        onSelect={recordar}
        onKeyUp={recordar}
        onClick={recordar}
        onBlur={recordar}
      />
    </div>
  );
}
