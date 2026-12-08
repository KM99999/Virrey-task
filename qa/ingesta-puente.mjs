// T4 — PUENTE TypeScript ↔ Python DEL VALIDADOR CURRICULAR.
//
//   node --experimental-strip-types --no-warnings qa/ingesta-puente.mjs
//
// Sin base de datos ni servidor. Dos partes:
//   · con un proceso FALSO (inyectado): contrato del puente, límites, fallos,
//     concurrencia y seguridad, de forma determinista;
//   · de PUNTA A PUNTA: el puente lanza el Python real (`.venv`, `-I`) con un
//     catálogo y paquetes SINTÉTICOS escritos en un directorio temporal.
// Requiere el entorno de `ingesta/` (`.venv` con requirements.txt); si falta el
// intérprete, la parte de punta a punta FALLA (no se omite en silencio).

import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import { fileURLToPath } from "node:url";

import { leerConfiguracion } from "../lib/ingesta/configuracion.ts";
import {
  banderasDePolitica,
  crearValidadorCurricular,
  entornoMinimo,
  interpretarInforme,
  sanearDiagnostico,
} from "../lib/ingesta/puente.ts";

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

// ── Datos sintéticos (misma forma que el contrato v2.2, contenido inventado) ──

const CAP = ["Traduce datos sintéticos", "Comunica relaciones sintéticas", "Usa estrategias sintéticas"];
const CATALOGO = {
  marco_curricular: "CNEB - Catálogo sintético de pruebas",
  nivel: "Educación Secundaria",
  ciclos: { "Ciclo VI": ["1.º Grado", "2.º Grado"], "Ciclo VII": ["3.º Grado", "4.º Grado", "5.º Grado"] },
  competencias: [
    {
      id: "COMP_SINT_ALG",
      nombre: "Resuelve problemas sintéticos de equivalencia",
      ramas_afines: ["Álgebra"],
      capacidades: CAP,
      desempenos_referenciales_por_grado: { "1.º Grado": ["Desempeño sintético de primer grado."] },
    },
  ],
};
const PISTAS = [
  "Observa qué operación acompaña a la incógnita.",
  "Aplica la operación inversa en ambos lados.",
  "Comprueba el resultado en la ecuación original.",
];
function paqueteSintetico() {
  return {
    metadata_catalogo: {
      es_catalogo_maestro: true,
      institucion_id: null,
      codigo_paquete: "SEC-1-ALG-CAP07-V2_2",
      version: "2.2",
      marco_curricular: CATALOGO.marco_curricular,
    },
    unidad: {
      rama_disciplinaria: "Álgebra",
      competencia_minedu: CATALOGO.competencias[0].nombre,
      capacidades_minedu: [...CAP],
      desempeno_minedu: "Desempeño sintético de primer grado.",
      etapa: "Secundaria",
      grado_minimo: "1.º Grado",
      tema: "Tema sintético de ecuaciones",
      activo_por_defecto: true,
      tiene_motor: true,
      motor_id: "motor_sintetico_v1",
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
          { orden: 1, titulo: "Paso 1", formula_katex: "3x - 3 = 9", locucion_avatar: "Aplicamos la operación inversa." },
          { orden: 2, titulo: "Paso 2", formula_katex: "3x = 12 \\implies x = 4", locucion_avatar: "Despejamos la incógnita." },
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
        variables: { a: [1, 2], b: [10, 20] }, enunciado_katex: "x + {a} = {b}", grafico_svg: null,
        formula_respuesta: "{b} - {a}", verificado_sympy: true, pistas: PISTAS,
      },
    ],
  };
}

// ── Proceso falso ───────────────────────────────────────────────────────────

/** Imita un ChildProcess: recibe stdin y, al cerrarlo, responde según `guion`. */
function procesoFalso(guion = {}) {
  const hijo = new EventEmitter();
  hijo.stdout = new PassThrough();
  hijo.stderr = new PassThrough();
  hijo.pid = 4242;
  hijo.exitCode = null;
  hijo.signalCode = null;
  hijo.recibido = [];
  hijo.stdin = new Writable({
    write(trozo, _codificacion, listo) {
      hijo.recibido.push(Buffer.from(trozo));
      listo();
    },
  });
  hijo.stdin.on("finish", () => {
    if (guion.colgado) return;
    setTimeout(() => {
      for (const t of guion.trozos ?? [guion.stdout ?? ""]) hijo.stdout.write(t);
      if (guion.stderr) hijo.stderr.write(guion.stderr);
      hijo.stdout.end();
      hijo.stderr.end();
      setTimeout(() => {
        hijo.exitCode = guion.codigo ?? 0;
        hijo.emit("close", guion.codigo ?? 0, guion.senal ?? null);
      }, 5);
    }, guion.retraso ?? 1);
  });
  return hijo;
}

function informe(sobre = {}) {
  return {
    version: 1,
    contrato: "2.2",
    ok: true,
    importable: true,
    politica_lote: "revertir",
    sha256: "a".repeat(64),
    identificacion: {
      codigo_paquete: "SEC-1-ALG-CAP07-V2_2", version: "2.2", capitulo: 7, etapa: "Secundaria",
      grado: "1.º Grado", ciclo: "Ciclo VI", rama: "Álgebra", competencia_id: "COMP_SINT_ALG",
    },
    resumen: {
      errores: 0, advertencias: 1, metodos: 1, procedimientos: 1, ejercicios: 2, plantillas: 1,
      verificaciones_matematicas: 8, combinaciones_verificadas: 11,
    },
    items_invalidos: [],
    hallazgos: [
      {
        codigo: "conteo_insuficiente", severidad: "advertencia", categoria: "calidad", ruta: "$.ejercicios",
        mensaje: "ejercicios: mínimo 9–12 ejercicios (IC)", origen: "T3", esperado: "9–∞", encontrado: "2",
        decision: "PENDING_CLIENT_DECISION:D5",
      },
    ],
    ...sobre,
  };
}
const linea = (doc) => `${JSON.stringify(doc)}\n`;

const ENTORNO_SERVIDOR = {
  DATABASE_URL: "postgresql://usuario:CLAVE-SUPER-SECRETA@host:6543/db",
  AUTH_SECRET: "secreto-de-sesion",
  GEMINI_API_KEY: "clave-gemini",
  SUPABASE_SERVICE_ROLE_KEY: "clave-service-role",
  PYTHONPATH: "/tmp/malicioso",
  PATH: "/usr/bin",
  SystemRoot: "C:\\Windows",
  TEMP: "C:\\Temp",
  TMPDIR: "/tmp",
};

/** Validador con proceso falso; devuelve también lo que se lanzó y registró. */
function conFalso(guion = {}, entorno = {}, extra = {}) {
  const lanzados = [];
  const terminados = [];
  const registros = [];
  const config = leerConfiguracion(
    { INGESTA_CATALOGO_CNEB: "/srv/privado/catalogo.json", INGESTA_TIEMPO_MAXIMO_MS: "1000", ...entorno },
    "/srv/app",
  );
  const validar = crearValidadorCurricular(config, {
    lanzar: (comando, argumentos, opciones) => {
      const hijo = typeof guion === "function" ? guion(lanzados.length) : procesoFalso(guion);
      lanzados.push({ comando, argumentos, opciones, hijo });
      return hijo;
    },
    terminar: (hijo) => {
      terminados.push(hijo);
      hijo.signalCode = "SIGKILL";
      setTimeout(() => hijo.emit("close", null, "SIGKILL"), 1);
    },
    registrar: (e) => registros.push(e),
    existe: () => true,
    entorno: ENTORNO_SERVIDOR,
    ...extra,
  });
  return { validar, lanzados, terminados, registros };
}

const PAQUETE_TEXTO = JSON.stringify(paqueteSintetico());

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · A. Configuración (sólo entorno del servidor)");
{
  const c = leerConfiguracion({ INGESTA_CATALOGO_CNEB: "datos/catalogo.json" }, "/srv/app");
  check("valores por defecto", c.ok && c.configuracion.tiempoMaximoMs === 120000 && c.configuracion.maxEntradaBytes === 2 * 1024 * 1024
    && c.configuracion.maxConcurrencia === 2 && c.configuracion.maxEnCola === 8);
  check("rutas relativas resueltas contra la raíz del servidor", c.ok && path.isAbsolute(c.configuracion.catalogo)
    && c.configuracion.lanzador.endsWith(path.join("ingesta", "validar_paquete.py")) && c.configuracion.python.includes(".venv"));
  check("sin catálogo → catalogo null", leerConfiguracion({}, "/srv/app").configuracion.catalogo === null);
  for (const [variable, valor] of [
    ["INGESTA_TIEMPO_MAXIMO_MS", "abc"], ["INGESTA_TIEMPO_MAXIMO_MS", "5"], ["INGESTA_MAX_ENTRADA_BYTES", String(3 * 1024 * 1024)],
    ["INGESTA_MAX_CONCURRENCIA", "0"], ["INGESTA_MAX_SALIDA_BYTES", "-1"],
  ]) {
    const r = leerConfiguracion({ [variable]: valor }, "/srv/app");
    check(`${variable}=${valor} se rechaza`, !r.ok && r.variable === variable);
  }
  check("lanzador que no es .py se rechaza", !leerConfiguracion({ INGESTA_LANZADOR: "/bin/sh" }, "/").ok);
}

console.log("\n · B. Políticas: sólo banderas de una lista cerrada");
{
  const p = banderasDePolitica(undefined, undefined);
  check("predeterminada", JSON.stringify(p) === JSON.stringify(["--campos-desconocidos", "advertir", "--politica-lote", "revertir"]));
  const e = banderasDePolitica("estricta", undefined);
  check("estricta activa todas las decisiones pendientes como errores",
    ["rechazar", "--desempeno-estricto", "--exigir-voz-ejercicios", "--locucion-estricta", "--conteos-estrictos"].every((b) => e.includes(b)));
  const a = banderasDePolitica("estricta", { conteosEstrictos: false, politicaLote: "omitir_items" });
  check("los ajustes se aplican sobre el modo", !a.includes("--conteos-estrictos") && a.includes("omitir_items"));
  for (const [modo, ajustes, nombre] of [
    ["a_medias", undefined, "modo desconocido"],
    [undefined, { camposDesconocidos: "ignorar" }, "valor no admitido"],
    [undefined, { politicaLote: "revertir; rm -rf /" }, "texto inyectado"],
    [undefined, { desempenoEstricto: "true" }, "booleano como texto"],
    [undefined, { catalogo: "/etc/passwd" }, "clave desconocida (ruta)"],
    [undefined, [], "ajustes como lista"],
  ]) check(`rechaza ${nombre}`, banderasDePolitica(modo, ajustes) === null);
}

console.log("\n · C. Ejecución correcta (proceso falso)");
{
  const { validar, lanzados } = conFalso({ stdout: linea(informe()), stderr: "[contrato] errores: 0" });
  const r = await validar({ paquete: PAQUETE_TEXTO });
  check("estado validado, ok", r.estado === "validado" && r.ok === true && r.importable === true);
  check("versión del contrato", r.versionContrato === "2.2");
  check("advertencias separadas de errores", r.errores.length === 0 && r.advertencias.length === 1 && r.advertencias[0].severidad === "advertencia");
  check("campos traducidos a camelCase", r.identificacion.codigoPaquete === "SEC-1-ALG-CAP07-V2_2" && r.identificacion.competenciaId === "COMP_SINT_ALG"
    && r.resumen.verificacionesMatematicas === 8 && r.advertencias[0].componente === "T3" && r.advertencias[0].decision === "PENDING_CLIENT_DECISION:D5");
  check("metadatos de ejecución sin rutas", r.ejecucion.bytesEntrada === Buffer.byteLength(PAQUETE_TEXTO) && r.ejecucion.versionInforme === 1
    && r.ejecucion.modo === "predeterminada" && !JSON.stringify(r).includes("/srv/"));
  check("el paquete viaja por stdin, intacto", Buffer.concat(lanzados[0].hijo.recibido).toString("utf8") === PAQUETE_TEXTO);
  const { validar: v2, lanzados: l2 } = conFalso({ stdout: linea(informe()) });
  await v2({ paquete: paqueteSintetico(), modo: "estricta" });
  check("un objeto se serializa y el modo estricto añade sus banderas",
    JSON.parse(Buffer.concat(l2[0].hijo.recibido).toString("utf8")).unidad.etapa === "Secundaria" && l2[0].argumentos.includes("--conteos-estrictos"));
  const { validar: v3 } = conFalso({ stdout: linea(informe()) });
  const r3 = await v3({ paquete: new TextEncoder().encode(PAQUETE_TEXTO) });
  check("bytes (Uint8Array) también", r3.estado === "validado");
}

console.log("\n · D. Fallos de validación devueltos por el motor (proceso falso)");
{
  const conError = informe({
    ok: false, importable: false, items_invalidos: ["$.ejercicios[0]"],
    resumen: { ...informe().resumen, errores: 1, advertencias: 0 },
    hallazgos: [{ codigo: "respuesta_incorrecta", severidad: "error", categoria: "contenido", ruta: "$.ejercicios[0].respuesta_correcta",
      mensaje: "la respuesta no coincide con la solución calculada", origen: "T1" }],
  });
  const r = await conFalso({ stdout: linea(conError) }).validar({ paquete: PAQUETE_TEXTO });
  check("errores de validación → validado con ok=false (no es un fallo de ejecución)",
    r.estado === "validado" && !r.ok && r.errores[0].ruta === "$.ejercicios[0].respuesta_correcta" && r.itemsInvalidos[0] === "$.ejercicios[0]");
  const json = informe({ ok: false, importable: false, identificacion: {}, resumen: { ...informe().resumen, errores: 1, advertencias: 0 },
    hallazgos: [{ codigo: "json_invalido", severidad: "error", categoria: "contrato", ruta: "$", mensaje: "el paquete no es JSON válido", origen: "T3" }] });
  const r2 = await conFalso({ stdout: linea(json) }).validar({ paquete: "{roto" });
  check("JSON inválido → estado entrada_invalida", r2.estado === "entrada_invalida" && r2.errores[0].codigo === "json_invalido");
  const ciclico = {};
  ciclico.yo = ciclico;
  const r3 = await conFalso({}).validar({ paquete: ciclico });
  check("objeto no serializable → entrada_invalida sin lanzar Python", r3.estado === "entrada_invalida");
  const r4 = await conFalso({}).validar({ paquete: 42 });
  check("paquete que no es texto ni objeto → entrada_invalida", r4.estado === "entrada_invalida");
}

console.log("\n · E. Fallos de ejecución (proceso falso)");
{
  const casos = [
    ["código 3 → catálogo inválido", { codigo: 3, stderr: "[contrato] catálogo no válido: C:\\Users\\ana\\catalogo.json" }, "catalogo_invalido"],
    ["código 2 → arranque fallido (uso)", { codigo: 2 }, "arranque_fallido"],
    ["código 4 → salida inesperada (error interno)", { codigo: 4, stderr: "[contrato] error interno: KeyError" }, "salida_inesperada"],
    ["código 1 inesperado", { codigo: 1, stdout: linea(informe()) }, "salida_inesperada"],
    ["terminado por señal", { codigo: null, senal: "SIGSEGV" }, "salida_inesperada"],
    ["stdout que no es JSON", { stdout: "hola\n" }, "salida_invalida"],
    ["stdout vacío", { stdout: "" }, "salida_invalida"],
    ["dos líneas en stdout", { stdout: `ruido\n${linea(informe())}` }, "salida_invalida"],
    ["UTF-8 inválido", { trozos: [Buffer.from([0xff, 0xfe, 0x7b])] }, "salida_invalida"],
    ["versión de informe desconocida", { stdout: linea(informe({ version: 2 })) }, "salida_invalida"],
    ["versión de contrato desconocida", { stdout: linea(informe({ contrato: "3.0" })) }, "salida_invalida"],
    ["ok incoherente con los errores", { stdout: linea(informe({ ok: false })) }, "salida_invalida"],
    ["resumen incoherente", { stdout: linea(informe({ resumen: { ...informe().resumen, advertencias: 7 } })) }, "salida_invalida"],
    ["hallazgo con código no válido", { stdout: linea(informe({ hallazgos: [{ ...informe().hallazgos[0], codigo: "<script>" }] })) }, "salida_invalida"],
    ["hallazgo con origen desconocido", { stdout: linea(informe({ hallazgos: [{ ...informe().hallazgos[0], origen: "python" }] })) }, "salida_invalida"],
  ];
  for (const [nombre, guion, tipo] of casos) {
    const { validar, registros } = conFalso(guion);
    const r = await validar({ paquete: PAQUETE_TEXTO });
    check(nombre, r.estado === "fallo_ejecucion" && r.fallo.tipo === tipo && r.ok === false, JSON.stringify(r.fallo));
    check(`  …se registra en el servidor (${tipo})`, registros.length === 1 && registros[0].tipo === tipo);
  }
  {
    const { validar } = conFalso({ codigo: 3, stderr: "[contrato] catálogo no válido: C:\\Users\\ana\\docs\\catalogo.json" });
    const r = await validar({ paquete: PAQUETE_TEXTO });
    check("el mensaje al consumidor es genérico (sin rutas ni stderr)", !/Users|ana|catalogo\.json|contrato\]/.test(JSON.stringify(r)));
  }
  {
    const { validar, lanzados } = conFalso({}, { INGESTA_CATALOGO_CNEB: "" });
    const r = await validar({ paquete: PAQUETE_TEXTO });
    check("catálogo sin configurar → fallo sin lanzar Python", r.fallo?.tipo === "catalogo_no_configurado" && lanzados.length === 0);
  }
  {
    const { validar, lanzados } = conFalso({}, { INGESTA_MAX_CONCURRENCIA: "x" });
    const r = await validar({ paquete: PAQUETE_TEXTO });
    check("configuración inválida → fallo sin lanzar Python", r.fallo?.tipo === "configuracion_invalida" && lanzados.length === 0);
  }
  {
    const { validar, lanzados } = conFalso({}, {}, { existe: (ruta) => !ruta.includes(".venv") });
    const r = await validar({ paquete: PAQUETE_TEXTO });
    check("intérprete inexistente → interprete_no_encontrado sin lanzar", r.fallo?.tipo === "interprete_no_encontrado" && lanzados.length === 0);
  }
  {
    const { validar } = conFalso({}, {}, {
      lanzar: () => {
        const hijo = procesoFalso({ colgado: true });
        setTimeout(() => hijo.emit("error", Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" })), 1);
        return hijo;
      },
    });
    const r = await validar({ paquete: PAQUETE_TEXTO });
    check("ENOENT al lanzar → interprete_no_encontrado", r.fallo?.tipo === "interprete_no_encontrado");
  }
  {
    const { validar } = conFalso({}, {}, { lanzar: () => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); } });
    const r = await validar({ paquete: PAQUETE_TEXTO });
    check("excepción al lanzar → arranque_fallido", r.fallo?.tipo === "arranque_fallido");
  }
  {
    const { validar, lanzados, terminados } = conFalso({ colgado: true });
    const t0 = Date.now();
    const r = await validar({ paquete: PAQUETE_TEXTO });
    check("tiempo agotado → tiempo_agotado (reintentable)", r.fallo?.tipo === "tiempo_agotado" && r.fallo.reintentable);
    check("  …se mata el proceso", terminados.length === 1 && terminados[0] === lanzados[0].hijo);
    check("  …respetando el límite configurado", Date.now() - t0 >= 950 && Date.now() - t0 < 5000);
  }
  {
    const { validar, lanzados } = conFalso({}, { INGESTA_MAX_ENTRADA_BYTES: "1024" });
    const r = await validar({ paquete: "x".repeat(1025) });
    check("entrada demasiado grande → fallo sin lanzar Python", r.fallo?.tipo === "entrada_demasiado_grande" && lanzados.length === 0);
    const multibyte = await validar({ paquete: "é".repeat(600) }); // 1200 bytes, 600 caracteres
    check("  …el límite se mide en BYTES, no en caracteres", multibyte.fallo?.tipo === "entrada_demasiado_grande");
  }
  {
    const grande = Buffer.alloc(70 * 1024, 0x61);
    const { validar, terminados } = conFalso({ trozos: [grande] }, { INGESTA_MAX_SALIDA_BYTES: String(64 * 1024) });
    const r = await validar({ paquete: PAQUETE_TEXTO });
    check("salida excesiva → salida_excesiva y se mata el proceso", r.fallo?.tipo === "salida_excesiva" && terminados.length === 1);
  }
  {
    const { validar } = conFalso({ stdout: linea(informe()), stderr: "x".repeat(200 * 1024) });
    const r = await validar({ paquete: PAQUETE_TEXTO });
    check("stderr enorme no bloquea ni rompe (se recorta)", r.estado === "validado");
  }
  {
    const { validar } = conFalso({});
    globalThis.window = {};
    try {
      const r = await validar({ paquete: PAQUETE_TEXTO });
      check("en un navegador (window definido) no se ejecuta nada", r.fallo?.tipo === "entorno_no_servidor");
    } finally {
      delete globalThis.window;
    }
  }
  {
    const { validar } = conFalso({});
    const r = await validar({ paquete: PAQUETE_TEXTO, modo: "superestricta" });
    check("modo desconocido → solicitud_invalida", r.fallo?.tipo === "solicitud_invalida");
    const r2 = await validar(null);
    check("solicitud nula → solicitud_invalida", r2.fallo?.tipo === "solicitud_invalida");
  }
}

console.log("\n · F. Concurrencia");
{
  const { validar, lanzados } = conFalso({ stdout: linea(informe()), retraso: 150 }, { INGESTA_MAX_CONCURRENCIA: "1", INGESTA_MAX_EN_COLA: "1" });
  const promesas = [validar({ paquete: PAQUETE_TEXTO }), validar({ paquete: PAQUETE_TEXTO }), validar({ paquete: PAQUETE_TEXTO })];
  await new Promise((r) => setTimeout(r, 20));
  check("con máximo 1, sólo un proceso a la vez", lanzados.length === 1 && validar.estado().activos === 1 && validar.estado().enCola === 1);
  const resultados = await Promise.all(promesas);
  check("la tercera (cola llena) → ocupado, reintentable", resultados[2].fallo?.tipo === "ocupado" && resultados[2].fallo.reintentable);
  check("las dos primeras se validan, en serie", resultados[0].estado === "validado" && resultados[1].estado === "validado" && lanzados.length === 2);
  check("al terminar no queda nada ocupado", validar.estado().activos === 0 && validar.estado().enCola === 0);
  const { validar: v2 } = conFalso({ codigo: 4 }, { INGESTA_MAX_CONCURRENCIA: "1", INGESTA_MAX_EN_COLA: "0" });
  await v2({ paquete: PAQUETE_TEXTO });
  const tras = await v2({ paquete: PAQUETE_TEXTO });
  check("un fallo libera el turno (no se queda bloqueado)", tras.fallo?.tipo === "salida_inesperada" && v2.estado().activos === 0);
}

console.log("\n · G. Seguridad del proceso");
{
  const malicioso = '{"x": "\\"; rm -rf / && $(whoami) `id` | calc.exe & del C:\\\\*"}';
  const { validar, lanzados } = conFalso({ stdout: linea(informe()) });
  await validar({ paquete: malicioso, catalogo: "/etc/passwd", python: "/bin/sh", ajustes: { politicaLote: "revertir" } });
  const { comando, argumentos, opciones } = lanzados[0];
  check("sin shell: shell=false", opciones.shell === false);
  check("modo aislado de Python: primer argumento -I", argumentos[0] === "-I" && argumentos.includes("utf8"));
  check("el contenido del paquete NO aparece en la línea de órdenes", !argumentos.some((a) => a.includes("rm -rf") || a.includes("whoami")));
  check("campos extra de la solicitud (catalogo, python) se ignoran",
    comando !== "/bin/sh" && !argumentos.some((a) => a.includes("/etc/passwd")) && argumentos.includes(`--catalogo=${path.resolve("/srv/app", "/srv/privado/catalogo.json")}`));
  check("todos los argumentos salen de una lista fija",
    argumentos[3].endsWith("validar_paquete.py") && argumentos.slice(4).every((a) => /^--[a-z-]+$/.test(a) || /^--catalogo=/.test(a) || ["advertir", "rechazar", "revertir", "omitir_items"].includes(a)));
  const env = opciones.env;
  check("el hijo NO hereda secretos ni PYTHONPATH",
    !["DATABASE_URL", "AUTH_SECRET", "GEMINI_API_KEY", "SUPABASE_SERVICE_ROLE_KEY", "PYTHONPATH", "PATH"].some((k) => k in env));
  check("entorno mínimo para arrancar", entornoMinimo(ENTORNO_SERVIDOR, "win32").SystemRoot === "C:\\Windows" && entornoMinimo(ENTORNO_SERVIDOR, "linux").TMPDIR === "/tmp");
  check("stdio por tuberías y sin ventana", JSON.stringify(opciones.stdio) === '["pipe","pipe","pipe"]' && opciones.windowsHide === true);
}
{
  const { validar, registros } = conFalso({ codigo: 4, stderr: 'Traceback: File "C:\\Users\\ana\\proyecto\\ingesta\\x.py" DATABASE_URL /home/ana/.env' });
  const r = await validar({ paquete: PAQUETE_TEXTO });
  const registrado = JSON.stringify(registros);
  check("el registro oculta rutas absolutas", !registrado.includes("C:\\\\Users") && !registrado.includes("/home/ana") && registrado.includes("<ruta>"));
  check("el registro nunca incluye el paquete", !registrado.includes("Tema sintético"));
  check("el resultado no lleva stderr, rutas ni comando", !/Traceback|ana|python|\.venv|validar_paquete/.test(JSON.stringify(r)));
  check("sanearDiagnostico recorta", sanearDiagnostico("a".repeat(2000)).length <= 501);
}
{
  const lib = path.join(RAIZ, "lib", "ingesta");
  const fuentes = Object.fromEntries(readdirSync(lib).map((f) => [f, readFileSync(path.join(lib, f), "utf8")]));
  const codigo = Object.values(fuentes).join("\n");
  check("servidor.ts empieza importando server-only", /^(\/\/[^\n]*\n)*import "server-only";/.test(fuentes["servidor.ts"]));
  check("ningún exec/execSync/execFile ni shell:true en el puente",
    !/\bexec(Sync|File|FileSync)?\s*\(|shell:\s*true|from "node:child_process".*\bexec\b/.test(codigo));
  check("ningún archivo del puente es de cliente", !codigo.includes('"use client"'));
  // Ningún componente de cliente importa el puente (ni directa ni por alias).
  const sospechosos = [];
  const recorrer = (dir) => {
    for (const nombre of readdirSync(dir)) {
      const ruta = path.join(dir, nombre);
      if (nombre === "node_modules" || nombre.startsWith(".")) continue;
      if (statSync(ruta).isDirectory()) recorrer(ruta);
      else if (/\.(tsx?|jsx?|mjs)$/.test(nombre)) {
        const t = readFileSync(ruta, "utf8");
        if (/^\s*["']use client["']/m.test(t) && /lib\/ingesta|from\s+["'][.\/]+ingesta/.test(t)) sospechosos.push(path.relative(RAIZ, ruta));
      }
    }
  };
  for (const d of ["app", "components", "lib", "src"]) if (existsSync(path.join(RAIZ, d))) recorrer(path.join(RAIZ, d));
  check("ningún componente «use client» importa lib/ingesta", sospechosos.length === 0, sospechosos.join(", "));
  const lanzador = readFileSync(path.join(RAIZ, "ingesta", "validar_paquete.py"), "utf8");
  check("el lanzador sólo AÑADE al final su propia carpeta a sys.path",
    /sys\.path\.append\(_INGESTA\)/.test(lanzador) && !/sys\.path\.insert/.test(lanzador) && /Path\(__file__\)\.resolve\(\)\.parent/.test(lanzador));
}
{
  // interpretarInforme como unidad: recorta textos larguísimos.
  const largo = informe({ hallazgos: [{ ...informe().hallazgos[0], mensaje: "m".repeat(5000) }] });
  const r = interpretarInforme(largo, { duracionMs: 1, bytesEntrada: 1, modo: "predeterminada", versionInforme: null });
  check("textos del informe acotados", r.advertencias[0].mensaje.length <= 1001);
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · H. Punta a punta: puente → Python real (-I) → informe");
const temporal = mkdtempSync(path.join(tmpdir(), "puente-t4-"));
try {
  const catalogo = path.join(temporal, "catalogo.json");
  writeFileSync(catalogo, JSON.stringify(CATALOGO), "utf8");
  const real = (entorno = {}, extra = {}) => {
    const registros = [];
    const lanzados = [];
    const v = crearValidadorCurricular(
      leerConfiguracion({ INGESTA_CATALOGO_CNEB: catalogo, INGESTA_TIEMPO_MAXIMO_MS: "180000", ...entorno }, RAIZ),
      {
        registrar: (e) => registros.push(e),
        lanzar: (c, a, o) => {
          const hijo = extra.lanzarReal(c, a, o);
          lanzados.push(hijo);
          return hijo;
        },
        ...extra.deps,
      },
    );
    return { v, registros, lanzados };
  };
  const { spawn } = await import("node:child_process");
  const lanzarReal = (c, a, o) => spawn(c, a, o);
  const python = leerConfiguracion({}, RAIZ).configuracion.python;
  check("hay intérprete del proyecto (.venv)", existsSync(python), "crea .venv e instala ingesta/requirements.txt");

  const base = real({}, { lanzarReal });
  const malo = paqueteSintetico();
  malo.ejercicios[0].respuesta_correcta = "8";
  const curricular = paqueteSintetico();
  curricular.unidad.competencia_minedu = curricular.unidad.competencia_minedu.toUpperCase();
  const estructural = paqueteSintetico();
  delete estructural.metadata_catalogo.codigo_paquete;
  // En paralelo: también prueba la concurrencia real (máximo 2 a la vez).
  const [valido, estricto, matematico, curr, estr, jsonRoto] = await Promise.all([
    base.v({ paquete: PAQUETE_TEXTO }),
    base.v({ paquete: PAQUETE_TEXTO, modo: "estricta" }),
    base.v({ paquete: JSON.stringify(malo) }),
    base.v({ paquete: curricular }),
    base.v({ paquete: estructural }),
    base.v({ paquete: '{"metadata_catalogo": {"version": "2.2", "version": "2.1"}}' }),
  ]);
  check("paquete válido: validado, ok, sin errores", valido.estado === "validado" && valido.ok && valido.errores.length === 0, JSON.stringify(valido.fallo ?? valido.errores));
  check("  …con advertencias (decisiones pendientes), todas con referencia", valido.advertencias?.length === 5 && valido.advertencias.every((a) => a.decision?.startsWith("PENDING_CLIENT_DECISION")));
  check("  …identificación y matemáticas reales (T1 aislado)", valido.identificacion?.ciclo === "Ciclo VI" && valido.identificacion.capitulo === 7
    && valido.resumen.verificacionesMatematicas === 8 && valido.resumen.combinacionesVerificadas > 4);
  check("  …sha256 del paquete", /^[0-9a-f]{64}$/.test(valido.sha256 ?? ""));
  check("modo estricto: las advertencias pasan a errores", estricto.estado === "validado" && !estricto.ok && estricto.advertencias.length === 0
    && estricto.errores.some((e) => e.codigo === "campo_requerido_ausente" && e.decision === "PENDING_CLIENT_DECISION:D1"));
  check("error matemático (T1) con su ruta", matematico.estado === "validado" && !matematico.ok
    && matematico.errores.some((e) => e.codigo === "respuesta_incorrecta" && e.ruta === "$.ejercicios[0].respuesta_correcta" && e.componente === "T1"));
  check("error curricular contra el catálogo", curr.estado === "validado" && curr.errores.some((e) => e.codigo === "competencia_redaccion_distinta"));
  check("error estructural", estr.estado === "validado" && estr.errores.some((e) => e.codigo === "campo_requerido_ausente" && e.ruta === "$.metadata_catalogo.codigo_paquete"));
  check("clave duplicada → entrada_invalida", jsonRoto.estado === "entrada_invalida" && jsonRoto.errores[0].codigo === "clave_duplicada");
  check("ninguna validación real dejó registros de fallo", base.registros.length === 0, JSON.stringify(base.registros));
  check("al terminar no queda nada ocupado", base.v.estado().activos === 0);
  const r = await base.v({ paquete: "{roto" });
  check("JSON con sintaxis rota → entrada_invalida", r.estado === "entrada_invalida" && r.errores[0].codigo === "json_invalido");

  // Catálogo inválido (Python sale con 3)
  const catalogoMalo = path.join(temporal, "catalogo-malo.json");
  writeFileSync(catalogoMalo, "[]", "utf8");
  const cm = await real({ INGESTA_CATALOGO_CNEB: catalogoMalo }, { lanzarReal }).v({ paquete: PAQUETE_TEXTO });
  check("catálogo mal formado → catalogo_invalido", cm.fallo?.tipo === "catalogo_invalido");
  const sinCat = await real({ INGESTA_CATALOGO_CNEB: " " }, { lanzarReal }).v({ paquete: PAQUETE_TEXTO });
  check("catálogo sin configurar → catalogo_no_configurado", sinCat.fallo?.tipo === "catalogo_no_configurado");
  const sinPython = await real({ INGESTA_PYTHON: path.join(temporal, "no-existe", "python.exe") }, { lanzarReal }).v({ paquete: PAQUETE_TEXTO });
  check("intérprete inexistente → interprete_no_encontrado", sinPython.fallo?.tipo === "interprete_no_encontrado");

  // Aislamiento real: un PYTHONPATH malicioso en el entorno del servidor no se usa.
  const trampa = path.join(temporal, "trampa");
  mkdirSync(path.join(trampa, "contrato"), { recursive: true });
  const marca = path.join(temporal, "MARCA_INYECCION");
  writeFileSync(path.join(trampa, "contrato", "__init__.py"), `open(${JSON.stringify(marca)}, "w").write("x")\n`, "utf8");
  writeFileSync(path.join(trampa, "json.py"), `open(${JSON.stringify(marca)}, "w").write("x")\n`, "utf8");
  const aislado = await real({}, { lanzarReal, deps: { entorno: { ...process.env, PYTHONPATH: trampa, PYTHONSTARTUP: path.join(trampa, "json.py") } } })
    .v({ paquete: PAQUETE_TEXTO });
  check("aislamiento -I: ni PYTHONPATH ni PYTHONSTARTUP del servidor se ejecutan", aislado.estado === "validado" && aislado.ok && !existsSync(marca));

  // Tiempo agotado real: se mata el árbol de procesos.
  const lento = real({ INGESTA_TIEMPO_MAXIMO_MS: "1000" }, { lanzarReal });
  const t0 = Date.now();
  const rt = await lento.v({ paquete: PAQUETE_TEXTO });
  check("tiempo agotado real → tiempo_agotado en ~1 s", rt.fallo?.tipo === "tiempo_agotado" && Date.now() - t0 < 4000);
  const pid = lento.lanzados[0]?.pid;
  let vivo = true;
  for (let i = 0; i < 40 && vivo; i++) {
    await new Promise((res) => setTimeout(res, 100));
    try {
      process.kill(pid, 0);
    } catch {
      vivo = false;
    }
  }
  check("  …el proceso de Python ya no existe", !vivo);
} finally {
  rmSync(temporal, { recursive: true, force: true });
}

console.log(`\n${ok} comprobaciones correctas, ${fallos.length} fallidas`);
if (fallos.length) {
  for (const f of fallos) console.log(`  ✗ ${f}`);
  process.exit(1);
}
