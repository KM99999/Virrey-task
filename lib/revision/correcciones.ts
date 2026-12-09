import { AVISO_VOZ_AGREGADO, camposVozAusentes, lista, type Hallazgo, type Json, type ResultadoValidacion } from "@/lib/revision/modelo";

/**
 * LISTA DE CORRECCIONES de un paquete validado (pura: sin red ni estado).
 *
 * Convierte el informe del validador en algo accionable para quien prepara
 * el paquete: dónde está cada problema en lenguaje llano, qué significa, qué
 * se esperaba y qué se encontró, y si depende de una decisión pendiente del
 * cliente (`PENDING_CLIENT_DECISION:Dn`, ver `ingesta/T3_CLIENT_DECISIONS.md`).
 *
 * No cambia ninguna regla: agrupa y explica lo que dijo el validador. El
 * único dato que no viene literalmente del informe es la lista de ejercicios
 * afectados por el aviso agregado `voz_ejercicio_ausente`, calculada con el
 * mismo criterio que el validador (ver `hallazgosEjercicio` en `modelo.ts`).
 */

export type PestanaRevision = "metadatos" | "metodos" | "ejercicios";

/** A dónde lleva «Ver» en la pantalla. */
export interface Destino {
  pestana: PestanaRevision;
  /** Índice del ejercicio a abrir (sólo pestaña «ejercicios»). */
  ejercicio?: number;
}

export type GrupoCorreccion = "corregir" | "revisar" | "decision";

export interface Correccion {
  grupo: GrupoCorreccion;
  severidad: Hallazgo["severidad"];
  codigo: string;
  componente: Hallazgo["componente"];
  ruta: string;
  /** «Ejercicio 2 · pizarra (formula_katex)». */
  ubicacion: string;
  destino: Destino;
  mensaje: string;
  /** Explicación en lenguaje llano y qué hacer; `null` si el código no tiene una. */
  explicacion: string | null;
  esperado?: string;
  encontrado?: string;
  /** `D1`, `D3`… si depende de una decisión pendiente del cliente. */
  decision?: string;
  /** Sólo en avisos agregados: los elementos concretos a los que afecta. */
  afectados?: string[];
}

/** Decisiones pendientes del cliente (resumen de `ingesta/T3_CLIENT_DECISIONS.md`). */
export const DECISIONES: Record<string, string> = {
  D1: "¿Son obligatorios la pizarra (formula_katex) y la locución (locucion_avatar) en cada ejercicio?",
  D2: "¿Cuál es el identificador oficial del capítulo?",
  D3: "¿Debe el desempeño copiar literalmente uno del catálogo CNEB?",
  D4: "¿Cómo se representa un capítulo con varias competencias?",
  D5: "¿Las cantidades mínimas (procedimientos, ejercicios, plantillas, niveles) son obligatorias o recomendaciones?",
  D6: "Con ítems inválidos, ¿se omiten esos ítems o se revierte todo el lote?",
  D7: "¿Qué campos adicionales forman parte oficial del contrato v2.2?",
};

/** Explicaciones en lenguaje llano de los códigos más frecuentes (los demás usan el mensaje del validador). */
const EXPLICACIONES: Record<string, string> = {
  respuesta_incorrecta: "SymPy recalculó el ejercicio y la respuesta indicada no es correcta. Corrija la respuesta o el enunciado.",
  combinaciones_fallidas: "Con algunos valores de las variables, la plantilla da un resultado inválido (no entero, división por cero…). Ajuste los rangos o la fórmula.",
  formato_respuesta_invalido: "La respuesta no tiene un formato que se pueda comprobar. Escríbala como número o expresión matemática.",
  latex_mal_formado: "La fórmula no es LaTeX válido (llaves sin cerrar, comando incompleto…) y no se vería en la pizarra.",
  comando_no_admitido: "Usa un comando LaTeX que la pizarra no admite. Sustitúyalo por uno de la lista permitida.",
  texto_no_admitido: "La fórmula contiene texto que no es matemático. Póngalo en la locución, no en la pizarra.",
  hueco_sin_resolver: "Hay una variable {x} que no está declarada en la plantilla.",
  hueco_no_declarado: "Hay una variable {x} que no está declarada en la plantilla.",
  variable_no_usada: "Se declaró una variable de plantilla que no se usa.",
  enunciado_falso: "La igualdad escrita no es verdadera.",
  implicacion_invalida: "Un paso «⟹» no se sigue del anterior.",
  latex_en_locucion: "La locución contiene LaTeX ($…$, \\frac…). La voz del avatar debe estar en español natural, sin comandos.",
  notacion_en_locucion: "La locución contiene notación matemática que la voz leería mal. Escríbala con palabras.",
  locucion_vacia: "La locución está vacía.",
  voz_ejercicio_ausente: "Faltan la pizarra (formula_katex) y/o la locución (locucion_avatar) del ejercicio. Hoy son opcionales (contrato v2.2); el documento de ingesta los pide.",
  desempeno_no_coincide_catalogo: "El desempeño no coincide con ninguno de los desempeños del catálogo CNEB para ese grado.",
  conteo_insuficiente: "Hay menos elementos de los que pide la guía de ingesta.",
  conteo_excesivo: "Hay más elementos de los que admite la regla.",
  competencia_redaccion_distinta: "La competencia está escrita distinto que en el catálogo (tildes, mayúsculas…). Debe copiarse exacta.",
  capacidad_redaccion_distinta: "La capacidad está escrita distinto que en el catálogo. Debe copiarse exacta.",
  competencia_desconocida: "La competencia no existe en el catálogo CNEB.",
  capacidad_desconocida: "La capacidad no existe en esa competencia del catálogo CNEB.",
  capacidad_de_otra_competencia: "La capacidad pertenece a otra competencia: el capítulo debe separarse en un paquete por competencia.",
  capacidad_asociada_no_declarada: "La capacidad del elemento no está entre las capacidades declaradas en la unidad.",
  campo_requerido_ausente: "Falta un campo que el contrato exige.",
  campo_nulo: "El campo no admite el valor null.",
  campo_vacio: "El campo está vacío.",
  campo_desconocido: "El campo no forma parte del contrato v2.2 y se ignoraría al importar.",
  svg_no_admitido: "El gráfico SVG no cumple las reglas (más de 5 KB, scripts, eventos o enlaces externos).",
  verificado_sympy_desactualizado: "El paquete marca «verificado_sympy» pero el sistema no lo da por bueno: la verificación se repite siempre.",
};

const NOMBRES_CAMPO: Record<string, string> = {
  formula_katex: "pizarra (formula_katex)",
  locucion_avatar: "locución (locucion_avatar)",
  enunciado_katex: "enunciado (enunciado_katex)",
  respuesta_correcta: "respuesta (respuesta_correcta)",
  formula_respuesta: "fórmula de la respuesta (formula_respuesta)",
  pistas: "pistas",
  variables: "variables de la plantilla",
  ejemplo_katex: "ejemplo (ejemplo_katex)",
  explicacion_avatar: "explicación del avatar",
  introduccion_avatar: "introducción del avatar",
  ahora_tu: "«Ahora tú»",
  desempeno_minedu: "desempeño (desempeno_minedu)",
  competencia_minedu: "competencia (competencia_minedu)",
  capacidades_minedu: "capacidades (capacidades_minedu)",
  capacidad_asociada: "capacidad asociada",
  grafico_svg: "gráfico SVG",
};

const SECCIONES: Record<string, { nombre: string; plural: string; pestana: PestanaRevision }> = {
  ejercicios: { nombre: "Ejercicio", plural: "Ejercicios", pestana: "ejercicios" },
  procedimientos: { nombre: "Procedimiento", plural: "Procedimientos", pestana: "metodos" },
  metodos: { nombre: "Método", plural: "Métodos", pestana: "metodos" },
  pasos: { nombre: "paso", plural: "pasos", pestana: "metodos" },
};

/** Ruta JSONPath del informe → ubicación legible y destino en la pantalla. */
export function ubicacion(ruta: string): { texto: string; destino: Destino } {
  const partes = [...ruta.replace(/^\$\.?/, "").matchAll(/([A-Za-z_]+)(?:\[(\d+)\])?/g)].map((m) => ({
    clave: m[1],
    indice: m[2] === undefined ? undefined : Number(m[2]),
  }));
  if (!partes.length) return { texto: "Todo el paquete", destino: { pestana: "metadatos" } };
  const [primera] = partes;
  const seccion = SECCIONES[primera.clave];
  if (!seccion) {
    const zona = primera.clave === "unidad" ? "Unidad" : primera.clave === "metadata_catalogo" ? "Metadatos del catálogo" : primera.clave;
    const campo = partes[1] ? (NOMBRES_CAMPO[partes[1].clave] ?? partes[1].clave) : null;
    const indice = partes[1]?.indice !== undefined ? ` ${partes[1].indice + 1}` : "";
    return { texto: campo ? `${zona} · ${campo}${indice}` : zona, destino: { pestana: "metadatos" } };
  }
  if (primera.indice === undefined) {
    return { texto: `${seccion.plural} (todo el capítulo)`, destino: { pestana: seccion.pestana } };
  }
  const trozos = [`${seccion.nombre} ${primera.indice + 1}`];
  for (const p of partes.slice(1)) {
    const sub = SECCIONES[p.clave];
    if (sub && p.indice !== undefined) trozos.push(`${sub.nombre} ${p.indice + 1}`);
    else trozos.push(`${NOMBRES_CAMPO[p.clave] ?? p.clave}${p.indice !== undefined ? ` ${p.indice + 1}` : ""}`);
  }
  const destino: Destino = seccion.pestana === "ejercicios" ? { pestana: "ejercicios", ejercicio: primera.indice } : { pestana: seccion.pestana };
  return { texto: trozos.join(" · "), destino };
}

const decisionDe = (h: Hallazgo) => /^PENDING_CLIENT_DECISION:(D\d+)$/.exec(h.decision ?? "")?.[1];

/** Ejercicios a los que se refiere el aviso agregado de voz (mismo criterio que el validador). */
function afectadosVoz(paquete: Json): string[] {
  return lista(paquete.ejercicios).flatMap((e, i) => {
    const faltan = camposVozAusentes(e);
    return faltan.includes("locucion_avatar") ? [`Ejercicio ${i + 1}: falta ${faltan.map((c) => NOMBRES_CAMPO[c]).join(" y ")}`] : [];
  });
}

/**
 * Lista de correcciones: errores («corregir»), avisos sin decisión
 * («revisar») y avisos que dependen de una decisión del cliente («decision»).
 * Un error es siempre «corregir», aunque lleve decisión (modo estricto).
 */
export function listaCorrecciones(hs: readonly Hallazgo[], paquete: Json): Correccion[] {
  const orden: Record<GrupoCorreccion, number> = { corregir: 0, revisar: 1, decision: 2 };
  return hs
    .map<Correccion>((h) => {
      const decision = decisionDe(h);
      const u = ubicacion(h.ruta);
      const grupo: GrupoCorreccion = h.severidad === "error" ? "corregir" : decision ? "decision" : "revisar";
      const afectados = h.codigo === AVISO_VOZ_AGREGADO.codigo && h.ruta === AVISO_VOZ_AGREGADO.ruta ? afectadosVoz(paquete) : undefined;
      return {
        grupo,
        severidad: h.severidad,
        codigo: h.codigo,
        componente: h.componente,
        ruta: h.ruta,
        ubicacion: u.texto,
        destino: u.destino,
        mensaje: h.mensaje,
        explicacion: EXPLICACIONES[h.codigo] ?? null,
        ...(h.esperado !== undefined ? { esperado: h.esperado } : {}),
        ...(h.encontrado !== undefined ? { encontrado: h.encontrado } : {}),
        ...(decision ? { decision } : {}),
        ...(afectados?.length ? { afectados } : {}),
      };
    })
    .map((c, i) => ({ c, i }))
    .sort((a, b) => orden[a.c.grupo] - orden[b.c.grupo] || a.i - b.i)
    .map(({ c }) => c);
}

/** Cuenta por decisión (para la simulación estricta y el resumen). */
export function porDecision(cs: readonly Correccion[]): { decision: string; cuantos: number }[] {
  const m = new Map<string, number>();
  for (const c of cs) if (c.decision) m.set(c.decision, (m.get(c.decision) ?? 0) + 1);
  return [...m].sort(([a], [b]) => a.localeCompare(b, "es", { numeric: true })).map(([decision, cuantos]) => ({ decision, cuantos }));
}

/** Estado del paquete en el ciclo de vida: validado ≠ importable ≠ importado ≠ publicado. */
export interface EstadoCiclo {
  validado: boolean;
  /** Según la política de lote vigente (sólo informa; importar no está activado). */
  importable: boolean | null;
  politicaLote: string | null;
  /** Siempre `false` en esta pantalla: nada se importa ni se publica desde aquí. */
  importado: false;
  publicado: false;
  sha256: string | null;
  versionContrato: string | null;
}

export function estadoCiclo(r: ResultadoValidacion | null): EstadoCiclo {
  const validado = r?.estado === "validado";
  return {
    validado: validado && r.ok,
    importable: validado ? r.importable : null,
    politicaLote: validado ? r.politicaLote : null,
    importado: false,
    publicado: false,
    sha256: validado ? r.sha256 : null,
    versionContrato: r && r.estado !== "fallo_ejecucion" ? r.versionContrato : null,
  };
}

/**
 * Informe en Markdown para quien corrige el paquete. Lleva la huella SHA-256
 * del archivo validado: al volver a subir el MISMO archivo sale la misma huella
 * y el mismo informe. No copia el paquete: sólo ubicaciones, mensajes del
 * validador y los valores «esperado/encontrado» que el propio validador acota.
 */
export function informeMarkdown(args: {
  titulo: string;
  archivo: string | null;
  cuando: string;
  r: ResultadoValidacion;
  correcciones: readonly Correccion[];
}): string {
  const { titulo, archivo, cuando, r, correcciones } = args;
  const e = estadoCiclo(r);
  const l: string[] = [`# Lista de correcciones — ${titulo}`, ""];
  if (archivo) l.push(`- Archivo: \`${archivo}\``);
  l.push(`- Validado: ${cuando}`);
  if (e.sha256) l.push(`- Huella SHA-256 del archivo: \`${e.sha256}\``);
  if (r.estado === "validado") {
    l.push(
      `- Resultado: ${r.ok ? "superada" : "no superada"} — ${r.resumen.errores} error(es), ${r.resumen.advertencias} aviso(s), ${r.resumen.verificacionesMatematicas} verificaciones SymPy, ${r.resumen.combinacionesVerificadas} combinaciones`,
      `- Política: ${r.ejecucion?.modo === "estricta" ? "ESTRICTA (simulación: decisiones pendientes como obligatorias)" : "vigente (predeterminada)"}`,
      `- Importable con la política de lote «${r.politicaLote}»: ${r.importable ? "sí" : "no"} · Importado: no · Publicado: no`,
    );
  } else if (r.estado === "fallo_ejecucion") {
    l.push(`- El validador no pudo ejecutarse: ${r.fallo.mensaje}`);
  } else {
    l.push("- El archivo no es un JSON aceptable.");
  }
  const grupos: [GrupoCorreccion, string][] = [
    ["corregir", "Debe corregirse (errores)"],
    ["revisar", "Revisar (avisos)"],
    ["decision", "Pendiente de una decisión del cliente"],
  ];
  for (const [g, nombre] of grupos) {
    const cs = correcciones.filter((c) => c.grupo === g);
    if (!cs.length) continue;
    l.push("", `## ${nombre} (${cs.length})`, "");
    for (const c of cs) {
      l.push(`- **${c.ubicacion}** — ${c.explicacion ?? c.mensaje}`);
      if (c.explicacion) l.push(`  - Validador: ${c.mensaje}`);
      if (c.esperado !== undefined) l.push(`  - Esperado: ${c.esperado}`);
      if (c.encontrado !== undefined) l.push(`  - Encontrado: ${c.encontrado}`);
      for (const a of c.afectados ?? []) l.push(`  - ${a}`);
      if (c.decision) l.push(`  - Decisión ${c.decision}: ${DECISIONES[c.decision] ?? "pendiente"}`);
      l.push(`  - Código \`${c.codigo}\` (${c.componente}) en \`${c.ruta}\``);
    }
  }
  if (!correcciones.length && r.estado === "validado") l.push("", "Sin correcciones: el validador no encontró errores ni avisos.");
  return `${l.join("\n")}\n`;
}
