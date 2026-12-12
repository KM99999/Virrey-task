/**
 * T7 — Flujo de importación curricular del administrador (lado servidor).
 *
 *   POST /api/admin/ingesta/previsualizar   → valida y describe, NO escribe
 *   POST /api/admin/ingesta/importar        → importa, con confirmación explícita
 *
 * Este módulo es el MANEJADOR de las dos rutas, sin Next ni Prisma: recibe sus
 * dependencias (quién llama, la bandera, el validador, el almacén y la
 * auditoría) para poder probarse sin servidor ni base de datos. El cableado
 * real está en `admin-servidor.ts` y `app/api/admin/ingesta/*`.
 *
 * Orden de las comprobaciones (cada una corta):
 *   1. sesión y rol: 401 sin usuario, 403 si no es SUPERADMIN. La ruta ya llamó
 *      a `exigirSuperadmin()`; aquí se vuelve a comprobar (defensa en
 *      profundidad). El rol sale SIEMPRE de la sesión, nunca de la petición.
 *   2. bandera `INGESTA_CURRICULAR_HABILITADA`: 503 si no es exactamente
 *      «true». Va DESPUÉS de la autorización para no revelar a nadie más si
 *      la función existe o está activa.
 *   3. petición: `Content-Type: application/json`, tamaño ≤ máximo (413),
 *      UTF-8 válido y JSON con un objeto en la raíz (400).
 *   4. (importar) almacén disponible (503) y confirmación: la cabecera
 *      `x-ingesta-confirmacion` debe traer el sha256 de ESTOS bytes (428/409).
 *   5. importador T6 (que vuelve a validar todo de cero).
 *
 * El cuerpo es el ARCHIVO del paquete tal cual: así el sha256 es el de los
 * bytes del archivo, y no hay ningún campo de propiedad, rol, colegio, id de
 * base de datos ni opción que el cliente pueda enviar. El contexto de
 * importación lo construye el servidor (SUPERADMIN, sin colegio) y las
 * opciones son las de por defecto (`revertir`, `BORRADOR`).
 *
 * Nunca se registra ni se devuelve el contenido del paquete. Los mensajes se
 * sanean (sin rutas de archivos ni trazas) y se limitan en número y longitud.
 */

import { createHash } from "node:crypto";

import { MAX_ENTRADA_MOTOR } from "./configuracion.ts";
import type {
  AlmacenImportacion,
  CodigoImportacion,
  HallazgoImportacion,
  ResultadoImportacion,
  ResultadoPrevisualizacion,
  ValidadorPaquetes,
} from "./importacion-tipos.ts";
import { importarPaqueteCurricular, previsualizarPaqueteCurricular } from "./importador.ts";

/** Nombre de la bandera (variable de entorno del SERVIDOR; nunca `NEXT_PUBLIC_`). */
export const BANDERA_INGESTA = "INGESTA_CURRICULAR_HABILITADA";
/** Cabecera de confirmación: el sha256 que el administrador vio en la previsualización. */
export const CABECERA_CONFIRMACION = "x-ingesta-confirmacion";
/** Hallazgos devueltos como máximo por lista. */
export const MAX_HALLAZGOS = 50;
const MAX_MENSAJE = 300;

/**
 * La ingesta sólo está activa si la variable vale EXACTAMENTE `true`
 * (sin distinguir mayúsculas ni espacios alrededor). Ausente, vacía o con
 * cualquier otro valor (`1`, `yes`, `on`…): desactivada.
 */
export function ingestaHabilitada(env: Readonly<Record<string, string | undefined>>): boolean {
  const v = env[BANDERA_INGESTA];
  return typeof v === "string" && v.trim().toLowerCase() === "true";
}

/** Quién llama, tal como lo resolvió el servidor a partir de la sesión. */
export interface UsuarioSesion {
  usuarioId: string;
  rol: string;
}

export interface EventoAuditoriaIngesta {
  usuarioId: string;
  operacion: "previsualizar" | "importar";
  /** Estado del resultado (`importable`, `importado`, `duplicado`, `rechazado`, `fallido`). */
  estado: string;
  /** Categoría saneada del fallo (código), o null. */
  codigo: string | null;
  sha256: string | null;
  codigoPaquete: string | null;
  capituloId: string | null;
  competenciaId: string | null;
  origenCapitulo: string | null;
  version: number | null;
  cuando: Date;
}

export interface DependenciasRutaIngesta {
  /** Usuario de la sesión (null = sin sesión). */
  usuario: UsuarioSesion | null;
  habilitada: boolean;
  validar: ValidadorPaquetes;
  /** `null` = la persistencia todavía no está disponible (esquema sin aprobar). */
  almacen: AlmacenImportacion | null;
  /** Auditoría: sólo metadatos. Un fallo aquí no cambia la respuesta. */
  auditar: (e: EventoAuditoriaIngesta) => Promise<void>;
  registrar?: (evento: { evento: string; codigo: string; sha256?: string | null }) => void;
  ahora?: () => Date;
  maxBytes?: number;
}

// ── Respuestas ──────────────────────────────────────────────────────────────

const CABECERAS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } as const;

function json(cuerpo: unknown, status: number): Response {
  return Response.json(cuerpo, { status, headers: CABECERAS });
}

/** Error con forma fija: `{ error: { codigo, mensaje } }`. */
function error(status: number, codigo: string, mensaje: string): Response {
  return json({ error: { codigo, mensaje } }, status);
}

/**
 * Quita rutas de archivos (Windows y POSIX), trazas y saltos de línea, y
 * limita la longitud. Defensa en profundidad: el importador y el puente ya
 * evitan copiar contenido o rutas en sus mensajes.
 */
export function sanear(texto: unknown): string {
  let t = String(texto ?? "");
  t = t.split(/\r?\n/).filter((l) => !/^\s*at\s/.test(l)).join(" ");
  t = t.replace(/(?:[A-Za-z]:[\\/]|\\\\)[^\s"'`<>|]*/g, "[ruta]");
  t = t.replace(/(?:^|(?<=[\s"'(=:]))\/(?:[\w.@-]+\/)+[\w.@-]*/g, "[ruta]");
  t = t.replace(/\s+/g, " ").trim();
  return t.length > MAX_MENSAJE ? `${t.slice(0, MAX_MENSAJE - 1)}…` : t;
}

function hallazgos(lista: HallazgoImportacion[]): Array<{ codigo: string; ruta: string; mensaje: string; componente: string }> {
  return lista.slice(0, MAX_HALLAZGOS).map((h) => ({
    codigo: sanear(h.codigo),
    // Las rutas JSONPath del paquete (`$.ejercicios[2]`) no son rutas de archivo.
    ruta: /^\$[\w.[\]]*$/.test(h.ruta) ? h.ruta : "$",
    mensaje: sanear(h.mensaje),
    componente: h.componente,
  }));
}

/** Mensaje fijo para los fallos de ejecución: nunca el texto del proceso hijo. */
function mensajeDeFallo(codigo: CodigoImportacion | null, original: string): string {
  if (codigo === "validacion_no_disponible") return "La validación curricular no está disponible en este momento.";
  if (codigo === "error_base_datos") return "No se pudo completar la operación en la base de datos. No se guardó nada.";
  return sanear(original);
}

function respuestaPrevia(r: ResultadoPrevisualizacion) {
  return {
    ...r,
    mensaje: r.estado === "fallido" ? mensajeDeFallo(r.codigo, r.mensaje) : sanear(r.mensaje),
    errores: r.estado === "fallido" ? [] : hallazgos(r.errores),
    advertencias: hallazgos(r.advertencias),
    erroresOmitidos: Math.max(0, r.errores.length - MAX_HALLAZGOS),
    advertenciasOmitidas: Math.max(0, r.advertencias.length - MAX_HALLAZGOS),
  };
}

function respuestaImportacion(r: ResultadoImportacion) {
  return {
    estado: r.estado,
    codigo: r.codigo,
    mensaje: r.estado === "fallido" ? mensajeDeFallo(r.codigo, r.mensaje) : sanear(r.mensaje),
    sha256: r.sha256,
    paqueteId: r.paqueteId,
    identidad: r.identidad,
    version: r.version,
    versionAnteriorId: r.versionAnteriorId,
    motor: r.motor,
    conteos: r.conteos,
    cambiosEjercicios: r.cambiosEjercicios,
    // S2: corrección de una unidad publicada → importada en borrador, pendiente de publicar.
    pendientePublicacion: r.pendientePublicacion,
    errores: r.estado === "fallido" ? [] : hallazgos(r.errores),
    advertencias: hallazgos(r.advertencias),
    reintentable: r.reintentable,
  };
}

// ── Lectura de la petición ──────────────────────────────────────────────────

type Lectura = { ok: true; bytes: Uint8Array } | { ok: false; respuesta: Response };

async function leerPeticion(req: Request, maxBytes: number): Promise<Lectura> {
  const tipo = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (tipo !== "application/json") {
    return { ok: false, respuesta: error(415, "tipo_no_admitido", "El paquete debe enviarse como application/json.") };
  }
  const declarada = req.headers.get("content-length");
  if (declarada !== null && (!/^\d+$/.test(declarada) || Number(declarada) > maxBytes)) {
    return { ok: false, respuesta: error(413, "entrada_demasiado_grande", "El paquete supera el tamaño máximo.") };
  }
  if (!req.body) return { ok: false, respuesta: error(400, "cuerpo_vacio", "Falta el paquete.") };
  // Lectura con tope: no se confía en Content-Length (puede faltar o mentir).
  const partes: Uint8Array[] = [];
  let total = 0;
  const lector = req.body.getReader();
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await lector.cancel().catch(() => undefined);
      return { ok: false, respuesta: error(413, "entrada_demasiado_grande", "El paquete supera el tamaño máximo.") };
    }
    partes.push(value);
  }
  if (total === 0) return { ok: false, respuesta: error(400, "cuerpo_vacio", "Falta el paquete.") };
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    bytes.set(p, pos);
    pos += p.byteLength;
  }
  // JSON bien formado y con un objeto en la raíz. El texto del error del
  // analizador NO se devuelve (podría citar el contenido).
  try {
    const valor: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (valor === null || typeof valor !== "object" || Array.isArray(valor)) throw new Error("raíz");
  } catch {
    return { ok: false, respuesta: error(400, "json_invalido", "El archivo no es un JSON válido con un objeto en la raíz.") };
  }
  return { ok: true, bytes };
}

/** Pasos 1–3 comunes. Devuelve la respuesta de corte o los bytes. */
async function puerta(req: Request, deps: DependenciasRutaIngesta): Promise<Lectura> {
  const u = deps.usuario;
  if (!u || typeof u.usuarioId !== "string" || !u.usuarioId) {
    return { ok: false, respuesta: error(401, "no_autenticado", "No autenticado.") };
  }
  if (u.rol !== "SUPERADMIN") {
    return { ok: false, respuesta: error(403, "no_autorizado", "Sólo el administrador de la plataforma puede hacer esto.") };
  }
  if (!deps.habilitada) {
    return { ok: false, respuesta: error(503, "ingesta_desactivada", "La importación curricular no está activada en este entorno.") };
  }
  return leerPeticion(req, Math.min(deps.maxBytes ?? MAX_ENTRADA_MOTOR, MAX_ENTRADA_MOTOR));
}

async function auditar(deps: DependenciasRutaIngesta, e: Omit<EventoAuditoriaIngesta, "cuando">): Promise<void> {
  try {
    await deps.auditar({ ...e, cuando: (deps.ahora ?? (() => new Date()))() });
  } catch {
    deps.registrar?.({ evento: "auditoria_ingesta_fallida", codigo: e.codigo ?? e.estado, sha256: e.sha256 });
  }
}

/**
 * Un error NO previsto (el puente y el almacén Prisma traducen los suyos) se
 * convierte en un 500 de forma fija: ni su mensaje ni su traza salen al cliente
 * ni al registro; sólo el código.
 */
async function errorInterno(
  deps: DependenciasRutaIngesta,
  u: UsuarioSesion,
  operacion: EventoAuditoriaIngesta["operacion"],
  sha256: string,
): Promise<Response> {
  deps.registrar?.({ evento: `ingesta_${operacion}_error_interno`, codigo: "error_interno", sha256 });
  await auditar(deps, {
    usuarioId: u.usuarioId, operacion, estado: "fallido", codigo: "error_interno", sha256,
    codigoPaquete: null, capituloId: null, competenciaId: null, origenCapitulo: null, version: null,
  });
  return error(500, "error_interno", "No se pudo completar la operación. No se guardó nada.");
}

const hashDe = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** El contexto lo decide el servidor: SUPERADMIN, sin colegio. Nada viene de la petición. */
const contextoDe = (u: UsuarioSesion) => ({ usuarioId: u.usuarioId, rol: "SUPERADMIN" as const, institucionId: null });

// ── Manejadores ─────────────────────────────────────────────────────────────

export async function manejarPrevisualizacion(req: Request, deps: DependenciasRutaIngesta): Promise<Response> {
  const p = await puerta(req, deps);
  if (!p.ok) return p.respuesta;
  const u = deps.usuario as UsuarioSesion;
  let r: ResultadoPrevisualizacion;
  try {
    r = await previsualizarPaqueteCurricular(p.bytes, contextoDe(u), {
      validar: deps.validar,
      almacen: deps.almacen,
      registrar: deps.registrar,
    });
  } catch {
    return errorInterno(deps, u, "previsualizar", hashDe(p.bytes));
  }
  await auditar(deps, {
    usuarioId: u.usuarioId,
    operacion: "previsualizar",
    estado: r.estado,
    codigo: r.codigo,
    sha256: r.sha256,
    codigoPaquete: r.unidad?.codigoPaquete ?? null,
    capituloId: r.identidad?.capituloId ?? null,
    competenciaId: r.identidad?.competenciaId ?? null,
    origenCapitulo: r.identidad?.origen ?? null,
    version: r.efecto.versionSiguiente,
  });
  // Una vista previa respondida es un 200 aunque el paquete no sea importable:
  // el informe ES el resultado. Sólo un fallo de ejecución cambia el código.
  const status = r.estado === "fallido" ? (r.reintentable ? 503 : 500) : 200;
  return json({ previsualizacion: respuestaPrevia(r) }, status);
}

export async function manejarImportacion(req: Request, deps: DependenciasRutaIngesta): Promise<Response> {
  const p = await puerta(req, deps);
  if (!p.ok) return p.respuesta;
  const u = deps.usuario as UsuarioSesion;
  if (deps.almacen === null) {
    return error(503, "persistencia_no_disponible", "La importación todavía no puede guardar: el esquema de base de datos no está aprobado.");
  }
  const sha256 = hashDe(p.bytes);
  const confirmacion = (req.headers.get(CABECERA_CONFIRMACION) ?? "").trim().toLowerCase();
  if (!confirmacion) {
    return error(428, "confirmacion_requerida", "Confirma la importación con el sha256 que mostró la previsualización.");
  }
  if (confirmacion !== sha256) {
    return error(409, "confirmacion_no_coincide", "El archivo no es el que se previsualizó. Vuelve a previsualizarlo.");
  }
  let r: ResultadoImportacion;
  try {
    r = await importarPaqueteCurricular(
      p.bytes,
      contextoDe(u),
      { validar: deps.validar, almacen: deps.almacen, registrar: deps.registrar, ahora: deps.ahora },
    );
  } catch {
    // El importador revierte la transacción antes de que el error llegue aquí.
    return errorInterno(deps, u, "importar", sha256);
  }
  await auditar(deps, {
    usuarioId: u.usuarioId,
    operacion: "importar",
    estado: r.estado,
    codigo: r.codigo,
    sha256: r.sha256,
    codigoPaquete: null,
    capituloId: r.identidad?.capituloId ?? null,
    competenciaId: r.identidad?.competenciaId ?? null,
    origenCapitulo: r.identidad?.origen ?? null,
    version: r.version,
  });
  // S2: una corrección pendiente impide importar otra: es un conflicto (409), no un fallo del servidor.
  const status =
    r.estado === "importado" ? 201
    : r.estado === "duplicado" ? 200
    : r.estado === "rechazado" ? 422
    : r.codigo === "correccion_pendiente" ? 409
    : r.reintentable ? 503
    : 500;
  return json({ importacion: respuestaImportacion(r) }, status);
}
