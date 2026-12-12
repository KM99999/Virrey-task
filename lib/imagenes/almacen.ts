import { prisma } from "@/lib/prisma";
import { EXTENSION_IMAGEN, PREFIJO_IMAGEN_LOCAL, TAMANO_MAXIMO_IMAGEN, TIPOS_IMAGEN, esImagenPropia, type TipoImagen } from "@/lib/imagenes/validar";

/**
 * ALMACÉN DE IMÁGENES DE APOYO (ronda 6) — mismo esquema que el logo del
 * colegio (`lib/instituciones/logo.ts`):
 *
 *   · SUPABASE STORAGE si el proyecto lo tiene configurado (SUPABASE_URL +
 *     SUPABASE_SERVICE_ROLE_KEY; bucket SUPABASE_BUCKET_IMAGENES, por defecto
 *     «imagenes», que se crea público la primera vez). Cada subida lleva un
 *     nombre único, así que ninguna caché sirve una imagen reemplazada.
 *   · Si no, en la base de datos (tabla `imagenes_contenido`), servida desde
 *     GET /api/imagenes/{id}. Funciona igual en local sin configurar nada.
 *
 * Borrar: una imagen sólo se borra del almacén cuando NADIE la usa ya —ni un
 * procedimiento, ni un ejercicio, ni una versión antigua, ni la copia
 * congelada de una tarea ya asignada—. Así reemplazar la imagen de un
 * ejercicio nunca deja sin gráfico a una tarea que los alumnos ya tienen.
 */

interface Supabase {
  url: string;
  clave: string;
  bucket: string;
}

function supabase(): Supabase | null {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const clave = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !clave) return null;
  return { url, clave, bucket: process.env.SUPABASE_BUCKET_IMAGENES?.trim() || "imagenes" };
}

const cabeceras = (s: Supabase) => ({ Authorization: `Bearer ${s.clave}`, apikey: s.clave });
const prefijoPublico = (s: Supabase) => `${s.url}/storage/v1/object/public/${s.bucket}/`;

/** ¿Dónde se guardan las imágenes en este despliegue? */
export const almacenImagenes = (): "supabase" | "base de datos" => (supabase() ? "supabase" : "base de datos");

/** Valida que una URL sea de una imagen subida aquí (ver `esImagenPropia`). */
export function imagenPropia(url: string): boolean {
  const s = supabase();
  return esImagenPropia(url, s ? prefijoPublico(s) : null);
}

async function crearBucket(s: Supabase) {
  await fetch(`${s.url}/storage/v1/bucket`, {
    method: "POST",
    headers: { ...cabeceras(s), "Content-Type": "application/json" },
    body: JSON.stringify({ id: s.bucket, name: s.bucket, public: true, file_size_limit: TAMANO_MAXIMO_IMAGEN, allowed_mime_types: [...TIPOS_IMAGEN] }),
  });
}

async function subir(s: Supabase, ruta: string, bytes: Uint8Array, tipo: string, reintento = true): Promise<string> {
  const r = await fetch(`${s.url}/storage/v1/object/${s.bucket}/${ruta}`, {
    method: "POST",
    headers: { ...cabeceras(s), "Content-Type": tipo, "cache-control": "31536000" },
    body: Buffer.from(bytes),
  });
  if (r.ok) return prefijoPublico(s) + ruta;
  const detalle = await r.text().catch(() => "");
  if (reintento && /bucket not found/i.test(detalle)) {
    await crearBucket(s);
    return subir(s, ruta, bytes, tipo, false);
  }
  throw new Error(`Supabase Storage respondió ${r.status}: ${detalle.slice(0, 200)}`);
}

/** Guarda la imagen (ya validada) y devuelve la URL con que se mostrará. */
export async function guardarImagen(bytes: Uint8Array, tipo: TipoImagen, autor: { usuarioId: string; institucionId: string | null }): Promise<string> {
  const s = supabase();
  if (s) {
    const carpeta = autor.usuarioId.replace(/[^\w-]/g, "");
    const nombre = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${EXTENSION_IMAGEN[tipo]}`;
    return subir(s, `${carpeta}/${nombre}`, bytes, tipo);
  }
  const fila = await prisma.imagenContenido.create({
    data: { tipo, datos: Buffer.from(bytes), autorId: autor.usuarioId, institucionId: autor.institucionId },
    select: { id: true },
  });
  return PREFIJO_IMAGEN_LOCAL + fila.id;
}

/** ¿Sigue alguien usando esta URL? */
async function enUso(url: string): Promise<boolean> {
  const [p, e, v, t] = await Promise.all([
    prisma.procedimiento.count({ where: { imagenes: { has: url } } }),
    prisma.ejercicio.count({ where: { imagenUrl: url } }),
    prisma.ejercicioVersion.count({ where: { imagenUrl: url } }),
    prisma.tareaEjercicio.count({ where: { imagenUrl: url } }),
  ]);
  return p + e + v + t > 0;
}

/**
 * Borra del almacén las imágenes de estas URLs que ya nadie usa. Se llama
 * DESPUÉS de guardar el cambio que las dejó de usar. Nunca lanza: un fallo
 * aquí deja un archivo huérfano, no un error al docente.
 */
export async function borrarSiHuerfanas(urls: readonly (string | null | undefined)[]): Promise<void> {
  try {
    const candidatas = [...new Set(urls.filter((u): u is string => Boolean(u) && imagenPropia(u!)))];
    const huerfanas: string[] = [];
    for (const u of candidatas) if (!(await enUso(u))) huerfanas.push(u);
    if (!huerfanas.length) return;

    const locales = huerfanas.filter((u) => u.startsWith(PREFIJO_IMAGEN_LOCAL)).map((u) => u.slice(PREFIJO_IMAGEN_LOCAL.length));
    if (locales.length) await prisma.imagenContenido.deleteMany({ where: { id: { in: locales } } });

    const s = supabase();
    if (s) {
      const prefijo = prefijoPublico(s);
      const rutas = huerfanas.filter((u) => u.startsWith(prefijo)).map((u) => u.slice(prefijo.length));
      if (rutas.length) {
        await fetch(`${s.url}/storage/v1/object/${s.bucket}`, {
          method: "DELETE",
          headers: { ...cabeceras(s), "Content-Type": "application/json" },
          body: JSON.stringify({ prefixes: rutas }),
        }).catch(() => undefined);
      }
    }
  } catch (e) {
    console.error("[imagenes] no se pudieron borrar las imágenes huérfanas", e);
  }
}
