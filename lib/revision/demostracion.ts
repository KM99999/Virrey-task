/**
 * CAPÍTULOS DE DEMOSTRACIÓN para `/admin/revision`.
 *
 * Contenido 100 % SINTÉTICO, escrito para enseñar la pantalla de revisión. No
 * es contenido del cliente, ni del CNEB, ni de ningún libro. Nunca se guarda
 * en la base de datos: sólo vive en este módulo y en el navegador de quien lo
 * revisa. Usa el catálogo sintético `ingesta/demo-catalogo-sintetico.json`.
 *
 * Sólo se muestran si `demostracionActiva()` (ver `fuentes.ts`): fuera de
 * producción, o con `REVISION_CURRICULAR_DEMO=1` puesto a mano.
 *
 * El segundo capítulo trae errores A PROPÓSITO (respuesta incorrecta, LaTeX
 * roto, pistas que no son tres, una plantilla con combinaciones inválidas)
 * para que se vea cómo se revisa. Los resultados de validación NO están aquí:
 * los calcula el validador real al pulsar «Validar».
 */

export interface PaqueteDemostracion {
  id: string;
  paquete: Record<string, unknown>;
}

const COMPETENCIA = "Resuelve problemas de demostración de equivalencia";
const CAP = ["Traduce datos de demostración", "Comunica relaciones de demostración", "Usa estrategias de demostración"];
const MARCO = "CNEB - Catálogo sintético de demostración";

function base(codigo: string, tema: string) {
  return {
    metadata_catalogo: { es_catalogo_maestro: true, institucion_id: null, codigo_paquete: codigo, version: "2.2", marco_curricular: MARCO },
    unidad: {
      rama_disciplinaria: "Álgebra",
      competencia_minedu: COMPETENCIA,
      capacidades_minedu: [...CAP],
      desempeno_minedu: "Desempeño de demostración de primer grado.",
      etapa: "Secundaria",
      grado_minimo: "1.º Grado",
      tema,
      activo_por_defecto: true,
      tiene_motor: true,
      motor_id: "ecuaciones_lineales",
    },
  };
}

const METODO = {
  orden: 1,
  titulo: "Despejar con la operación inversa",
  explicacion_avatar: "Para despejar la incógnita hacemos la operación contraria en los dos lados. Así la igualdad se mantiene.",
  formula_katex: "x + a = b \\implies x = b - a",
  ejemplo_katex: "x + 4 = 10 \\implies x = 10 - 4 \\implies x = 6",
  locucion_avatar: "Si a equis le sumamos cuatro y obtenemos diez, restamos cuatro y equis vale seis.",
  grafico_svg: null,
};

const PROCEDIMIENTO = {
  orden: 1,
  titulo: "Resolver una ecuación con paréntesis",
  dificultad: "Básico",
  capacidad_asociada: CAP[2],
  enunciado_katex: "3(x - 1) = 9",
  grafico_svg: null,
  introduccion_avatar: "Vamos a resolver esta ecuación paso a paso, sin prisa.",
  pasos: [
    { orden: 1, titulo: "Quitar el paréntesis", formula_katex: "3x - 3 = 9", locucion_avatar: "Multiplicamos el tres por cada término del paréntesis." },
    { orden: 2, titulo: "Pasar el número al otro lado", formula_katex: "3x = 12", locucion_avatar: "Sumamos tres en los dos lados." },
    { orden: 3, titulo: "Despejar", formula_katex: "x = 4", locucion_avatar: "Dividimos entre tres y equis vale cuatro." },
  ],
  ahora_tu: { enunciado_katex: "4(x + 1) = 20", respuesta_correcta: "4", pista: "Empieza quitando el paréntesis, como en el ejemplo." },
};

const PISTAS = [
  "Fíjate en qué operación acompaña a la incógnita.",
  "Aplica la operación inversa en los dos lados de la igualdad.",
  "Comprueba tu resultado sustituyéndolo en la ecuación.",
];

const ejercicio = (orden: number, extra: Record<string, unknown>) => ({
  orden,
  dificultad: "Básico",
  capacidad_asociada: CAP[2],
  es_plantilla: false,
  grafico_svg: null,
  verificado_sympy: true,
  pistas: PISTAS,
  ...extra,
});

export const PAQUETES_DEMOSTRACION: readonly PaqueteDemostracion[] = [
  {
    id: "demo-ecuaciones",
    paquete: {
      ...base("SEC-1-ALG-CAP90-V2_2", "Ecuaciones lineales (demostración)"),
      metodos: [METODO],
      procedimientos: [PROCEDIMIENTO],
      ejercicios: [
        ejercicio(1, {
          enunciado_katex: "x + 5 = 12",
          respuesta_correcta: "7",
          locucion_avatar: "Busca el número que, sumado a cinco, da doce.",
        }),
        ejercicio(2, { dificultad: "Intermedio", enunciado_katex: "2x - 3 = 11", respuesta_correcta: "7" }),
        ejercicio(3, { dificultad: "Intermedio", enunciado_katex: "\\frac{x}{3} = 5", respuesta_correcta: "15" }),
        ejercicio(4, {
          dificultad: "Avanzado",
          es_plantilla: true,
          variables: { a: [2, 3, 4], b: [12, 24] },
          enunciado_katex: "{a}x = {b}",
          formula_respuesta: "{b}/{a}",
        }),
      ],
    },
  },
  {
    id: "demo-con-errores",
    paquete: {
      ...base("SEC-1-ALG-CAP91-V2_2", "Capítulo con errores (demostración)"),
      metodos: [{ ...METODO, ejemplo_katex: "x + 4 = 10 \\implies x = 10 - 4 \\implies x = 7" }],
      procedimientos: [PROCEDIMIENTO],
      ejercicios: [
        ejercicio(1, { enunciado_katex: "x + 5 = 12", respuesta_correcta: "8" }),
        ejercicio(2, { enunciado_katex: "\\frac{x}{2 = 4", respuesta_correcta: "8" }),
        ejercicio(3, { enunciado_katex: "x - 2 = 5", respuesta_correcta: "7", pistas: PISTAS.slice(0, 2) }),
        ejercicio(4, { enunciado_katex: "5x = 20", respuesta_correcta: "4", pistas: [...PISTAS, "Si sigues sin verlo, divide entre cinco."] }),
        ejercicio(5, {
          dificultad: "Avanzado",
          es_plantilla: true,
          variables: { a: [0, 2], b: [6, 8] },
          enunciado_katex: "{a}x = {b}",
          formula_respuesta: "{b}/{a}",
        }),
      ],
    },
  },
];
