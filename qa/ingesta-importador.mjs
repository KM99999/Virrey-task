// T6 — IMPORTADOR CURRICULAR TRANSACCIONAL (núcleo).
//
//   node --experimental-strip-types --no-warnings qa/ingesta-importador.mjs
//
// ⚠ NINGUNA de estas pruebas toca una base de datos. Tres partes:
//
//   A–G  importador + ALMACÉN EN MEMORIA (qa/ingesta-almacen-memoria.mjs), con
//        un validador FALSO que devuelve informes T3 a medida. Prueban la LÓGICA:
//        rechazos, identidad, versiones, atomicidad, concurrencia y propiedad.
//        La atomicidad y las restricciones únicas son una SIMULACIÓN.
//   H    adaptador Prisma con una transacción FALSA que anota las llamadas:
//        prueba qué filtros y qué datos se envían, NO que PostgreSQL los cumpla.
//   J    B6 (T6.1): reconciliación de ejercicios entre versiones (memoria).
//   K    `grafico_svg`: comprobación estricta (pura) y su efecto en el importador.
//   L    D2 (clave derivada), N2 y lista de motores.
//   M    motores: tabla de la decisión del cliente (T6.2); M2 con el ejemplo
//        REAL del cliente si se indican sus rutas (sólo lectura).
//   I    de punta a punta con el puente T4 y el Python REAL (.venv, -I), con un
//        catálogo y paquetes SINTÉTICOS (con `capitulos[]`), guardando en memoria.
//
// La verificación contra PostgreSQL (PGlite desechable: índices parciales,
// P2002, RLS, reversión) está en qa/ingesta-bd-pglite.mjs (T6.2).

import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { crearAlmacenPrisma, restriccionDeP2002, traducirErrorPrisma } from "../lib/ingesta/almacen-prisma.ts";
import { claveDerivada, claveDeUnidad, MAX_CLAVE, normalizarParaClave, PATRON_CAPITULO_ID } from "../lib/ingesta/identidad.ts";
import { ErrorAlmacen } from "../lib/ingesta/importacion-tipos.ts";
import { descartarCorreccionPendiente, importarPaqueteCurricular, OPCIONES_POR_DEFECTO, previsualizarPaqueteCurricular, publicarCorreccionPendiente } from "../lib/ingesta/importador.ts";
import { ALIAS_MOTOR, MOTORES_CANONICOS, MOTORES_EXTERNOS_RECHAZADOS, resolverMotor, tablaMotores } from "../lib/ingesta/motores.ts";
import { leerConfiguracion } from "../lib/ingesta/configuracion.ts";
import { crearValidadorCurricular } from "../lib/ingesta/puente.ts";
import { reconciliarEjercicios } from "../lib/ingesta/reconciliacion.ts";
import { comprobarSvg, MAX_BYTES_SVG } from "../lib/ingesta/svg.ts";
import { crearAlmacenMemoria } from "./ingesta-almacen-memoria.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let ok = 0;
const fallos = [];
function check(nombre, condicion, detalle = "") {
  if (condicion) {
    ok++;
    console.log(`  ✓ ${nombre}`);
  } else {
    fallos.push(`${nombre}${detalle ? ` — ${detalle}` : ""}`);
    console.log(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ""}`);
  }
}
const ver = (r) => JSON.stringify({ estado: r.estado, codigo: r.codigo, errores: r.errores?.slice(0, 3) });

// ── Datos sintéticos (forma del contrato v2.2, contenido inventado) ──────────

const CAP = ["Traduce datos sintéticos", "Comunica relaciones sintéticas", "Usa estrategias sintéticas"];
const COMPETENCIAS = [
  { id: "COMP_SINT_ALG", nombre: "Resuelve problemas sintéticos de equivalencia" },
  { id: "COMP_SINT_NUM", nombre: "Resuelve problemas sintéticos de cantidad" },
];
const CATALOGO = {
  marco_curricular: "CNEB - Catálogo sintético de pruebas",
  nivel: "Educación Secundaria",
  ciclos: { "Ciclo VI": ["1.º Grado", "2.º Grado"], "Ciclo VII": ["3.º Grado", "4.º Grado", "5.º Grado"] },
  competencias: COMPETENCIAS.map((c) => ({
    ...c,
    ramas_afines: ["Álgebra"],
    capacidades: CAP,
    desempenos_referenciales_por_grado: { "1.º Grado": ["Desempeño sintético de primer grado."] },
  })),
  // Extensión D2 propuesta (ingesta/CONTRATO_V2_2.md). IDs SINTÉTICOS: el
  // catálogo real del cliente todavía no trae `capitulos[]`.
  capitulos: [
    { id: "SINT-CAP-07", competencia_ids: ["COMP_SINT_ALG", "COMP_SINT_NUM"], grado: "1.º Grado", rama: "Álgebra" },
    { id: "SINT-CAP-08", competencia_ids: ["COMP_SINT_ALG"], grado: "1.º Grado", rama: "Álgebra" },
  ],
};
const PISTAS = [
  "Observa qué operación acompaña a la incógnita.",
  "Aplica la operación inversa en ambos lados.",
  "Comprueba el resultado en la ecuación original.",
];

const SIN_CAPITULO = Symbol("sin capitulo_id");
function paquete({ capitulo = "SINT-CAP-07", competencia = 0, motorId = null, tema = "Tema sintético de ecuaciones" } = {}) {
  return {
    metadata_catalogo: {
      es_catalogo_maestro: true,
      institucion_id: null,
      codigo_paquete: "SEC-1-ALG-CAP07-V2_2",
      version: "2.2",
      marco_curricular: CATALOGO.marco_curricular,
      ...(capitulo === SIN_CAPITULO ? {} : { capitulo_id: capitulo }),
    },
    unidad: {
      rama_disciplinaria: "Álgebra",
      competencia_minedu: COMPETENCIAS[competencia].nombre,
      capacidades_minedu: [...CAP],
      desempeno_minedu: "Desempeño sintético de primer grado.",
      etapa: "Secundaria",
      grado_minimo: "1.º Grado",
      tema,
      activo_por_defecto: true,
      tiene_motor: motorId !== null,
      motor_id: motorId,
    },
    metodos: [
      {
        orden: 1,
        titulo: "Método sintético de despeje",
        explicacion_avatar: "Cuando un número resta en un lado, pasa sumando al otro. Así la igualdad se mantiene.",
        formula_katex: "x - a = b \\implies x = a + b",
        ejemplo_katex: "x - 4 = 6 \\implies x = 6 + 4 = 10",
        locucion_avatar: "Si a equis le quitamos cuatro y queda seis, sumamos cuatro y equis vale diez.",
        grafico_svg: null,
      },
    ],
    procedimientos: [
      {
        orden: 1,
        titulo: "Procedimiento sintético",
        dificultad: "Básico",
        capacidad_asociada: CAP[2],
        enunciado_katex: "3(x - 1) = 9",
        grafico_svg: null,
        introduccion_avatar: "Vamos a resolver este ejercicio con calma.",
        pasos: [
          { orden: 2, titulo: "Paso 2", formula_katex: "3x = 12 \\implies x = 4", locucion_avatar: "Despejamos la incógnita." },
          { orden: 1, titulo: "Paso 1", formula_katex: "3x - 3 = 9", locucion_avatar: "Aplicamos la operación inversa." },
        ],
        ahora_tu: { enunciado_katex: "4(x + 1) = 20", respuesta_correcta: "4", pista: "Haz lo mismo que en el ejemplo." },
      },
    ],
    ejercicios: [
      {
        orden: 1, dificultad: "Básico", capacidad_asociada: CAP[2], es_plantilla: false,
        enunciado_katex: "x + 5 = 12", grafico_svg: null, respuesta_correcta: "7", verificado_sympy: true, pistas: PISTAS,
      },
      {
        orden: 2, dificultad: "Intermedio", capacidad_asociada: CAP[2], es_plantilla: true,
        variables: { a: [3, 1], b: [20, 10] }, enunciado_katex: "x + {a} = {b}", grafico_svg: null,
        formula_respuesta: "{b} - {a}", verificado_sympy: true, pistas: PISTAS,
      },
    ],
  };
}
const texto = (p) => JSON.stringify(p);
const sha = (s) => createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");

/**
 * Validador FALSO: devuelve un informe T3 «validado» coherente con los bytes
 * (sha256 real, identificación sacada del JSON). `sobre` ajusta el informe.
 */
function validadorFalso(sobre = () => ({})) {
  const llamadas = [];
  const validar = async (solicitud) => {
    llamadas.push(solicitud);
    const bytes = solicitud.paquete;
    const t = Buffer.from(bytes).toString("utf8");
    const p = JSON.parse(t);
    const comp = COMPETENCIAS.find((c) => c.nombre === p.unidad?.competencia_minedu);
    const capituloId = p.metadata_catalogo?.capitulo_id ?? null;
    const capitulo = CATALOGO.capitulos.find((c) => c.id === capituloId);
    const base = {
      estado: "validado",
      ok: true,
      importable: true,
      versionContrato: "2.2",
      politicaLote: solicitud.ajustes?.politicaLote ?? "revertir",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      // El catálogo sintético trae capitulos[] → modo CATÁLOGO (D2) por defecto.
      catalogoConCapitulos: true,
      identificacion: {
        codigoPaquete: p.metadata_catalogo?.codigo_paquete ?? null, version: "2.2", capitulo: 7, etapa: "Secundaria",
        grado: "1.º Grado", ciclo: "Ciclo VI", rama: "Álgebra", competenciaId: comp?.id ?? null,
        capituloId, capituloVerificado: Boolean(capitulo && comp && capitulo.competencia_ids.includes(comp.id)),
      },
      resumen: { errores: 0, advertencias: 0, metodos: 1, procedimientos: 1, ejercicios: 2, plantillas: 1, verificacionesMatematicas: 4, combinacionesVerificadas: 6 },
      itemsInvalidos: [],
      errores: [],
      advertencias: [],
      ejecucion: { duracionMs: 1, bytesEntrada: bytes.byteLength, modo: solicitud.modo ?? "predeterminada", versionInforme: 1 },
    };
    const extra = sobre(p, base) ?? {};
    return { ...base, ...extra, identificacion: { ...base.identificacion, ...(extra.identificacion ?? {}) } };
  };
  validar.llamadas = llamadas;
  return validar;
}

const SUPERADMIN = Object.freeze({ usuarioId: "usuario-superadmin-1", rol: "SUPERADMIN", institucionId: null });
const AHORA = new Date("2026-12-09T12:00:00Z");

function entorno({ almacen = crearAlmacenMemoria(), validar = validadorFalso() } = {}) {
  const registros = [];
  const deps = { validar, almacen, ahora: () => AHORA, registrar: (e) => registros.push(e) };
  return { almacen, validar, registros, deps, importar: (entrada, opciones, contexto = SUPERADMIN) => importarPaqueteCurricular(entrada, contexto, deps, opciones) };
}
const contenido = (s) => ({
  paquetes: s.paquetes.filter((p) => p.estado === "IMPORTADO").length,
  nodos: s.nodos.length,
  procedimientos: s.procedimientos.length,
  ejercicios: s.ejercicios.length,
  auditoria: s.auditoria.length,
});
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · A. Importación válida y correspondencia con los modelos");
{
  const e = entorno();
  const t = texto(paquete());
  const r = await e.importar(t);
  const s = e.almacen.instantanea();
  check("paquete válido → importado, versión 1, sin versión anterior", r.estado === "importado" && r.version === 1 && r.versionAnteriorId === null, ver(r));
  check("  …identidad = (capitulo_id, competencia_id) y clave cneb:", igual(r.identidad, {
    capituloId: "SINT-CAP-07", competenciaId: "COMP_SINT_ALG", clave: "cneb:SINT-CAP-07:COMP_SINT_ALG",
    // D2 (Virrey): la identidad dice de dónde sale el capítulo (T6_1_INTEGRACION.md §10).
    origen: "CATALOGO", capituloDeclarado: "SINT-CAP-07", claveDerivada: "der.secundaria-1.algebra.tema-sintetico-de-ecuaciones",
  }), ver(r.identidad));
  check("  …la versión guarda origenCapitulo = CATALOGO", s.paquetes.find((p) => p.estado === "IMPORTADO")?.origenCapitulo === "CATALOGO");
  check("  …conteos", igual(r.conteos, { metodos: 1, procedimientos: 1, ejercicios: 2, omitidos: 0 }));
  check("  …sha256 de los bytes exactos", r.sha256 === sha(t));
  const p = s.paquetes[0];
  check("  …una fila IMPORTADO vigente con versión, capítulo y competencia", s.paquetes.length === 1 && p.estado === "IMPORTADO" && p.vigente === true && p.version === 1
    && p.capituloId === "SINT-CAP-07" && p.competenciaId === "COMP_SINT_ALG" && p.importadoPorId === SUPERADMIN.usuarioId);
  const n = s.nodos[0];
  check("  …un tema del catálogo maestro creado por el paquete", s.nodos.length === 1 && n.clave === "cneb:SINT-CAP-07:COMP_SINT_ALG" && n.institucionId === null
    && n.paqueteId === p.id && n.estado === "BORRADOR" && n.materiaId === "materia-mat" && n.etapa === "SECUNDARIA" && n.cursoMin === 1 && n.motor === null);
  const met = s.procedimientos.find((x) => x.tipo === "METODO");
  const pro = s.procedimientos.find((x) => x.tipo === "PROCEDIMIENTO");
  check("  …método → Procedimiento METODO con un paso (fórmula + locución)", met && met.pasos.length === 1 && met.pasos[0].escribe.startsWith("x - a = b") && met.ambito === "MAESTRO" && met.institucionId === null);
  check("  …procedimiento → pasos ordenados por `orden` y «Ahora tú» como pregunta", pro && pro.pasos[0].escribe === "3x - 3 = 9" && pro.pasos[1].escribe.startsWith("3x = 12")
    && pro.preguntas.length === 1 && pro.preguntas[0].respuesta === "4" && pro.metadatos.ingesta.titulosPasos[0] === "Paso 1");
  const [ej1, ej2] = [s.ejercicios.find((x) => !x.plantilla), s.ejercicios.find((x) => x.plantilla)];
  check("  …ejercicio de rango cero (fijo) con su respuesta", ej1 && ej1.respuestaCorrecta === "7" && ej1.nivel === "BASICO" && ej1.parametros.length === 0);
  check("  …plantilla de LISTA: parámetros en orden declarado y respuesta de la 1.ª combinación (20 − 3)",
    ej2 && igual(ej2.parametros, [{ nombre: "a", valores: [3, 1] }, { nombre: "b", valores: [20, 10] }]) && ej2.respuestaCorrecta === "17" && ej2.respuestaFormula === "{b} - {a}");
  check("  …todo en BORRADOR (N3) y del catálogo maestro", [...s.procedimientos, ...s.ejercicios].every((x) => x.estado === "BORRADOR" && x.institucionId === null && x.ambito === "MAESTRO" && x.paqueteId === p.id));
  check("  …auditoría con metadatos (sin contenido del paquete)", s.auditoria.length === 1 && s.auditoria[0].accion === "importar_paquete" && !JSON.stringify(s.auditoria[0]).includes("x + 5"));
  check("  …el validador recibió los MISMOS bytes", e.validar.llamadas.length === 1 && Buffer.from(e.validar.llamadas[0].paquete).toString("utf8") === t);
  check("  …registro operativo sin contenido", e.registros.length === 1 && e.registros[0].evento === "importacion_confirmada" && !JSON.stringify(e.registros).includes("Tema sintético"));

  const bytes = await entorno().importar(new TextEncoder().encode(t));
  check("acepta también los bytes (Uint8Array)", bytes.estado === "importado" && bytes.sha256 === sha(t));
  const objeto = await entorno().importar(paquete());
  check("un objeto ya decodificado NO (el sha256 es de los bytes)", objeto.estado === "rechazado" && objeto.codigo === "entrada_invalida");
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · B. Rechazos de validación, identidad (D2/D4) y motor (N1)");
{
  const casos = [
    ["validación con errores (T1–T3) → rechazado", paquete(), () => ({ ok: false, importable: false, errores: [{ codigo: "respuesta_incorrecta", severidad: "error", categoria: "contenido", ruta: "$.ejercicios[0].respuesta_correcta", mensaje: "respuesta incorrecta", componente: "T1" }] }), "validacion_con_errores"],
    ["revertir + errores aunque importable → rechazado", paquete(), () => ({ ok: false, importable: true, itemsInvalidos: ["$.ejercicios[0]"], errores: [{ codigo: "x", severidad: "error", categoria: "contenido", ruta: "$.ejercicios[0]", mensaje: "m", componente: "T1" }] }), "validacion_con_errores"],
    ["sin capitulo_id → capitulo_id_ausente (nunca se deduce)", paquete({ capitulo: SIN_CAPITULO }), () => ({}), "capitulo_id_ausente"],
    ["capitulo_id null → capitulo_id_ausente", paquete({ capitulo: null }), () => ({}), "capitulo_id_ausente"],
    ["capítulo no verificado contra el catálogo → capitulo_no_verificado", paquete({ capitulo: "SINT-CAP-99" }), () => ({}), "capitulo_no_verificado"],
    ["capítulo del informe ≠ del paquete → capitulo_id_discrepante", paquete(), () => ({ identificacion: { capituloId: "SINT-CAP-08" } }), "capitulo_id_discrepante"],
    ["competencia no resuelta → competencia_no_identificada", paquete(), () => ({ identificacion: { competenciaId: null } }), "competencia_no_identificada"],
    ["motor_id del cliente sin correspondencia (N1) → motor_sin_correspondencia", paquete({ motorId: MOTORES_EXTERNOS_RECHAZADOS[0] }), () => ({}), "motor_sin_correspondencia"],
    ["motor_id inventado → motor_sin_correspondencia", paquete({ motorId: "motor_sintetico_v1" }), () => ({}), "motor_sin_correspondencia"],
  ];
  for (const [nombre, p, sobre, codigo] of casos) {
    const e = entorno({ validar: validadorFalso(sobre) });
    const r = await e.importar(texto(p));
    const s = e.almacen.instantanea();
    check(nombre, r.estado === "rechazado" && r.codigo === codigo && igual(contenido(s), { paquetes: 0, nodos: 0, procedimientos: 0, ejercicios: 0, auditoria: 0 }), ver(r));
    check(`  …intento RECHAZADO registrado aparte (${codigo})`, s.paquetes.length === 1 && s.paquetes[0].estado === "RECHAZADO" && s.paquetes[0].vigente === false && r.paqueteId === s.paquetes[0].id);
  }
  {
    const p = paquete();
    p.unidad.tiene_motor = false;
    p.unidad.motor_id = "lineales";
    const r = await entorno().importar(texto(p));
    check("tiene_motor=false con motor_id → motor_incoherente", r.codigo === "motor_incoherente", ver(r));
    p.unidad.tiene_motor = true;
    p.unidad.motor_id = null;
    const r2 = await entorno().importar(texto(p));
    check("tiene_motor=true sin motor_id → motor_incoherente", r2.codigo === "motor_incoherente", ver(r2));
  }
  check("tabla N1: sólo ids propios de la app, sin ids externos", tablaMotores().every((m) => /^[a-z_]+$/.test(m.motorId)) && !tablaMotores().some((m) => MOTORES_EXTERNOS_RECHAZADOS.includes(m.motorId))
    && resolverMotor(true, "lineales").motor === "ECUACIONES_LINEALES" && resolverMotor(true, "ecuaciones_lineales").motor === "ECUACIONES_LINEALES"
    && !resolverMotor(true, "Lineales").ok && !resolverMotor(true, "lineal").ok);

  const svg = paquete();
  svg.ejercicios[1].grafico_svg = "<svg xmlns='http://www.w3.org/2000/svg'/>";
  const rs = await entorno().importar(texto(svg));
  check("SVG → svg_no_soportado con su ruta", rs.codigo === "svg_no_soportado" && rs.errores[0].ruta === "$.ejercicios[1].grafico_svg", ver(rs));

  const largo = paquete();
  largo.metodos[0].titulo = "M".repeat(500);
  const rl = await entorno().importar(texto(largo));
  check("excede un límite de la app → excede_limite_app (nada se trunca)", rl.codigo === "excede_limite_app" && rl.errores[0].ruta === "$.metodos[0].titulo" && !rl.mensaje.includes("MMMM"), ver(rl));

  const rep = paquete();
  rep.ejercicios.push({ ...rep.ejercicios[0], orden: 3 });
  const rr = await entorno().importar(texto(rep));
  check("enunciado y nivel repetidos en el paquete → enunciado_repetido", rr.codigo === "enunciado_repetido" && rr.errores[0].ruta === "$.ejercicios[2]", ver(rr));

  const noApp = paquete();
  noApp.ejercicios[0].enunciado_katex = "x + {a} = 12"; // huecos sin ser plantilla
  const rn = await entorno().importar(texto(noApp));
  check("ejercicio que el validador de la app no acepta → ejercicio_no_valido_app", rn.codigo === "ejercicio_no_valido_app" && rn.errores[0].ruta === "$.ejercicios[0]", ver(rn));

  const etapa = paquete();
  etapa.unidad.grado_minimo = "Grado único";
  const rg = await entorno().importar(texto(etapa));
  check("grado sin equivalente → grado_no_admitido", rg.codigo === "grado_no_admitido", ver(rg));

  const colegio = paquete();
  colegio.metadata_catalogo.es_catalogo_maestro = false;
  colegio.metadata_catalogo.institucion_id = "colegio-1";
  const rc = await entorno().importar(texto(colegio));
  check("paquete de un colegio → rechazado (estructura e institución; nunca se importa)", rc.estado === "rechazado" && ["estructura_invalida", "institucion_no_admitida"].includes(rc.codigo), ver(rc));

  const estr = paquete();
  delete estr.procedimientos[0].ahora_tu;
  const re = await entorno().importar(texto(estr));
  check("estructura que no encaja → estructura_invalida", re.codigo === "estructura_invalida", ver(re));

  const sha2 = await entorno({ validar: validadorFalso(() => ({ sha256: "b".repeat(64) })) }).importar(texto(paquete()));
  check("informe de otros bytes → sha256_discrepante (fallido)", sha2.estado === "fallido" && sha2.codigo === "sha256_discrepante", ver(sha2));

  const ent = await entorno({ validar: async () => ({ estado: "entrada_invalida", ok: false, versionContrato: "2.2", errores: [{ codigo: "json_invalido", severidad: "error", categoria: "contrato", ruta: "$", mensaje: "JSON con sintaxis rota", componente: "T3" }], ejecucion: {} }) }).importar("{roto");
  check("JSON roto → entrada_invalida con el hallazgo del validador", ent.estado === "rechazado" && ent.codigo === "entrada_invalida" && ent.errores[0].codigo === "json_invalido", ver(ent));

  const ocupado = entorno({ validar: async () => ({ estado: "fallo_ejecucion", ok: false, fallo: { tipo: "ocupado", mensaje: "ocupado", reintentable: true }, ejecucion: {} }) });
  const ro = await ocupado.importar(texto(paquete()));
  check("validador ocupado → fallido reintentable SIN registro", ro.estado === "fallido" && ro.reintentable && ro.paqueteId === null && ocupado.almacen.instantanea().paquetes.length === 0, ver(ro));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · C. Duplicados y versiones (N2)");
{
  const e = entorno();
  const t1 = texto(paquete());
  const v1 = await e.importar(t1);
  const otra = await e.importar(t1);
  check("mismo archivo dos veces → duplicado, sin escribir nada", otra.estado === "duplicado" && otra.codigo === "paquete_ya_importado" && otra.paqueteId === v1.paqueteId
    && e.almacen.instantanea().paquetes.length === 1 && e.validar.llamadas.length === 1, ver(otra));

  const s1 = e.almacen.instantanea();
  const corregido = paquete({ tema: "Tema sintético corregido" });
  corregido.ejercicios[0].enunciado_katex = "x + 6 = 13";
  const v2 = await e.importar(texto(corregido));
  const s2 = e.almacen.instantanea();
  const pv1 = s2.paquetes.find((p) => p.id === v1.paqueteId);
  const pv2 = s2.paquetes.find((p) => p.id === v2.paqueteId);
  check("mismo capítulo y competencia, otros bytes → versión 2", v2.estado === "importado" && v2.version === 2 && v2.versionAnteriorId === v1.paqueteId, ver(v2));
  check("  …v1 conservada, ya no vigente, con fecha de reemplazo", pv1 && pv1.estado === "IMPORTADO" && pv1.vigente === false && pv1.reemplazadoEn instanceof Date);
  check("  …v2 vigente; exactamente una vigente por unidad", pv2.vigente && s2.paquetes.filter((p) => p.vigente).length === 1);
  check("  …los procedimientos de v1 NO se borran: se archivan con su estado previo",
    s2.procedimientos.length === 4 && s2.procedimientos.filter((x) => x.paqueteId === v1.paqueteId).every((x) => x.estado === "ARCHIVADO" && x.estadoAntesDeArchivar === "BORRADOR"));
  const plantillaV1 = s1.ejercicios.find((x) => x.plantilla);
  const fijoV1 = s1.ejercicios.find((x) => !x.plantilla);
  check("  …B6: el ejercicio sin cambios es la MISMA fila; el que v2 ya no trae se archiva",
    s2.ejercicios.length === 3 && s2.ejercicios.find((x) => x.id === plantillaV1.id).estado === "BORRADOR"
    && s2.ejercicios.find((x) => x.id === fijoV1.id).estado === "ARCHIVADO" && s2.ejercicios.find((x) => x.id === fijoV1.id).metadatos.ingestaArchivo.estadoAntesDeArchivar === "BORRADOR"
    && igual(v2.cambiosEjercicios, { creados: 1, reutilizados: 1, actualizados: 0, reactivados: 0, archivados: 1 }), ver(v2));
  const miembrosV1 = s2.miembros.filter((m) => m.paqueteId === v1.paqueteId);
  const miembrosV2 = s2.miembros.filter((m) => m.paqueteId === v2.paqueteId);
  check("  …pertenencia: cada versión lista SUS ejercicios con la copia exacta de lo importado",
    miembrosV1.length === 2 && miembrosV2.length === 2 && miembrosV1.every((m) => m.accion === "CREADO")
    && miembrosV2.some((m) => m.ejercicioId === plantillaV1.id && m.accion === "REUTILIZADO")
    && miembrosV1.find((m) => m.ejercicioId === fijoV1.id).contenido.enunciado === "x + 5 = 12"
    && miembrosV2.every((m) => !("ruta" in m.contenido) && m.contenido.enunciado));
  check("  …los datos de v1 no se reescriben (salvo estado de archivo)",
    s1.ejercicios.every((a) => {
      const b = s2.ejercicios.find((x) => x.id === a.id);
      return b && b.enunciado === a.enunciado && b.respuestaCorrecta === a.respuestaCorrecta && b.paqueteId === a.paqueteId;
    }));
  check("  …el MISMO tema se reutiliza y toma el título nuevo", s2.nodos.length === 1 && s2.nodos[0].titulo === "Tema sintético corregido" && s2.nodos[0].id === s1.nodos[0].id);
  check("  …dos entradas de auditoría", s2.auditoria.length === 2 && s2.auditoria[1].datos.versionAnteriorId === v1.paqueteId);

  const v1otra = await e.importar(t1);
  check("re-importar los bytes de v1 → duplicado (no reactiva v1)", v1otra.estado === "duplicado" && e.almacen.instantanea().paquetes.find((p) => p.id === v1.paqueteId).vigente === false);

  // S2: la corrección de una unidad PUBLICADA entra en BORRADOR (sección S2, más abajo).

  const d = entorno();
  const a = await d.importar(texto(paquete({ competencia: 0 })));
  const b = await d.importar(texto(paquete({ competencia: 1 })));
  const sd = d.almacen.instantanea();
  check("mismo capítulo, OTRA competencia → otra unidad (D4: no se fusionan)", a.estado === "importado" && b.estado === "importado" && b.version === 1 && b.versionAnteriorId === null
    && sd.nodos.length === 2 && sd.paquetes.filter((p) => p.vigente).length === 2 && new Set(sd.nodos.map((n) => n.clave)).size === 2, ver(b));

  const f = entorno();
  const x = await f.importar(texto(paquete({ capitulo: "SINT-CAP-07" })));
  const y = await f.importar(texto(paquete({ capitulo: "SINT-CAP-08" })));
  check("mismo título, OTRO capítulo → otra unidad (el título no identifica)", x.estado === "importado" && y.estado === "importado" && y.version === 1
    && f.almacen.instantanea().nodos.length === 2 && f.almacen.instantanea().nodos.every((n) => n.titulo === "Tema sintético de ecuaciones"));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · D. Transacción: todo o nada");
{
  for (const [op, n] of [["crearPaquete", 1], ["crearNodo", 1], ["crearProcedimiento", 2], ["crearEjercicio", 2], ["marcarVigente", 1], ["auditar", 1]]) {
    const e = entorno({ almacen: crearAlmacenMemoria({ fallos: { [op]: n } }) });
    const r = await e.importar(texto(paquete()));
    const s = e.almacen.instantanea();
    check(`fallo en ${op} (${n}.ª) → fallido, sin filas parciales`, r.estado === "fallido" && r.codigo === "error_base_datos" && igual(contenido(s), { paquetes: 0, nodos: 0, procedimientos: 0, ejercicios: 0, auditoria: 0 }), ver(r));
    check(`  …intento FALLIDO registrado y sin mensaje interno`, s.paquetes.length === 1 && s.paquetes[0].estado === "FALLIDO" && !r.mensaje.includes("inyectado"));
  }
  // Fallo a mitad de una CORRECCIÓN: v1 sigue vigente e intacta.
  const fallar = { activo: false };
  const almacen = crearAlmacenMemoria({ fallos: { crearEjercicio: () => (fallar.activo ? new Error("fallo inyectado") : null), archivarEjercicios: () => null } });
  const e = entorno({ almacen });
  const v1 = await e.importar(texto(paquete()));
  const antes = e.almacen.instantanea();
  fallar.activo = true;
  const c = paquete();
  c.ejercicios[0].enunciado_katex = "x + 8 = 15";
  const r = await e.importar(texto(c));
  const despues = e.almacen.instantanea();
  check("fallo a mitad de la v2 → v1 sigue vigente y su contenido intacto", r.estado === "fallido" && despues.paquetes.find((p) => p.id === v1.paqueteId).vigente === true
    && igual(despues.ejercicios, antes.ejercicios) && igual(despues.procedimientos, antes.procedimientos) && igual(despues.nodos, antes.nodos), ver(r));
  const fallo2 = crearAlmacenMemoria({ fallos: { marcarVigente: 2 } });
  const e2 = entorno({ almacen: fallo2 });
  await e2.importar(texto(paquete()));
  const antes2 = e2.almacen.instantanea();
  const r2 = await e2.importar(texto(c));
  const despues2 = e2.almacen.instantanea();
  check("fallo DESPUÉS de archivar v1 (al marcar v2) → nada archivado, v1 vigente", r2.estado === "fallido" && igual(despues2.ejercicios, antes2.ejercicios)
    && despues2.paquetes.filter((p) => p.vigente).length === 1 && despues2.paquetes.filter((p) => p.estado === "IMPORTADO").length === 1);

  const rota = crearAlmacenMemoria({ fallos: { registrarIntento: 1, crearNodo: 1 } });
  const e3 = entorno({ almacen: rota });
  const r3 = await e3.importar(texto(paquete()));
  check("si además falla el registro del intento, se informa el motivo original", r3.estado === "fallido" && r3.codigo === "error_base_datos" && r3.paqueteId === null
    && e3.registros.some((x) => x.evento === "registro_intento_fallido"), ver(r3));

  // Política omitir_items (D6, configurable).
  const omit = entorno({ validar: validadorFalso(() => ({ ok: false, importable: true, itemsInvalidos: ["$.ejercicios[1]"], errores: [{ codigo: "respuesta_incorrecta", severidad: "error", categoria: "contenido", ruta: "$.ejercicios[1]", mensaje: "m", componente: "T1" }] })) });
  const ro = await omit.importar(texto(paquete()), { politicaLote: "omitir_items" });
  check("omitir_items: importa sin los ítems inválidos y los cuenta", ro.estado === "importado" && ro.conteos.ejercicios === 1 && ro.conteos.omitidos === 1
    && omit.almacen.instantanea().ejercicios.length === 1 && omit.validar.llamadas[0].ajustes.politicaLote === "omitir_items", ver(ro));
  const rd = await entorno({ validar: validadorFalso(() => ({ ok: false, importable: true, itemsInvalidos: ["$.ejercicios[1]"], errores: [{ codigo: "x", severidad: "error", categoria: "contenido", ruta: "$.ejercicios[1]", mensaje: "m", componente: "T1" }] })) }).importar(texto(paquete()));
  check("…y por defecto (revertir) el mismo informe rechaza el paquete entero", OPCIONES_POR_DEFECTO.politicaLote === "revertir" && rd.codigo === "validacion_con_errores");
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · E. Concurrencia (simulada)");
{
  const e = entorno();
  const a = paquete();
  const b = paquete();
  b.ejercicios[0].enunciado_katex = "x + 9 = 16";
  const [ra, rb] = await Promise.all([e.importar(texto(a)), e.importar(texto(b))]);
  const s = e.almacen.instantanea();
  const versiones = [ra.version, rb.version].sort();
  check("con bloqueo: dos importaciones de la misma unidad se serializan (v1 y v2)", ra.estado === "importado" && rb.estado === "importado" && igual(versiones, [1, 2])
    && s.paquetes.filter((p) => p.vigente).length === 1 && s.nodos.length === 1, `${ver(ra)} ${ver(rb)}`);

  const mismo = entorno();
  const t = texto(paquete());
  const [m1, m2] = await Promise.all([mismo.importar(t), mismo.importar(t)]);
  check("con bloqueo: el MISMO archivo dos veces a la vez → uno importado, otro duplicado", igual([m1.estado, m2.estado].sort(), ["duplicado", "importado"])
    && mismo.almacen.instantanea().paquetes.length === 1, `${ver(m1)} ${ver(m2)}`);

  // Sin bloqueo: las restricciones únicas siguen impidiendo dos vigentes.
  const sin = entorno({ almacen: crearAlmacenMemoria({ bloqueo: false }) });
  await sin.importar(texto(paquete()));
  const c1 = paquete();
  c1.ejercicios[0].enunciado_katex = "x + 1 = 2";
  const c2 = paquete();
  c2.ejercicios[0].enunciado_katex = "x + 2 = 3";
  const [r1, r2] = await Promise.all([sin.importar(texto(c1)), sin.importar(texto(c2))]);
  const ss = sin.almacen.instantanea();
  const perdedor = [r1, r2].find((r) => r.estado !== "importado");
  check("SIN bloqueo: dos correcciones a la vez → una gana; la otra conflicto_concurrente reintentable", perdedor && perdedor.codigo === "conflicto_concurrente" && perdedor.reintentable
    && [r1, r2].filter((r) => r.estado === "importado").length === 1, `${ver(r1)} ${ver(r2)}`);
  check("  …nunca dos vigentes ni dos v2", ss.paquetes.filter((p) => p.vigente).length === 1 && ss.paquetes.filter((p) => p.estado === "IMPORTADO" && p.version === 2).length === 1);

  const sin2 = entorno({ almacen: crearAlmacenMemoria({ bloqueo: false }) });
  const [p1, p2] = await Promise.all([sin2.importar(texto(c1)), sin2.importar(texto(c2))]);
  check("SIN bloqueo, primera importación a la vez → una gana, la otra falla sin filas parciales", [p1, p2].filter((r) => r.estado === "importado").length === 1
    && contenido(sin2.almacen.instantanea()).nodos === 1 && sin2.almacen.instantanea().paquetes.filter((p) => p.vigente).length === 1, `${ver(p1)} ${ver(p2)}`);
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · F. Seguridad: contexto, límites y propiedad");
{
  const t = texto(paquete());
  for (const [nombre, contexto, codigo] of [
    ["rol DOCENTE → no_autorizado", { usuarioId: "u1", rol: "DOCENTE", institucionId: null }, "no_autorizado"],
    ["rol ADMIN de colegio → no_autorizado", { usuarioId: "u1", rol: "ADMIN", institucionId: "colegio-1" }, "no_autorizado"],
    ["SUPERADMIN con colegio en el contexto → no_autorizado", { usuarioId: "u1", rol: "SUPERADMIN", institucionId: "colegio-1" }, "no_autorizado"],
    ["usuario con caracteres raros → contexto_invalido", { usuarioId: "u1'; DROP TABLE x;--", rol: "SUPERADMIN", institucionId: null }, "contexto_invalido"],
    ["sin usuario → contexto_invalido", { rol: "SUPERADMIN", institucionId: null }, "contexto_invalido"],
  ]) {
    const e = entorno();
    const r = await e.importar(t, {}, contexto);
    check(nombre, r.estado === "rechazado" && r.codigo === codigo && e.validar.llamadas.length === 0 && e.almacen.instantanea().paquetes.length === 0, ver(r));
  }
  for (const [nombre, opciones] of [
    ["politicaLote desconocida", { politicaLote: "fusionar" }], ["maxBytes por encima de 2 MiB", { maxBytes: 3 * 1024 * 1024 }],
    ["estadoInicial ARCHIVADO", { estadoInicial: "ARCHIVADO" }], ["codigoMateria con espacios", { codigoMateria: "MAT X" }],
  ]) {
    const r = await entorno().importar(t, opciones);
    check(`opción inválida (${nombre}) → configuracion_invalida`, r.codigo === "configuracion_invalida", ver(r));
  }
  const e = entorno();
  const r = await e.importar(t, { maxBytes: 1024 });
  check("paquete mayor que maxBytes → entrada_demasiado_grande, sin validar", r.codigo === "entrada_demasiado_grande" && e.validar.llamadas.length === 0);

  // Un tema de un colegio con la misma clave: no se adopta ni se toca.
  const col = entorno();
  const clave = claveDeUnidad("SINT-CAP-07", "COMP_SINT_ALG");
  col.almacen.sembrar("nodos", { id: "nodo-colegio", clave, titulo: "Tema del colegio", institucionId: "colegio-1", paqueteId: null, estado: "PUBLICADO" });
  const antes = col.almacen.instantanea();
  const rc = await col.importar(t);
  check("tema de un COLEGIO con la misma clave → colision_clave_tema, sin tocarlo", rc.estado === "fallido" && rc.codigo === "colision_clave_tema"
    && igual(col.almacen.instantanea().nodos, antes.nodos) && contenido(col.almacen.instantanea()).paquetes === 0, ver(rc));

  // Tema maestro de la SEMILLA (paqueteId null): tampoco se adopta (cf. prisma/seed.ts:338).
  const sem = entorno();
  sem.almacen.sembrar("nodos", { id: "nodo-semilla", clave, titulo: "Tema de la semilla", institucionId: null, paqueteId: null, estado: "PUBLICADO" });
  const rs = await sem.importar(t);
  check("tema de la SEMILLA con la misma clave → colision_clave_tema (no se adopta)", rs.codigo === "colision_clave_tema" && sem.almacen.instantanea().nodos[0].titulo === "Tema de la semilla", ver(rs));

  // Ejercicio de un colegio con el mismo enunciado: ámbitos distintos, ninguno se toca.
  const ej = entorno();
  ej.almacen.sembrar("ejercicios", { id: "ej-colegio", ambito: "INSTITUCION", institucionId: "colegio-1", motor: null, nivel: "BASICO", enunciado: "x + 5 = 12", respuestaCorrecta: "7", estado: "PUBLICADO", paqueteId: null });
  const re = await ej.importar(t);
  const ejColegio = ej.almacen.instantanea().ejercicios.find((x) => x.id === "ej-colegio");
  check("ejercicio de un colegio con el mismo enunciado → importa sin tocarlo", re.estado === "importado" && ejColegio.estado === "PUBLICADO" && ejColegio.institucionId === "colegio-1", ver(re));

  // El almacén ignora cualquier intento de cambiar la propiedad desde los datos.
  const prop = entorno();
  await prop.importar(t);
  const sp = prop.almacen.instantanea();
  check("todo lo importado es del catálogo maestro (institucionId null, ámbito MAESTRO)", sp.nodos.every((n) => n.institucionId === null)
    && [...sp.procedimientos, ...sp.ejercicios].every((x) => x.institucionId === null && x.ambito === "MAESTRO"));

  // El archivo de una versión sólo toca filas de ESE paquete y del catálogo maestro.
  const arch = entorno();
  const v1 = await arch.importar(t);
  arch.almacen.sembrar("ejercicios", { id: "ej-ajeno", ambito: "INSTITUCION", institucionId: "colegio-1", paqueteId: v1.paqueteId, motor: null, nivel: "AVANZADO", enunciado: "ajeno", estado: "PUBLICADO", metadatos: {} });
  const c = paquete();
  c.ejercicios[0].enunciado_katex = "x + 3 = 10";
  await arch.importar(texto(c));
  check("archivar v1 no toca filas de un colegio aunque apunten al paquete", arch.almacen.instantanea().ejercicios.find((x) => x.id === "ej-ajeno").estado === "PUBLICADO");

  // Los mensajes y registros nunca llevan contenido del paquete.
  const sec = paquete();
  sec.metodos[0].titulo = "SECRETO-".repeat(60);
  const rsec = await entorno().importar(texto(sec));
  check("los mensajes de error no copian contenido del paquete", !JSON.stringify(rsec).includes("SECRETO-"), ver(rsec));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · G. Motor de la app (N1) y colisión con ejercicios_maestro_unico");
{
  const e = entorno();
  const r = await e.importar(texto(paquete({ motorId: "lineales" })));
  const s = e.almacen.instantanea();
  check("motor_id «lineales» (id propio de la app) → motor ECUACIONES_LINEALES y verificado", r.estado === "importado" && r.motor === "ECUACIONES_LINEALES"
    && s.ejercicios.every((x) => x.motor === "ECUACIONES_LINEALES" && x.informeValidacion.verificado === true) && s.nodos[0].motor === "ECUACIONES_LINEALES", ver(r));

  const noRep = paquete({ motorId: "derivadas" });
  const rn = await entorno().importar(texto(noRep));
  check("motor que no reproduce las respuestas → motor_no_reproduce", rn.estado === "rechazado" && rn.codigo === "motor_no_reproduce", ver(rn));

  // Ejercicio maestro de la SEMILLA con el mismo (motor, nivel, enunciado).
  const sem = entorno();
  sem.almacen.sembrar("ejercicios", { id: "ej-semilla", ambito: "MAESTRO", institucionId: null, paqueteId: null, motor: "ECUACIONES_LINEALES", nivel: "BASICO", enunciado: "x + 5 = 12", respuestaCorrecta: "7", estado: "PUBLICADO", metadatos: {} });
  const rs = await sem.importar(texto(paquete({ motorId: "lineales" })));
  check("choca con un ejercicio maestro de la semilla → colision_ejercicio_maestro, sin tocarlo y sin filas", rs.estado === "fallido" && rs.codigo === "colision_ejercicio_maestro"
    && rs.errores[0].ruta === "$.ejercicios[0]" && contenido(sem.almacen.instantanea()).paquetes === 0 && sem.almacen.instantanea().ejercicios[0].estado === "PUBLICADO", ver(rs));

  check("  …con motor lineal, los pasos del motor se guardan como en el editor", s.ejercicios.find((x) => !x.plantilla).pasos.length > 0
    && s.ejercicios.every((x) => Array.isArray(x.pasos)));

  // B6 RESUELTO (T6.1): una corrección CON motor que conserva ejercicios ya no
  // choca con su copia archivada: es la MISMA fila, reutilizada.
  const bloq = entorno();
  const b1 = await bloq.importar(texto(paquete({ motorId: "lineales" })));
  const antesB = bloq.almacen.instantanea();
  const c = paquete({ motorId: "lineales" });
  c.metodos[0].titulo = "Método sintético corregido";
  const rb = await bloq.importar(texto(c));
  const despuesB = bloq.almacen.instantanea();
  check("B6: corrección con motor que repite TODOS los ejercicios → importada, mismas filas, nada archivado",
    rb.estado === "importado" && rb.version === 2 && igual(rb.cambiosEjercicios, { creados: 0, reutilizados: 2, actualizados: 0, reactivados: 0, archivados: 0 })
    && igual(despuesB.ejercicios, antesB.ejercicios) && b1.estado === "importado", ver(rb));
  const sinMotor = entorno();
  await sinMotor.importar(texto(paquete()));
  const c2 = paquete();
  c2.metodos[0].titulo = "Método sintético corregido";
  const rsm = await sinMotor.importar(texto(c2));
  check("  …sin motor (motor NULL) la misma corrección sí se importa (NULL no colisiona)", rsm.estado === "importado" && rsm.version === 2, ver(rsm));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · H. Adaptador Prisma con transacción FALSA (no es PostgreSQL)");
{
  const llamadas = [];
  const registrarModelo = (nombre) =>
    new Proxy({}, {
      get: (_o, metodo) => async (args) => {
        llamadas.push({ modelo: nombre, metodo, args });
        if (metodo === "create") return { id: `${nombre}-1` };
        if (metodo === "findFirst" || metodo === "findUnique") return null;
        if (metodo === "aggregate") return { _max: { version: 3 } };
        if (metodo === "updateMany") return { count: nombre === "ejercicio" ? 1 : 2 };
        if (metodo === "findMany") return [];
        return {};
      },
    });
  const tx = {
    paqueteCurricular: registrarModelo("paqueteCurricular"),
    nodoConocimiento: registrarModelo("nodoConocimiento"),
    procedimiento: registrarModelo("procedimiento"),
    ejercicio: registrarModelo("ejercicio"),
    ejercicioVersion: registrarModelo("ejercicioVersion"),
    paqueteEjercicio: registrarModelo("paqueteEjercicio"),
    materia: registrarModelo("materia"),
    registroAuditoria: registrarModelo("registroAuditoria"),
    $executeRaw: async (plantilla, ...valores) => {
      llamadas.push({ modelo: "$executeRaw", sql: plantilla.join("?"), valores });
      return 1;
    },
  };
  let opcionesTx = null;
  const cliente = { ...tx, $transaction: async (fn, opciones) => ((opcionesTx = opciones), fn(tx)) };
  const almacen = crearAlmacenPrisma(cliente);
  await almacen.transaccion(async (t) => {
    await t.bloquearUnidad("cneb:SINT-CAP-07:COMP_SINT_ALG");
    check("ultimaVersion lee el máximo de las IMPORTADAS", (await t.ultimaVersion("SINT-CAP-07", "COMP_SINT_ALG")) === 3);
    await t.crearProcedimiento({ ruta: "$.metodos[0]", nodoId: "n", paqueteId: "p", tipo: "METODO", titulo: "t", descripcion: null, motor: null, ejemplo: "e", pasos: [], preguntas: [], capacidadCneb: null, estado: "BORRADOR", informeVerificacion: {}, metadatos: {}, autorId: "u" });
    const ej = { ruta: "$.ejercicios[0]", motor: null, nivel: "BASICO", enunciado: "e", respuestaCorrecta: "1", plantilla: false, parametros: [], respuestaFormula: null, pasos: [], pistas: [], capacidadCneb: "c", estado: "BORRADOR", informeValidacion: {}, metadatos: {} };
    await t.crearEjercicio({ ...ej, nodoId: "n", paqueteId: "p", autorId: "u" });
    await t.ejerciciosDeUnidad("n", "SINT-CAP-07", "COMP_SINT_ALG");
    check("actualizar con cambio de contenido devuelve la versión siguiente",
      (await t.actualizarEjercicio("ej-1", { datos: ej, anterior: { version: 4, enunciado: "e", respuestaCorrecta: "0", pasos: [], pistas: [], imagenUrl: "/api/imagenes/x" }, versionActual: 4, autorId: "u" })) === 5);
    check("actualizar sin cambio de contenido conserva la versión", (await t.actualizarEjercicio("ej-1", { datos: ej, anterior: null, versionActual: 4, autorId: "u" })) === 4);
    await t.archivarEjercicios([{ id: "ej-2", estado: "PUBLICADO", metadatos: { otro: 1 } }], AHORA);
    await t.registrarMiembro({ paqueteId: "p", ejercicioId: "ej-1", ruta: "$.ejercicios[0]", accion: "ACTUALIZADO", versionEjercicio: 5, contenido: { enunciado: "e" } });
    await t.archivarProcedimientosDePaquete("p", AHORA);
  });
  const lock = llamadas.find((l) => l.modelo === "$executeRaw");
  check("bloqueo consultivo de transacción con la clave como PARÁMETRO", lock && /pg_advisory_xact_lock\(hashtextextended\(\s*\?\s*,\s*0\s*\)\)/.test(lock.sql) && lock.valores[0] === "cneb:SINT-CAP-07:COMP_SINT_ALG", lock?.sql);
  check("opciones de transacción explícitas (maxWait/timeout)", opcionesTx && opcionesTx.timeout > 0 && opcionesTx.maxWait > 0);
  const crearP = llamadas.find((l) => l.modelo === "procedimiento" && l.metodo === "create");
  const crearE = llamadas.find((l) => l.modelo === "ejercicio" && l.metodo === "create");
  check("create fija institucionId null y ámbito MAESTRO, y no envía `ruta`", crearP.args.data.institucionId === null && crearP.args.data.ambito === "MAESTRO" && !("ruta" in crearP.args.data)
    && crearE.args.data.institucionId === null && crearE.args.data.ambito === "MAESTRO" && !("ruta" in crearE.args.data));
  const archivos = llamadas.filter((l) => l.modelo === "procedimiento" && l.metodo === "updateMany");
  check("archivar procedimientos filtra por paqueteId Y catálogo maestro", archivos.length === 2 && archivos.every((l) => l.args.where.paqueteId === "p" && l.args.where.institucionId === null && l.args.where.ambito === "MAESTRO"),
    JSON.stringify(archivos.map((l) => l.args.where)));
  const unidad = llamadas.find((l) => l.modelo === "ejercicio" && l.metodo === "findMany");
  check("ejerciciosDeUnidad: sólo importados de ESA unidad, en su tema y del catálogo maestro",
    unidad && unidad.args.where.nodoId === "n" && unidad.args.where.institucionId === null && unidad.args.where.ambito === "MAESTRO"
    && igual(unidad.args.where.paqueteId, { not: null }) && igual(unidad.args.where.paquete, { is: { capituloId: "SINT-CAP-07", competenciaId: "COMP_SINT_ALG" } }), JSON.stringify(unidad?.args.where));
  const ediciones = llamadas.filter((l) => l.modelo === "ejercicio" && l.metodo === "updateMany");
  check("actualizar: updateMany protegido (id + catálogo maestro + importado), sin tocar imagen, tema ni paquete",
    ediciones.length === 2 && ediciones.every((l) => l.args.where.id === "ej-1" && l.args.where.institucionId === null && l.args.where.ambito === "MAESTRO" && igual(l.args.where.paqueteId, { not: null })
      && !("imagenUrl" in l.args.data) && !("nodoId" in l.args.data) && !("paqueteId" in l.args.data) && !("ruta" in l.args.data))
    && igual(ediciones[0].args.data.version, { increment: 1 }) && !("version" in ediciones[1].args.data));
  const historial = llamadas.filter((l) => l.modelo === "ejercicioVersion");
  check("…y con cambio de contenido guarda ANTES la versión reemplazada (como el editor)",
    historial.length === 1 && historial[0].args.data.version === 4 && historial[0].args.data.respuestaCorrecta === "0" && historial[0].args.data.imagenUrl === "/api/imagenes/x"
    && llamadas.indexOf(historial[0]) < llamadas.indexOf(ediciones[0]));
  const archivoE = llamadas.find((l) => l.modelo === "ejercicio" && l.metodo === "update");
  check("archivar ejercicio: guarda el estado previo y conserva los metadatos", archivoE && archivoE.args.where.id === "ej-2" && archivoE.args.data.estado === "ARCHIVADO"
    && archivoE.args.data.metadatos.otro === 1 && archivoE.args.data.metadatos.ingestaArchivo.estadoAntesDeArchivar === "PUBLICADO");
  const miembro = llamadas.find((l) => l.modelo === "paqueteEjercicio");
  check("pertenencia registrada con su copia de contenido", miembro && miembro.args.data.accion === "ACTUALIZADO" && miembro.args.data.contenido.enunciado === "e");
  check("P2002 de ejercicio_versiones o de la pertenencia → «otra» (no reintentable)", restriccionDeP2002(["ejercicioId", "version"]) === "otra" && restriccionDeP2002(["paqueteId", "ruta"]) === "otra");

  const P = (target) => Object.assign(new Error("Unique constraint failed"), { code: "P2002", meta: { target } });
  check("P2002 sha256 → sha256_importado", restriccionDeP2002(["sha256"]) === "sha256_importado");
  check("P2002 índice vigente → vigente_unico", restriccionDeP2002("paquetes_curriculares_vigente_unico") === "vigente_unico");
  check("P2002 (motor, nivel, enunciado) → ejercicio_maestro", restriccionDeP2002(["motor", "nivel", "enunciado"]) === "ejercicio_maestro");
  check("P2002 clave → clave_tema", restriccionDeP2002(["clave"]) === "clave_tema");
  const t1 = traducirErrorPrisma(P(["sha256"]));
  const t2 = traducirErrorPrisma(Object.assign(new Error("connection to postgresql://u:secreto@h/db failed"), { code: "P1001" }));
  check("traducir: unicidad tipada; otros errores sin el mensaje original", t1 instanceof ErrorAlmacen && t1.tipo === "unicidad" && t2 instanceof ErrorAlmacen && t2.tipo === "otro" && !t2.message.includes("secreto"));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · J. B6: un ejercicio es la MISMA fila en todas las versiones de su unidad (simulado)");
{
  const correccion = (cambiar, opciones = {}) => {
    const p = paquete({ motorId: "lineales", ...opciones });
    cambiar(p);
    return texto(p);
  };

  // Cambia la respuesta/pistas de un ejercicio con la misma clave → ACTUALIZADO como en el editor.
  const e = entorno();
  const v1 = await e.importar(texto(paquete({ motorId: "lineales" })));
  const s1 = e.almacen.instantanea();
  const fijo = s1.ejercicios.find((x) => !x.plantilla);
  const v2 = await e.importar(correccion((p) => { p.ejercicios[0].pistas = [...PISTAS.slice(0, 2), "Pista corregida: resta cinco en ambos lados."]; }));
  const s2 = e.almacen.instantanea();
  const fijo2 = s2.ejercicios.find((x) => x.id === fijo.id);
  check("corrección de pistas → ACTUALIZADO: misma fila, versión 2, pistas nuevas", v2.estado === "importado"
    && igual(v2.cambiosEjercicios, { creados: 0, reutilizados: 1, actualizados: 1, reactivados: 0, archivados: 0 })
    && fijo2.version === 2 && fijo2.pistas[2].startsWith("Pista corregida") && s2.ejercicios.length === 2, ver(v2));
  check("  …la versión reemplazada queda en ejercicio_versiones (como PATCH del editor)", s2.versiones.length === 1
    && s2.versiones[0].ejercicioId === fijo.id && s2.versiones[0].version === 1 && igual(s2.versiones[0].pistas, PISTAS) && s2.versiones[0].creadoPorId === SUPERADMIN.usuarioId);
  check("  …y la pertenencia de v1 conserva la copia EXACTA de v1 (historia inmutable)",
    igual(s2.miembros.find((m) => m.paqueteId === v1.paqueteId && m.ejercicioId === fijo.id).contenido.pistas, PISTAS)
    && s2.miembros.find((m) => m.paqueteId === v2.paqueteId && m.ejercicioId === fijo.id).accion === "ACTUALIZADO"
    && s2.miembros.find((m) => m.paqueteId === v2.paqueteId && m.ejercicioId === fijo.id).versionEjercicio === 2);
  check("  …la fila conserva su tema, su paquete de origen y su estado", fijo2.nodoId === fijo.nodoId && fijo2.paqueteId === v1.paqueteId && fijo2.estado === fijo.estado);

  // Cambio que no toca respuesta ni pistas (fórmula KaTeX en metadatos) → ACTUALIZADO sin subir versión.
  const v3 = await e.importar(correccion((p) => {
    p.ejercicios[0].pistas = [...PISTAS.slice(0, 2), "Pista corregida: resta cinco en ambos lados."];
    p.ejercicios[0].formula_katex = "x = 12 - 5";
  }));
  const s3 = e.almacen.instantanea();
  check("cambio que no es de contenido versionado → ACTUALIZADO sin subir versión ni historial", v3.cambiosEjercicios?.actualizados === 1
    && s3.ejercicios.find((x) => x.id === fijo.id).version === 2 && s3.versiones.length === 1 && s3.ejercicios.find((x) => x.id === fijo.id).metadatos.formulaKatex === "x = 12 - 5", ver(v3));

  // Quitar y volver a traer un ejercicio → archivado y luego REACTIVADO (misma fila).
  const q = entorno();
  await q.importar(texto(paquete({ motorId: "lineales" })));
  const filaFija = q.almacen.instantanea().ejercicios.find((x) => !x.plantilla);
  const sin = await q.importar(correccion((p) => { p.ejercicios[0].enunciado_katex = "x + 6 = 13"; p.ejercicios[0].respuesta_correcta = "7"; }));
  check("un ejercicio que la versión nueva no trae se ARCHIVA (no se borra)", sin.cambiosEjercicios?.archivados === 1
    && q.almacen.instantanea().ejercicios.find((x) => x.id === filaFija.id).estado === "ARCHIVADO", ver(sin));
  const vuelve = await q.importar(correccion((p) => { p.metodos[0].titulo = "Método sintético, otra vez"; }));
  const sq = q.almacen.instantanea();
  check("…y si otra versión lo vuelve a traer, se REACTIVA la misma fila (no choca con el índice)", vuelve.estado === "importado"
    && vuelve.cambiosEjercicios?.reactivados === 1 && vuelve.cambiosEjercicios?.archivados === 1
    && sq.ejercicios.find((x) => x.id === filaFija.id).estado === "BORRADOR" && sq.ejercicios.filter((x) => x.estado !== "ARCHIVADO").length === 2, ver(vuelve));

  // Archivado A MANO desde el editor (sin marca de la ingesta) → no se deshace en silencio.
  const m = entorno();
  await m.importar(texto(paquete({ motorId: "lineales" })));
  const sm = m.almacen.instantanea();
  const aMano = sm.ejercicios.find((x) => !x.plantilla);
  m.almacen.sembrar("ejercicios", { ...aMano, estado: "ARCHIVADO" });
  const antesM = m.almacen.instantanea();
  const rm = await m.importar(correccion((p) => { p.metodos[0].titulo = "Método sintético corregido"; }));
  check("ejercicio archivado desde el editor → ejercicio_archivado_fuera_de_ingesta, nada cambia", rm.estado === "fallido"
    && rm.codigo === "ejercicio_archivado_fuera_de_ingesta" && rm.errores[0].ruta === "$.ejercicios[0]"
    && igual(m.almacen.instantanea().ejercicios, antesM.ejercicios) && m.almacen.instantanea().paquetes.filter((p) => p.estado === "IMPORTADO").length === 1, ver(rm));

  // Imagen añadida desde el editor a un ejercicio importado: la importación no la toca.
  const img = entorno();
  await img.importar(texto(paquete({ motorId: "lineales" })));
  const conImg = img.almacen.instantanea().ejercicios.find((x) => !x.plantilla);
  img.almacen.sembrar("ejercicios", { ...conImg, imagenUrl: "/api/imagenes/abc" });
  await img.importar(correccion((p) => { p.ejercicios[0].pistas = [...PISTAS.slice(0, 2), "Otra pista concreta para el último paso."]; }));
  const trasImg = img.almacen.instantanea();
  check("una imagen añadida desde el editor se conserva (fila y historial)", trasImg.ejercicios.find((x) => x.id === conImg.id).imagenUrl === "/api/imagenes/abc"
    && trasImg.versiones[0].imagenUrl === "/api/imagenes/abc");

  // Un ejercicio de OTRA unidad con la misma clave del índice no se reutiliza ni se toca.
  const otra = entorno();
  await otra.importar(texto(paquete({ motorId: "lineales", capitulo: "SINT-CAP-08" })));
  const antesO = otra.almacen.instantanea();
  const ro = await otra.importar(texto(paquete({ motorId: "lineales", capitulo: "SINT-CAP-07" })));
  check("misma clave (motor, nivel, enunciado) en OTRA unidad → colision_ejercicio_maestro; no se adopta", ro.estado === "fallido"
    && ro.codigo === "colision_ejercicio_maestro" && igual(otra.almacen.instantanea().ejercicios, antesO.ejercicios), ver(ro));

  // Ejercicio maestro de la semilla movido al tema importado (paqueteId null): no es de la unidad.
  const sem = entorno();
  await sem.importar(texto(paquete()));
  const nodo = sem.almacen.instantanea().nodos[0];
  sem.almacen.sembrar("ejercicios", { id: "ej-manual", ambito: "MAESTRO", institucionId: null, paqueteId: null, nodoId: nodo.id, motor: null, nivel: "AVANZADO", enunciado: "manual", respuestaCorrecta: "1", estado: "PUBLICADO", metadatos: {}, version: 1, pistas: [] });
  const rsem = await sem.importar(correccion((p) => { p.metodos[0].titulo = "Corregido"; }, { motorId: null }));
  check("un ejercicio puesto a mano en el tema importado no se archiva ni se reutiliza", rsem.estado === "importado"
    && sem.almacen.instantanea().ejercicios.find((x) => x.id === "ej-manual").estado === "PUBLICADO" && rsem.cambiosEjercicios?.archivados === 0, ver(rsem));

  // El motor de la unidad cambia (sin motor → lineales): misma fila, motor nuevo.
  const mot = entorno();
  await mot.importar(texto(paquete()));
  const idsAntes = mot.almacen.instantanea().ejercicios.map((x) => x.id).sort();
  const rmot = await mot.importar(texto(paquete({ motorId: "lineales" })));
  const sMot = mot.almacen.instantanea();
  check("cambio de motor de la unidad → mismas filas, ahora con motor", rmot.estado === "importado" && rmot.cambiosEjercicios?.actualizados === 2
    && igual(sMot.ejercicios.map((x) => x.id).sort(), idsAntes) && sMot.ejercicios.every((x) => x.motor === "ECUACIONES_LINEALES"), ver(rmot));

  // Fallo a mitad de una actualización → nada: ni historial ni pertenencia ni versión.
  const falla = crearAlmacenMemoria({ fallos: { registrarMiembro: (_d, n) => (n === 4 ? new Error("fallo inyectado") : null) } });
  const ef = entorno({ almacen: falla });
  await ef.importar(texto(paquete({ motorId: "lineales" })));
  const antesF = ef.almacen.instantanea();
  const rf = await ef.importar(correccion((p) => { p.ejercicios[0].pistas = [...PISTAS.slice(0, 2), "Pista que nunca llegará a guardarse."]; }));
  const despuesF = ef.almacen.instantanea();
  check("fallo tras actualizar un ejercicio → se revierte la edición, el historial y la pertenencia", rf.estado === "fallido"
    && igual(despuesF.ejercicios, antesF.ejercicios) && despuesF.versiones.length === 0 && igual(despuesF.miembros, antesF.miembros), ver(rf));

  // Concurrencia: dos correcciones de la misma unidad, con bloqueo → v2 y v3 coherentes.
  const cc = entorno();
  await cc.importar(texto(paquete({ motorId: "lineales" })));
  const [ra, rb] = await Promise.all([
    cc.importar(correccion((p) => { p.ejercicios[0].pistas = [...PISTAS.slice(0, 2), "Pista A: comprueba sustituyendo."]; })),
    cc.importar(correccion((p) => { p.ejercicios[0].pistas = [...PISTAS.slice(0, 2), "Pista B: comprueba sustituyendo."]; })),
  ]);
  const scc = cc.almacen.instantanea();
  const filaC = scc.ejercicios.find((x) => !x.plantilla);
  check("dos correcciones a la vez (con bloqueo) → v2 y v3; la fila acaba en versión 3 con 2 versiones en el historial",
    ra.estado === "importado" && rb.estado === "importado" && igual([ra.version, rb.version].sort(), [2, 3]) && filaC.version === 3
    && scc.versiones.filter((v) => v.ejercicioId === filaC.id).length === 2 && scc.ejercicios.length === 2, `${ver(ra)} ${ver(rb)}`);

  // omitir_items en una CORRECCIÓN: no se archiva en silencio la versión válida anterior.
  const om = entorno({ validar: validadorFalso((_p, base) => (om.paso++ === 0 ? {} : { ok: false, importable: true, itemsInvalidos: ["$.ejercicios[0]"], errores: [{ codigo: "respuesta_incorrecta", severidad: "error", categoria: "contenido", ruta: "$.ejercicios[0]", mensaje: "m", componente: "T1" }] })) });
  om.paso = 0;
  await om.importar(texto(paquete()), { politicaLote: "omitir_items" });
  const antesOm = om.almacen.instantanea();
  const rom = await om.importar(correccion((p) => { p.metodos[0].titulo = "Corregido"; }, { motorId: null }), { politicaLote: "omitir_items" });
  check("omitir_items en una corrección → omision_en_correccion; nada se archiva", rom.estado === "fallido" && rom.codigo === "omision_en_correccion"
    && igual(om.almacen.instantanea().ejercicios, antesOm.ejercicios), ver(rom));

  // Reconciliación pura: dos filas importadas con la misma clave → no se elige a ciegas.
  const dup = [{ id: "a", nivel: "BASICO", enunciado: "e", estado: "BORRADOR" }, { id: "b", nivel: "BASICO", enunciado: "e", estado: "ARCHIVADO" }];
  const rr = reconciliarEjercicios([], dup);
  check("reconciliación: dos filas de la unidad con la misma clave → estado_inconsistente", !rr.ok && rr.codigo === "estado_inconsistente");
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · K. grafico_svg: comprobación estricta (lista blanca, < 5 KB, sin nada ejecutable)");
{
  const NS = 'xmlns="http://www.w3.org/2000/svg"';
  const bueno = `<svg ${NS} viewBox="0 0 100 100" width="100" height="100"><title>Recta</title><defs><linearGradient id="g"><stop offset="0" stop-color="#000"/></linearGradient></defs><g transform="translate(10,10)"><line x1="0" y1="0" x2="80" y2="80" stroke="black" stroke-width="2"/><circle cx="40" cy="40" r="3" fill="url(#g)"/><text x="5" y="95" font-size="8">x &amp; y = 3</text></g></svg>`;
  const r = comprobarSvg(bueno);
  check("SVG geométrico con texto, degradado y url(#id) → admitido, con sha256 de sus bytes", r.ok && r.sha256 === createHash("sha256").update(bueno, "utf8").digest("hex"), JSON.stringify(r));
  check("con declaración XML → admitido", comprobarSvg(`<?xml version="1.0" encoding="UTF-8"?>\n${bueno}`).ok);
  const malos = [
    ["<script>", `<svg ${NS}><script>alert(1)</script></svg>`],
    ["onload", `<svg ${NS} onload="alert(1)"></svg>`],
    ["onclick en un hijo", `<svg ${NS}><rect onclick="x()" width="1" height="1"/></svg>`],
    ["foreignObject", `<svg ${NS}><foreignObject><div/></foreignObject></svg>`],
    ["<use href> externo", `<svg ${NS}><use href="https://x.test/a.svg#b"/></svg>`],
    ["xlink:href", `<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink"><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>`],
    ["<image>", `<svg ${NS}><image href="data:image/png;base64,AAAA"/></svg>`],
    ["<style>", `<svg ${NS}><style>@import url(https://x.test/a.css)</style></svg>`],
    ["atributo style", `<svg ${NS}><rect style="fill:red" width="1" height="1"/></svg>`],
    ["url() externa", `<svg ${NS}><rect fill="url(https://x.test/a#b)" width="1" height="1"/></svg>`],
    ["javascript: disfrazado con entidades", `<svg ${NS}><rect fill="&#106;avascript:alert(1)" width="1" height="1"/></svg>`],
    ["DOCTYPE/ENTITY (XXE)", `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg ${NS}><text>&x;</text></svg>`],
    ["CDATA", `<svg ${NS}><text><![CDATA[<script>]]></text></svg>`],
    ["comentario", `<svg ${NS}><!-- x --></svg>`],
    ["instrucción de proceso", `<?xml-stylesheet href="a.css"?><svg ${NS}></svg>`],
    ["entidad con nombre", `<svg ${NS}><text>&nbsp;</text></svg>`],
    ["<animate>/<set>", `<svg ${NS}><set attributeName="href" to="javascript:alert(1)"/></svg>`],
    ["sin xmlns", "<svg></svg>"],
    ["xmlns ajeno", '<svg xmlns="http://www.w3.org/1999/xhtml"></svg>'],
    ["raíz que no es svg", `<g ${NS}></g>`],
    ["svg anidado", `<svg ${NS}><svg ${NS}></svg></svg>`],
    ["mal anidado", `<svg ${NS}><g></svg></g>`],
    ["sin cerrar", `<svg ${NS}><g>`],
    ["texto fuera de un elemento de texto", `<svg ${NS}>hola</svg>`],
    ["contenido tras la raíz", `<svg ${NS}></svg><script>x</script>`],
    ["atributo sin comillas", `<svg ${NS} width=10></svg>`],
    ["atributo repetido", `<svg ${NS} width="1" width="2"></svg>`],
    ["5 KB o más", `<svg ${NS}>${'<rect width="1" height="1"/>'.repeat(200)}</svg>`],
    ["vacío", "   "],
  ];
  for (const [nombre, svg] of malos) {
    const x = comprobarSvg(svg);
    check(`rechaza: ${nombre}`, !x.ok, JSON.stringify(x));
  }
  check("el motivo nunca copia el contenido del SVG", malos.every(([, svg]) => {
    const x = comprobarSvg(svg);
    return !x.ok && !/alert|x\.test|passwd|hola/.test(x.motivo);
  }));
  check("límite del cliente: < 5 KB (5 × 1024 bytes UTF-8)", MAX_BYTES_SVG === 5120);

  const inseguro = paquete();
  inseguro.metodos[0].grafico_svg = `<svg ${NS} onload="alert(1)"></svg>`;
  const ri = await entorno().importar(texto(inseguro));
  check("en el importador: SVG peligroso → svg_inseguro con su ruta", ri.estado === "rechazado" && ri.codigo === "svg_inseguro" && ri.errores[0].ruta === "$.metodos[0].grafico_svg", ver(ri));
  const seguro = paquete();
  seguro.procedimientos[0].grafico_svg = bueno;
  const rs = await entorno().importar(texto(seguro));
  check("…SVG seguro → sigue rechazado con svg_no_soportado (no hay destino aprobado)", rs.estado === "rechazado" && rs.codigo === "svg_no_soportado", ver(rs));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · L. D2 (Virrey): id oficial o clave derivada determinista; versiones (N2); motores");
{
  const base = { etapa: "Secundaria", grado: "1.º Grado", rama: "Álgebra", tema: "Ecuaciones lineales de primer grado" };
  const k = claveDerivada(base);
  check("clave derivada documentada: der.<etapa>-<grado>.<rama>.<tema>", k.ok && k.clave === "der.secundaria-1.algebra.ecuaciones-lineales-de-primer-grado", ver(k));
  check("  …determinista (misma entrada → misma clave)", igual(claveDerivada({ ...base }), k));
  const variantes = [
    { ...base, rama: "ALGEBRA" },
    { ...base, rama: "algebra" },
    { ...base, tema: "  Ecuaciones   LINEALES de primer grado " },
    { ...base, tema: "Ecuaciones: lineales — de primer grado." },
    { ...base, etapa: "SECUNDARIA" },
  ];
  check("  …tildes, mayúsculas, espacios y puntuación no cambian la clave", variantes.every((x) => claveDerivada(x).clave === k.clave), ver(variantes.map((x) => claveDerivada(x).clave)));
  check("  …normalización NFKD: «Ñandú Ü» → «nandu-u»", normalizarParaClave("Ñandú Ü") === "nandu-u");
  check("  …grado, rama o tema distintos → clave distinta",
    claveDerivada({ ...base, grado: "2.º Grado" }).clave !== k.clave && claveDerivada({ ...base, rama: "Geometría" }).clave !== k.clave
    && claveDerivada({ ...base, tema: "Ecuaciones lineales de segundo grado" }).clave !== k.clave);
  const largoA = claveDerivada({ ...base, tema: "Tema ".repeat(30) + "final A" });
  const largoB = claveDerivada({ ...base, tema: "Tema ".repeat(30) + "final B" });
  check("  …tema largo → recortado a ≤ 80 con sufijo de 10 hex del sha256",
    largoA.ok && largoA.clave.length <= MAX_CLAVE && /-[0-9a-f]{10}$/.test(largoA.clave) && PATRON_CAPITULO_ID.test(largoA.clave), ver(largoA));
  check("  …dos temas largos que sólo difieren al final NO colisionan", largoB.ok && largoA.clave !== largoB.clave, ver([largoA, largoB]));
  check("  …tema sin caracteres válidos → error (no se inventa una clave)", !claveDerivada({ ...base, tema: "¿? —" }).ok);
  check("  …grado no reconocible → error", !claveDerivada({ ...base, grado: "Grado único" }).ok);
  check("  …toda clave derivada cumple el patrón de capitulo_id y empieza por der.", [k, largoA, largoB].every((x) => PATRON_CAPITULO_ID.test(x.clave) && x.clave.startsWith("der.")));

  const derivado = (sobre = () => ({})) => validadorFalso((p, b) => ({
    catalogoConCapitulos: false,
    ...sobre(p, b),
    identificacion: { capituloVerificado: false, ...(sobre(p, b).identificacion ?? {}) },
  }));
  const DER = "der.secundaria-1.algebra.tema-sintetico-de-ecuaciones";

  // Modo derivado
  const e = entorno({ validar: derivado() });
  const r1 = await e.importar(texto(paquete()));
  check("modo derivado (catálogo sin capitulos[]) → importado con clave der.…", r1.estado === "importado" && r1.identidad.capituloId === DER && r1.identidad.origen === "DERIVADA"
    && r1.identidad.clave === `cneb:${DER}:COMP_SINT_ALG`, ver(r1));
  check("  …el capitulo_id declarado NO decide la identidad: se guarda como declarado", r1.identidad.capituloDeclarado === "SINT-CAP-07");
  const otraDeclaracion = await e.importar(texto({ ...paquete(), metodos: [{ ...paquete().metodos[0], titulo: "Método corregido" }], metadata_catalogo: { ...paquete().metadata_catalogo, capitulo_id: "SINT-CAP-08" } }));
  check("  …otro capitulo_id declarado, mismo grado/rama/tema → MISMA unidad (versión 2)", otraDeclaracion.estado === "importado" && otraDeclaracion.identidad.capituloId === DER && otraDeclaracion.version === 2, ver(otraDeclaracion));

  // N2 sobre la unidad derivada
  const s1 = e.almacen.instantanea();
  const v1 = s1.paquetes.find((p) => p.id === r1.paqueteId);
  const v2 = s1.paquetes.find((p) => p.id === otraDeclaracion.paqueteId);
  check("N2: la versión anterior se conserva, sin vigencia y con su contenido", v1 && v1.estado === "IMPORTADO" && v1.vigente === false && v1.reemplazadoEn !== null && v1.version === 1 && v1.tema === "Tema sintético de ecuaciones");
  check("N2: una sola versión vigente por identidad", s1.paquetes.filter((p) => p.vigente && p.capituloId === DER).length === 1 && v2.vigente === true);
  check("N2: un solo tema para la unidad (las referencias al tema siguen valiendo)", s1.nodos.filter((n) => n.clave === `cneb:${DER}:COMP_SINT_ALG`).length === 1);
  const dup = await e.importar(texto({ ...paquete(), metodos: [{ ...paquete().metodos[0], titulo: "Método corregido" }], metadata_catalogo: { ...paquete().metadata_catalogo, capitulo_id: "SINT-CAP-08" } }));
  check("N2: reimportar los MISMOS bytes es idempotente (duplicado, nada cambia)", dup.estado === "duplicado" && igual(contenido(e.almacen.instantanea()), contenido(s1)), ver(dup));

  // Un fallo no deja la unidad sin vigente
  const eFallo = entorno({ validar: derivado(), almacen: crearAlmacenMemoria({ fallos: { marcarVigente: 2 } }) });
  await eFallo.importar(texto(paquete()));
  const corr = paquete();
  corr.metodos[0].titulo = "Método corregido";
  const rf = await eFallo.importar(texto(corr));
  const sf = eFallo.almacen.instantanea();
  check("N2: una corrección que FALLA no deja la unidad sin versión vigente", rf.estado === "fallido" && sf.paquetes.filter((p) => p.vigente && p.capituloId === DER).length === 1
    && sf.paquetes.find((p) => p.vigente)?.version === 1, ver(rf));

  // Cambio de tema → otra unidad
  const renombrado = await e.importar(texto(paquete({ tema: "Tema sintético de ecuaciones (renombrado)" })));
  const s2 = e.almacen.instantanea();
  check("cambio de tema → clave derivada NUEVA, versión 1 de otra unidad (documentado)", renombrado.estado === "importado" && renombrado.version === 1
    && renombrado.identidad.capituloId === "der.secundaria-1.algebra.tema-sintetico-de-ecuaciones-renombrado", ver(renombrado));
  check("  …la unidad anterior NO se toca: sigue vigente", s2.paquetes.some((p) => p.vigente && p.capituloId === DER) && s2.nodos.length === 2);

  // Modo desconocido
  const desconocido = await entorno({ validar: validadorFalso(() => ({ catalogoConCapitulos: null })) }).importar(texto(paquete()));
  check("catálogo de modo desconocido (catalogo.capitulos = null) → catalogo_desconocido, nada escrito", desconocido.estado === "rechazado" && desconocido.codigo === "catalogo_desconocido", ver(desconocido));
  const noDerivable = await entorno({ validar: derivado() }).importar(texto(paquete({ tema: "¿? —" })));
  check("modo derivado con tema no normalizable → capitulo_no_derivable", noDerivable.estado === "rechazado" && noDerivable.codigo === "capitulo_no_derivable", ver(noDerivable));
  const sinCompDer = await entorno({ validar: derivado(() => ({ identificacion: { competenciaId: null } })) }).importar(texto(paquete()));
  check("modo derivado sin competencia resuelta → competencia_no_identificada", sinCompDer.codigo === "competencia_no_identificada", ver(sinCompDer));

  // Modo catálogo: der. reservado; unidad ya derivada
  const reservado = await entorno({ validar: validadorFalso(() => ({ identificacion: { capituloVerificado: true } })) }).importar(texto(paquete({ capitulo: "der.algo" })));
  check("modo catálogo: un capitulo_id con prefijo der. nunca pasa por oficial", reservado.estado === "rechazado" && reservado.codigo === "capitulo_id_discrepante", ver(reservado));
  const almacen = crearAlmacenMemoria();
  await entorno({ almacen, validar: derivado() }).importar(texto(paquete()));
  const antes = almacen.instantanea();
  const mismoArchivo = await entorno({ almacen }).importar(texto(paquete()));
  check("modo catálogo con el MISMO archivo ya importado como derivado → duplicado (atajo sha256, nada cambia)", mismoArchivo.estado === "duplicado", ver(mismoArchivo));
  const otroArchivo = paquete();
  otroArchivo.metodos[0].titulo = "Método revisado";
  const oficial = await entorno({ almacen }).importar(texto(otroArchivo));
  const despues = almacen.instantanea();
  check("modo catálogo con la unidad ya importada con clave derivada → unidad_con_clave_derivada", oficial.estado === "fallido" && oficial.codigo === "unidad_con_clave_derivada", ver(oficial));
  check("  …nada cambia: la unidad derivada sigue vigente y no se crea otra", igual(contenido(despues), contenido(antes)) && despues.paquetes.some((p) => p.vigente && p.capituloId === DER));
  const otraComp = await entorno({ almacen }).importar(texto(paquete({ competencia: 1 })));
  check("  …otra competencia del mismo capítulo sí importa (otra unidad, D4)", otraComp.estado === "importado" && otraComp.identidad.origen === "CATALOGO", ver(otraComp));

  // Motores: exactamente los cinco de la app (+ alias «lineales»)
  const ENUM = ["ARITMETICA", "DERIVADAS", "ECUACIONES_LINEALES", "FACTORIZACION", "FRACCIONES"];
  const tabla = tablaMotores();
  check("motores: la tabla cubre EXACTAMENTE los cinco valores del enum Tema", igual([...new Set(tabla.map((m) => m.tema))].sort(), ENUM), ver(tabla));
  check("motores: ids aceptados = los 5 nombres del enum en minúsculas + alias «lineales»",
    igual(tabla.map((m) => m.motorId).sort(), ["aritmetica", "derivadas", "ecuaciones_lineales", "factorizacion", "fracciones", "lineales"]), ver(tabla.map((m) => m.motorId)));
  check("motores: «lineales» es alias de ECUACIONES_LINEALES, no un sexto motor", resolverMotor(true, "lineales").motor === resolverMotor(true, "ecuaciones_lineales").motor);
  check("motores: algebra_simbolica_v1 (cliente) sigue SIN correspondencia", !resolverMotor(true, "algebra_simbolica_v1").ok && MOTORES_EXTERNOS_RECHAZADOS.includes("algebra_simbolica_v1"));
  check("motores: los nombres del enum en mayúsculas no son ids de paquete", ENUM.every((t) => !resolverMotor(true, t).ok));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · M. Motores: decisión del cliente (T6.2) — tabla completa por el importador");
{
  const casos = [
    [true, "ecuaciones_lineales", "importado", "ECUACIONES_LINEALES"],
    [true, "lineales", "importado", "ECUACIONES_LINEALES"],
    // Con el paquete sintético (ecuaciones), los otros motores pueden no reproducir
    // la respuesta: eso es contenido, no el id. Se comprueba que el id se ADMITE.
    [true, "derivadas", null, null],
    [true, "factorizacion", null, null],
    [true, "fracciones", null, null],
    [true, "aritmetica", null, null],
    [true, "algebra_simbolica_v1", "rechazado", "motor_sin_correspondencia"],
    [true, null, "rechazado", "motor_incoherente"],
    [false, null, "importado", null],
    [false, "ecuaciones_lineales", "rechazado", "motor_incoherente"],
    [false, "algebra_simbolica_v1", "rechazado", "motor_incoherente"],
  ];
  for (const [tiene, id, estado, extra] of casos) {
    const p = paquete();
    p.unidad.tiene_motor = tiene;
    p.unidad.motor_id = id;
    const e = entorno();
    const r = await e.importar(texto(p));
    const nombre = `tiene_motor=${tiene}, motor_id=${id}`;
    if (tiene && id !== null && resolverMotor(true, id).ok) {
      // Un id admitido NUNCA se rechaza por el motor: o se importa con SU motor,
      // o lo para la comprobación de contenido (el motor no reproduce la respuesta).
      check(`${nombre} → id admitido (nunca motor_sin_correspondencia/motor_incoherente)`,
        (r.estado === "importado" && r.motor === resolverMotor(true, id).motor) || (r.estado === "rechazado" && r.codigo === "motor_no_reproduce"), ver(r));
      if (estado === "importado") check(`  …se importa con el motor ${extra}`, r.estado === "importado" && r.motor === extra, ver(r));
      continue;
    }
    check(`${nombre} → ${estado}${extra ? ` (${extra})` : ""}`, r.estado === estado && (estado === "importado" ? r.motor === null : r.codigo === extra), ver(r));
  }
  check("los 5 canónicos + alias son exactamente la tabla del importador",
    igual(tablaMotores().map((m) => m.motorId).sort(), [...MOTORES_CANONICOS, ...Object.keys(ALIAS_MOTOR)].sort())
    && Object.entries(ALIAS_MOTOR).every(([a, c]) => resolverMotor(true, a).motor === resolverMotor(true, c).motor));
  const msj = resolverMotor(true, "algebra_simbolica_v1");
  check("el rechazo es accionable: lista los ids admitidos y la forma «sin motor», sin repetir el valor recibido",
    !msj.ok && MOTORES_CANONICOS.every((m) => msj.mensaje.includes(m)) && msj.mensaje.includes("lineales") && msj.mensaje.includes("motor_id: null") && !msj.mensaje.includes("algebra_simbolica_v1"), msj.mensaje);
  const sin = resolverMotor(true, null);
  check("tiene_motor=true sin motor_id: el mensaje dice qué poner", !sin.ok && sin.mensaje.includes("ecuaciones_lineales") && sin.mensaje.includes("tiene_motor: false"));

  // Sin motor: la unidad se importa y se consulta como cualquier otra.
  const e = entorno();
  const p = paquete();
  const r = await e.importar(texto(p));
  const s = e.almacen.instantanea();
  check("sin motor: tema, procedimientos y ejercicios en el catálogo maestro con motor = null",
    r.estado === "importado" && s.nodos.length === 1 && s.nodos[0].motor === null && s.ejercicios.length === 2 && s.ejercicios.every((x) => x.motor === null && x.ambito === "MAESTRO" && x.institucionId === null)
    && s.procedimientos.length === 2, ver(r));
  check("  …la versión guarda motor = null y motorId = null", s.paquetes.find((x) => x.estado === "IMPORTADO")?.motor === null && s.paquetes.find((x) => x.estado === "IMPORTADO")?.motorId === null);
  const corr = paquete();
  corr.ejercicios[0].pistas = ["Una.", "Dos.", "Tres."];
  const r2 = await e.importar(texto(corr));
  check("  …y se versiona igual (corrección → v2, mismas filas de ejercicio)", r2.estado === "importado" && r2.version === 2 && e.almacen.instantanea().ejercicios.length === 2, ver(r2));
}

// Ejemplo REAL del cliente (sólo lectura): T1–T3 reales con su catálogo real (sin capitulos[] → clave derivada).
if (process.env.MENTORIA_PAQUETE_EJEMPLO && process.env.MENTORIA_CATALOGO_CNEB) {
  console.log("\n · M2. Ejemplo REAL del cliente → Python real → importador (memoria); el archivo no se modifica");
  const crudo = readFileSync(process.env.MENTORIA_PAQUETE_EJEMPLO, "utf8");
  const validarReal = crearValidadorCurricular(leerConfiguracion({ INGESTA_CATALOGO_CNEB: process.env.MENTORIA_CATALOGO_CNEB, INGESTA_TIEMPO_MAXIMO_MS: "180000" }, RAIZ));
  const tal = await entorno({ validar: validarReal }).importar(crudo);
  check("tal cual (motor_id ilustrativo algebra_simbolica_v1) → motor_sin_correspondencia", tal.estado === "rechazado" && tal.codigo === "motor_sin_correspondencia", ver(tal));
  const obj = JSON.parse(crudo);
  obj.unidad.tiene_motor = false;
  obj.unidad.motor_id = null;
  const sinMotor = await entorno({ validar: validarReal }).importar(JSON.stringify(obj));
  check("sin motor (copia en memoria) → importado, con clave DERIVADA no oficial", sinMotor.estado === "importado" && sinMotor.motor === null
    && sinMotor.identidad?.origen === "DERIVADA" && sinMotor.identidad?.capituloId === "der.secundaria-1.algebra.ecuaciones-lineales-de-primer-grado", ver(sinMotor));
  obj.unidad.tiene_motor = true;
  obj.unidad.motor_id = "ecuaciones_lineales";
  const conMotor = await entorno({ validar: validarReal }).importar(JSON.stringify(obj));
  check("con motor_id canónico ecuaciones_lineales (copia en memoria) → importado con ese motor", conMotor.estado === "importado" && conMotor.motor === "ECUACIONES_LINEALES", ver(conMotor));
} else {
  console.log("\n · M2. (omitida) MENTORIA_PAQUETE_EJEMPLO / MENTORIA_CATALOGO_CNEB no indicadas");
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · I. Punta a punta: puente T4 → Python REAL → importador → almacén en memoria");
const temporal = mkdtempSync(path.join(tmpdir(), "importador-t6-"));
try {
  const catalogo = path.join(temporal, "catalogo.json");
  writeFileSync(catalogo, JSON.stringify(CATALOGO), "utf8");
  const config = leerConfiguracion({ INGESTA_CATALOGO_CNEB: catalogo, INGESTA_TIEMPO_MAXIMO_MS: "180000" }, RAIZ);
  check("hay intérprete del proyecto (.venv)", config.ok && existsSync(config.configuracion.python), "crea .venv e instala ingesta/requirements.txt");
  const validar = crearValidadorCurricular(config);
  const real = () => entorno({ validar });

  const e = real();
  const r = await e.importar(texto(paquete()));
  check("paquete sintético válido con capitulo_id verificado → importado", r.estado === "importado" && r.version === 1 && r.identidad?.clave === "cneb:SINT-CAP-07:COMP_SINT_ALG", ver(r));
  check("  …advertencias de decisiones pendientes conservadas en el resultado", r.advertencias.length > 0 && r.advertencias.every((a) => a.componente));
  const ej = e.almacen.instantanea().ejercicios.find((x) => x.plantilla);
  check("  …plantilla de lista guardada con la respuesta de la 1.ª combinación", ej?.respuestaCorrecta === "17");

  const conMotor = await real().importar(texto(paquete({ motorId: "lineales" })));
  check("con motor de la app («lineales») → importado y verificado por el motor", conMotor.estado === "importado" && conMotor.motor === "ECUACIONES_LINEALES", ver(conMotor));

  const casos = [];
  const comp = paquete();
  comp.unidad.competencia_minedu = "Competencia que no existe en el catálogo";
  casos.push(["competencia desconocida → validacion_con_errores", comp, "validacion_con_errores", (x) => x.errores.length > 0]);
  const mal = paquete();
  mal.ejercicios[0].respuesta_correcta = "8";
  casos.push(["respuesta incorrecta (T1) → validacion_con_errores con su ruta", mal, "validacion_con_errores", (x) => x.errores.some((h) => h.codigo === "respuesta_incorrecta" && h.ruta === "$.ejercicios[0].respuesta_correcta")]);
  const latex = paquete();
  latex.ejercicios[0].enunciado_katex = "x + \\frac{5 = 12";
  casos.push(["LaTeX inválido (T2) → validacion_con_errores", latex, "validacion_con_errores", (x) => x.errores.some((h) => h.componente === "T2")]);
  const plantilla = paquete();
  plantilla.ejercicios[1].formula_respuesta = "{b} / ({a} - 1)";
  casos.push(["plantilla con una combinación que falla (división por cero) → validacion_con_errores", plantilla, "validacion_con_errores", (x) => x.errores.some((h) => h.ruta.startsWith("$.ejercicios[1]"))]);
  const sinCap = paquete({ capitulo: SIN_CAPITULO });
  casos.push(["sin capitulo_id → capitulo_id_ausente", sinCap, "capitulo_id_ausente", () => true]);
  const capOtro = paquete({ capitulo: "SINT-CAP-08", competencia: 1 });
  casos.push(["capítulo que no lleva esa competencia → validacion_con_errores", capOtro, "validacion_con_errores", (x) => x.errores.some((h) => h.codigo === "capitulo_competencia_no_corresponde")]);
  const capDesc = paquete({ capitulo: "SINT-CAP-99" });
  casos.push(["capítulo desconocido → validacion_con_errores", capDesc, "validacion_con_errores", (x) => x.errores.some((h) => h.codigo === "capitulo_desconocido")]);
  const motorCliente = paquete({ motorId: "algebra_simbolica_v1" });
  casos.push(["motor_id del cliente sin correspondencia → motor_sin_correspondencia", motorCliente, "motor_sin_correspondencia", () => true]);
  const resultados = await Promise.all(casos.map(([, p]) => real().importar(texto(p))));
  casos.forEach(([nombre, , codigo, extra], i) => {
    const x = resultados[i];
    check(nombre, x.estado === "rechazado" && x.codigo === codigo && extra(x), ver(x));
  });

  // Catálogo SIN capitulos[] (como el real hoy). Antes de la decisión D2 de
  // Virrey esto BLOQUEABA (capitulo_no_verificado); ahora importa con una
  // clave DERIVADA no oficial (T6_1_INTEGRACION.md §10).
  const sinCapitulos = path.join(temporal, "catalogo-sin-capitulos.json");
  const { capitulos: _c, ...resto } = CATALOGO;
  writeFileSync(sinCapitulos, JSON.stringify(resto), "utf8");
  const vSin = crearValidadorCurricular(leerConfiguracion({ INGESTA_CATALOGO_CNEB: sinCapitulos, INGESTA_TIEMPO_MAXIMO_MS: "180000" }, RAIZ));
  const eSin = entorno({ validar: vSin });
  const rSin = await eSin.importar(texto(paquete()));
  check("catálogo sin capitulos[] (estado real) → importado con clave DERIVADA (D2, Virrey)", rSin.estado === "importado"
    && rSin.identidad?.origen === "DERIVADA" && rSin.identidad?.capituloId === "der.secundaria-1.algebra.tema-sintetico-de-ecuaciones"
    && rSin.identidad?.clave === "cneb:der.secundaria-1.algebra.tema-sintetico-de-ecuaciones:COMP_SINT_ALG", ver(rSin));
  check("  …el informe REAL de T3 dice catalogo.capitulos = false", (await vSin({ paquete: new TextEncoder().encode(texto(paquete())), modo: "predeterminada" })).catalogoConCapitulos === false);
  check("  …el capitulo_id declarado se guarda como declarado, NO como identidad", rSin.identidad?.capituloDeclarado === "SINT-CAP-07");
  check("  …la advertencia capitulo_no_verificable se conserva", rSin.advertencias.some((a) => a.codigo === "capitulo_no_verificable"), ver(rSin.advertencias));
  check("  …la versión guarda origenCapitulo = DERIVADA", eSin.almacen.instantanea().paquetes.find((p) => p.estado === "IMPORTADO")?.origenCapitulo === "DERIVADA");
  const rSinCap = await entorno({ validar: vSin }).importar(texto(paquete({ capitulo: SIN_CAPITULO })));
  check("  …sin capitulo_id en el paquete también importa (derivada; nada se inventa)", rSinCap.estado === "importado" && rSinCap.identidad?.capituloDeclarado === null, ver(rSinCap));
  check("  …el informe REAL con capitulos[] dice catalogo.capitulos = true", (await validar({ paquete: new TextEncoder().encode(texto(paquete())), modo: "predeterminada" })).catalogoConCapitulos === true);
} finally {
  rmSync(temporal, { recursive: true, force: true });
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · S2. Corrección de una unidad PUBLICADA → BORRADOR pendiente; publicar / descartar explícito");
{
  // Lo que ve un alumno: ejercicios y procedimientos PUBLICADOS (y su contenido), y el título del tema.
  const visible = (s) => JSON.stringify({
    ejercicios: s.ejercicios.filter((x) => x.estado === "PUBLICADO").map((x) => [x.id, x.enunciado, x.respuestaCorrecta, x.pistas, x.version]).sort(),
    procedimientos: s.procedimientos.filter((x) => x.estado === "PUBLICADO").map((x) => [x.id, x.titulo]).sort(),
    temas: s.nodos.map((n) => [n.id, n.titulo, n.estado]),
  });
  const correccion = () => {
    const c = paquete({ tema: "Tema sintético corregido" });
    c.ejercicios[0].pistas = ["Pista corregida: mira el signo.", "Pista corregida: despeja."]; // ACTUALIZADO (sube versión)
    c.ejercicios[1] = { ...c.ejercicios[0], orden: 2, enunciado_katex: "x + 8 = 15", respuesta_correcta: "7", pistas: PISTAS }; // CREADO; la plantilla se archivará
    return c;
  };
  const preparar = async (opcionesAlmacen) => {
    const e = entorno(opcionesAlmacen ? { almacen: crearAlmacenMemoria(opcionesAlmacen) } : {});
    const v1 = await e.importar(texto(paquete()), { estadoInicial: "PUBLICADO" });
    const publicado = e.almacen.instantanea();
    const v2 = await e.importar(texto(correccion()));
    const unidad = { capituloId: v1.identidad.capituloId, competenciaId: v1.identidad.competenciaId, paqueteId: v2.paqueteId };
    const deps = { almacen: e.almacen, ahora: () => AHORA };
    return { e, v1, v2, publicado, unidad, deps };
  };

  const vp = entorno();
  await vp.importar(texto(paquete()), { estadoInicial: "PUBLICADO" });
  const pvp = await previsualizarPaqueteCurricular(texto(correccion()), SUPERADMIN, { validar: validadorFalso(), almacen: vp.almacen });
  check("S2 · la vista previa de una corrección de unidad PUBLICADA dice «correccion_en_borrador» 1 → 2", pvp.efecto?.tipo === "correccion_en_borrador"
    && pvp.efecto.versionVigente === 1 && pvp.efecto.versionSiguiente === 2, ver(pvp.efecto));

  const { e, v1, v2, publicado, unidad, deps } = await preparar();
  const s = e.almacen.instantanea();
  check("S2 · corregir una unidad PUBLICADA → importado, PENDIENTE de publicar, versión 2", v1.estado === "importado" && v2.estado === "importado" && v2.pendientePublicacion === true && v2.version === 2 && v2.versionAnteriorId === null, ver(v2));
  check("  …lo que ven los alumnos NO cambia (ejercicios, procedimientos, título)", visible(s) === visible(publicado));
  check("  …las filas publicadas siguen idénticas, sin historial nuevo", igual(publicado.ejercicios, s.ejercicios.filter((x) => publicado.ejercicios.some((y) => y.id === x.id))) && s.versiones.length === publicado.versiones.length);
  const pv1 = s.paquetes.find((p) => p.id === v1.paqueteId);
  const pv2 = s.paquetes.find((p) => p.id === v2.paqueteId);
  check("  …v1 sigue vigente; v2 IMPORTADA, no vigente, no reemplazada", pv1.vigente && !pv1.reemplazadoEn && pv2.estado === "IMPORTADO" && !pv2.vigente && !pv2.reemplazadoEn);
  check("  …lo nuevo (ejercicio y procedimientos) nace en BORRADOR", s.ejercicios.filter((x) => x.paqueteId === v2.paqueteId).every((x) => x.estado === "BORRADOR")
    && s.ejercicios.some((x) => x.paqueteId === v2.paqueteId) && s.procedimientos.filter((x) => x.paqueteId === v2.paqueteId).length === 2
    && s.procedimientos.filter((x) => x.paqueteId === v2.paqueteId).every((x) => x.estado === "BORRADOR")
    && s.procedimientos.filter((x) => x.paqueteId === v1.paqueteId).every((x) => x.estado === "PUBLICADO"));
  const m2 = s.miembros.filter((m) => m.paqueteId === v2.paqueteId);
  check("  …v2 registra la copia exacta y la versión que tendrá cada ejercicio", m2.length === 2 && m2.some((m) => m.accion === "ACTUALIZADO" && m.versionEjercicio === 2)
    && m2.some((m) => m.accion === "CREADO" && m.versionEjercicio === 1) && igual(v2.cambiosEjercicios, { creados: 1, reutilizados: 0, actualizados: 1, reactivados: 0, archivados: 1 }), ver(v2.cambiosEjercicios));
  check("  …auditada como corrección pendiente", s.auditoria.at(-1).accion === "importar_paquete" && s.auditoria.at(-1).datos.publicacion === "pendiente");

  const pv = await previsualizarPaqueteCurricular(texto({ ...correccion(), unidad: { ...correccion().unidad, tema: "Otra corrección" } }), SUPERADMIN, { validar: validadorFalso(), almacen: e.almacen });
  check("S2 · la vista previa avisa: con una corrección pendiente, la importación queda bloqueada", pv.efecto?.tipo === "bloqueado_correccion_pendiente", ver(pv.efecto));
  const r3 = await e.importar(texto({ ...correccion(), unidad: { ...correccion().unidad, tema: "Otra corrección" } }));
  check("S2 · otra corrección con una pendiente → no se apila (correccion_pendiente) y nada cambia", r3.estado === "fallido" && r3.codigo === "correccion_pendiente"
    && igual(contenido(e.almacen.instantanea()), contenido(s)), ver(r3));

  // Autorización: sólo SUPERADMIN sin colegio, y nombrando la versión pendiente exacta.
  const antes = JSON.stringify(e.almacen.instantanea());
  const docente = await publicarCorreccionPendiente(unidad, { usuarioId: "docente-1", rol: "DOCENTE", institucionId: "colegio-1" }, deps);
  const saColegio = await publicarCorreccionPendiente(unidad, { ...SUPERADMIN, institucionId: "colegio-1" }, deps);
  const otraVersion = await publicarCorreccionPendiente({ ...unidad, paqueteId: v1.paqueteId }, SUPERADMIN, deps);
  const descDocente = await descartarCorreccionPendiente(unidad, { usuarioId: "docente-1", rol: "DOCENTE", institucionId: null }, deps);
  check("S2 · publicar/descartar: DOCENTE o SUPERADMIN con colegio → no_autorizado", docente.codigo === "no_autorizado" && saColegio.codigo === "no_autorizado" && descDocente.codigo === "no_autorizado", ver([docente, saColegio, descDocente]));
  check("  …una versión que no es la pendiente → sin_correccion_pendiente", otraVersion.estado === "rechazado" && otraVersion.codigo === "sin_correccion_pendiente", ver(otraVersion));
  check("  …y ninguno de esos intentos cambia nada", JSON.stringify(e.almacen.instantanea()) === antes);

  // Un fallo a mitad de la publicación no deja nada a medias.
  const f = await preparar({ fallos: { marcarVigente: 2 } });
  const antesFallo = JSON.stringify(f.e.almacen.instantanea());
  const rf = await publicarCorreccionPendiente(f.unidad, SUPERADMIN, f.deps);
  check("S2 · fallo inyectado al publicar → fallido, la versión publicada y la pendiente intactas", rf.estado === "fallido" && JSON.stringify(f.e.almacen.instantanea()) === antesFallo, ver(rf));
  const rf2 = await publicarCorreccionPendiente(f.unidad, SUPERADMIN, f.deps);
  check("  …y se puede reintentar", rf2.estado === "publicado", ver(rf2));

  // Si alguien edita la unidad entretanto, no se publica algo distinto de lo validado.
  const d = await preparar();
  const fila = d.e.almacen.instantanea().ejercicios.find((x) => x.paqueteId === d.v1.paqueteId && !x.plantilla);
  d.e.almacen.sembrar("ejercicios", { ...fila, pistas: ["Editada en el panel."], version: fila.version + 1 });
  const antesDeriva = JSON.stringify(d.e.almacen.instantanea());
  const rd = await publicarCorreccionPendiente(d.unidad, SUPERADMIN, d.deps);
  check("S2 · la unidad cambió desde la importación → correccion_desactualizada, nada se publica", rd.estado === "rechazado" && rd.codigo === "correccion_desactualizada"
    && JSON.stringify(d.e.almacen.instantanea()) === antesDeriva, ver(rd));

  // Publicar.
  const rp = await publicarCorreccionPendiente(unidad, SUPERADMIN, deps);
  const p = e.almacen.instantanea();
  const corregido = p.ejercicios.find((x) => x.paqueteId === v1.paqueteId && !x.plantilla);
  const plantilla = p.ejercicios.find((x) => x.plantilla);
  const nuevo = p.ejercicios.find((x) => x.paqueteId === v2.paqueteId);
  check("S2 · publicar (SUPERADMIN, versión explícita) → publicado", rp.estado === "publicado" && rp.version === 2 && rp.versionAnteriorId === v1.paqueteId
    && igual(rp.cambiosEjercicios, v2.cambiosEjercicios), ver(rp));
  check("  …v2 vigente, v1 reemplazada; una sola vigente", p.paquetes.find((x) => x.id === v2.paqueteId).vigente && p.paquetes.find((x) => x.id === v1.paqueteId).reemplazadoEn instanceof Date && p.paquetes.filter((x) => x.vigente).length === 1);
  check("  …el ejercicio corregido es la MISMA fila: versión 2, pistas nuevas, sigue PUBLICADO, la v1 en el historial",
    corregido.version === 2 && corregido.pistas[0] === "Pista corregida: mira el signo." && corregido.estado === "PUBLICADO"
    && p.versiones.some((h) => h.ejercicioId === corregido.id && h.version === 1 && h.pistas[0] === PISTAS[0]));
  check("  …el nuevo pasa a PUBLICADO; el retirado se ARCHIVA con su estado previo", nuevo.estado === "PUBLICADO" && plantilla.estado === "ARCHIVADO" && plantilla.metadatos.ingestaArchivo.estadoAntesDeArchivar === "PUBLICADO");
  check("  …procedimientos: los de v1 ARCHIVADOS (antes PUBLICADOS), los de v2 PUBLICADOS",
    p.procedimientos.filter((x) => x.paqueteId === v1.paqueteId).every((x) => x.estado === "ARCHIVADO" && x.estadoAntesDeArchivar === "PUBLICADO")
    && p.procedimientos.filter((x) => x.paqueteId === v2.paqueteId).every((x) => x.estado === "PUBLICADO"));
  check("  …el tema toma el título corregido y sigue PUBLICADO", p.nodos[0].titulo === "Tema sintético corregido" && p.nodos[0].estado === "PUBLICADO");
  check("  …la pertenencia registrada coincide con las filas publicadas", p.miembros.filter((m) => m.paqueteId === v2.paqueteId).every((m) => p.ejercicios.find((x) => x.id === m.ejercicioId).version === m.versionEjercicio));
  check("  …auditada (publicar_correccion)", p.auditoria.at(-1).accion === "publicar_correccion" && p.auditoria.at(-1).paqueteId === v2.paqueteId);
  const otraVez = await publicarCorreccionPendiente(unidad, SUPERADMIN, deps);
  check("  …publicar dos veces → sin_correccion_pendiente, nada cambia", otraVez.codigo === "sin_correccion_pendiente" && JSON.stringify(e.almacen.instantanea()) === JSON.stringify(p), ver(otraVez));

  // Descartar.
  const x = await preparar();
  const rx = await descartarCorreccionPendiente(x.unidad, SUPERADMIN, x.deps);
  const sx = x.e.almacen.instantanea();
  check("S2 · descartar → descartado; lo publicado intacto, v1 vigente", rx.estado === "descartado" && visible(sx) === visible(x.publicado)
    && sx.paquetes.find((q) => q.id === x.v1.paqueteId).vigente, ver(rx));
  check("  …v2 pasa a RECHAZADO; lo que creó (ejercicio y procedimientos en BORRADOR) se ARCHIVA, no se borra",
    sx.paquetes.find((q) => q.id === x.v2.paqueteId).estado === "RECHAZADO"
    && sx.ejercicios.filter((q) => q.paqueteId === x.v2.paqueteId).every((q) => q.estado === "ARCHIVADO")
    && sx.procedimientos.filter((q) => q.paqueteId === x.v2.paqueteId).every((q) => q.estado === "ARCHIVADO" && q.estadoAntesDeArchivar === "BORRADOR")
    && sx.auditoria.at(-1).accion === "descartar_correccion");
  const rr = await x.e.importar(texto(correccion()));
  check("  …la misma corrección puede volver a importarse (pendiente otra vez, versión 2)", rr.estado === "importado" && rr.pendientePublicacion && rr.version === 2, ver(rr));
  const rpx = await publicarCorreccionPendiente({ ...x.unidad, paqueteId: rr.paqueteId }, SUPERADMIN, x.deps);
  check("  …y publicarse (reactiva el ejercicio que había creado el descarte)", rpx.estado === "publicado"
    && x.e.almacen.instantanea().ejercicios.filter((q) => q.enunciado === "x + 8 = 15").every((q) => q.estado === "PUBLICADO"), ver(rpx));

  // Una unidad en BORRADOR (nadie la ve) se sigue corrigiendo directamente.
  const b = entorno();
  await b.importar(texto(paquete()));
  const rb = await b.importar(texto(correccion()));
  check("S2 · corregir una unidad en BORRADOR → vigente al momento (sin cambios respecto a T6)", rb.estado === "importado" && rb.pendientePublicacion === false
    && b.almacen.instantanea().paquetes.find((q) => q.id === rb.paqueteId).vigente, ver(rb));
}

console.log(`\nImportador T6 (simulado, sin base de datos): ${ok} correctas, ${fallos.length} fallidas`);
if (fallos.length) {
  for (const f of fallos) console.log(`  ✗ ${f}`);
  process.exit(1);
}
