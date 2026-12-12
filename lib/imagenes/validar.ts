/**
 * IMÁGENES DE APOYO (ronda 6): hasta 2 en un procedimiento (la clase de la
 * pizarra) y 1 en el enunciado de un ejercicio. PNG, JPG o WebP, máx. 2 MB.
 *
 * Puro —sin Prisma ni red—, para que la suite de QA lo ejercite sin servidor.
 * El tipo se decide por el CONTENIDO del archivo (sus primeros bytes), no por
 * la extensión ni por lo que diga el navegador: un .png que en realidad es un
 * HTML no pasa.
 */

export const TAMANO_MAXIMO_IMAGEN = 2 * 1024 * 1024;
export const MAX_IMAGENES_PROCEDIMIENTO = 2;
export const TIPOS_IMAGEN = ["image/png", "image/jpeg", "image/webp"] as const;
export type TipoImagen = (typeof TIPOS_IMAGEN)[number];
export const EXTENSION_IMAGEN: Record<TipoImagen, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export function detectarTipoImagen(bytes: Uint8Array): TipoImagen | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export type ResultadoImagen = { ok: true; tipo: TipoImagen } | { ok: false; error: string };

export function validarImagen(bytes: Uint8Array): ResultadoImagen {
  if (bytes.length === 0) return { ok: false, error: "La imagen está vacía." };
  if (bytes.length > TAMANO_MAXIMO_IMAGEN) return { ok: false, error: "La imagen pesa más de 2 MB. Redúcela e inténtalo de nuevo." };
  const tipo = detectarTipoImagen(bytes);
  if (!tipo) return { ok: false, error: "La imagen debe ser PNG, JPG o WebP." };
  return { ok: true, tipo };
}

/** Las URLs que guarda la base de datos local (sin Supabase): `/api/imagenes/<id>`. */
export const PREFIJO_IMAGEN_LOCAL = "/api/imagenes/";
const ID_LOCAL = /^\/api\/imagenes\/[a-z0-9]{10,40}$/;

/**
 * ¿Es esta URL una imagen subida a ESTA plataforma? Sólo se aceptan las del
 * almacén propio —nunca una URL arbitraria de internet—: una imagen externa
 * podría cambiar después de revisada, o servir para rastrear a los alumnos.
 */
export function esImagenPropia(url: string, prefijoSupabase: string | null): boolean {
  if (ID_LOCAL.test(url)) return true;
  if (!prefijoSupabase || !url.startsWith(prefijoSupabase)) return false;
  return /^[\w-]+\/[\w.-]+\.(png|jpg|webp)$/.test(url.slice(prefijoSupabase.length));
}
