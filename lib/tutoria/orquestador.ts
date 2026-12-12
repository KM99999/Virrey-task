/**
 * ORQUESTADOR PEDAGÓGICO (PMV 3 · HITO 2).
 *
 * «Hacer que el tutor decida cuándo explicar, preguntar, dar una pista o mostrar
 * una solución» a partir de tres cosas que lee el servidor: el MODO DE APRENDIZAJE,
 * el PASO ACTIVO y los INTENTOS. Todo lo que sale hacia el alumno —texto, audio o
 * instrucciones del LSG— pasa antes por la POLÍTICA DE REVELACIÓN, y cada
 * decisión lleva su motivo para poder registrarla y auditarla.
 *
 * Funciones puras: sin Prisma, sin red. Las rutas leen el estado, llaman aquí y
 * guardan la decisión; la lógica pedagógica se puede probar sola.
 *
 * LOS MODOS (propuesta del proyecto, a confirmar con el cliente):
 *
 *   EXPLICACION      el tutor presenta el procedimiento: se puede revelar todo.
 *   PRACTICA_GUIADA  acompañamiento ACTIVO del tutor: una pregunta guía en cada
 *                    paso, el error explicado, pistas graduadas y «Explícamelo».
 *                    NUNCA se entrega la solución completa de golpe: a lo sumo el
 *                    paso siguiente, y sólo tras intentar y recibir pistas.
 *   PRACTICA_LIBRE   entrenamiento AUTÓNOMO, sin andamiaje: sólo se valida cada
 *                    línea (✓ o un error breve), sin preguntas, pistas ni
 *                    explicaciones. «Ver solución» la muestra y TERMINA la práctica.
 *   EVALUACION       sin ayudas ni explicaciones: sólo se registra.
 */

export type ModoAprendizaje = "EXPLICACION" | "PRACTICA_GUIADA" | "PRACTICA_LIBRE" | "EVALUACION";

export type Evento =
  | "INICIO_PASO"
  | "PASO_CORRECTO"
  | "PASO_INCORRECTO"
  | "PIDE_PISTA"
  | "PIDE_SOLUCION"
  | "PIDE_EXPLICACION";

export type Accion =
  | "EXPLICAR"
  | "PREGUNTAR"
  | "PISTA"
  | "MOSTRAR_PASO"
  | "MOSTRAR_SOLUCION"
  | "VALIDAR"
  | "CONTINUAR"
  | "REGISTRAR"
  | "NEGAR";

/** Cuánto se puede revelar, de menos a más. */
export type Revela = "nada" | "pista" | "paso" | "solucion";
const ORDEN_REVELA: Record<Revela, number> = { nada: 0, pista: 1, paso: 2, solucion: 3 };

export type Razon =
  | "MODO_EXPLICACION_REVELA_TODO"
  | "INICIO_DE_PASO_SE_PREGUNTA"
  | "PASO_CORRECTO_SE_AVANZA"
  | "PRIMER_FALLO_SE_EXPLICA_EL_ERROR"
  | "FALLO_REPETIDO_PISTA_ORIENTADORA"
  | "FALLO_REPETIDO_PISTA_CONCRETA"
  | "FALLOS_AGOTADOS_SE_MUESTRA_EL_PASO"
  | "PISTA_SOLICITADA"
  | "PISTAS_AGOTADAS_SE_MUESTRA_EL_PASO"
  | "SOLUCION_NO_PERMITIDA_AUN_SE_DA_PISTA"
  | "SOLUCION_COMPLETA_PROHIBIDA_EN_GUIADA"
  | "SOLUCION_TRAS_INTENTAR_Y_PISTAS"
  | "EVALUACION_SIN_AYUDAS"
  | "EVALUACION_SE_REGISTRA"
  | "EXPLICACION_SOLICITADA"
  | "MODO_EXPLICACION_POR_QUE_CADA_PASO"
  | "SOLUCION_YA_EN_PANTALLA"
  | "PASO_CORRECTO_PREGUNTA_GUIA"
  | "PRACTICA_LIBRE_SOLO_VALIDA"
  | "PRACTICA_LIBRE_SIN_AYUDAS"
  | "PRACTICA_LIBRE_VER_SOLUCION_Y_TERMINAR";

export interface Entrada {
  modo: ModoAprendizaje;
  evento: Evento;
  /** El paso que el alumno tiene delante: `indice` 0-based, de `total` previstos. */
  paso: { indice: number; total: number };
  intentos: {
    /** Respuestas incorrectas SEGUIDAS en este paso. */
    fallosEnPaso: number;
    /** Pistas ya dadas en este paso. */
    pistasEnPaso: number;
    /** Pistas dadas en toda la práctica. */
    pistasTotales: number;
  };
}

export interface Decision {
  accion: Accion;
  /** Nivel de pista a entregar (1 orientadora, 2 concreta); 0 si no es una pista. */
  nivelAyuda: 0 | 1 | 2;
  /** Lo máximo que esta decisión permite revelar al alumno. */
  revelaHasta: Revela;
  razon: Razon;
  /** La razón en palabras, para el registro y para el docente. */
  motivo: string;
}

/** Umbrales de la política (modificables sin tocar la lógica). */
export const UMBRALES = {
  /** Guiada: fallos seguidos en un paso antes de mostrarlo. */
  fallosParaMostrarPaso: 4,
  /** Guiada: pistas dadas en un paso antes de que pedir ayuda muestre el paso. */
  pistasParaMostrarPaso: 2,
  /** Guiada: fallos+pistas necesarios en el paso para que «quiero la solución» muestre algo más que una pista. */
  intentosParaSolucion: 3,
} as const;

const decision = (accion: Accion, revelaHasta: Revela, razon: Razon, motivo: string, nivelAyuda: 0 | 1 | 2 = 0): Decision => ({
  accion,
  nivelAyuda,
  revelaHasta,
  razon,
  motivo,
});

/** La pista que toca dar a continuación (1 orientadora, 2 concreta). */
const siguienteNivel = (pistasEnPaso: number): 1 | 2 => (pistasEnPaso >= 1 ? 2 : 1);

/**
 * LA DECISIÓN PEDAGÓGICA. Cada rama deja escrito POR QUÉ: el motivo se guarda
 * junto con la entrada que lo provocó.
 */
export function decidir(e: Entrada): Decision {
  const { modo, evento } = e;
  const { fallosEnPaso, pistasEnPaso } = e.intentos;

  // ── EXPLICACION: el tutor presenta la solución UNA vez y explica cada paso ──
  // (Revisión del cliente: antes, los tres botones devolvían la misma solución
  // que ya estaba en pantalla.)
  if (modo === "EXPLICACION") {
    if (evento === "INICIO_PASO") {
      return decision("MOSTRAR_SOLUCION", "solucion", "MODO_EXPLICACION_REVELA_TODO", "En modo explicación el tutor presenta el procedimiento completo.");
    }
    if (evento === "PASO_CORRECTO") {
      return decision("CONTINUAR", "nada", "PASO_CORRECTO_SE_AVANZA", "El paso es correcto: se continúa con el siguiente.");
    }
    if (evento === "PASO_INCORRECTO") {
      return decision("EXPLICAR", "pista", "PRIMER_FALLO_SE_EXPLICA_EL_ERROR", "Modo explicación: se explica el error del paso; la solución ya está en pantalla.");
    }
    if (evento === "PIDE_EXPLICACION") {
      return decision("EXPLICAR", "solucion", "MODO_EXPLICACION_POR_QUE_CADA_PASO", "Modo explicación: se explica por qué se hace cada paso de la solución mostrada.");
    }
    // Pista o solución: la solución completa YA está en pantalla; no se repite.
    return decision("NEGAR", "nada", "SOLUCION_YA_EN_PANTALLA", "Modo explicación: la solución completa ya está en pantalla; no se repite.");
  }

  // ── EVALUACION: sin ayudas ───────────────────────────────────────────────
  if (modo === "EVALUACION") {
    if (evento === "PIDE_PISTA" || evento === "PIDE_SOLUCION" || evento === "PIDE_EXPLICACION") {
      return decision("NEGAR", "nada", "EVALUACION_SIN_AYUDAS", "En una evaluación no se dan pistas, explicaciones ni soluciones.");
    }
    return decision("REGISTRAR", "nada", "EVALUACION_SE_REGISTRA", "En una evaluación sólo se registra la respuesta, sin explicarla.");
  }

  // ── PRACTICA_LIBRE: entrenamiento autónomo, sin andamiaje del tutor ───────
  // (Revisión del cliente: guiada y libre se veían y respondían igual.) Sólo se
  // valida cada línea; sin preguntas, pistas ni explicaciones. «Ver solución» es
  // para cuando el alumno decide terminar: la muestra completa y cierra.
  if (modo === "PRACTICA_LIBRE") {
    if (evento === "PIDE_SOLUCION") {
      return decision("MOSTRAR_SOLUCION", "solucion", "PRACTICA_LIBRE_VER_SOLUCION_Y_TERMINAR", "Práctica libre: el alumno decide terminar y ve la solución completa; la práctica queda cerrada.");
    }
    if (evento === "PIDE_PISTA" || evento === "PIDE_EXPLICACION") {
      return decision("NEGAR", "nada", "PRACTICA_LIBRE_SIN_AYUDAS", "Práctica libre: entrenamiento autónomo, sin pistas ni explicaciones.");
    }
    if (evento === "PASO_CORRECTO") {
      return decision("VALIDAR", "nada", "PASO_CORRECTO_SE_AVANZA", "Práctica libre: la línea es algebraicamente correcta (✓).");
    }
    if (evento === "PASO_INCORRECTO") {
      return decision("VALIDAR", "nada", "PRACTICA_LIBRE_SOLO_VALIDA", "Práctica libre: la línea no es correcta; sólo se indica el error, sin explicarlo.");
    }
    return decision("VALIDAR", "nada", "PRACTICA_LIBRE_SOLO_VALIDA", "Práctica libre: se comprueba cada línea, sin preguntas guía.");
  }

  // ── PRACTICA_GUIADA: acompañamiento activo del tutor ─────────────────────
  if (evento === "INICIO_PASO") {
    return decision("PREGUNTAR", "nada", "INICIO_DE_PASO_SE_PREGUNTA", "Se plantea el paso con una pregunta guía.");
  }
  if (evento === "PASO_CORRECTO") {
    return decision("CONTINUAR", "nada", "PASO_CORRECTO_PREGUNTA_GUIA", "El paso es correcto: se avanza y se plantea el siguiente con una pregunta guía.");
  }
  if (evento === "PIDE_EXPLICACION") {
    return decision("EXPLICAR", "pista", "EXPLICACION_SOLICITADA", "El alumno pide una explicación: se explica el concepto sin dar el paso.");
  }

  if (evento === "PASO_INCORRECTO") {
    if (fallosEnPaso <= 1) {
      return decision("EXPLICAR", "pista", "PRIMER_FALLO_SE_EXPLICA_EL_ERROR", "Primer fallo en el paso: se explica el error sin dar el paso correcto.");
    }
    if (fallosEnPaso === 2) {
      return decision("PISTA", "pista", "FALLO_REPETIDO_PISTA_ORIENTADORA", "Segundo fallo seguido: pista orientadora.", 1);
    }
    if (fallosEnPaso === 3) {
      return decision("PISTA", "pista", "FALLO_REPETIDO_PISTA_CONCRETA", "Tercer fallo seguido: pista concreta.", 2);
    }
    // Cuarto fallo en adelante.
    return decision("MOSTRAR_PASO", "paso", "FALLOS_AGOTADOS_SE_MUESTRA_EL_PASO", `${fallosEnPaso} fallos seguidos en el paso: se muestra el paso (no la solución completa).`);
  }

  if (evento === "PIDE_PISTA") {
    if (pistasEnPaso >= UMBRALES.pistasParaMostrarPaso) {
      return decision("MOSTRAR_PASO", "paso", "PISTAS_AGOTADAS_SE_MUESTRA_EL_PASO", "Las pistas de este paso ya se dieron: se muestra el paso.");
    }
    const nivel = siguienteNivel(pistasEnPaso);
    return decision("PISTA", "pista", "PISTA_SOLICITADA", `El alumno pide ayuda: pista de nivel ${nivel}.`, nivel);
  }

  // PIDE_SOLUCION: en guiada NUNCA la solución completa.
  const esfuerzo = fallosEnPaso + pistasEnPaso;
  if (esfuerzo < UMBRALES.intentosParaSolucion) {
    // La «ayuda prevista por la política»: no se da la solución, se da la
    // siguiente pista de la escalera.
    if (pistasEnPaso >= UMBRALES.pistasParaMostrarPaso) {
      return decision("MOSTRAR_PASO", "paso", "SOLUCION_COMPLETA_PROHIBIDA_EN_GUIADA", "Práctica guiada: no se entrega la solución completa; se muestra sólo el paso.");
    }
    const nivel = siguienteNivel(pistasEnPaso);
    return decision(
      "PISTA",
      "pista",
      "SOLUCION_NO_PERMITIDA_AUN_SE_DA_PISTA",
      `Pidió la solución en práctica guiada con ${fallosEnPaso} fallo(s) y ${pistasEnPaso} pista(s): aún no corresponde; se da la pista de nivel ${nivel}.`,
      nivel,
    );
  }
  return decision("MOSTRAR_PASO", "paso", "SOLUCION_COMPLETA_PROHIBIDA_EN_GUIADA", "Práctica guiada: tras intentar y recibir pistas se muestra el paso siguiente, nunca la solución completa.");
}

// ── La política de revelación ────────────────────────────────────────────────

/** Una instrucción del LSG de la práctica (lo que el cliente dibuja o dice). */
export interface InstruccionLSG {
  tipo: "hablar" | "caja" | "resultado" | "preguntar";
  texto: string;
}

/**
 * Un trozo de la respuesta del tutor, etiquetado con lo que REVELA. El mismo
 * trozo puede viajar como texto, como audio o como instrucciones del LSG: se
 * decide por el trozo, no por el canal, para que ninguno se escape.
 */
export interface Pieza {
  revela: Revela;
  texto?: string;
  audio?: string;
  lsg?: InstruccionLSG[];
}

export interface Salida {
  texto: string[];
  audio: string | null;
  lsg: InstruccionLSG[];
  /** Cuántas piezas retuvo la política (no llegaron al alumno). */
  retenidas: number;
}

/**
 * APLICA LA POLÍTICA ANTES DE ENTREGAR NADA. Descarta toda pieza que revele más
 * de lo que la decisión permite y junta el resto por canal. Es la última puerta:
 * aunque quien monta las piezas incluya por error la solución, no sale.
 */
export function aplicarPoliticaRevelacion(d: Pick<Decision, "revelaHasta">, piezas: Pieza[]): Salida {
  const limite = ORDEN_REVELA[d.revelaHasta];
  const permitidas = piezas.filter((p) => ORDEN_REVELA[p.revela] <= limite);
  const audio = permitidas.map((p) => p.audio).filter((a): a is string => Boolean(a));
  return {
    texto: permitidas.map((p) => p.texto).filter((t): t is string => Boolean(t)),
    audio: audio.length > 0 ? audio.join(" ") : null,
    lsg: permitidas.flatMap((p) => p.lsg ?? []),
    retenidas: piezas.length - permitidas.length,
  };
}
