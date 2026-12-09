/**
 * T6 · D2/D4 — Identidad canónica de una unidad curricular importada.
 *
 *   unidad = (capitulo_id, competencia_id)
 *
 * D2 (decisión de Virrey): **id oficial si existe; si no, clave derivada
 * determinista y documentada.** El modo lo fija el CATÁLOGO con el que T3
 * validó (`informe.catalogoConCapitulos`), nunca el paquete:
 *
 *   · `true`  → modo CATÁLOGO: `capitulo_id` = `metadata_catalogo.capitulo_id`,
 *     VERIFICADO por T3 contra `capitulos[]`. Sin él, se rechaza (como en T6).
 *   · `false` → modo DERIVADO: el catálogo no trae `capitulos[]`, así que no hay
 *     id oficial que verificar. `capitulo_id` = `claveDerivada(etapa, grado,
 *     rama, tema)`. Un `capitulo_id` que el paquete declare NO decide la
 *     identidad (nadie lo puede verificar): se guarda como «declarado».
 *   · `null`  → no se sabe qué catálogo se usó: se rechaza.
 *
 * Una clave derivada NUNCA se presenta como oficial: lleva el prefijo `der.`,
 * que T3 reserva (un catálogo no puede tener un capítulo `der.…`), y la versión
 * guarda `origenCapitulo = DERIVADA`.
 *
 * `competencia_id` es siempre el `id` del catálogo de la competencia del
 * paquete (coincidencia EXACTA del nombre, T3). Un capítulo con varias
 * competencias llega en paquetes separados (D4): cada uno es otra unidad.
 *
 * El sha256 del archivo NO es identidad: sólo detecta el mismo archivo (atajo
 * «duplicado»). Dos archivos distintos de la misma unidad son dos versiones.
 *
 * La clave del tema es `cneb:<capitulo_id>:<competencia_id>`. Una colisión
 * NUNCA se resuelve con `claveUnica()` (que añadiría `-2`): es un error.
 *
 * Algoritmo, normalización, colisiones y cambio de tema: ingesta/T6_1_INTEGRACION.md §10.
 */

import { createHash } from "node:crypto";

import type { ResultadoValidado } from "./tipos.ts";
import type { CodigoImportacion, IdentidadUnidad } from "./importacion-tipos.ts";

export const PREFIJO_CLAVE = "cneb:";
/** Prefijo reservado de las claves derivadas (T3: `PREFIJO_CLAVE_DERIVADA`). */
export const PREFIJO_DERIVADA = "der.";
/** Mismo patrón que T3 (`PATRON_CAPITULO_ID` en `ingesta/contrato/esquema.py`). */
export const PATRON_CAPITULO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const PATRON_COMPETENCIA_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
/** Longitud máxima de un `capitulo_id` (la del patrón). */
export const MAX_CLAVE = 80;
/** Hex del sha256 que se añade al tema cuando la clave no cabe. */
export const HEX_SUFIJO = 10;
/** Mismo formato que `mapeo.ts` (`grado_minimo`). */
const PATRON_GRADO = /^([1-9])\.º Grado$/;

export function claveDeUnidad(capituloId: string, competenciaId: string): string {
  return `${PREFIJO_CLAVE}${capituloId}:${competenciaId}`;
}

/**
 * Normalización de un texto para la clave: NFKD, sin marcas diacríticas,
 * minúsculas, toda racha de caracteres fuera de [a-z0-9] → «-», sin «-» en los
 * extremos. «Álgebra» = «algebra» = «ALGEBRA»; «Ecuaciones: lineales» =
 * «ecuaciones lineales». Devuelve "" si no queda nada.
 */
export function normalizarParaClave(texto: string): string {
  return texto
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export type Derivacion = { ok: true; clave: string } | { ok: false; mensaje: string; ruta: string };

export interface DatosDerivacion {
  etapa: string;
  /** `grado_minimo` tal como llega («1.º Grado»). */
  grado: string;
  rama: string;
  tema: string;
}

/**
 * Clave derivada: `der.<etapa>-<grado>.<rama>.<tema>`, p. ej.
 * `der.secundaria-1.algebra.ecuaciones-lineales-de-primer-grado`.
 *
 * Si no cabe en 80 caracteres, el tema se recorta y se le añade
 * `-<10 hex del sha256 del tema normalizado COMPLETO>`, de modo que dos temas
 * largos que sólo difieren al final sigan dando claves distintas.
 */
export function claveDerivada(d: DatosDerivacion): Derivacion {
  const grado = typeof d.grado === "string" ? d.grado.match(PATRON_GRADO) : null;
  if (!grado) return { ok: false, ruta: "$.unidad.grado_minimo", mensaje: "grado no reconocible para la clave derivada" };
  const partes: Array<[string, string]> = [
    ["etapa", d.etapa],
    ["rama_disciplinaria", d.rama],
    ["tema", d.tema],
  ];
  const n: string[] = [];
  for (const [campo, valor] of partes) {
    const s = typeof valor === "string" ? normalizarParaClave(valor) : "";
    if (!s) return { ok: false, ruta: `$.unidad.${campo}`, mensaje: `«${campo}» no deja caracteres válidos para la clave derivada` };
    n.push(s);
  }
  const [etapa, rama, tema] = n;
  const base = `${PREFIJO_DERIVADA}${etapa}-${grado[1]}.${rama}.`;
  let clave = base + tema;
  if (clave.length > MAX_CLAVE) {
    const sufijo = "-" + createHash("sha256").update(tema, "utf8").digest("hex").slice(0, HEX_SUFIJO);
    const cabe = MAX_CLAVE - base.length - sufijo.length;
    const recorte = tema.slice(0, Math.max(cabe, 0)).replace(/-+$/, "");
    if (!recorte) return { ok: false, ruta: "$.unidad", mensaje: "etapa y rama son demasiado largas para la clave derivada" };
    clave = base + recorte + sufijo;
  }
  if (!PATRON_CAPITULO_ID.test(clave)) return { ok: false, ruta: "$.unidad", mensaje: "la clave derivada no cumple el patrón de capitulo_id" };
  return { ok: true, clave };
}

export type ResolucionIdentidad =
  | { ok: true; identidad: IdentidadUnidad }
  | { ok: false; codigo: CodigoImportacion; mensaje: string; ruta: string };

/** Lo que `resolverIdentidad` lee de los bytes del paquete. */
export interface DatosIdentidadPaquete {
  /** `metadata_catalogo.capitulo_id` (puede faltar). */
  capituloId: string | null | undefined;
  etapa: string;
  grado: string;
  rama: string;
  tema: string;
}

/**
 * @param paquete campos leídos de los bytes.
 * @param informe el informe T3 de ESOS mismos bytes.
 */
export function resolverIdentidad(paquete: DatosIdentidadPaquete, informe: ResultadoValidado): ResolucionIdentidad {
  const ruta = "$.metadata_catalogo.capitulo_id";
  const competenciaId = informe.identificacion.competenciaId;
  const sinCompetencia: ResolucionIdentidad = {
    ok: false,
    codigo: "competencia_no_identificada",
    ruta: "$.unidad.competencia_minedu",
    mensaje: "la competencia no se resolvió contra el catálogo",
  };
  const derivada = claveDerivada(paquete);

  if (informe.catalogoConCapitulos === null) {
    return {
      ok: false,
      codigo: "catalogo_desconocido",
      ruta: "$",
      mensaje: "el informe no dice si el catálogo trae capitulos[]: no se puede decidir la identidad (D2)",
    };
  }

  if (informe.catalogoConCapitulos === false) {
    // ── Modo DERIVADO ──
    if (!derivada.ok) return { ok: false, codigo: "capitulo_no_derivable", ruta: derivada.ruta, mensaje: derivada.mensaje };
    if (competenciaId === null || !PATRON_COMPETENCIA_ID.test(competenciaId)) return sinCompetencia;
    return {
      ok: true,
      identidad: {
        capituloId: derivada.clave,
        competenciaId,
        clave: claveDeUnidad(derivada.clave, competenciaId),
        origen: "DERIVADA",
        // Sólo informativo: lo que el paquete dice, con formato válido según T3.
        capituloDeclarado: informe.identificacion.capituloId,
        claveDerivada: derivada.clave,
      },
    };
  }

  // ── Modo CATÁLOGO ──
  const capituloId = informe.identificacion.capituloId;
  if (paquete.capituloId == null || capituloId === null) {
    return { ok: false, codigo: "capitulo_id_ausente", ruta, mensaje: "importar exige `metadata_catalogo.capitulo_id` (D2)" };
  }
  if (capituloId !== paquete.capituloId || !PATRON_CAPITULO_ID.test(capituloId)) {
    return { ok: false, codigo: "capitulo_id_discrepante", ruta, mensaje: "el capítulo leído no coincide con el validado" };
  }
  if (capituloId.toLowerCase().startsWith(PREFIJO_DERIVADA)) {
    // T3 ya lo impide en el catálogo; aquí se comprueba otra vez.
    return { ok: false, codigo: "capitulo_id_discrepante", ruta, mensaje: "el prefijo `der.` está reservado a claves derivadas" };
  }
  if (!informe.identificacion.capituloVerificado) {
    return {
      ok: false,
      codigo: "capitulo_no_verificado",
      ruta,
      mensaje: "el capítulo no está verificado contra `capitulos[]` del catálogo (D2)",
    };
  }
  if (competenciaId === null || !PATRON_COMPETENCIA_ID.test(competenciaId)) return sinCompetencia;
  return {
    ok: true,
    identidad: {
      capituloId,
      competenciaId,
      clave: claveDeUnidad(capituloId, competenciaId),
      origen: "CATALOGO",
      capituloDeclarado: capituloId,
      // Para detectar una unidad ya importada con clave derivada (re-clave pendiente).
      claveDerivada: derivada.ok ? derivada.clave : null,
    },
  };
}
