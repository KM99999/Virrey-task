import { prisma } from "@/lib/prisma";
import { esEjercicioImportado, esClaveImportada } from "@/lib/ingesta/semilla";

import { PAQUETES_DEMOSTRACION } from "./demostracion";
import type { CapituloRevision, EvidenciaGuardada, Json, OpcionCapitulo } from "./modelo";

/**
 * De dónde salen los capítulos de `/admin/revision`. SÓLO servidor, y SÓLO
 * después de comprobar que quien pide es SUPERADMIN (página y ruta lo hacen).
 *
 * Base de datos: sólo el catálogo BASE importado —tema `cneb:` con
 * `institucionId` null, y de él sólo filas MAESTRO sin colegio y con la marca
 * del importador—. Nunca el banco privado de un docente ni el catálogo de un
 * colegio, aunque cuelguen del mismo tema.
 */

/** Demostración: fuera de producción, o activada a mano con `REVISION_CURRICULAR_DEMO=1`. */
export function demostracionActiva(entorno: Record<string, string | undefined> = process.env): boolean {
  return entorno.NODE_ENV !== "production" || entorno.REVISION_CURRICULAR_DEMO === "1";
}

const PREFIJO_DEMO = "demo:";

export function esIdDemostracion(id: string): boolean {
  return id.startsWith(PREFIJO_DEMO) && PAQUETES_DEMOSTRACION.some((p) => `${PREFIJO_DEMO}${p.id}` === id);
}

export function paqueteDemostracion(id: string): Json | null {
  const p = PAQUETES_DEMOSTRACION.find((x) => `${PREFIJO_DEMO}${x.id}` === id);
  return p ? (structuredClone(p.paquete) as Json) : null;
}

const DONDE_TEMA_IMPORTADO = { clave: { startsWith: "cneb:" }, institucionId: null } as const;

export async function listarCapitulos(): Promise<OpcionCapitulo[]> {
  const temas = await prisma.nodoConocimiento.findMany({
    where: DONDE_TEMA_IMPORTADO,
    orderBy: [{ titulo: "asc" }],
    select: { id: true, titulo: true, clave: true },
    take: 200,
  });
  const reales: OpcionCapitulo[] = temas
    .filter((t) => esClaveImportada(t.clave))
    .map((t) => ({ id: t.id, titulo: t.titulo, fuente: "base_de_datos" }));
  const demo: OpcionCapitulo[] = demostracionActiva()
    ? PAQUETES_DEMOSTRACION.map((p) => ({
        id: `${PREFIJO_DEMO}${p.id}`,
        titulo: String((p.paquete.unidad as Json).tema),
        fuente: "demostracion",
      }))
    : [];
  return [...reales, ...demo];
}

export async function cargarCapitulo(id: string): Promise<CapituloRevision | null> {
  if (id.startsWith(PREFIJO_DEMO)) {
    if (!demostracionActiva() || !esIdDemostracion(id)) return null;
    const paquete = paqueteDemostracion(id)!;
    return {
      id,
      fuente: "demostracion",
      titulo: String((paquete.unidad as Json).tema),
      paquete,
      publicacion: { estado: "Demostración", version: "2.2 (contrato)", nota: "Contenido sintético: nunca se publica ni se guarda en la base de datos." },
      edicion: { disponible: true, motivo: "El borrador se guarda SÓLO en este navegador (no en el servidor)." },
      validacion: { disponible: true, motivo: "Validador real (Python T1–T3) con el catálogo SINTÉTICO de demostración." },
      evidencia: {},
    };
  }
  return capituloDeBaseDeDatos(id);
}

// ── Base de datos (sólo lectura) ────────────────────────────────────────────

const ETAPA: Record<string, string> = { INICIAL: "Inicial", PRIMARIA: "Primaria", SECUNDARIA: "Secundaria", SUPERIOR: "Superior" };
const DIFICULTAD: Record<string, string> = { BASICO: "Básico", INTERMEDIO: "Intermedio", AVANZADO: "Avanzado" };

function evidencia(validado: boolean, validadoEn: Date | null, informe: unknown, estado: string): EvidenciaGuardada {
  const ingesta = informe && typeof informe === "object" ? (informe as Json).ingesta : null;
  const por = ingesta && typeof ingesta === "object" ? (ingesta as Json).verificadoPor : null;
  return {
    validado,
    validadoEn: validadoEn ? validadoEn.toISOString() : null,
    verificadoPor: Array.isArray(por) ? por.filter((x): x is string => typeof x === "string") : [],
    estado,
  };
}

const orden = (m: unknown) => {
  const i = m && typeof m === "object" ? (m as Json).ingesta : null;
  const o = i && typeof i === "object" ? (i as Json).ordenPaquete : null;
  return typeof o === "number" ? o : Number.MAX_SAFE_INTEGER;
};

async function capituloDeBaseDeDatos(id: string): Promise<CapituloRevision | null> {
  const tema = await prisma.nodoConocimiento.findFirst({
    where: { id, ...DONDE_TEMA_IMPORTADO },
    select: { id: true, titulo: true, clave: true, estado: true, etapa: true, cursoMin: true, motor: true },
  });
  if (!tema || !esClaveImportada(tema.clave)) return null;
  const catalogoBase = { nodoId: tema.id, ambito: "MAESTRO", institucionId: null } as const;
  const [ejercicios, procedimientos] = await Promise.all([
    prisma.ejercicio.findMany({
      where: catalogoBase,
      select: {
        enunciado: true, respuestaCorrecta: true, respuestaFormula: true, plantilla: true, parametros: true, pistas: true,
        nivel: true, estado: true, validado: true, validadoEn: true, informeValidacion: true, metadatos: true,
      },
      take: 500,
    }),
    prisma.procedimiento.findMany({
      where: catalogoBase,
      select: { tipo: true, titulo: true, descripcion: true, ejemplo: true, respuestaEjemplo: true, pasos: true, estado: true, metadatos: true },
      take: 200,
    }),
  ]);
  const importados = ejercicios.filter((e) => esEjercicioImportado(e)).sort((a, b) => orden(a.metadatos) - orden(b.metadatos));
  const procs = procedimientos.filter((p) => esEjercicioImportado(p)).sort((a, b) => orden(a.metadatos) - orden(b.metadatos));

  const [, capituloId, competenciaId] = tema.clave.split(":");
  const evid: Record<string, EvidenciaGuardada> = {};
  const vistaEjercicios = importados.map((e, i) => {
    evid[`$.ejercicios[${i}]`] = evidencia(e.validado, e.validadoEn, e.informeValidacion, e.estado);
    const m = (e.metadatos ?? {}) as Json;
    const variables = Array.isArray(e.parametros)
      ? Object.fromEntries((e.parametros as Json[]).map((p) => [String(p.nombre ?? "?"), p.valores ?? p]))
      : undefined;
    return {
      orden: i + 1,
      dificultad: DIFICULTAD[e.nivel] ?? e.nivel,
      es_plantilla: e.plantilla,
      enunciado_katex: e.enunciado,
      ...(e.plantilla ? { formula_respuesta: e.respuestaFormula, variables } : { respuesta_correcta: e.respuestaCorrecta }),
      pistas: e.pistas,
      formula_katex: m.formulaKatex ?? null,
      locucion_avatar: m.locucionAvatar ?? null,
      estado: e.estado,
    };
  });
  // Pasos guardados por el importador: `{ explica, escribe }`; los títulos, en `metadatos.ingesta.titulosPasos`.
  const pasos = (p: unknown, metadatos: unknown) => {
    const ingesta = metadatos && typeof metadatos === "object" ? (metadatos as Json).ingesta : null;
    const titulos = ingesta && typeof ingesta === "object" && Array.isArray((ingesta as Json).titulosPasos) ? ((ingesta as Json).titulosPasos as unknown[]) : [];
    return (Array.isArray(p) ? (p as Json[]) : []).map((x, i) => ({
      orden: i + 1,
      titulo: typeof titulos[i] === "string" ? titulos[i] : null,
      formula_katex: x.escribe ?? null,
      locucion_avatar: x.explica ?? null,
    }));
  };
  const metodos = procs.filter((p) => p.tipo === "METODO").map((p, i) => ({
    orden: i + 1, titulo: p.titulo, explicacion_avatar: p.descripcion, ejemplo_katex: p.ejemplo, formula_katex: null, locucion_avatar: null, estado: p.estado,
  }));
  const procedimientosVista = procs.filter((p) => p.tipo !== "METODO").map((p, i) => ({
    orden: i + 1, titulo: p.titulo, introduccion_avatar: p.descripcion, enunciado_katex: p.ejemplo, pasos: pasos(p.pasos, p.metadatos), estado: p.estado,
  }));

  return {
    id: tema.id,
    fuente: "base_de_datos",
    titulo: tema.titulo,
    paquete: {
      metadata_catalogo: { capitulo_id: capituloId ?? null },
      unidad: {
        tema: tema.titulo,
        etapa: tema.etapa ? ETAPA[tema.etapa] ?? tema.etapa : null,
        grado_minimo: tema.cursoMin ? `${tema.cursoMin}.º Grado` : null,
        competencia_minedu: competenciaId ? `${competenciaId} (identificador; el nombre no se guarda en el modelo actual)` : null,
        motor_id: tema.motor,
      },
      metodos,
      procedimientos: procedimientosVista,
      ejercicios: vistaEjercicios,
    },
    publicacion: {
      estado: tema.estado,
      version: null,
      nota: "La versión del paquete se guarda en el esquema de versiones, que aún no está adoptado (migración pendiente).",
    },
    edicion: { disponible: false, motivo: "Editar un capítulo guardado necesita el esquema de borradores y versiones (migración pendiente). Lo publicado sigue protegido (F2)." },
    validacion: {
      disponible: false,
      motivo: "Revalidar un capítulo guardado necesita rehacer su paquete exacto, que el modelo actual no conserva. Se muestra la evidencia guardada al importar.",
    },
    evidencia: evid,
  };
}
