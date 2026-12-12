// T14 — MODO REMOTO DEL PUENTE (servicio HTTP `ingesta/servicio.py`).
//
//   node --experimental-strip-types --no-warnings qa/ingesta-remoto.mjs
//
// Sin base de datos ni red externa. Dos partes:
//   · con un cliente HTTP FALSO (inyectado): configuración, traducción de
//     errores, límites y que la clave nunca salga de la cabecera;
//   · de PUNTA A PUNTA: arranca el servicio Python real (wsgiref, sólo
//     127.0.0.1, puerto libre) con un catálogo y un paquete SINTÉTICOS y una
//     clave de prueba generada aquí; el puente lo llama por HTTP.
// Requiere `.venv` con ingesta/requirements.txt; si falta, la parte de punta a
// punta FALLA (no se omite en silencio).

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { leerConfiguracion } from "../lib/ingesta/configuracion.ts";
import { crearValidadorCurricular } from "../lib/ingesta/puente.ts";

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

const TOKEN = randomBytes(24).toString("hex"); // 48 caracteres, sólo para esta ejecución
const URL_BASE = "https://validador.ejemplo.invalid";

// ── Datos sintéticos (mismos que qa/ingesta-puente.mjs) ─────────────────────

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
      errores: 0, advertencias: 0, metodos: 1, procedimientos: 1, ejercicios: 2, plantillas: 1,
      verificaciones_matematicas: 8, combinaciones_verificadas: 11,
    },
    items_invalidos: [],
    hallazgos: [],
    ...sobre,
  };
}

// ── Cliente HTTP falso ──────────────────────────────────────────────────────

function respuesta(estado, cuerpo, cabeceras = {}) {
  return new Response(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo), {
    status: estado,
    headers: { "content-type": "application/json", ...cabeceras },
  });
}

function conFalso(guion, entorno = {}) {
  const pedidos = [];
  const registros = [];
  const validar = crearValidadorCurricular(
    leerConfiguracion({ INGESTA_VALIDADOR_URL: URL_BASE, INGESTA_VALIDADOR_TOKEN: TOKEN, INGESTA_TIEMPO_MAXIMO_MS: "1000", ...entorno }, "/srv/app"),
    {
      pedir: async (url, opciones) => {
        pedidos.push({ url, opciones });
        return typeof guion === "function" ? guion(url, opciones) : guion;
      },
      // En modo remoto no hay intérprete ni lanzador locales: no deben consultarse.
      existe: () => false,
      lanzar: () => {
        throw new Error("no debe lanzarse ningún proceso en modo remoto");
      },
      registrar: (e) => registros.push(e),
    },
  );
  return { validar, pedidos, registros };
}

// ── 1. Configuración ────────────────────────────────────────────────────────

console.log("\n1. Configuración del modo remoto");
{
  const c = leerConfiguracion({ INGESTA_VALIDADOR_URL: `${URL_BASE}/`, INGESTA_VALIDADOR_TOKEN: TOKEN }, "/srv/app");
  check("URL https + token → remoto con /validar", c.ok && c.configuracion.remoto?.url === `${URL_BASE}/validar`);
  const base = leerConfiguracion({ INGESTA_VALIDADOR_URL: `${URL_BASE}/api/`, INGESTA_VALIDADOR_TOKEN: TOKEN }, "/srv/app");
  check("ruta base conservada", base.ok && base.configuracion.remoto?.url === `${URL_BASE}/api/validar`);
  check("sin URL → modo local (remoto null)", leerConfiguracion({}, "/srv/app").configuracion.remoto === null);
  check(
    "http a localhost admitido (pruebas)",
    leerConfiguracion({ INGESTA_VALIDADOR_URL: "http://127.0.0.1:8000", INGESTA_VALIDADOR_TOKEN: TOKEN }, "/").ok,
  );
  const rechazos = [
    ["http://validador.ejemplo.invalid", TOKEN, "INGESTA_VALIDADOR_URL"],
    ["ftp://validador.ejemplo.invalid", TOKEN, "INGESTA_VALIDADOR_URL"],
    ["no es url", TOKEN, "INGESTA_VALIDADOR_URL"],
    ["https://u:p@validador.ejemplo.invalid", TOKEN, "INGESTA_VALIDADOR_URL"],
    [`${URL_BASE}?token=x`, TOKEN, "INGESTA_VALIDADOR_URL"],
    [`${URL_BASE}#x`, TOKEN, "INGESTA_VALIDADOR_URL"],
    [URL_BASE, undefined, "INGESTA_VALIDADOR_TOKEN"],
    [URL_BASE, "corto", "INGESTA_VALIDADOR_TOKEN"],
    [URL_BASE, `${"x".repeat(20)} ${"y".repeat(20)}`, "INGESTA_VALIDADOR_TOKEN"],
  ];
  for (const [url, token, variable] of rechazos) {
    const r = leerConfiguracion({ INGESTA_VALIDADOR_URL: url, INGESTA_VALIDADOR_TOKEN: token }, "/srv/app");
    check(`rechaza ${variable} (${String(url).slice(0, 40)})`, !r.ok && r.variable === variable);
    check("  el motivo no contiene la clave", !r.ok && !r.motivo.includes(TOKEN));
  }
}

// ── 2. Petición y traducción de respuestas (cliente falso) ──────────────────

console.log("\n2. Petición al servicio (cliente falso)");
{
  const { validar, pedidos } = conFalso(respuesta(200, `${JSON.stringify(informe())}\n`, { "x-ingesta-codigo": "0" }));
  const r = await validar({ paquete: paqueteSintetico(), modo: "estricta" });
  check("informe válido → validado", r.estado === "validado" && r.ok === true, JSON.stringify(r).slice(0, 200));
  check("sin catálogo local: no hace falta en modo remoto", r.estado === "validado");
  const p = pedidos[0];
  check("POST a <base>/validar", p?.opciones.method === "POST" && p.url.startsWith(`${URL_BASE}/validar?`));
  check("clave sólo en Authorization", p?.opciones.headers.Authorization === `Bearer ${TOKEN}` && !p.url.includes(TOKEN));
  check("sin redirecciones ni caché", p?.opciones.redirect === "error" && p.opciones.cache === "no-store");
  check("con señal de cancelación", p?.opciones.signal instanceof AbortSignal);
  const banderas = new URL(p.url).searchParams.getAll("b");
  check(
    "banderas estrictas en ?b= (lista cerrada)",
    JSON.stringify(banderas) === JSON.stringify([
      "--campos-desconocidos", "rechazar", "--politica-lote", "revertir",
      "--desempeno-estricto", "--exigir-voz-ejercicios", "--locucion-estricta", "--conteos-estrictos",
    ]),
    JSON.stringify(banderas),
  );
  check("el cuerpo es el paquete JSON", JSON.parse(Buffer.from(p.opciones.body).toString("utf8")).unidad?.tema === "Tema sintético de ecuaciones");
  check("el resultado no lleva la clave ni la URL", !JSON.stringify(r).includes(TOKEN) && !JSON.stringify(r).includes("ejemplo.invalid"));
}

const casos = [
  ["401 no_autorizado", respuesta(401, { error: "no_autorizado" }), "configuracion_invalida"],
  ["503 sin_token", respuesta(503, { error: "sin_token" }), "configuracion_invalida"],
  ["503 catalogo_no_configurado", respuesta(503, { error: "catalogo_no_configurado" }), "catalogo_no_configurado"],
  ["400 banderas_no_admitidas", respuesta(400, { error: "banderas_no_admitidas" }), "configuracion_invalida"],
  ["413", respuesta(413, { error: "entrada_demasiado_grande" }), "entrada_demasiado_grande"],
  ["429", respuesta(429, "demasiadas"), "ocupado"],
  ["500 error_interno", respuesta(500, { error: "error_interno" }), "arranque_fallido"],
  ["502 de un proxy (HTML)", respuesta(502, "<html>Bad Gateway</html>", { "content-type": "text/html" }), "arranque_fallido"],
  ["200 sin X-Ingesta-Codigo", respuesta(200, `${JSON.stringify(informe())}\n`), "salida_invalida"],
  ["200 código 3 (catálogo)", respuesta(200, "", { "x-ingesta-codigo": "3" }), "catalogo_invalido"],
  ["200 código 4 (interno)", respuesta(200, "", { "x-ingesta-codigo": "4" }), "salida_inesperada"],
  ["200 código 2 (uso)", respuesta(200, "", { "x-ingesta-codigo": "2" }), "arranque_fallido"],
  ["200 código 0 con basura", respuesta(200, "no json", { "x-ingesta-codigo": "0" }), "salida_invalida"],
  ["200 código 0 incoherente", respuesta(200, JSON.stringify(informe({ ok: false })), { "x-ingesta-codigo": "0" }), "salida_invalida"],
];
for (const [nombre, r, esperado] of casos) {
  const { validar } = conFalso(r);
  const res = await validar({ paquete: paqueteSintetico() });
  check(`${nombre} → ${esperado}`, res.estado === "fallo_ejecucion" && res.fallo.tipo === esperado, JSON.stringify(res.fallo ?? res.estado));
}

console.log("\n3. Red, tiempo y límites");
{
  const red = conFalso(() => {
    const e = new TypeError("fetch failed");
    e.cause = { code: "ECONNREFUSED" };
    throw e;
  });
  const r = await red.validar({ paquete: paqueteSintetico() });
  check("servicio inalcanzable → arranque_fallido", r.fallo?.tipo === "arranque_fallido");
  check("  registrado con la causa, sin la clave", red.registros.some((e) => /ECONNREFUSED/.test(e.detalle ?? "")) && !JSON.stringify(red.registros).includes(TOKEN));

  const lento = conFalso((_url, opciones) => new Promise((_ok, falla) => {
    opciones.signal.addEventListener("abort", () => falla(new DOMException("abortado", "AbortError")));
  }));
  const t0 = Date.now();
  const rt = await lento.validar({ paquete: paqueteSintetico() });
  check("servicio colgado → tiempo_agotado (reintentable)", rt.fallo?.tipo === "tiempo_agotado" && rt.fallo.reintentable === true);
  check("  respeta INGESTA_TIEMPO_MAXIMO_MS", Date.now() - t0 < 5000);

  const enorme = conFalso(respuesta(200, "x".repeat(70 * 1024), { "x-ingesta-codigo": "0" }), { INGESTA_MAX_SALIDA_BYTES: String(64 * 1024) });
  const re = await enorme.validar({ paquete: paqueteSintetico() });
  check("informe mayor que el máximo → salida_excesiva", re.fallo?.tipo === "salida_excesiva");

  const grande = conFalso(respuesta(200, "", { "x-ingesta-codigo": "0" }), { INGESTA_MAX_ENTRADA_BYTES: "1024" });
  const rg = await grande.validar({ paquete: "x".repeat(2000) });
  check("paquete grande → rechazado sin llamar al servicio", rg.fallo?.tipo === "entrada_demasiado_grande" && grande.pedidos.length === 0);

  const mal = conFalso(respuesta(200, "", { "x-ingesta-codigo": "0" }));
  const rm = await mal.validar({ paquete: {}, modo: "otro" });
  check("modo no admitido → solicitud_invalida sin llamar", rm.fallo?.tipo === "solicitud_invalida" && mal.pedidos.length === 0);

  const malConf = crearValidadorCurricular(leerConfiguracion({ INGESTA_VALIDADOR_URL: "http://otro.invalid", INGESTA_VALIDADOR_TOKEN: TOKEN }, "/"), {
    pedir: () => {
      throw new Error("no debe llamarse");
    },
    registrar: () => {},
  });
  const rc = await malConf({ paquete: {} });
  check("URL sin https → configuracion_invalida", rc.fallo?.tipo === "configuracion_invalida");
}

// ── 4. De punta a punta con el servicio Python real ─────────────────────────

console.log("\n4. De punta a punta (servicio Python real en 127.0.0.1)");
const temporal = mkdtempSync(path.join(tmpdir(), "ingesta-remoto-"));
let servicio = null;
try {
  const python = leerConfiguracion({}, RAIZ).configuracion.python;
  check("hay intérprete del proyecto (.venv)", existsSync(python), "crea .venv e instala ingesta/requirements.txt");
  const catalogo = path.join(temporal, "catalogo.json");
  writeFileSync(catalogo, JSON.stringify(CATALOGO), "utf8");

  const arrancar = (entorno) =>
    new Promise((resolver, rechazar) => {
      const codigo = [
        "import sys",
        "sys.path.insert(0, sys.argv[1])",
        "import servicio",
        "from wsgiref.simple_server import make_server, WSGIRequestHandler",
        "class Silencio(WSGIRequestHandler):",
        "    def log_message(self, *a): pass",
        "s = make_server('127.0.0.1', 0, servicio.app, handler_class=Silencio)",
        "print(s.server_port, flush=True)",
        "s.serve_forever()",
      ].join("\n");
      const base = {};
      for (const k of ["SystemRoot", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "LANG"]) if (process.env[k]) base[k] = process.env[k];
      const hijo = spawn(python, ["-I", "-X", "utf8", "-c", codigo, path.join(RAIZ, "ingesta")], {
        env: { ...base, ...entorno },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      let err = "";
      hijo.stderr.on("data", (d) => (err += d));
      hijo.once("error", rechazar);
      hijo.once("exit", (c) => rechazar(new Error(`el servicio terminó (${c}): ${err.slice(0, 300)}`)));
      hijo.stdout.once("data", (d) => resolver({ hijo, puerto: Number(String(d).trim()) }));
    });

  servicio = await arrancar({ INGESTA_VALIDADOR_TOKEN: TOKEN, INGESTA_CATALOGO_CNEB: catalogo });
  const base = `http://127.0.0.1:${servicio.puerto}`;

  const salud = await (await fetch(`${base}/salud`)).json();
  check("/salud ok sin rutas ni clave", salud.ok === true && salud.catalogo === "ok" && !JSON.stringify(salud).includes(TOKEN) && !JSON.stringify(salud).includes(temporal));

  const real = (token = TOKEN) =>
    crearValidadorCurricular(leerConfiguracion({ INGESTA_VALIDADOR_URL: base, INGESTA_VALIDADOR_TOKEN: token, INGESTA_TIEMPO_MAXIMO_MS: "180000" }, RAIZ), {
      existe: () => false,
      registrar: () => {},
    });

  const r = await real()({ paquete: paqueteSintetico() });
  check("paquete sintético válido → validado e importable", r.estado === "validado" && r.ok && r.importable, JSON.stringify(r.fallo ?? r.errores ?? "").slice(0, 300));
  check("  verificó con SymPy (no sólo el esquema)", r.estado === "validado" && r.resumen.verificacionesMatematicas > 0);

  const roto = paqueteSintetico();
  roto.ejercicios[0].respuesta_correcta = "8";
  const r2 = await real()({ paquete: roto });
  check("respuesta incorrecta → error matemático del motor", r2.estado === "validado" && !r2.ok && r2.errores.some((e) => e.ruta.startsWith("$.ejercicios[0]")), JSON.stringify(r2.errores?.map((e) => e.codigo)));

  const r3 = await real()({ paquete: "{roto" });
  check("JSON roto → entrada_invalida", r3.estado === "entrada_invalida");

  const r4 = await real()({ paquete: paqueteSintetico(), modo: "estricta" });
  check("modo estricto aceptado por el servicio", r4.estado === "validado");

  const r5 = await real("z".repeat(48))({ paquete: paqueteSintetico() });
  check("clave incorrecta → configuracion_invalida", r5.fallo?.tipo === "configuracion_invalida");

  servicio.hijo.kill();
  servicio = await arrancar({ INGESTA_VALIDADOR_TOKEN: TOKEN });
  const sinCat = crearValidadorCurricular(
    leerConfiguracion({ INGESTA_VALIDADOR_URL: `http://127.0.0.1:${servicio.puerto}`, INGESTA_VALIDADOR_TOKEN: TOKEN }, RAIZ),
    { registrar: () => {} },
  );
  const r6 = await sinCat({ paquete: paqueteSintetico() });
  check("servicio sin catálogo → catalogo_no_configurado", r6.fallo?.tipo === "catalogo_no_configurado");
  const puertoCerrado = servicio.puerto;
  servicio.hijo.kill();
  servicio = null;
  await new Promise((ok) => setTimeout(ok, 300));

  const caido = crearValidadorCurricular(
    leerConfiguracion({ INGESTA_VALIDADOR_URL: `http://127.0.0.1:${puertoCerrado}`, INGESTA_VALIDADOR_TOKEN: TOKEN }, RAIZ),
    { registrar: () => {} },
  );
  const r7 = await caido({ paquete: paqueteSintetico() });
  check("servicio caído → arranque_fallido", r7.fallo?.tipo === "arranque_fallido");
} catch (error) {
  check("punta a punta sin excepciones", false, String(error?.message ?? error).slice(0, 300));
} finally {
  servicio?.hijo.kill();
  rmSync(temporal, { recursive: true, force: true });
}

console.log(`\n${ok} correctas, ${fallos.length} fallidas`);
if (fallos.length) {
  for (const f of fallos) console.log(`  ✗ ${f}`);
  process.exit(1);
}
