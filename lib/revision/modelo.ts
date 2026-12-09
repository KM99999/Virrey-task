/**
 * REVISIÓN CURRICULAR (`/admin/revision`) — modelo de vista, puro.
 *
 * La pantalla trabaja sobre la forma del contrato v2.2 (`metadata_catalogo`,
 * `unidad`, `metodos`, `procedimientos`, `ejercicios`): es lo que entiende el
 * validador real y lo que produce la importación. Un capítulo puede venir de:
 *
 *   · `demostracion`  → paquete sintético (`demostracion.ts`). Editable en un
 *                       borrador LOCAL del navegador y validable con el
 *                       validador real (Python T1–T3) y un catálogo sintético.
 *   · `base_de_datos` → un tema importado (`cneb:`) leído de las tablas
 *                       actuales. Sólo lectura: sin el esquema de versiones
 *                       (migración pendiente) no hay dónde guardar un
 *                       borrador, ni forma exacta de rehacer el paquete para
 *                       revalidarlo. Se muestra la evidencia guardada al
 *                       importar, tal cual.
 *
 * Nada de este módulo inventa resultados: el estado de validación sale de un
 * `ResultadoValidacion` real o se declara «sin validar» / «no disponible».
 */

import type { ResultadoValidacion } from "@/lib/ingesta/tipos";

// Los componentes de cliente toman el tipo de aquí, no de `lib/ingesta` (regla del puente T4).
export type { ResultadoValidacion };

export type FuenteCapitulo = "demostracion" | "base_de_datos";
export type Json = Record<string, unknown>;

/** Lo que el validador dejó en la fila al importar (`informeValidacion`), sin reinterpretarlo. */
export interface EvidenciaGuardada {
  validado: boolean;
  validadoEn: string | null;
  verificadoPor: string[];
  estado: string;
}

export interface CapituloRevision {
  id: string;
  fuente: FuenteCapitulo;
  titulo: string;
  /** Paquete (demostración) o vista con la forma del paquete (base de datos). */
  paquete: Json;
  publicacion: { estado: string; version: string | null; nota: string };
  edicion: { disponible: boolean; motivo: string };
  validacion: { disponible: boolean; motivo: string };
  /** Sólo `base_de_datos`: por ruta (`$.ejercicios[0]`). */
  evidencia: Record<string, EvidenciaGuardada>;
}

export interface OpcionCapitulo {
  id: string;
  titulo: string;
  fuente: FuenteCapitulo;
}

/** Virrey: exactamente tres pistas por ejercicio. */
export const PISTAS_REQUERIDAS = 3;

export const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
export const lista = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === "object") : []);
export const textos = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const objeto = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});

export interface CampoMetadato {
  etiqueta: string;
  ruta: string;
  valor: string | null;
  /** Por qué falta, si falta y se sabe. */
  nota?: string;
}

/**
 * Metadatos CNEB del capítulo. `identificacion` (opcional) es la del
 * validador: aporta el CICLO, que no viene en el paquete (lo deduce el
 * catálogo a partir del grado).
 */
export function metadatosCneb(paquete: Json, identificacion?: { ciclo: string | null; capitulo: number | null } | null): CampoMetadato[] {
  const m = objeto(paquete.metadata_catalogo);
  const u = objeto(paquete.unidad);
  const capacidades = textos(u.capacidades_minedu);
  return [
    { etiqueta: "Tema (capítulo)", ruta: "$.unidad.tema", valor: texto(u.tema) },
    { etiqueta: "Código del paquete", ruta: "$.metadata_catalogo.codigo_paquete", valor: texto(m.codigo_paquete) },
    {
      etiqueta: "Identificador de capítulo",
      ruta: "$.metadata_catalogo.capitulo_id",
      valor: texto(m.capitulo_id),
      nota: "Opcional (decisión D2): el catálogo actual no trae capítulos oficiales.",
    },
    { etiqueta: "Marco curricular", ruta: "$.metadata_catalogo.marco_curricular", valor: texto(m.marco_curricular) },
    { etiqueta: "Etapa", ruta: "$.unidad.etapa", valor: texto(u.etapa) },
    { etiqueta: "Grado", ruta: "$.unidad.grado_minimo", valor: texto(u.grado_minimo) },
    {
      etiqueta: "Ciclo CNEB",
      ruta: "$.unidad.grado_minimo",
      valor: identificacion?.ciclo ?? null,
      nota: identificacion ? "El catálogo no asigna ciclo a este grado." : "Lo deduce el catálogo al validar: pulsa «Validar capítulo».",
    },
    { etiqueta: "Rama disciplinaria", ruta: "$.unidad.rama_disciplinaria", valor: texto(u.rama_disciplinaria) },
    { etiqueta: "Competencia", ruta: "$.unidad.competencia_minedu", valor: texto(u.competencia_minedu) },
    { etiqueta: "Capacidades", ruta: "$.unidad.capacidades_minedu", valor: capacidades.length ? capacidades.join(" · ") : null },
    { etiqueta: "Desempeño", ruta: "$.unidad.desempeno_minedu", valor: texto(u.desempeno_minedu) },
    { etiqueta: "Motor", ruta: "$.unidad.motor_id", valor: texto(u.motor_id) },
  ];
}

/** Recuentos del capítulo. */
export function recuentos(paquete: Json) {
  const ejercicios = lista(paquete.ejercicios);
  return {
    metodos: lista(paquete.metodos).length,
    procedimientos: lista(paquete.procedimientos).length,
    ejercicios: ejercicios.length,
    plantillas: ejercicios.filter((e) => e.es_plantilla === true).length,
    pistasDistintasDeTres: ejercicios.filter((e) => textos(e.pistas).length !== PISTAS_REQUERIDAS).length,
  };
}

// ── Resultados de validación ────────────────────────────────────────────────

export interface Hallazgo {
  severidad: "error" | "advertencia";
  componente: "T1" | "T2" | "T3";
  codigo: string;
  ruta: string;
  mensaje: string;
}

export function hallazgos(r: ResultadoValidacion | null): Hallazgo[] {
  if (!r || r.estado === "fallo_ejecucion") return [];
  const advertencias = r.estado === "validado" ? r.advertencias : [];
  return [...r.errores, ...advertencias].map((h) => ({
    severidad: h.severidad,
    componente: h.componente,
    codigo: h.codigo,
    ruta: h.ruta,
    mensaje: h.mensaje,
  }));
}

/** ¿`ruta` es `base` o está dentro de ella? (`$.ejercicios[1].pistas` está en `$.ejercicios[1]`). */
export function dentroDe(ruta: string, base: string): boolean {
  return ruta === base || ruta.startsWith(`${base}.`) || ruta.startsWith(`${base}[`);
}

export const deRuta = (hs: readonly Hallazgo[], base: string) => hs.filter((h) => dentroDe(h.ruta, base));

/** Hallazgos que no son de ningún método, procedimiento o ejercicio concreto. */
export const delCapitulo = (hs: readonly Hallazgo[]) => hs.filter((h) => !/^\$\.(metodos|procedimientos|ejercicios)\[\d+\]/.test(h.ruta));

/**
 * Estado de UNA comprobación de un elemento según una validación real:
 *   · `sin_validar` — no se ha ejecutado el validador (o el borrador cambió);
 *   · `no_aplica`   — esa comprobación no corresponde a este elemento;
 *   · `ok` / `error` / `advertencia` — lo que dijo el validador.
 */
export type EstadoComprobacion = "sin_validar" | "no_aplica" | "ok" | "error" | "advertencia";

export function estadoComprobacion(
  validado: boolean,
  hs: readonly Hallazgo[],
  filtro: (h: Hallazgo) => boolean,
  aplica = true,
): EstadoComprobacion {
  if (!aplica) return "no_aplica";
  if (!validado) return "sin_validar";
  const propios = hs.filter(filtro);
  if (propios.some((h) => h.severidad === "error")) return "error";
  if (propios.length) return "advertencia";
  return "ok";
}

/** Comprobaciones de un ejercicio, para las insignias de la pestaña «Ejercicios». */
export function comprobacionesEjercicio(ejercicio: Json, ruta: string, validado: boolean, hs: readonly Hallazgo[]) {
  const propios = deRuta(hs, ruta);
  const plantilla = ejercicio.es_plantilla === true;
  const pistas = textos(ejercicio.pistas).length;
  return {
    latex: estadoComprobacion(validado, propios, (h) => h.componente === "T2"),
    respuesta: estadoComprobacion(validado, propios, (h) => h.componente === "T1", !plantilla),
    combinaciones: estadoComprobacion(validado, propios, (h) => h.componente === "T1", plantilla),
    contrato: estadoComprobacion(validado, propios, (h) => h.componente === "T3"),
    pistas: { cuantas: pistas, ok: pistas === PISTAS_REQUERIDAS },
  };
}

/** Huella estable del contenido (para saber si una validación sigue valiendo). */
export function huellaContenido(paquete: Json): string {
  const ordenar = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(ordenar)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.keys(v as Json).sort().map((k) => [k, ordenar((v as Json)[k])]))
        : v;
  return JSON.stringify(ordenar(paquete));
}
