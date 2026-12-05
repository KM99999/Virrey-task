import { School } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * El logo de un colegio, o el icono institucional por defecto si todavía no
 * se ha subido ninguno. `<img>` simple (no next/image): el logo puede venir
 * de Supabase Storage o de la propia aplicación, y no hay que declarar
 * dominios para mostrarlo.
 */
export function LogoColegio({ url, nombre, className }: { url: string | null | undefined; nombre: string; className?: string }) {
  return (
    <span
      className={cn("inline-flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-white", className)}
      data-testid="logo-colegio"
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={`Logo de ${nombre}`} className="h-full w-full object-contain p-0.5" />
      ) : (
        <School className="h-1/2 w-1/2 text-slate-500" aria-label="Colegio sin logo" />
      )}
    </span>
  );
}
