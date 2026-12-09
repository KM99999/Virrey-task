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

export type FuenteCapitulo = "demostracion" | "base_de_datos" | "paquete_subido";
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

/** Identidad de la unidad según T6.1 (la que le daría la importación), sólo para mostrarla. */
export type IdentidadVista =
  | { ok: true; origen: "CATALOGO" | "DERIVADA"; capituloId: string; competenciaId: string; clave: string; capituloDeclarado: string | null }
  | { ok: false; codigo: string; mensaje: string };

/** Mismo tope que el puente (`MAX_ENTRADA_MOTOR`). */
export const MAX_PAQUETE_BYTES = 2 * 1024 * 1024;

const SECCIONES_PAQUETE = ["metadata_catalogo", "unidad", "metodos", "procedimientos", "ejercicios"];

/**
 * Comprobación del archivo EN EL NAVEGADOR, antes de enviarlo: extensión,
 * tamaño, vacío, JSON y forma mínima. No valida el contrato (eso es T3 en el
 * servidor): sólo evita enviar lo que claramente no es un paquete.
 */
export function comprobarArchivoPaquete(
  nombre: string,
  bytes: number,
  texto: string,
): { ok: true; paquete: Json } | { ok: false; mensaje: string } {
  if (!/\.json$/i.test(nombre)) return { ok: false, mensaje: "Elige un archivo .json." };
  if (bytes === 0 || !texto.trim()) return { ok: false, mensaje: "El archivo está vacío." };
  if (bytes > MAX_PAQUETE_BYTES) return { ok: false, mensaje: "El archivo supera el tamaño máximo (2 MiB)." };
  let valor: unknown;
  try {
    valor = JSON.parse(texto);
  } catch {
    return { ok: false, mensaje: "El archivo no es un JSON válido." };
  }
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return { ok: false, mensaje: "El archivo no es un paquete curricular: la raíz debe ser un objeto JSON." };
  if (!SECCIONES_PAQUETE.some((k) => k in (valor as Json))) {
    return { ok: false, mensaje: "El archivo no parece un paquete curricular v2.2 (no trae metadata_catalogo, unidad, metodos, procedimientos ni ejercicios)." };
  }
  return { ok: true, paquete: valor as Json };
}

/** Un paquete subido como capítulo de la revisión: temporal, de sólo lectura, nunca en la base. */
export function capituloDePaqueteSubido(nombreArchivo: string, paquete: Json): CapituloRevision {
  const u = objeto(paquete.unidad);
  const m = objeto(paquete.metadata_catalogo);
  return {
    id: "paquete-subido",
    fuente: "paquete_subido",
    titulo: texto(u.tema) ?? nombreArchivo,
    paquete,
    publicacion: {
      estado: "Paquete subido (temporal)",
      version: texto(m.version),
      nota: "No está en la base de datos ni se guarda: desaparece al descartarlo o cerrar la página.",
    },
    edicion: { disponible: false, motivo: "Paquete subido: sólo revisión. El archivo original no se modifica." },
    validacion: { disponible: true, motivo: "Validador real (Python T1–T3) con el catálogo CNEB configurado en el servidor." },
    evidencia: {},
  };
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
  /** `contrato` | `curricular` | `contenido` | `calidad` (lo da el validador). */
  categoria?: string;
  /** Lo que se esperaba / lo que se encontró, ya acotados por el validador. */
  esperado?: string;
  encontrado?: string;
  /** `PENDING_CLIENT_DECISION:Dn` si depende de una decisión pendiente del cliente. */
  decision?: string;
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
    ...(h.categoria ? { categoria: h.categoria } : {}),
    ...(typeof h.esperado === "string" ? { esperado: h.esperado } : {}),
    ...(typeof h.encontrado === "string" ? { encontrado: h.encontrado } : {}),
    ...(typeof h.decision === "string" ? { decision: h.decision } : {}),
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
 *   · `falta`       — el campo no está en el contenido (no es lo mismo que inválido);
 *   · `ok` / `error` / `advertencia` — lo que dijo el validador.
 */
export type EstadoComprobacion = "sin_validar" | "no_aplica" | "falta" | "ok" | "error" | "advertencia";

// ── Pizarra y voz de los ejercicios (decisión D1) ───────────────────────────

/** Campos de pizarra y voz de un ejercicio: opcionales hoy (D1), el documento IC los pide. */
export const CAMPOS_VOZ_EJERCICIO = ["formula_katex", "locucion_avatar"] as const;
export type CampoVozEjercicio = (typeof CAMPOS_VOZ_EJERCICIO)[number];

const NOMBRE_CAMPO_VOZ: Record<CampoVozEjercicio, string> = {
  formula_katex: "la pizarra del ejercicio (`formula_katex`)",
  locucion_avatar: "la locución del avatar (`locucion_avatar`)",
};

/** Código y ruta del aviso AGREGADO del validador (`ingesta/contrato/validar.py`). */
export const AVISO_VOZ_AGREGADO = { codigo: "voz_ejercicio_ausente", ruta: "$.ejercicios" } as const;

/** Mismo criterio que el validador: un campo está ausente si no tiene la clave o vale `null`. */
export function camposVozAusentes(ejercicio: Json): CampoVozEjercicio[] {
  return CAMPOS_VOZ_EJERCICIO.filter((c) => !(c in ejercicio) || ejercicio[c] === null);
}

/**
 * Hallazgos de UN ejercicio: los que el validador sitúa dentro de su ruta, más
 * el DESGLOSE del aviso agregado `voz_ejercicio_ausente` (que el validador da
 * en `$.ejercicios`, sin decir qué ejercicios). El desglose usa el mismo
 * criterio que el validador, que cuenta los ejercicios sin `locucion_avatar`:
 * a cada uno de ésos se le atribuye cada campo de pizarra/voz ausente. Así el
 * número de ejercicios con desglose es exactamente el N del aviso.
 *
 * No se duplica lo que ya tiene ruta propia (en modo estricto el validador
 * da `campo_requerido_ausente` por campo). Sólo para la vista del ejercicio:
 * el resumen y los hallazgos del capítulo no cambian.
 */
export function hallazgosEjercicio(hs: readonly Hallazgo[], ejercicio: Json, ruta: string): Hallazgo[] {
  const propios = deRuta(hs, ruta);
  const agregado = hs.find((h) => h.codigo === AVISO_VOZ_AGREGADO.codigo && h.ruta === AVISO_VOZ_AGREGADO.ruta);
  const ausentes = camposVozAusentes(ejercicio);
  if (!agregado || !ausentes.includes("locucion_avatar")) return propios;
  const desglose = ausentes
    .filter((c) => !propios.some((h) => dentroDe(h.ruta, `${ruta}.${c}`)))
    .map<Hallazgo>((c) => ({
      severidad: agregado.severidad,
      componente: agregado.componente,
      codigo: agregado.codigo,
      ruta: `${ruta}.${c}`,
      ...(agregado.decision ? { decision: agregado.decision } : {}),
      mensaje: `falta ${NOMBRE_CAMPO_VOZ[c]}. Desglose del aviso del capítulo en ${AVISO_VOZ_AGREGADO.ruta} (hoy opcional; decisión D1 pendiente).`,
    }));
  return [...propios, ...desglose];
}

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
  const propios = hallazgosEjercicio(hs, ejercicio, ruta);
  const plantilla = ejercicio.es_plantilla === true;
  const pistas = textos(ejercicio.pistas).length;
  const ausentes = camposVozAusentes(ejercicio);
  const enCampoVoz = (h: Hallazgo) => CAMPOS_VOZ_EJERCICIO.some((c) => dentroDe(h.ruta, `${ruta}.${c}`));
  // Ausente → «falta» (nunca «correcto»); presente → lo que diga T2 sobre ESE campo.
  const campo = (c: CampoVozEjercicio): EstadoComprobacion =>
    ausentes.includes(c) ? "falta" : estadoComprobacion(validado, propios, (h) => h.componente === "T2" && dentroDe(h.ruta, `${ruta}.${c}`));
  return {
    /** LaTeX y narración del enunciado y las pistas (T2); la pizarra y la locución van aparte. */
    latex: estadoComprobacion(validado, propios, (h) => h.componente === "T2" && !enCampoVoz(h)),
    pizarra: campo("formula_katex"),
    locucion: campo("locucion_avatar"),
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
