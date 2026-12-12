import { prisma } from "@/lib/prisma";

/**
 * LOGO INSTITUCIONAL: validación y almacenamiento.
 *
 * Dónde se guarda:
 *   · En SUPABASE STORAGE si el proyecto lo tiene configurado
 *     (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY; bucket SUPABASE_BUCKET_LOGOS,
 *     por defecto «logos», que se crea público la primera vez si no existe).
 *     Cada subida lleva un nombre nuevo, así que ninguna caché ni CDN sigue
 *     sirviendo el logo anterior, y el anterior se borra del bucket.
 *   · Si no, en la base de datos (tabla `logos_institucion`) y se sirve desde
 *     GET /api/instituciones/{id}/logo. Así funciona igual en local y en
 *     cualquier despliegue sin configurar nada.
 *
 * Los PDF no pueden dibujar SVG (react-pdf sólo admite PNG y JPG): cuando el
 * logo es SVG, el navegador manda también una copia en PNG que dibuja él
 * mismo al subirlo, y esa es la que se imprime.
 */

export const TAMANO_MAXIMO_LOGO = 2 * 1024 * 1024;
export const TIPOS_LOGO = ["image/png", "image/jpeg", "image/svg+xml"] as const;
export type TipoLogo = (typeof TIPOS_LOGO)[number];

const EXTENSION: Record<TipoLogo, string> = { "image/png": "png", "image/jpeg": "jpg", "image/svg+xml": "svg" };

/** El tipo real del archivo, por su contenido (no por lo que diga el navegador). */
export function detectarTipo(bytes: Uint8Array): TipoLogo | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  const inicio = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 2048)).replace(/^\uFEFF/, "").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(inicio)) return "image/svg+xml";
  return null;
}

/**
 * Un SVG puede llevar código: se rechaza el que tenga scripts, manejadores
 * de eventos, `javascript:` o HTML incrustado. Un logo exportado de Canva,
 * Figma o Illustrator no lleva nada de eso.
 */
export function svgSeguro(bytes: Uint8Array): boolean {
  const texto = new TextDecoder().decode(bytes);
  return !/<script|<foreignObject|<iframe|<embed|<object|\son[a-z]+\s*=|javascript:/i.test(texto);
}

export type ResultadoValidacion = { ok: true; tipo: TipoLogo } | { ok: false; error: string };

export function validarLogo(bytes: Uint8Array): ResultadoValidacion {
  if (bytes.length === 0) return { ok: false, error: "El archivo del logo está vacío." };
  if (bytes.length > TAMANO_MAXIMO_LOGO) return { ok: false, error: "El logo pesa más de 2 MB. Redúcelo e inténtalo de nuevo." };
  const tipo = detectarTipo(bytes);
  if (!tipo) return { ok: false, error: "El logo debe ser una imagen PNG, JPG o SVG." };
  if (tipo === "image/svg+xml" && !svgSeguro(bytes)) {
    return { ok: false, error: "El SVG contiene código (scripts o eventos). Expórtalo de nuevo como imagen simple." };
  }
  return { ok: true, tipo };
}

// ── Supabase Storage ─────────────────────────────────────────────────────────
interface Supabase {
  url: string;
  clave: string;
  bucket: string;
}

function supabase(): Supabase | null {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const clave = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !clave) return null;
  return { url, clave, bucket: process.env.SUPABASE_BUCKET_LOGOS?.trim() || "logos" };
}

/** ¿Dónde se guardan los logos en este despliegue? (se muestra en el panel). */
export const almacenLogos = (): "supabase" | "base de datos" => (supabase() ? "supabase" : "base de datos");

const cabeceras = (s: Supabase) => ({ Authorization: `Bearer ${s.clave}`, apikey: s.clave });
const urlPublica = (s: Supabase, ruta: string) => `${s.url}/storage/v1/object/public/${s.bucket}/${ruta}`;

async function crearBucket(s: Supabase) {
  await fetch(`${s.url}/storage/v1/bucket`, {
    method: "POST",
    headers: { ...cabeceras(s), "Content-Type": "application/json" },
    body: JSON.stringify({ id: s.bucket, name: s.bucket, public: true, file_size_limit: TAMANO_MAXIMO_LOGO, allowed_mime_types: [...TIPOS_LOGO] }),
  });
}

async function subir(s: Supabase, ruta: string, bytes: Uint8Array, tipo: string, reintento = true): Promise<string> {
  const r = await fetch(`${s.url}/storage/v1/object/${s.bucket}/${ruta}`, {
    method: "POST",
    headers: { ...cabeceras(s), "Content-Type": tipo, "x-upsert": "true", "cache-control": "31536000" },
    body: Buffer.from(bytes),
  });
  if (r.ok) return urlPublica(s, ruta);
  const detalle = await r.text().catch(() => "");
  if (reintento && /bucket not found/i.test(detalle)) {
    await crearBucket(s);
    return subir(s, ruta, bytes, tipo, false);
  }
  throw new Error(`Supabase Storage respondió ${r.status}: ${detalle.slice(0, 200)}`);
}

/** Borra del bucket los archivos de estas URLs (si son de este bucket); sin errores. */
async function borrar(s: Supabase, urls: (string | null | undefined)[]) {
  const prefijo = urlPublica(s, "");
  const rutas = [...new Set(urls.filter((u): u is string => !!u && u.startsWith(prefijo)).map((u) => u.slice(prefijo.length)))];
  if (!rutas.length) return;
  await fetch(`${s.url}/storage/v1/object/${s.bucket}`, {
    method: "DELETE",
    headers: { ...cabeceras(s), "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: rutas }),
  }).catch(() => undefined);
}

// ── Guardar / quitar ─────────────────────────────────────────────────────────
export interface ArchivoLogo {
  bytes: Uint8Array;
  tipo: TipoLogo;
}

export async function guardarLogo(institucionId: string, original: ArchivoLogo, paraPdf: ArchivoLogo | null) {
  const previo = await prisma.institucion.findUnique({ where: { id: institucionId }, select: { logoUrl: true, logoPdfUrl: true } });
  const sello = Date.now();
  const s = supabase();

  if (s) {
    const logoUrl = await subir(s, `${institucionId}/logo-${sello}.${EXTENSION[original.tipo]}`, original.bytes, original.tipo);
    const logoPdfUrl =
      original.tipo !== "image/svg+xml"
        ? logoUrl
        : paraPdf
          ? await subir(s, `${institucionId}/logo-${sello}-pdf.${EXTENSION[paraPdf.tipo]}`, paraPdf.bytes, paraPdf.tipo)
          : null;
    await prisma.$transaction([
      prisma.logoInstitucion.deleteMany({ where: { institucionId } }),
      prisma.institucion.update({ where: { id: institucionId }, data: { logoUrl, logoPdfUrl } }),
    ]);
    await borrar(s, [previo?.logoUrl, previo?.logoPdfUrl]);
    return { logoUrl, logoPdfUrl };
  }

  const datosPdf = original.tipo === "image/svg+xml" && paraPdf ? Buffer.from(paraPdf.bytes) : null;
  const logoUrl = `/api/instituciones/${institucionId}/logo?v=${sello}`;
  await prisma.$transaction([
    prisma.logoInstitucion.upsert({
      where: { institucionId },
      create: { institucionId, tipo: original.tipo, datos: Buffer.from(original.bytes), datosPdf },
      update: { tipo: original.tipo, datos: Buffer.from(original.bytes), datosPdf },
    }),
    prisma.institucion.update({ where: { id: institucionId }, data: { logoUrl, logoPdfUrl: null } }),
  ]);
  return { logoUrl, logoPdfUrl: null };
}

export async function quitarLogo(institucionId: string) {
  const previo = await prisma.institucion.findUnique({ where: { id: institucionId }, select: { logoUrl: true, logoPdfUrl: true } });
  await prisma.$transaction([
    prisma.logoInstitucion.deleteMany({ where: { institucionId } }),
    prisma.institucion.update({ where: { id: institucionId }, data: { logoUrl: null, logoPdfUrl: null } }),
  ]);
  const s = supabase();
  if (s) await borrar(s, [previo?.logoUrl, previo?.logoPdfUrl]);
}

// ── Para los PDF ─────────────────────────────────────────────────────────────
export interface LogoPdf {
  data: Buffer;
  format: "png" | "jpg";
}

const formatoDe = (bytes: Uint8Array): LogoPdf["format"] | null => {
  const t = detectarTipo(bytes);
  return t === "image/png" ? "png" : t === "image/jpeg" ? "jpg" : null;
};

/**
 * Los bytes que se imprimen en el membrete. Un fallo aquí (Storage caído, un
 * SVG sin su copia PNG) deja el PDF sin logo, nunca sin PDF.
 */
export async function logoParaPdf(inst: { id: string; logoUrl: string | null; logoPdfUrl: string | null }): Promise<LogoPdf | null> {
  if (!inst.logoUrl) return null;
  try {
    const fila = await prisma.logoInstitucion.findUnique({ where: { institucionId: inst.id }, select: { datos: true, datosPdf: true } });
    if (fila) {
      const bytes = fila.datosPdf ?? fila.datos;
      const format = formatoDe(bytes);
      return format ? { data: Buffer.from(bytes), format } : null;
    }
    if (!inst.logoPdfUrl || !/^https?:\/\//.test(inst.logoPdfUrl)) return null;
    const r = await fetch(inst.logoPdfUrl, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    const format = formatoDe(bytes);
    return format ? { data: Buffer.from(bytes), format } : null;
  } catch {
    return null;
  }
}
