"use client";

import katex from "katex";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Math } from "@/components/math";
import type { EstadoComprobacion, Hallazgo } from "@/lib/revision/modelo";

/**
 * Piezas pequeñas de la revisión curricular: insignias de estado, vista previa
 * KaTeX con su comprobación en el navegador y campos editables.
 */

/**
 * Comprobación KaTeX EN EL NAVEGADOR (la misma librería que pinta la lección,
 * pero sin tolerar errores). Es una comprobación real y local; la del
 * validador (T2) es otra y se muestra aparte.
 */
export function errorKatex(expresion: string): string | null {
  if (!expresion.trim()) return null;
  try {
    katex.renderToString(expresion, { throwOnError: true, strict: "ignore" });
    return null;
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return m.replace(/^KaTeX parse error:\s*/, "");
  }
}

const ESTADOS: Record<EstadoComprobacion, { texto: string; variante: "exito" | "error" | "aviso" | "contorno" | "neutro" }> = {
  ok: { texto: "correcto", variante: "exito" },
  error: { texto: "con errores", variante: "error" },
  advertencia: { texto: "con avisos", variante: "aviso" },
  falta: { texto: "falta", variante: "aviso" },
  sin_validar: { texto: "sin validar", variante: "contorno" },
  no_aplica: { texto: "no aplica", variante: "neutro" },
};

export function Insignia({ etiqueta, estado, titulo }: { etiqueta: string; estado: EstadoComprobacion; titulo?: string }) {
  const e = ESTADOS[estado];
  return (
    <Badge variant={e.variante} title={titulo}>
      {etiqueta}: {e.texto}
    </Badge>
  );
}

export function InsigniaPistas({ cuantas }: { cuantas: number }) {
  return (
    <Badge variant={cuantas === 3 ? "exito" : "error"} title="Virrey exige exactamente 3 pistas por ejercicio">
      Pistas: {cuantas}/3
    </Badge>
  );
}

export function InsigniaKatexLocal({ expresiones }: { expresiones: (string | null | undefined)[] }) {
  const fallos = expresiones.filter((x): x is string => typeof x === "string").map(errorKatex).filter(Boolean);
  return (
    <Badge variant={fallos.length ? "error" : "exito"} title="Comprobación con KaTeX en este navegador">
      KaTeX (navegador): {fallos.length ? "no compila" : "compila"}
    </Badge>
  );
}

export function ListaHallazgos({ hallazgos, vacio }: { hallazgos: readonly Hallazgo[]; vacio?: ReactNode }) {
  if (!hallazgos.length) return vacio ? <p className="text-sm text-muted-foreground">{vacio}</p> : null;
  return (
    <ul className="space-y-1.5 text-sm">
      {hallazgos.map((h, i) => (
        <li key={`${h.ruta}-${h.codigo}-${i}`} className="flex flex-wrap items-baseline gap-2">
          <Badge variant={h.severidad === "error" ? "error" : "aviso"}>{h.severidad}</Badge>
          <span className="font-mono text-xs text-muted-foreground">
            {h.componente} · {h.codigo} · {h.ruta}
          </span>
          <span>{h.mensaje}</span>
          {h.esperado !== undefined || h.encontrado !== undefined ? (
            <span className="basis-full pl-1 text-xs text-muted-foreground">
              {h.esperado !== undefined ? <>Esperado: <span className="font-mono">{h.esperado}</span></> : null}
              {h.esperado !== undefined && h.encontrado !== undefined ? " · " : null}
              {h.encontrado !== undefined ? <>Encontrado: <span className="font-mono">{h.encontrado}</span></> : null}
            </span>
          ) : null}
          {h.decision ? <span className="basis-full pl-1 text-xs text-muted-foreground">Depende de una decisión pendiente del cliente ({h.decision.replace("PENDING_CLIENT_DECISION:", "")}).</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Fórmula con vista previa y, si no compila, el error de KaTeX. */
export function VistaLatex({ expresion, display = true }: { expresion: string | null | undefined; display?: boolean }) {
  if (!expresion) return <span className="text-sm italic text-muted-foreground">(vacío)</span>;
  const fallo = errorKatex(expresion);
  return (
    <div className="space-y-1">
      <div className="overflow-x-auto rounded-md border bg-background px-3 py-1">
        <Math expresion={expresion} display={display} />
      </div>
      {fallo ? <p className="text-xs text-destructive">KaTeX: {fallo}</p> : null}
    </div>
  );
}

/** Un dato de sólo lectura, con «falta» explícito. */
export function Dato({ etiqueta, children, falta }: { etiqueta: string; children?: ReactNode; falta?: boolean }) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{etiqueta}</div>
      {falta ? <Badge variant="aviso">falta</Badge> : <div className="text-sm">{children}</div>}
    </div>
  );
}

/** Campo editable (o de sólo lectura) con vista previa LaTeX opcional. */
export function Campo({
  etiqueta,
  valor,
  onChange,
  latex = false,
  multilinea = false,
}: {
  etiqueta: string;
  valor: string | null | undefined;
  onChange?: (v: string) => void;
  latex?: boolean;
  multilinea?: boolean;
}) {
  const v = valor ?? "";
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{etiqueta}</div>
      {onChange ? (
        multilinea ? (
          <Textarea value={v} onChange={(e) => onChange(e.target.value)} rows={3} className={latex ? "font-mono text-sm" : "text-sm"} />
        ) : (
          <Input value={v} onChange={(e) => onChange(e.target.value)} className={latex ? "font-mono text-sm" : "text-sm"} />
        )
      ) : latex ? (
        <div className="font-mono text-xs text-muted-foreground">{v || "(vacío)"}</div>
      ) : (
        <div className="text-sm">{v || <span className="italic text-muted-foreground">(no disponible)</span>}</div>
      )}
      {latex ? <VistaLatex expresion={v} /> : null}
    </div>
  );
}
