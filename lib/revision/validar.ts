import { NextResponse } from "next/server";

import { MAX_ENTRADA_MOTOR } from "@/lib/ingesta/configuracion";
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

export async function manejarValidacionRevision(req: Request, deps: DependenciasValidarRevision): Promise<Response> {
  if (!deps.usuario) return error(401, "no_autenticado", "No autenticado.");
  if (deps.usuario.rol !== "SUPERADMIN") return error(403, "no_autorizado", "Sólo el administrador de la plataforma puede hacer esto.");

  const tipo = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (tipo !== "application/json") return error(415, "tipo_no_admitido", "Envía JSON.");
  const max = Math.min(deps.maxBytes ?? MAX_ENTRADA_MOTOR, MAX_ENTRADA_MOTOR) + 1024;
  const declarada = req.headers.get("content-length");
  if (declarada !== null && (!/^\d+$/.test(declarada) || Number(declarada) > max)) {
    return error(413, "entrada_demasiado_grande", "El capítulo supera el tamaño máximo.");
  }
  // Lectura con tope: no se confía en Content-Length.
  let texto = "";
  if (req.body) {
    const lector = req.body.getReader();
    const decod = new TextDecoder("utf-8");
    let total = 0;
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await lector.cancel().catch(() => undefined);
        return error(413, "entrada_demasiado_grande", "El capítulo supera el tamaño máximo.");
      }
      texto += decod.decode(value, { stream: true });
    }
    texto += decod.decode();
  }
  let cuerpo: unknown;
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    return error(400, "json_invalido", "El cuerpo no es JSON válido.");
  }
  const c = cuerpo as { capituloId?: unknown; paquete?: unknown } | null;
  if (!c || typeof c !== "object" || typeof c.capituloId !== "string" || !c.paquete || typeof c.paquete !== "object" || Array.isArray(c.paquete)) {
    return error(400, "solicitud_invalida", "Faltan el capítulo o su contenido.");
  }
  if (!deps.demostracionActiva || !deps.esIdDemostracion(c.capituloId)) {
    // Un capítulo guardado (o un id inventado) no se valida por esta vía.
    return error(404, "capitulo_no_validable", "Este capítulo no se puede validar desde la revisión.");
  }

  const r = await deps.validar({ paquete: JSON.stringify(c.paquete), modo: "predeterminada" });
  return NextResponse.json(acotar(r));
}

/** Tope de hallazgos y de longitud de mensaje (el puente ya los devuelve sin rutas ni contenido). */
function acotar(r: ResultadoValidacion): ResultadoValidacion {
  if (r.estado === "fallo_ejecucion") return r;
  const corta = <T extends { mensaje: string }>(hs: T[]) =>
    hs.slice(0, MAX_HALLAZGOS).map((h) => ({ ...h, mensaje: h.mensaje.length > MAX_MENSAJE ? `${h.mensaje.slice(0, MAX_MENSAJE - 1)}…` : h.mensaje }));
  if (r.estado === "entrada_invalida") return { ...r, errores: corta(r.errores) };
  return { ...r, errores: corta(r.errores), advertencias: corta(r.advertencias) };
}
