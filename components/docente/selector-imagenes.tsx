"use client";

import { useRef, useState } from "react";
import { ImagePlus, RefreshCw, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { TAMANO_MAXIMO_IMAGEN, TIPOS_IMAGEN } from "@/lib/imagenes/validar";

/**
 * IMÁGENES DE APOYO (ronda 6): el control del editor para subir, ver en vista
 * previa, reemplazar o quitar imágenes PNG/JPG/WebP de hasta 2 MB.
 *
 * Cada imagen se sube en cuanto se elige (POST /api/docente/imagenes) y se ve
 * aquí al momento; queda vinculada al contenido sólo cuando el docente guarda,
 * de modo que puede revisarla antes de publicar. El servidor vuelve a validar
 * el archivo por su contenido: lo de aquí es sólo para avisar antes.
 */
export function SelectorImagenes({
  id,
  etiqueta,
  ayuda,
  valor,
  max,
  onChange,
  disabled,
}: {
  id: string;
  etiqueta: string;
  ayuda?: string;
  valor: string[];
  max: number;
  onChange: (urls: string[]) => void;
  disabled?: boolean;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const [reemplazando, setReemplazando] = useState<number | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const elegir = (indice: number | null) => {
    setReemplazando(indice);
    setError(null);
    entrada.current?.click();
  };

  const subir = async (archivo: File) => {
    if (!(TIPOS_IMAGEN as readonly string[]).includes(archivo.type)) return setError("La imagen debe ser PNG, JPG o WebP.");
    if (archivo.size > TAMANO_MAXIMO_IMAGEN) return setError("La imagen pesa más de 2 MB. Redúcela e inténtalo de nuevo.");
    setSubiendo(true);
    try {
      const datos = new FormData();
      datos.append("imagen", archivo);
      const r = await fetch("/api/docente/imagenes", { method: "POST", body: datos });
      const cuerpo = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!r.ok || !cuerpo.url) return setError(cuerpo.error ?? "No se pudo subir la imagen.");
      const nuevas = [...valor];
      if (reemplazando !== null && reemplazando < nuevas.length) nuevas[reemplazando] = cuerpo.url;
      else nuevas.push(cuerpo.url);
      onChange(nuevas.slice(0, max));
    } catch {
      setError("No se pudo subir la imagen. Revisa la conexión e inténtalo de nuevo.");
    } finally {
      setSubiendo(false);
      setReemplazando(null);
    }
  };

  return (
    <div className="space-y-2" data-testid={`imagenes-${id}`}>
      <Label htmlFor={id}>{etiqueta}</Label>
      {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
      <input
        ref={entrada}
        id={id}
        type="file"
        accept={TIPOS_IMAGEN.join(",")}
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void subir(f);
        }}
      />
      <div className="flex flex-wrap gap-3">
        {valor.map((url, i) => (
          <figure key={url} className="w-60 overflow-hidden rounded-md border bg-muted/30">
            {/* eslint-disable-next-line @next/next/no-img-element -- imagen subida por el docente, tamaño libre */}
            <img src={url} alt={`Imagen de apoyo ${i + 1}`} className="h-32 w-full bg-white object-contain" />
            <figcaption className="flex justify-between gap-1 border-t p-1 [&_button]:h-8 [&_button]:px-2 [&_button]:text-xs">
              <Button type="button" variant="ghost" size="sm" disabled={disabled || subiendo} onClick={() => elegir(i)}>
                <RefreshCw className="h-3.5 w-3.5" />
                Reemplazar
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={disabled || subiendo} onClick={() => onChange(valor.filter((_, j) => j !== i))}>
                <Trash2 className="h-3.5 w-3.5" />
                Quitar
              </Button>
            </figcaption>
          </figure>
        ))}
        {valor.length < max && (
          <button
            type="button"
            disabled={disabled || subiendo}
            onClick={() => elegir(null)}
            className="flex h-[10.5rem] w-60 flex-col items-center justify-center gap-1 rounded-md border border-dashed text-sm text-muted-foreground hover:bg-muted/40 disabled:opacity-50"
          >
            <ImagePlus className="h-6 w-6" />
            {subiendo ? "Subiendo…" : "Añadir imagen"}
            <span className="text-xs">PNG, JPG o WebP · máx. 2 MB</span>
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
