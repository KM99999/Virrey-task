/**
 * T6 — Correspondencia PURA paquete v2.2 → filas de la app (sin base de datos).
 *
 * Cada fila se comprueba contra los MISMOS esquemas zod que usa el editor de la
 * app (`temaSchema`, `procedimientoSchema`, `ejercicioSchema`) y contra el
 * validador de ejercicios (`validarEjercicio`). Así:
 *
 *   · lo importado se puede volver a editar y guardar desde la app;
 *   · `leerPasos`/`leerPreguntas` nunca descartan en silencio los pasos de un
 *     procedimiento importado (lo harían si un paso excediera un límite);
 *   · nada se trunca: lo que no cabe es un error con su ruta JSONPath.
 *
 * Correspondencias (ver ingesta/T6_IMPORTADOR.md §3):
 *   método        → Procedimiento tipo METODO, un paso (fórmula + locución)
 *   procedimiento → Procedimiento tipo PROCEDIMIENTO (pasos + «Ahora tú»)
 *   ejercicio     → Ejercicio (plantilla con parámetros en forma de LISTA)
 *
 * Los mensajes nunca copian contenido del paquete.
 */

import type { EtapaEducativa, NivelAcademico, Tema } from "@prisma/client";

import { ejercicioSchema, temaSchema } from "../docente/curriculo.ts";
import { pasosDeterministas } from "../docente/ejercicios.ts";
import { procedimientoSchema } from "../docente/procedimientos.ts";
import { validarEjercicio } from "../docente/validador.ts";
import type {
  DatosEjercicio,
  DatosProcedimiento,
  HallazgoImportacion,
  PasoGuardado,
  PreguntaGuardada,
} from "./importacion-tipos.ts";
import type { EjercicioLeido, MetodoLeido, PaqueteLeido, ProcedimientoLeido } from "./lectura.ts";
import { comprobarSvg } from "./svg.ts";
import type { Identificacion } from "./tipos.ts";

type SinVinculos<T> = Omit<T, "nodoId" | "paqueteId" | "estado" | "autorId">;
export type ProcedimientoPlan = SinVinculos<DatosProcedimiento>;
export type EjercicioPlan = SinVinculos<DatosEjercicio>;

export interface PlanImportacion {
  nodo: { titulo: string; etapa: EtapaEducativa; cursoMin: number };
  paquete: {
    codigoPaquete: string;
    versionContrato: string;
    marcoCurricular: string;
    tema: string;
    etapa: EtapaEducativa;
    grado: number;
    ciclo: string | null;
    rama: string;
    competencia: string;
    capacidades: string[];
    desempeno: string;
    motorId: string | null;
  };
  metodos: ProcedimientoPlan[];
  procedimientos: ProcedimientoPlan[];
  ejercicios: EjercicioPlan[];
  omitidos: number;
}

export type ResultadoMapeo = { ok: true; plan: PlanImportacion } | { ok: false; errores: HallazgoImportacion[] };

export interface EntradaMapeo {
  paquete: PaqueteLeido;
  identificacion: Identificacion;
  motor: Tema | null;
  /** Ámbitos `$.ejercicios[3]`… a excluir (sólo con la política `omitir_items`). */
  omitidos?: ReadonlySet<string>;
}

const ETAPAS: Readonly<Record<string, EtapaEducativa>> = { Primaria: "PRIMARIA", Secundaria: "SECUNDARIA", Superior: "SUPERIOR" };
const NIVELES: Readonly<Record<string, NivelAcademico>> = { Básico: "BASICO", Intermedio: "INTERMEDIO", Avanzado: "AVANZADO" };
const NODO_PROVISIONAL = "pendiente"; // los esquemas exigen nodoId; el real se pone en la transacción

function error(codigo: string, ruta: string, mensaje: string): HallazgoImportacion {
  return { codigo, ruta, mensaje, componente: "T6" };
}

/** Errores de zod → hallazgos, traduciendo la ruta de la app a la del paquete. */
function erroresDeEsquema(
  issues: ReadonlyArray<{ path: ReadonlyArray<string | number>; code: string }>,
  rutaItem: string,
  traducir: (camino: ReadonlyArray<string | number>) => string,
): HallazgoImportacion[] {
  const vistos = new Set<string>();
  const salida: HallazgoImportacion[] = [];
  for (const i of issues) {
    const ruta = `${rutaItem}${traducir(i.path)}`;
    if (vistos.has(ruta)) continue;
    vistos.add(ruta);
    salida.push(error("excede_limite_app", ruta, `no cabe en los límites de la app (${i.code})`));
  }
  return salida;
}

function svgNoSoportado(valor: string | null | undefined, ruta: string): HallazgoImportacion | null {
  if (valor == null) return null;
  // T6.1: primero, ¿es seguro? (lista blanca estricta, < 5 KB, sin nada ejecutable).
  const r = comprobarSvg(valor);
  if (!r.ok) return error("svg_inseguro", ruta, `el gráfico SVG no es admisible: ${r.motivo}`);
  // Aunque sea seguro, el almacén de imágenes sólo admite PNG/JPEG/WebP. Hasta
  // aprobar un destino (T6_1_INTEGRACION §2) no se importa: perderlo en silencio
  // dejaría ejercicios sin el gráfico que necesitan.
  return error("svg_no_soportado", ruta, "el gráfico SVG todavía no tiene destino en la app (decisión pendiente)");
}

// ── Métodos y procedimientos ────────────────────────────────────────────────

function mapearMetodo(m: MetodoLeido, ruta: string, motor: Tema | null, errores: HallazgoImportacion[]): ProcedimientoPlan | null {
  const svg = svgNoSoportado(m.grafico_svg, `${ruta}.grafico_svg`);
  if (svg) {
    errores.push(svg);
    return null;
  }
  const pasos: PasoGuardado[] = [{ explica: m.locucion_avatar, escribe: m.formula_katex, tipo: "definicion" }];
  const r = procedimientoSchema.safeParse({
    nodoId: NODO_PROVISIONAL,
    tipo: "METODO",
    titulo: m.titulo,
    descripcion: m.explicacion_avatar,
    ejemplo: m.ejemplo_katex,
    pasos,
    preguntas: [],
  });
  if (!r.success) {
    const campos: Record<string, string> = { titulo: ".titulo", descripcion: ".explicacion_avatar", ejemplo: ".ejemplo_katex" };
    errores.push(
      ...erroresDeEsquema(r.error.issues, ruta, (c) =>
        c[0] === "pasos" ? (c[2] === "escribe" ? ".formula_katex" : ".locucion_avatar") : (campos[String(c[0])] ?? ""),
      ),
    );
    return null;
  }
  return {
    ruta,
    tipo: "METODO",
    titulo: m.titulo,
    descripcion: m.explicacion_avatar,
    motor,
    ejemplo: m.ejemplo_katex,
    pasos,
    preguntas: [],
    capacidadCneb: null,
    informeVerificacion: { origen: "ingesta-t6", verificadoPor: ["T2"] },
    metadatos: { ingesta: { ordenPaquete: m.orden, ruta } },
  };
}

function mapearProcedimiento(
  p: ProcedimientoLeido,
  ruta: string,
  motor: Tema | null,
  errores: HallazgoImportacion[],
): ProcedimientoPlan | null {
  const svg = svgNoSoportado(p.grafico_svg, `${ruta}.grafico_svg`);
  if (svg) {
    errores.push(svg);
    return null;
  }
  // Los pasos se guardan en el orden de `orden` (T3 garantiza que es único).
  const ordenados = p.pasos.map((paso, indice) => ({ paso, indice })).sort((a, b) => a.paso.orden - b.paso.orden);
  const pasos: PasoGuardado[] = ordenados.map(({ paso }) => ({
    explica: paso.locucion_avatar,
    escribe: paso.formula_katex,
    tipo: "transformacion",
  }));
  const preguntas: PreguntaGuardada[] = [
    { enunciado: p.ahora_tu.enunciado_katex, respuesta: p.ahora_tu.respuesta_correcta, pistas: [p.ahora_tu.pista] },
  ];
  const r = procedimientoSchema.safeParse({
    nodoId: NODO_PROVISIONAL,
    tipo: "PROCEDIMIENTO",
    titulo: p.titulo,
    descripcion: p.introduccion_avatar,
    ejemplo: p.enunciado_katex,
    pasos,
    preguntas,
  });
  if (!r.success) {
    const campos: Record<string, string> = { titulo: ".titulo", descripcion: ".introduccion_avatar", ejemplo: ".enunciado_katex" };
    const pregunta: Record<string, string> = { enunciado: ".enunciado_katex", respuesta: ".respuesta_correcta", pistas: ".pista" };
    errores.push(
      ...erroresDeEsquema(r.error.issues, ruta, (c) => {
        if (c[0] === "pasos") {
          if (typeof c[1] !== "number") return ".pasos";
          const original = ordenados[c[1]]?.indice ?? c[1];
          return `.pasos[${original}]${c[2] === "escribe" ? ".formula_katex" : c[2] === "explica" ? ".locucion_avatar" : ""}`;
        }
        if (c[0] === "preguntas") return `.ahora_tu${pregunta[String(c[2])] ?? ""}`;
        return campos[String(c[0])] ?? "";
      }),
    );
    return null;
  }
  return {
    ruta,
    tipo: "PROCEDIMIENTO",
    titulo: p.titulo,
    descripcion: p.introduccion_avatar,
    motor,
    ejemplo: p.enunciado_katex,
    pasos,
    preguntas,
    capacidadCneb: p.capacidad_asociada,
    informeVerificacion: { origen: "ingesta-t6", verificadoPor: ["T1", "T2"] },
    metadatos: {
      ingesta: { ordenPaquete: p.orden, ruta, dificultad: p.dificultad, titulosPasos: ordenados.map(({ paso }) => paso.titulo) },
    },
  };
}

// ── Ejercicios ──────────────────────────────────────────────────────────────

function mapearEjercicio(
  e: EjercicioLeido,
  ruta: string,
  motor: Tema | null,
  errores: HallazgoImportacion[],
): EjercicioPlan | null {
  const svg = svgNoSoportado(e.grafico_svg, `${ruta}.grafico_svg`);
  if (svg) {
    errores.push(svg);
    return null;
  }
  const nivel = NIVELES[e.dificultad];
  // v2.2 `{"a": [2, 3]}` → forma de lista de la app `[{nombre: "a", valores: [2, 3]}]`,
  // en el orden declarado (define la primera combinación).
  const parametros = e.es_plantilla ? Object.entries(e.variables ?? {}).map(([nombre, valores]) => ({ nombre, valores: [...valores] })) : [];
  const respuestaFormula = e.es_plantilla ? (e.formula_respuesta ?? null) : null;
  const declarada = e.es_plantilla ? null : (e.respuesta_correcta ?? null);

  const esquema = ejercicioSchema.safeParse({
    nodoId: NODO_PROVISIONAL,
    nivel,
    enunciado: e.enunciado_katex,
    respuestaCorrecta: declarada,
    plantilla: e.es_plantilla,
    parametros,
    respuestaFormula,
    pistas: e.pistas,
  });
  if (!esquema.success) {
    const campos: Record<string, string> = {
      enunciado: ".enunciado_katex",
      respuestaCorrecta: ".respuesta_correcta",
      respuestaFormula: ".formula_respuesta",
      parametros: ".variables",
      pistas: ".pistas",
    };
    errores.push(...erroresDeEsquema(esquema.error.issues, ruta, (c) => campos[String(c[0])] ?? ""));
    return null;
  }

  // El validador de la app recorre las combinaciones (exhaustivo hasta 240; T1
  // ya verificó TODAS, hasta 1000) y fija la respuesta guardada: la de la
  // primera combinación en una plantilla.
  const informe = validarEjercicio({
    enunciado: e.enunciado_katex,
    respuestaCorrecta: declarada,
    respuestaFormula,
    plantilla: e.es_plantilla,
    parametros,
    motor,
    pistas: e.pistas,
  });
  if (!informe.valido || !informe.respuestaCorrecta) {
    errores.push(error("ejercicio_no_valido_app", ruta, `el validador de la app no acepta el ejercicio (${informe.errores.length} problema(s))`));
    return null;
  }
  if (motor !== null && !informe.verificado) {
    // Con motor, el diagnóstico recalcula la respuesta en el servidor: si el
    // motor de la app no la reproduce, el ejercicio quedaría desconectado.
    errores.push(error("motor_no_reproduce", ruta, "el motor de la app no reproduce la respuesta verificada"));
    return null;
  }

  const metadatos: Record<string, unknown> = { ingesta: { ordenPaquete: e.orden, ruta } };
  if (e.formula_katex != null) metadatos.formulaKatex = e.formula_katex; // D1: sin columna todavía
  if (e.locucion_avatar != null) metadatos.locucionAvatar = e.locucion_avatar;

  return {
    ruta,
    motor,
    nivel,
    enunciado: e.enunciado_katex,
    respuestaCorrecta: informe.respuestaCorrecta,
    plantilla: e.es_plantilla,
    parametros,
    respuestaFormula,
    // Igual que el editor: los pasos del motor sobre la primera muestra.
    pasos: pasosDeterministas(informe.muestras[0]?.enunciado ?? e.enunciado_katex, motor),
    pistas: [...e.pistas],
    capacidadCneb: e.capacidad_asociada,
    informeValidacion: { ...informe, ingesta: { verificadoPor: ["T1", "T2", "T3"], combinacionesT1: "todas" } },
    metadatos,
  };
}

// ── Paquete completo ────────────────────────────────────────────────────────

export function mapearPaquete({ paquete, identificacion, motor, omitidos = new Set() }: EntradaMapeo): ResultadoMapeo {
  const errores: HallazgoImportacion[] = [];
  const u = paquete.unidad;

  const etapa = ETAPAS[u.etapa];
  if (!etapa) errores.push(error("etapa_no_admitida", "$.unidad.etapa", "etapa sin equivalente en la app"));
  const grado = u.grado_minimo.match(/^([1-9])\.º Grado$/);
  if (!grado) errores.push(error("grado_no_admitido", "$.unidad.grado_minimo", "grado sin equivalente en la app"));
  if (!temaSchema.shape.titulo.safeParse(u.tema).success) {
    errores.push(error("excede_limite_app", "$.unidad.tema", "el título del tema no cabe en los límites de la app"));
  }

  let omitidosN = 0;
  const elegir = <T>(lista: T[], base: string) =>
    lista.flatMap((item, i) => {
      const ruta = `${base}[${i}]`;
      if (omitidos.has(ruta)) {
        omitidosN++;
        return [];
      }
      return [{ item, ruta }];
    });

  const metodos = elegir(paquete.metodos, "$.metodos").map(({ item, ruta }) => mapearMetodo(item, ruta, motor, errores));
  const procedimientos = elegir(paquete.procedimientos, "$.procedimientos").map(({ item, ruta }) =>
    mapearProcedimiento(item, ruta, motor, errores),
  );
  const ejercicios = elegir(paquete.ejercicios, "$.ejercicios").map(({ item, ruta }) => mapearEjercicio(item, ruta, motor, errores));

  // Dos ejercicios iguales del mismo nivel en un paquete: T3 no lo detecta y,
  // con motor, chocarían con `ejercicios_maestro_unico` a mitad de transacción.
  const vistos = new Map<string, string>();
  for (const e of ejercicios) {
    if (!e) continue;
    const clave = `${e.nivel}\u0000${e.enunciado}`;
    if (vistos.has(clave)) {
      errores.push(error("enunciado_repetido", e.ruta, `mismo enunciado y nivel que ${vistos.get(clave)}`));
    } else {
      vistos.set(clave, e.ruta);
    }
  }

  const listos = <T>(xs: Array<T | null>): T[] => xs.filter((x): x is T => x !== null);
  if (errores.length > 0 || !etapa || !grado) return { ok: false, errores };
  if (listos(metodos).length === 0 || listos(procedimientos).length === 0 || listos(ejercicios).length === 0) {
    return { ok: false, errores: [error("estructura_invalida", "$", "no queda ningún ítem en alguna de las listas")] };
  }

  return {
    ok: true,
    plan: {
      nodo: { titulo: u.tema, etapa, cursoMin: Number(grado[1]) },
      paquete: {
        codigoPaquete: paquete.metadata_catalogo.codigo_paquete,
        versionContrato: paquete.metadata_catalogo.version,
        marcoCurricular: paquete.metadata_catalogo.marco_curricular,
        tema: u.tema,
        etapa,
        grado: Number(grado[1]),
        ciclo: identificacion.ciclo,
        rama: u.rama_disciplinaria,
        competencia: u.competencia_minedu,
        capacidades: [...u.capacidades_minedu],
        desempeno: u.desempeno_minedu,
        motorId: u.motor_id,
      },
      metodos: listos(metodos),
      procedimientos: listos(procedimientos),
      ejercicios: listos(ejercicios),
      omitidos: omitidosN,
    },
  };
}
