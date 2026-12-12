/**
 * T6 · preparación — pruebas de CARACTERIZACIÓN (sin base de datos, sin red).
 *
 * No prueban código nuevo: fijan el comportamiento ACTUAL de la aplicación del
 * que depende el diseño del importador (ingesta/T6_PREPARACION.md). Si alguna
 * falla, el documento de preparación ha quedado desactualizado y hay que
 * revisarlo antes de implementar T6.
 *
 *   node --experimental-strip-types --no-warnings qa/ingesta-t6-preparacion.mjs
 */

import {
  parametroSchema,
  ejercicioSchema,
  temaSchema,
} from "../lib/docente/curriculo.ts";
import {
  combinaciones,
  huecosDe,
  revisarDeclaracion,
  valoresPosibles,
} from "../lib/docente/parametros.ts";
import {
  MAX_PASOS,
  leerPasos,
  leerPreguntas,
  pasoSchema,
  preguntaSchema,
  procedimientoSchema,
} from "../lib/docente/procedimientos.ts";
import { sirveParaDiagnostico } from "../lib/diagnostico/seleccion.ts";
import { MAX_LONGITUD_ENUNCIADO, validarEjercicio } from "../lib/docente/validador.ts";
import { TIPOS_IMAGEN } from "../lib/imagenes/validar.ts";

let ok = 0;
let fallos = 0;
function check(nombre, condicion, detalle) {
  if (condicion) {
    ok++;
  } else {
    fallos++;
    console.log(`  ✗ ${nombre}${detalle === undefined ? "" : ` — ${JSON.stringify(detalle)}`}`);
  }
}
const x = (n) => "x".repeat(n);

// ── 1. Variables de plantilla: RANGOS (como siempre) y LISTAS (desde T6) ─────
// Hasta T6 este bloque fijaba «hoy no hay listas»; T6_PREPARACION.md §4 preveía
// que cambiara justo al implementar el soporte de listas. Los rangos no cambian.
const rango = { nombre: "a", min: 1, max: 3 };
const lista = { nombre: "a", valores: [2, 3, 4] }; // forma v2.2 llevada a la forma de la app

check("parametroSchema acepta un rango", parametroSchema.safeParse(rango).success);
check("T6: parametroSchema ACEPTA una lista de valores", parametroSchema.safeParse(lista).success);
check("T6: parametroSchema rechaza una lista vacía", !parametroSchema.safeParse({ nombre: "a", valores: [] }).success);
check(
  "T6: un rango inválido conserva su mensaje de siempre",
  parametroSchema.safeParse({ nombre: "a", min: 5, max: 1 }).error?.issues[0]?.message ===
    "El máximo de un parámetro no puede ser menor que su mínimo.",
);
check("parametroSchema sigue rechazando el objeto v2.2 crudo {a:[...]}", !parametroSchema.safeParse({ a: [1, 2] }).success);
check(
  "valoresPosibles de un rango",
  valoresPosibles(rango).join(",") === "1,2,3",
  valoresPosibles(rango),
);
check(
  "T6: valoresPosibles de una lista respeta su orden",
  valoresPosibles({ nombre: "a", valores: [4, 2, 3, 2] }).join(",") === "4,2,3",
  valoresPosibles({ nombre: "a", valores: [4, 2, 3, 2] }),
);
check(
  "T6: combinaciones con una lista recorre todos sus valores",
  combinaciones([lista]).muestras.length === 3 && combinaciones([lista]).exhaustivo,
);
check(
  "T6: revisarDeclaracion acepta una lista bien formada",
  revisarDeclaracion(["x + {a} = 5"], [lista]).length === 0,
  revisarDeclaracion(["x + {a} = 5"], [lista]),
);
check(
  "T6: una lista con un valor no numérico no admite valores",
  revisarDeclaracion(["x + {a} = 5"], [{ nombre: "a", valores: [1, Number.NaN] }]).some((p) => p.includes("lista")),
);
check(
  "los nombres de variable del contrato (x_sol) son huecos válidos para la app",
  huecosDe("x = {x_sol} + {b}").join(",") === "x_sol,b",
);
const plantillaLista = validarEjercicio({
  enunciado: "x + {a} = {b}",
  respuestaFormula: "{b} - {a}",
  plantilla: true,
  parametros: [
    { nombre: "a", valores: [1, 2] },
    { nombre: "b", valores: [10, 20] },
  ],
  motor: null,
});
check(
  "T6: validarEjercicio acepta una plantilla con listas y recorre las 4 combinaciones",
  plantillaLista.valido === true && plantillaLista.totalCombinaciones === 4 && plantillaLista.exhaustivo,
  plantillaLista.errores,
);
check("T6: la respuesta guardada es la de la primera combinación (a=1, b=10 → 9)",
  plantillaLista.respuestaCorrecta === "9", plantillaLista.respuestaCorrecta);
const plantillaRango = validarEjercicio({
  enunciado: "x + {a} = {b}",
  respuestaFormula: "{b} - {a}",
  plantilla: true,
  parametros: [
    { nombre: "a", min: 1, max: 2 },
    { nombre: "b", min: 10, max: 11 },
  ],
  motor: null,
});
check(
  "con rangos la misma plantilla sí produce combinaciones (4)",
  plantillaRango.totalCombinaciones === 4,
  { total: plantillaRango.totalCombinaciones, errores: plantillaRango.errores },
);

// ── 2. Límites de la app frente a los del contrato v2.2 ───────────────────────
const ejercicioBase = { nodoId: "n1", nivel: "BASICO", enunciado: "x + 1 = 2", respuestaCorrecta: "1" };
check("MAX_LONGITUD_ENUNCIADO del validador es 300 (contrato: 500)", MAX_LONGITUD_ENUNCIADO === 300);
check("ejercicioSchema: enunciado de 300 sí", ejercicioSchema.safeParse({ ...ejercicioBase, enunciado: x(300) }).success);
check("ejercicioSchema: enunciado de 301 no", !ejercicioSchema.safeParse({ ...ejercicioBase, enunciado: x(301) }).success);
check("ejercicioSchema: respuesta de 201 no (contrato: 500)", !ejercicioSchema.safeParse({ ...ejercicioBase, respuestaCorrecta: x(201) }).success);
check("ejercicioSchema: fórmula de 201 no (contrato: 500)", !ejercicioSchema.safeParse({ ...ejercicioBase, respuestaFormula: x(201) }).success);
check("ejercicioSchema: 6 pistas no (contrato: hasta 10)", !ejercicioSchema.safeParse({ ...ejercicioBase, pistas: Array(6).fill("p") }).success);
check("ejercicioSchema: pista de 241 no", !ejercicioSchema.safeParse({ ...ejercicioBase, pistas: [x(241)] }).success);
check(
  "ejercicioSchema: 7 parámetros no (contrato: hasta 8 variables)",
  !ejercicioSchema.safeParse({
    ...ejercicioBase,
    parametros: Array.from({ length: 7 }, (_, i) => ({ nombre: `p${i}`, min: 1, max: 2 })),
  }).success,
);
check("temaSchema: título de 160 sí", temaSchema.safeParse({ titulo: x(160) }).success);
check("temaSchema: título de 161 no (contrato: 200)", !temaSchema.safeParse({ titulo: x(161) }).success);

// ── 3. Pasos y «Ahora tú»: JSON leído con safeParse ───────────────────────────
const paso = { explica: "Explicación.", escribe: "3x = 12" };
check("MAX_PASOS es 12 (contrato: hasta 30)", MAX_PASOS === 12);
check("pasoSchema: escribe de 200 sí", pasoSchema.safeParse({ ...paso, escribe: x(200) }).success);
check("pasoSchema: escribe de 201 no (formula_katex: 500)", !pasoSchema.safeParse({ ...paso, escribe: x(201) }).success);
check("pasoSchema: explica de 401 no (locucion_avatar: 2000)", !pasoSchema.safeParse({ ...paso, explica: x(401) }).success);
check(
  "pasoSchema descarta las claves del contrato (orden, titulo)",
  !("titulo" in pasoSchema.parse({ ...paso, orden: 1, titulo: "Paso 1" })),
);
check("leerPasos con pasos válidos los devuelve", leerPasos([paso, paso]).length === 2);
check(
  "leerPasos DESCARTA TODOS los pasos si uno solo excede un límite",
  leerPasos([paso, { ...paso, escribe: x(201) }]).length === 0,
);
check(
  "leerPasos descarta un paso con la forma del contrato (formula_katex/locucion_avatar)",
  leerPasos([{ orden: 1, titulo: "Paso 1", formula_katex: "3x = 12", locucion_avatar: "Dividimos." }]).length === 0,
);
check("preguntaSchema: enunciado de 301 no (ahora_tu: 500)", !preguntaSchema.safeParse({ enunciado: x(301) }).success);
check("leerPreguntas descarta todas si una excede", leerPreguntas([{ enunciado: "a" }, { enunciado: x(301) }]).length === 0);

const procBase = { nodoId: "n1", titulo: "Procedimiento", ejemplo: "3(x - 1) = 9", pasos: [paso] };
check("procedimientoSchema: tipo por defecto PROCEDIMIENTO", procedimientoSchema.parse(procBase).tipo === "PROCEDIMIENTO");
check("procedimientoSchema acepta tipo METODO", procedimientoSchema.safeParse({ ...procBase, tipo: "METODO" }).success);
check("procedimientoSchema exige al menos un paso (también un METODO)", !procedimientoSchema.safeParse({ ...procBase, tipo: "METODO", pasos: [] }).success);
check("procedimientoSchema: 13 pasos no", !procedimientoSchema.safeParse({ ...procBase, pasos: Array(13).fill(paso) }).success);
check("procedimientoSchema: ejemplo de 201 no (enunciado_katex: 500)", !procedimientoSchema.safeParse({ ...procBase, ejemplo: x(201) }).success);
check("procedimientoSchema: descripción de 1001 no (avatar: 2000)", !procedimientoSchema.safeParse({ ...procBase, descripcion: x(1001) }).success);

// ── 4. Qué contenido llega al alumno ──────────────────────────────────────────
const base = { id: "e", enunciado: "x + 1 = 2", nivel: "BASICO", respuestaCorrecta: "1", etapa: null, cursoMin: null };
check("diagnóstico: un ejercicio con motor y no plantilla sirve", sirveParaDiagnostico({ ...base, motor: "ECUACIONES_LINEALES", plantilla: false }));
check("diagnóstico: una plantilla NUNCA sirve", !sirveParaDiagnostico({ ...base, motor: "ECUACIONES_LINEALES", plantilla: true }));
check("diagnóstico: sin motor NO sirve (N1)", !sirveParaDiagnostico({ ...base, motor: null, plantilla: false }));

// ── 5. Imágenes: el almacén no admite SVG ─────────────────────────────────────
check(
  "TIPOS_IMAGEN = png, jpeg, webp (sin image/svg+xml)",
  TIPOS_IMAGEN.join(",") === "image/png,image/jpeg,image/webp",
  TIPOS_IMAGEN,
);

console.log(`\nT6 preparación (caracterización): ${ok} correctas, ${fallos} fallidas`);
process.exit(fallos === 0 ? 0 : 1);
