import { NextResponse } from "next/server";

import { MAX_ENTRADA_MOTOR } from "@/lib/ingesta/configuracion";
import { resolverIdentidad } from "@/lib/ingesta/identidad";
import type { IdentidadVista } from "@/lib/revision/modelo";
import type { ResultadoValidacion, SolicitudValidacion } from "@/lib/ingesta/tipos";

/**
 * POST /api/admin/revision/validar — valida el BORRADOR de un capítulo de
 * DEMOSTRACIÓN con el validador real (Python T1–T3, por el puente de T4).
 *
 * Qué NO hace: no guarda nada, no importa, no publica, no toca la base de
 * datos. El catálogo y el intérprete los fija el servidor; de la petición
 * sólo se usan el id del capítulo (que debe ser uno de demostración, con la
 * demostración activa) y el paquete (JSON, ≤ 2 MiB). Ninguna ruta de archivo
 * ni opción del validador llega de la petición.
 *
 * Los capítulos guardados en la base de datos no se revalidan aquí: el modelo
 * actual no conserva su paquete exacto (ver `fuentes.ts`).
 */

export interface DependenciasValidarRevision {
  usuario: { usuarioId: string; rol: string } | null;
  demostracionActiva: boolean;
  esIdDemostracion: (id: string) => boolean;
  validar: (s: SolicitudValidacion) => Promise<ResultadoValidacion>;
  maxBytes?: number;
}

const MAX_HALLAZGOS = 200;
const MAX_MENSAJE = 300;

const error = (status: number, codigo: string, mensaje: string) => NextResponse.json({ error: mensaje, codigo }, { status });

type Lectura = { ok: true; texto: string; valor: unknown } | { ok: false; respuesta: Response };

/**
 * Cuerpo JSON con tope de tamaño (sin fiarse de Content-Length), UTF-8
 * estricto y sin devolver el error del analizador (podría citar contenido).
 */
async function leerJson(req: Request, max: number, que: string): Promise<Lectura> {
  const tipo = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (tipo !== "application/json") return { ok: false, respuesta: error(415, "tipo_no_admitido", "Envía un archivo JSON.") };
  const declarada = req.headers.get("content-length");
  const grande = () => ({ ok: false as const, respuesta: error(413, "entrada_demasiado_grande", `${que} supera el tamaño máximo (2 MiB).`) });
  if (declarada !== null && (!/^\d+$/.test(declarada) || Number(declarada) > max)) return grande();
  const partes: Uint8Array[] = [];
  let total = 0;
  if (req.body) {
    const lector = req.body.getReader();
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await lector.cancel().catch(() => undefined);
        return grande();
      }
      partes.push(value);
    }
  }
  if (total === 0) return { ok: false, respuesta: error(400, "cuerpo_vacio", `${que} está vacío.`) };
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    bytes.set(p, pos);
    pos += p.byteLength;
  }
  try {
    const texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { ok: true, texto, valor: JSON.parse(texto) as unknown };
  } catch {
    return { ok: false, respuesta: error(400, "json_invalido", `${que} no es un JSON válido (UTF-8).`) };
  }
}

const esObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function puerta(deps: { usuario: DependenciasValidarRevision["usuario"] }): Response | null {
  if (!deps.usuario) return error(401, "no_autenticado", "No autenticado.");
  if (deps.usuario.rol !== "SUPERADMIN") return error(403, "no_autorizado", "Sólo el administrador de la plataforma puede hacer esto.");
  return null;
}

export async function manejarValidacionRevision(req: Request, deps: DependenciasValidarRevision): Promise<Response> {
  const corte = puerta(deps);
  if (corte) return corte;
  const lectura = await leerJson(req, Math.min(deps.maxBytes ?? MAX_ENTRADA_MOTOR, MAX_ENTRADA_MOTOR) + 1024, "El capítulo");
  if (!lectura.ok) return lectura.respuesta;
  const c = lectura.valor as { capituloId?: unknown; paquete?: unknown } | null;
  if (!esObjeto(c) || typeof c.capituloId !== "string" || !esObjeto(c.paquete)) {
    return error(400, "solicitud_invalida", "Faltan el capítulo o su contenido.");
  }
  if (!deps.demostracionActiva || !deps.esIdDemostracion(c.capituloId)) {
    // Un capítulo guardado (o un id inventado) no se valida por esta vía.
    return error(404, "capitulo_no_validable", "Este capítulo no se puede validar desde la revisión.");
  }

  const r = await deps.validar({ paquete: JSON.stringify(c.paquete), modo: "predeterminada" });
  return NextResponse.json(acotar(r));
}

// ── Paquete subido (vista previa y validación, SIN importar) ────────────────

export interface DependenciasValidarPaquete {
  usuario: { usuarioId: string; rol: string } | null;
  /** El validador del servidor con SU catálogo (`INGESTA_CATALOGO_CNEB`), nunca el sintético. */
  validar: (s: SolicitudValidacion) => Promise<ResultadoValidacion>;
  maxBytes?: number;
}


/**
 * POST /api/admin/revision/validar-paquete — el cuerpo ES el archivo JSON del
 * paquete (≤ 2 MiB). Se valida en memoria con el validador real y el catálogo
 * CNEB que configure el servidor; se devuelve el informe y la identidad del
 * capítulo que le daría la importación (T6.1: oficial si el catálogo trae
 * capítulos, derivada `der.…` si no). No se guarda, no se importa, no se
 * publica y no se registra el contenido.
 *
 * `?modo=estricta` (opcional) valida con la política ESTRICTA ya definida en
 * el puente —las decisiones pendientes del cliente como obligatorias— para
 * SIMULAR qué bloquearía. Sólo esos dos valores; el catálogo, los ajustes y
 * el intérprete siguen sin poder elegirse.
 */
export async function manejarValidacionPaquete(req: Request, deps: DependenciasValidarPaquete): Promise<Response> {
  const corte = puerta(deps);
  if (corte) return corte;
  const pedido = new URL(req.url).searchParams.getAll("modo");
  if (pedido.length > 1 || (pedido.length === 1 && pedido[0] !== "predeterminada" && pedido[0] !== "estricta")) {
    return error(400, "modo_no_admitido", "Modo de validación no admitido (sólo «predeterminada» o «estricta»).");
  }
  const modo: "predeterminada" | "estricta" = pedido[0] === "estricta" ? "estricta" : "predeterminada";
  const lectura = await leerJson(req, Math.min(deps.maxBytes ?? MAX_ENTRADA_MOTOR, MAX_ENTRADA_MOTOR), "El paquete");
  if (!lectura.ok) return lectura.respuesta;
  if (!esObjeto(lectura.valor)) return error(400, "estructura_no_admitida", "El archivo no es un paquete curricular: la raíz debe ser un objeto JSON.");

  // Los bytes tal cual llegaron: lo validado es exactamente el archivo.
  const resultado = await deps.validar({ paquete: lectura.texto, modo });
  return NextResponse.json({ resultado: acotar(resultado), identidad: identidadDe(lectura.valor, resultado), modo });
}

function identidadDe(paquete: Record<string, unknown>, r: ResultadoValidacion): IdentidadVista | null {
  if (r.estado !== "validado") return null;
  const m = esObjeto(paquete.metadata_catalogo) ? paquete.metadata_catalogo : {};
  const u = esObjeto(paquete.unidad) ? paquete.unidad : {};
  const t = (v: unknown) => (typeof v === "string" ? v : "");
  const res = resolverIdentidad(
    {
      capituloId: typeof m.capitulo_id === "string" ? m.capitulo_id : null,
      etapa: t(u.etapa),
      grado: t(u.grado_minimo),
      rama: t(u.rama_disciplinaria),
      tema: t(u.tema),
    },
    r,
  );
  if (!res.ok) return { ok: false, codigo: res.codigo, mensaje: res.mensaje };
  const i = res.identidad;
  return { ok: true, origen: i.origen, capituloId: i.capituloId, competenciaId: i.competenciaId, clave: i.clave, capituloDeclarado: i.capituloDeclarado ?? null };
}

/** Tope de hallazgos y de longitud de mensaje (el puente ya los devuelve sin rutas ni contenido). */
function acotar(r: ResultadoValidacion): ResultadoValidacion {
  if (r.estado === "fallo_ejecucion") return r;
  const corta = <T extends { mensaje: string }>(hs: T[]) =>
    hs.slice(0, MAX_HALLAZGOS).map((h) => ({ ...h, mensaje: h.mensaje.length > MAX_MENSAJE ? `${h.mensaje.slice(0, MAX_MENSAJE - 1)}…` : h.mensaje }));
  if (r.estado === "entrada_invalida") return { ...r, errores: corta(r.errores) };
  return { ...r, errores: corta(r.errores), advertencias: corta(r.advertencias) };
}
