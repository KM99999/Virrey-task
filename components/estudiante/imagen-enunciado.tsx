import { cn } from "@/lib/utils";

/**
 * Ronda 6: el gráfico que el docente adjuntó al enunciado de un ejercicio o
 * tarea. Va DENTRO del enunciado, encima de donde el alumno responde, y se
 * puede abrir a tamaño completo.
 */
export function ImagenEnunciado({ url, compacta = false, className }: { url: string | null | undefined; compacta?: boolean; className?: string }) {
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title="Abrir la imagen a tamaño completo"
      className={cn("block overflow-hidden rounded-md border bg-white", className)}
      data-testid="imagen-enunciado"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- imagen del docente, tamaño libre */}
      <img src={url} alt="Gráfico del enunciado" className={cn("mx-auto w-full object-contain", compacta ? "max-h-40" : "max-h-96")} loading="lazy" />
    </a>
  );
}
