// T7 — FLUJO PROTEGIDO DE IMPORTACIÓN DEL ADMINISTRADOR.
//
//   node --experimental-strip-types --no-warnings qa/ingesta-admin.mjs
//
// ⚠ Ninguna prueba toca una base de datos ni levanta un servidor. Se llama al
// MANEJADOR real de las rutas (lib/ingesta/admin-importacion.ts) con objetos
// `Request` estándar, un usuario de sesión simulado, el ALMACÉN EN MEMORIA
// (qa/ingesta-almacen-memoria.mjs) y un validador FALSO con informes T3 a
// medida. La parte con PostgreSQL (PGlite) y la semilla REAL está en
// qa/ingesta-bd-pglite.mjs (sección S).
//
//   A  autenticación, rol y bandera                  (pruebas 1–4, 17)
//   B  la petición no decide rol, colegio ni ids     (5, 6)
//   C  JSON mal formado, tipo y tamaño               (7, 8)
//   D  previsualización                              (11 y el informe)
//   E  importación con confirmación                  (9, 10, 12–15)
//   F  saneamiento y auditoría                       (18)
//   G  protección frente a la semilla (pura/estática)(16; la real, en PGlite)
//   H  comprobaciones estáticas de rutas, bandera y cableado

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  BANDERA_INGESTA,
  CABECERA_CONFIRMACION,
  ingestaHabilitada,
  manejarImportacion,
  manejarPrevisualizacion,
  MAX_HALLAZGOS,
  sanear,
} from "../lib/ingesta/admin-importacion.ts";
import { leerConfiguracion, MAX_ENTRADA_MOTOR } from "../lib/ingesta/configuracion.ts";
import { crearValidadorCurricular } from "../lib/ingesta/puente.ts";
import { esClaveImportada, esEjercicioImportado } from "../lib/ingesta/semilla.ts";
import { crearAlmacenMemoria } from "./ingesta-almacen-memoria.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const leer = (rel) => readFileSync(path.join(RAIZ, rel), "utf8");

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

// ── Datos sintéticos (forma del contrato v2.2, contenido inventado) ──────────

const CENTINELA = "CENTINELA_CONTENIDO_7f3a9c";
const CAP = ["Traduce datos sintéticos", "Comunica relaciones sintéticas", "Usa estrategias sintéticas"];
const COMPETENCIAS = [{ id: "COMP_SINT_ALG", nombre: "Resuelve problemas sintéticos de equivalencia" }];
const PISTAS = ["Observa la incógnita.", "Aplica la operación inversa.", "Comprueba el resultado."];

function paquete({ tema = "Tema sintético de ecuaciones", respuesta = "7", metadata = {} } = {}) {
  return {
    metadata_catalogo: {
      es_catalogo_maestro: true,
      institucion_id: null,
      codigo_paquete: "SEC-1-ALG-CAP07-V2_2",
      version: "2.2",
      marco_curricular: "CNEB - Catálogo sintético de pruebas",
      capitulo_id: "SINT-CAP-07",
      ...metadata,
    },
    unidad: {
      rama_disciplinaria: "Álgebra",
      competencia_minedu: COMPETENCIAS[0].nombre,
      capacidades_minedu: [...CAP],
      desempeno_minedu: "Desempeño sintético de primer grado.",
      etapa: "Secundaria",
      grado_minimo: "1.º Grado",
      tema,
      activo_por_defecto: true,
      tiene_motor: false,
      motor_id: null,
    },
    metodos: [
      {
        orden: 1,
        titulo: "Método sintético de despeje",
        explicacion_avatar: `Cuando un número resta, pasa sumando. ${CENTINELA}`,
        formula_katex: "x - a = b \\implies x = a + b",
        ejemplo_katex: "x - 4 = 6 \\implies x = 10",
        locucion_avatar: "Sumamos cuatro y equis vale diez.",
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
        introduccion_avatar: "Vamos a resolverlo con calma.",
        pasos: [
          { orden: 1, titulo: "Paso 1", formula_katex: "3x - 3 = 9", locucion_avatar: "Operación inversa." },
          { orden: 2, titulo: "Paso 2", formula_katex: "3x = 12 \\implies x = 4", locucion_avatar: "Despejamos." },
        ],
        ahora_tu: { enunciado_katex: "4(x + 1) = 20", respuesta_correcta: "4", pista: "Igual que el ejemplo." },
      },
    ],
    ejercicios: [
      {
        orden: 1, dificultad: "Básico", capacidad_asociada: CAP[2], es_plantilla: false,
        enunciado_katex: `x + 5 = 12`, grafico_svg: null, respuesta_correcta: respuesta, verificado_sympy: true, pistas: PISTAS,
      },
    ],
  };
}
const texto = (p) => JSON.stringify(p);
const sha = (s) => createHash("sha256").update(typeof s === "string" ? Buffer.from(s, "utf8") : s).digest("hex");

/** Validador FALSO: informe T3 «validado» coherente con los bytes. `sobre` lo ajusta. */
function validadorFalso(sobre = () => ({})) {
  const llamadas = [];
  const validar = async (solicitud) => {
    llamadas.push(solicitud);
    const bytes = solicitud.paquete;
    const p = JSON.parse(Buffer.from(bytes).toString("utf8"));
    const base = {
      estado: "validado",
      ok: true,
      importable: true,
      versionContrato: "2.2",
      politicaLote: solicitud.ajustes?.politicaLote ?? "revertir",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      catalogoConCapitulos: true,
      identificacion: {
        codigoPaquete: p.metadata_catalogo?.codigo_paquete ?? null, version: "2.2", capitulo: 7, etapa: "Secundaria",
        grado: "1.º Grado", ciclo: "Ciclo VI", rama: "Álgebra", competenciaId: COMPETENCIAS[0].id,
        capituloId: p.metadata_catalogo?.capitulo_id ?? null, capituloVerificado: true,
      },
      resumen: { errores: 0, advertencias: 0, metodos: 1, procedimientos: 1, ejercicios: 1, plantillas: 0, verificacionesMatematicas: 2, combinacionesVerificadas: 0 },
      itemsInvalidos: [],
      errores: [],
      advertencias: [],
      ejecucion: { duracionMs: 1, bytesEntrada: bytes.byteLength, modo: solicitud.modo ?? "predeterminada", versionInforme: 1 },
    };
    const extra = sobre(p, base) ?? {};
    if (extra instanceof Error) throw extra;
    return { ...base, ...extra };
  };
  validar.llamadas = llamadas;
  return validar;
}

const SUPER = Object.freeze({ usuarioId: "usuario-superadmin-1", rol: "SUPERADMIN" });
const ROLES_ORDINARIOS = ["DIRECTOR", "GESTOR", "DOCENTE", "ESTUDIANTE"];
const AHORA = new Date("2026-12-09T12:00:00Z");

function entorno({ usuario = SUPER, habilitada = true, almacen = crearAlmacenMemoria(), validar = validadorFalso(), auditar, maxBytes } = {}) {
  const auditoria = [];
  const registros = [];
  const deps = {
    usuario,
    habilitada,
    validar,
    almacen,
    auditar: auditar ?? (async (e) => void auditoria.push(e)),
    registrar: (e) => registros.push(e),
    ahora: () => AHORA,
    ...(maxBytes ? { maxBytes } : {}),
  };
  return { deps, almacen, validar, auditoria, registros };
}

function peticion(cuerpo, { tipo = "application/json", cabeceras = {}, url = "http://local/api/admin/ingesta/importar" } = {}) {
  return new Request(url, {
    method: "POST",
    headers: { ...(tipo === null ? {} : { "content-type": tipo }), ...cabeceras },
    body: cuerpo,
  });
}
const confirmada = (t, extra = {}) => peticion(t, { cabeceras: { [CABECERA_CONFIRMACION]: sha(t), ...extra } });

async function llamar(manejador, req, deps) {
  const res = await manejador(req, deps);
  const crudo = await res.text();
  let cuerpo = null;
  try {
    cuerpo = JSON.parse(crudo);
  } catch {
    /* se comprueba abajo */
  }
  return { status: res.status, cuerpo, crudo, cabeceras: res.headers };
}
const prev = (req, deps) => llamar(manejarPrevisualizacion, req, deps);
const imp = (req, deps) => llamar(manejarImportacion, req, deps);

const contenido = (a) => {
  const s = a.instantanea();
  return JSON.stringify({ nodos: s.nodos, procedimientos: s.procedimientos, ejercicios: s.ejercicios, plantillas: s.plantillas, metodos: s.metodos, importados: s.paquetes.filter((p) => p.estado === "IMPORTADO") });
};
const todo = (a) => JSON.stringify(a.instantanea());

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · A. Autenticación, rol y bandera");
{
  const t = texto(paquete());
  // 1. Sin sesión.
  for (const [nombre, h] of [["previsualizar", prev], ["importar", imp]]) {
    const e = entorno({ usuario: null });
    const antes = todo(e.almacen);
    const r = await h(confirmada(t), e.deps);
    check(`1. ${nombre} sin sesión → 401 no_autenticado`, r.status === 401 && r.cuerpo?.error?.codigo === "no_autenticado", r.crudo);
    check(`1. ${nombre} sin sesión: ni valida, ni escribe, ni audita`, e.validar.llamadas.length === 0 && todo(e.almacen) === antes && e.auditoria.length === 0);
  }
  {
    const e = entorno({ usuario: { usuarioId: "", rol: "SUPERADMIN" } });
    const r = await prev(confirmada(t), e.deps);
    check("1. usuario de sesión sin id → 401", r.status === 401);
  }

  // 2 y 17. Ningún rol ordinario, ni en una ruta ni en la otra, ni con la bandera activada.
  for (const rol of ROLES_ORDINARIOS) {
    for (const [nombre, h] of [["previsualizar", prev], ["importar", imp]]) {
      const e = entorno({ usuario: { usuarioId: `usuario-${rol.toLowerCase()}-1`, rol }, habilitada: true });
      const antes = todo(e.almacen);
      const r = await h(confirmada(t), e.deps);
      check(
        `2/17. ${rol} → ${nombre}: 403 sin validar ni escribir`,
        r.status === 403 && r.cuerpo?.error?.codigo === "no_autorizado" && e.validar.llamadas.length === 0 && todo(e.almacen) === antes && e.auditoria.length === 0,
        `${r.status}`,
      );
    }
  }
  {
    const e = entorno({ usuario: { usuarioId: "usuario-x-1", rol: "superadmin" } });
    check("2. el rol se compara exacto (\"superadmin\" en minúsculas no pasa)", (await prev(confirmada(t), e.deps)).status === 403);
  }

  // 3. SUPERADMIN: sólo con la bandera.
  {
    const e = entorno({ habilitada: false });
    const antes = todo(e.almacen);
    const r1 = await prev(confirmada(t), e.deps);
    const r2 = await imp(confirmada(t), e.deps);
    check("3. SUPERADMIN con la bandera desactivada → 503 ingesta_desactivada (previsualizar)", r1.status === 503 && r1.cuerpo?.error?.codigo === "ingesta_desactivada");
    check("3. SUPERADMIN con la bandera desactivada → 503 ingesta_desactivada (importar)", r2.status === 503 && r2.cuerpo?.error?.codigo === "ingesta_desactivada");
    check("3. desactivada: ni valida ni escribe", e.validar.llamadas.length === 0 && todo(e.almacen) === antes);
    const e2 = entorno({ habilitada: true });
    const r3 = await prev(confirmada(t), e2.deps);
    check("3. SUPERADMIN con la bandera activada → 200", r3.status === 200 && r3.cuerpo?.previsualizacion?.estado === "importable", r3.crudo.slice(0, 300));
  }
  {
    // La desactivación no se revela a quien no es SUPERADMIN (el 403 va antes).
    const e = entorno({ usuario: { usuarioId: "usuario-docente-1", rol: "DOCENTE" }, habilitada: false });
    check("3. con la bandera desactivada, un DOCENTE sigue viendo 403 (no se revela el estado)", (await prev(confirmada(t), e.deps)).status === 403);
  }

  // 4. La bandera.
  const casos = [
    [undefined, false], ["", false], ["   ", false], ["false", false], ["0", false], ["1", false], ["yes", false], ["on", false],
    ["enabled", false], ["truee", false], ["true1", false], ["'true'", false], ["true", true], ["TRUE", true], [" true ", true],
  ];
  for (const [valor, esperado] of casos) {
    check(`4. ${BANDERA_INGESTA}=${JSON.stringify(valor)} → ${esperado ? "activada" : "desactivada"}`, ingestaHabilitada(valor === undefined ? {} : { [BANDERA_INGESTA]: valor }) === esperado);
  }
  check("4. la bandera no se lee de NEXT_PUBLIC_*", ingestaHabilitada({ [`NEXT_PUBLIC_${BANDERA_INGESTA}`]: "true" }) === false);
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · B. La petición no decide rol, colegio, ámbito ni ids");
{
  // 5. Escalada de rol desde la petición.
  const conRol = texto({ ...paquete(), rol: "SUPERADMIN", usuario: { rol: "SUPERADMIN" } });
  for (const rol of ROLES_ORDINARIOS) {
    const e = entorno({ usuario: { usuarioId: "usuario-esc-1", rol } });
    const r = await imp(
      peticion(conRol, {
        url: "http://local/api/admin/ingesta/importar?rol=SUPERADMIN",
        cabeceras: { [CABECERA_CONFIRMACION]: sha(conRol), "x-rol": "SUPERADMIN", "x-user-role": "SUPERADMIN", cookie: "rol=SUPERADMIN" },
      }),
      e.deps,
    );
    check(`5. ${rol} con rol SUPERADMIN en cuerpo/cabeceras/consulta/cookie → 403`, r.status === 403 && e.validar.llamadas.length === 0);
  }

  // 6. Colegio / ámbito / ids en la petición.
  {
    const e = entorno();
    const t = texto({ ...paquete(), institucionId: "colegio-ajeno-1", ambito: "COLEGIO", id: "paq-forzado", autorId: "otro-usuario", paqueteId: "paq-forzado" });
    const r = await imp(
      peticion(t, { url: "http://local/x?institucionId=colegio-ajeno-1&ambito=COLEGIO", cabeceras: { [CABECERA_CONFIRMACION]: sha(t), "x-institucion-id": "colegio-ajeno-1" } }),
      e.deps,
    );
    const s = e.almacen.instantanea();
    check("6. campos de propiedad en la petición: la importación sigue siendo al catálogo maestro (201)", r.status === 201, r.crudo.slice(0, 300));
    check("6. …todo lo creado es MAESTRO y sin colegio", [...s.nodos, ...s.ejercicios, ...s.procedimientos].every((f) => f.institucionId === null && (f.ambito === undefined || f.ambito === "MAESTRO")) && s.ejercicios.length > 0);
    check("6. …ningún id de la petición se usa", !JSON.stringify(s).includes("paq-forzado") && !JSON.stringify(s).includes("colegio-ajeno-1") && !JSON.stringify(s).includes("otro-usuario"));
    check("6. …el autor es el de la sesión", s.paquetes.every((p) => p.importadoPorId === undefined || p.importadoPorId === SUPER.usuarioId) && JSON.stringify(s).includes(SUPER.usuarioId));
  }
  for (const [nombre, metadata] of [
    ["institucion_id = colegio", { institucion_id: "colegio-ajeno-1" }],
    ["es_catalogo_maestro = false", { es_catalogo_maestro: false }],
  ]) {
    const e = entorno();
    const antes = contenido(e.almacen);
    const t = texto(paquete({ metadata }));
    const r = await imp(confirmada(t), e.deps);
    // Lo corta la lectura estructural (estructura_invalida) o, si pasara, la
    // comprobación R5 del importador (institucion_no_admitida).
    check(`6. paquete con ${nombre} → 422, nada importado`, r.status === 422 && ["estructura_invalida", "institucion_no_admitida"].includes(r.cuerpo?.importacion?.codigo) && contenido(e.almacen) === antes, `${r.status} ${r.cuerpo?.importacion?.codigo}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · C. JSON mal formado, tipo de contenido y tamaño");
{
  // 7. JSON mal formado.
  const malos = [
    ["llave sin cerrar", "{"],
    ["texto", "no es json"],
    ["array en la raíz", "[]"],
    ["null", "null"],
    ["cadena", "\"hola\""],
    ["número", "42"],
    ["coma final", "{\"a\":1,}"],
    ["UTF-8 inválido", new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d])],
  ];
  for (const [nombre, cuerpo] of malos) {
    for (const [op, h] of [["previsualizar", prev], ["importar", imp]]) {
      const e = entorno();
      const antes = todo(e.almacen);
      const r = await h(peticion(cuerpo, { cabeceras: { [CABECERA_CONFIRMACION]: sha(cuerpo) } }), e.deps);
      check(
        `7. ${op}: ${nombre} → 400 json_invalido, sin validar ni escribir`,
        r.status === 400 && r.cuerpo?.error?.codigo === "json_invalido" && e.validar.llamadas.length === 0 && todo(e.almacen) === antes,
        `${r.status} ${r.crudo.slice(0, 120)}`,
      );
    }
  }
  {
    const e = entorno();
    const r = await prev(peticion("{\"x\": " + "\"" + CENTINELA + "\" ,,}"), e.deps);
    check("7. el error de JSON no cita el contenido ni el analizador", r.status === 400 && !r.crudo.includes(CENTINELA) && !/position|token|Unexpected/i.test(r.crudo));
  }
  {
    const e = entorno();
    const r = await prev(peticion(""), e.deps);
    check("7. cuerpo vacío → 400 cuerpo_vacio", r.status === 400 && r.cuerpo?.error?.codigo === "cuerpo_vacio");
  }
  // Tipo de contenido.
  for (const tipo of [null, "text/plain", "multipart/form-data; boundary=x", "application/x-www-form-urlencoded", "application/jsonp"]) {
    const e = entorno();
    const r = await prev(peticion(texto(paquete()), { tipo }), e.deps);
    check(`7. Content-Type ${JSON.stringify(tipo)} → 415`, r.status === 415 && e.validar.llamadas.length === 0);
  }
  {
    const e = entorno();
    const r = await prev(peticion(texto(paquete()), { tipo: "Application/JSON; charset=utf-8" }), e.deps);
    check("7. application/json con charset (mayúsculas) se acepta", r.status === 200);
  }

  // 8. Tamaño.
  {
    const e = entorno();
    const r = await imp(peticion("{}", { cabeceras: { "content-length": String(MAX_ENTRADA_MOTOR + 1) } }), e.deps);
    check("8. Content-Length declarado por encima del máximo → 413 (sin leer)", r.status === 413 && r.cuerpo?.error?.codigo === "entrada_demasiado_grande");
  }
  {
    const e = entorno();
    const r = await imp(peticion("{}", { cabeceras: { "content-length": "abc" } }), e.deps);
    check("8. Content-Length no numérico → 413", r.status === 413);
  }
  {
    const grande = `{"relleno":"${"a".repeat(MAX_ENTRADA_MOTOR)}"}`;
    for (const [op, h] of [["previsualizar", prev], ["importar", imp]]) {
      const e = entorno();
      const antes = todo(e.almacen);
      const r = await h(peticion(grande, { cabeceras: { [CABECERA_CONFIRMACION]: sha(grande) } }), e.deps);
      check(`8. ${op}: cuerpo de ${(grande.length / 1048576).toFixed(2)} MiB sin Content-Length → 413 leyendo con tope`, r.status === 413 && e.validar.llamadas.length === 0 && todo(e.almacen) === antes);
    }
  }
  {
    // Content-Length que miente: el tope se aplica a lo leído.
    const e = entorno({ maxBytes: 64 });
    const cuerpo = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(`{"a":"${"b".repeat(200)}"}`));
        c.close();
      },
    });
    const req = new Request("http://local/x", { method: "POST", headers: { "content-type": "application/json", "content-length": "10" }, body: cuerpo, duplex: "half" });
    const r = await prev(req, e.deps);
    check("8. Content-Length menor que el cuerpo real → 413 igualmente", r.status === 413);
  }
  {
    const e = entorno({ maxBytes: MAX_ENTRADA_MOTOR * 10 });
    const grande = `{"relleno":"${"a".repeat(MAX_ENTRADA_MOTOR)}"}`;
    check("8. `maxBytes` no puede subir el tope por encima de MAX_ENTRADA_MOTOR", (await prev(peticion(grande), e.deps)).status === 413);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · D. Previsualización");
{
  // 11. No escribe nada (con almacén y sin él).
  const e = entorno();
  const antes = todo(e.almacen);
  const t = texto(paquete());
  const r = await prev(peticion(t), e.deps);
  const v = r.cuerpo?.previsualizacion;
  check("11. previsualizar → 200 importable", r.status === 200 && v?.estado === "importable", r.crudo.slice(0, 300));
  check("11. previsualizar NO escribe en el almacén (ni intento, ni contenido)", todo(e.almacen) === antes);
  check("11. …y la llamada al validador es la del puente (una vez, con los bytes)", e.validar.llamadas.length === 1 && sha(Buffer.from(e.validar.llamadas[0].paquete)) === sha(t));
  check("C. informe: identidad (capítulo y competencia)", v?.identidad?.capituloId === "SINT-CAP-07" && v?.identidad?.competenciaId === "COMP_SINT_ALG" && v?.identidad?.origen === "CATALOGO", JSON.stringify(v?.identidad));
  check("C. informe: grado, ciclo, rama, tema y código", v?.unidad?.grado === "1.º Grado" && v?.unidad?.ciclo === "Ciclo VI" && v?.unidad?.rama === "Álgebra" && v?.unidad?.tema === "Tema sintético de ecuaciones" && v?.unidad?.codigoPaquete === "SEC-1-ALG-CAP07-V2_2", JSON.stringify(v?.unidad));
  check("C. informe: motor (sin motor)", v?.motor?.tieneMotor === false && v?.motor?.motorId === null && v?.motor?.motor === null, JSON.stringify(v?.motor));
  check("C. informe: conteos", v?.conteos?.metodos === 1 && v?.conteos?.procedimientos === 1 && v?.conteos?.ejercicios === 1, JSON.stringify(v?.conteos));
  check("C. informe: validación (ejecutada, ok, nº de errores y advertencias)", v?.validacion?.ejecutada === true && v?.validacion?.ok === true && v?.validacion?.errores === 0 && v?.validacion?.advertencias === 0);
  check("C. informe: efecto = nueva_unidad, versión siguiente 1", v?.efecto?.tipo === "nueva_unidad" && v?.efecto?.versionSiguiente === 1, JSON.stringify(v?.efecto));
  check("C. informe: trae el sha256 para confirmar", v?.sha256 === sha(t));
  check("C. informe: sin contenido del paquete", !r.crudo.includes(CENTINELA) && !r.crudo.includes("x + 5 = 12"));
  check("C. respuesta no cacheable", r.cabeceras.get("cache-control") === "no-store");

  // Sin almacén (situación actual): describe, efecto desconocido.
  const e2 = entorno({ almacen: null });
  const r2 = await prev(peticion(t), e2.deps);
  check("11. sin almacén (esquema sin aprobar) la previsualización funciona; efecto «desconocido»", r2.status === 200 && r2.cuerpo?.previsualizacion?.estado === "importable" && r2.cuerpo?.previsualizacion?.efecto?.tipo === "desconocido");

  // Tras importar: nueva versión / idéntico.
  const e3 = entorno();
  await imp(confirmada(t), e3.deps);
  const r3 = await prev(peticion(t), e3.deps);
  check("C. mismo archivo ya importado → duplicado / efecto «identico»", r3.status === 200 && r3.cuerpo?.previsualizacion?.estado === "duplicado" && r3.cuerpo?.previsualizacion?.efecto?.tipo === "identico");
  const corr = texto(paquete({ tema: "Tema sintético de ecuaciones (corregido)" }));
  const antes3 = todo(e3.almacen);
  const r4 = await prev(peticion(corr), e3.deps);
  check("C. corrección → efecto «nueva_version» 1 → 2", r4.cuerpo?.previsualizacion?.efecto?.tipo === "nueva_version" && r4.cuerpo?.previsualizacion?.efecto?.versionVigente === 1 && r4.cuerpo?.previsualizacion?.efecto?.versionSiguiente === 2, JSON.stringify(r4.cuerpo?.previsualizacion?.efecto));
  check("11. previsualizar una corrección tampoco escribe", todo(e3.almacen) === antes3);

  // S2: la unidad se publica (desde el editor); una corrección queda en borrador y otra encima es un conflicto.
  const e5 = entorno();
  await imp(confirmada(t), e5.deps);
  const nodo5 = e5.almacen.instantanea().nodos[0];
  e5.almacen.sembrar("nodos", { ...nodo5, estado: "PUBLICADO" });
  const rS2a = await imp(confirmada(corr), e5.deps);
  check("S2. corrección de una unidad PUBLICADA → 201, pendientePublicacion: true", rS2a.status === 201 && rS2a.cuerpo?.importacion?.pendientePublicacion === true && rS2a.cuerpo?.importacion?.version === 2, rS2a.crudo.slice(0, 200));
  const corr2 = texto(paquete({ tema: "Tema sintético de ecuaciones (otra)" }));
  const rS2b = await imp(confirmada(corr2), e5.deps);
  check("S2. otra corrección con una pendiente → 409 correccion_pendiente, sin detalles internos", rS2b.status === 409 && rS2b.cuerpo?.importacion?.codigo === "correccion_pendiente" && !/prisma|stack|select /i.test(rS2b.crudo), rS2b.crudo.slice(0, 200));

  // Paquete no importable: la previsualización lo cuenta, no escribe.
  const e4 = entorno({
    validar: validadorFalso(() => ({ ok: false, importable: false, errores: [{ codigo: "respuesta_incorrecta", ruta: "$.ejercicios[0]", mensaje: "la respuesta no coincide", componente: "T2" }], resumen: { errores: 1, advertencias: 0 } })),
  });
  const antes4 = todo(e4.almacen);
  const r5 = await prev(peticion(t), e4.deps);
  check("C. paquete con errores → 200 rechazado con el nº y la lista de errores", r5.status === 200 && r5.cuerpo?.previsualizacion?.estado === "rechazado" && r5.cuerpo?.previsualizacion?.validacion?.errores === 1 && r5.cuerpo?.previsualizacion?.errores?.[0]?.codigo === "respuesta_incorrecta", r5.crudo.slice(0, 300));
  check("11. …y no escribe ni el intento", todo(e4.almacen) === antes4);
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · E. Importación con confirmación");
{
  const t = texto(paquete());
  {
    const e = entorno({ almacen: null });
    const r = await imp(confirmada(t), e.deps);
    check("D. sin almacén (esquema sin aprobar) → 503 persistencia_no_disponible, sin validar", r.status === 503 && r.cuerpo?.error?.codigo === "persistencia_no_disponible" && e.validar.llamadas.length === 0);
  }
  {
    const e = entorno();
    const antes = todo(e.almacen);
    const r = await imp(peticion(t), e.deps);
    check("D. sin confirmación → 428, nada escrito ni validado", r.status === 428 && r.cuerpo?.error?.codigo === "confirmacion_requerida" && todo(e.almacen) === antes && e.validar.llamadas.length === 0);
    const r2 = await imp(peticion(t, { cabeceras: { [CABECERA_CONFIRMACION]: sha(texto(paquete({ tema: "otro" }))) } }), e.deps);
    check("D. confirmación de OTRO archivo → 409, nada escrito", r2.status === 409 && r2.cuerpo?.error?.codigo === "confirmacion_no_coincide" && todo(e.almacen) === antes);
    const r3 = await imp(peticion(t, { cabeceras: { [CABECERA_CONFIRMACION]: "true" } }), e.deps);
    check("D. confirmación «true» (no es el hash) → 409", r3.status === 409);
  }

  // 9 y 10. Paquetes inválidos: nada importado.
  const invalidos = [
    ["errores de validación", validadorFalso(() => ({ ok: false, importable: false, errores: [{ codigo: "respuesta_incorrecta", ruta: "$.ejercicios[0]", mensaje: "no coincide", componente: "T2" }] }))],
    ["no importable", validadorFalso(() => ({ ok: true, importable: false }))],
    ["entrada_invalida del puente", validadorFalso(() => ({ estado: "entrada_invalida", errores: [{ codigo: "contrato", ruta: "$", mensaje: "no cumple el contrato", componente: "T1" }] }))],
    ["informe de otros bytes", validadorFalso(() => ({ sha256: "0".repeat(64) }))],
  ];
  for (const [nombre, validar] of invalidos) {
    const e = entorno({ validar });
    const antes = contenido(e.almacen);
    const r = await imp(confirmada(t), e.deps);
    check(`9/10. ${nombre} → no importado (${r.status} ${r.cuerpo?.importacion?.estado})`, [422, 500].includes(r.status) && r.cuerpo?.importacion?.estado !== "importado" && contenido(e.almacen) === antes);
  }
  {
    const e = entorno();
    const antes = contenido(e.almacen);
    const roto = paquete();
    delete roto.unidad;
    const tr = texto(roto);
    const r = await imp(confirmada(tr), e.deps);
    check("9. estructura que el importador no puede leer → 422, nada importado", r.status === 422 && contenido(e.almacen) === antes, `${r.status} ${r.cuerpo?.importacion?.codigo}`);
  }

  // Importación correcta.
  const e = entorno();
  const r1 = await imp(confirmada(t), e.deps);
  const i1 = r1.cuerpo?.importacion;
  check("D. importar confirmado → 201 importado, versión 1", r1.status === 201 && i1?.estado === "importado" && i1?.version === 1, r1.crudo.slice(0, 300));
  const s1 = e.almacen.instantanea();
  const v1 = s1.paquetes.find((p) => p.version === 1);
  check("D. el contenido importado queda en BORRADOR", s1.ejercicios.length > 0 && s1.ejercicios.every((x) => x.estado === "BORRADOR"), JSON.stringify(s1.ejercicios.map((x) => x.estado)));

  // 12. Reimportar idéntico: no-op.
  const antes = todo(e.almacen);
  const r2 = await imp(confirmada(t), e.deps);
  check("12. reimportar el mismo archivo → 200 duplicado", r2.status === 200 && r2.cuerpo?.importacion?.estado === "duplicado");
  check("12. …y no cambia nada (ni un intento nuevo)", todo(e.almacen) === antes);

  // 13. Corrección → nueva versión.
  const corr = texto(paquete({ tema: "Tema sintético de ecuaciones (corregido)", respuesta: "7" }));
  const r3 = await imp(confirmada(corr), e.deps);
  check("13. corrección → 201 versión 2 que apunta a la 1", r3.status === 201 && r3.cuerpo?.importacion?.version === 2 && r3.cuerpo?.importacion?.versionAnteriorId === v1?.id, r3.crudo.slice(0, 300));

  // 14. La versión anterior sigue intacta (salvo dejar de ser la vigente).
  const s2 = e.almacen.instantanea();
  const v1b = s2.paquetes.find((p) => p.id === v1?.id);
  // Sólo cambian los dos campos de ciclo de vida: deja de ser la vigente y anota cuándo.
  const historico = ({ vigente, reemplazadoEn, ...resto }) => resto;
  check("14. la versión 1 sigue existiendo, igual (salvo vigente/reemplazadoEn)", v1b && JSON.stringify(historico(v1b)) === JSON.stringify(historico(v1)));
  check("14. …ya no es la vigente y anota cuándo se reemplazó", v1.vigente === true && v1b.vigente === false && v1.reemplazadoEn === null && v1b.reemplazadoEn instanceof Date);
  check("14. no se borró ninguna fila (todas las de antes siguen)", Object.keys(s1).every((tabla) => s1[tabla].every((f) => s2[tabla].some((g) => g.id === f.id))));
  check("14. una sola versión vigente", s2.paquetes.filter((p) => p.vigente).length === 1);

  // 15. Fallo a mitad → reversión completa.
  for (const op of ["crearEjercicio", "crearPaquete", "marcarVigente"]) {
    const ef = entorno({ almacen: crearAlmacenMemoria({ fallos: { [op]: 1 } }) });
    const antesF = contenido(ef.almacen);
    const rf = await imp(confirmada(t), ef.deps);
    check(`15. fallo en ${op} → no importado y reversión completa`, rf.cuerpo?.importacion?.estado !== "importado" && rf.status >= 500 && contenido(ef.almacen) === antesF, `${rf.status} ${rf.crudo.slice(0, 200)}`);
  }
  {
    // Un fallo en la corrección deja la versión 1 vigente e intacta.
    const ef = entorno();
    await imp(confirmada(t), ef.deps);
    const antesF = contenido(ef.almacen);
    const almacen = ef.almacen;
    const original = almacen.transaccion.bind(almacen);
    almacen.transaccion = (fn) => original(async (tx) => {
      await fn(tx);
      throw new Error("fallo inyectado tras escribir C:\\Users\\secreto\\x.json");
    });
    const rf = await imp(confirmada(corr), ef.deps);
    almacen.transaccion = original;
    // Sólo queda el registro del intento FALLIDO (historial de intentos T6), no contenido.
    check("15. corrección que falla al final → reversión: el contenido y la versión vigente quedan como estaban", contenido(ef.almacen) === antesF, rf.crudo.slice(0, 200));
    check("15. …el intento queda registrado como FALLIDO (sin contenido)", ef.almacen.instantanea().paquetes.some((x) => x.estado === "FALLIDO"));
    check("15. …respuesta 5xx sin la ruta ni el mensaje interno", rf.status >= 500 && !rf.crudo.includes("secreto") && !rf.crudo.includes("C:\\"));
  }
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · F. Saneamiento y auditoría");
{
  const PELIGROS = [CENTINELA, "C:\\Users", "/home/", "/var/", "postgresql://", "DATABASE_URL", "contrasena-secreta", "    at ", "node:internal", ".ts:"];
  const fuga = (s) => PELIGROS.filter((p) => s.includes(p));
  const t = texto(paquete());

  const escenarios = [
    ["validador que lanza con ruta, URL y traza", validadorFalso(() => Object.assign(new Error(`fallo en C:\\Users\\Administrator\\catalogo.json DATABASE_URL=postgresql://u:contrasena-secreta@h/db ${CENTINELA}`), { stack: "Error\n    at x (C:\\Users\\a.ts:1:1)\n    at node:internal/y" }))],
    ["fallo_ejecucion con rutas en el mensaje", validadorFalso(() => ({ estado: "fallo_ejecucion", fallo: { tipo: "proceso", mensaje: `python falló en /home/app/.venv/bin/python ${CENTINELA} postgresql://u:contrasena-secreta@h`, reintentable: false } }))],
    ["errores con rutas de archivo", validadorFalso(() => ({ ok: false, importable: false, errores: [{ codigo: "catalogo", ruta: "C:\\Users\\x\\catalogo.json", mensaje: "no se pudo leer C:\\Users\\x\\catalogo.json ni /var/data/catalogo.json", componente: "T3" }] }))],
  ];
  for (const [nombre, validar] of escenarios) {
    for (const [op, h] of [["previsualizar", prev], ["importar", imp]]) {
      const e = entorno({ validar });
      const r = await h(op === "importar" ? confirmada(t) : peticion(t), e.deps);
      const todoTexto = r.crudo + JSON.stringify(e.auditoria) + JSON.stringify(e.registros);
      check(`18. ${op}: ${nombre} → sin rutas, trazas, credenciales ni contenido`, fuga(todoTexto).length === 0, `${r.status} filtra: ${fuga(todoTexto).join(", ")} :: ${r.crudo.slice(0, 200)}`);
      check(`18. ${op}: ${nombre} → error con forma fija`, r.status >= 400 || r.cuerpo?.previsualizacion?.estado === "rechazado");
    }
  }
  {
    // Fallo del almacén con un mensaje sensible.
    const almacen = crearAlmacenMemoria({ fallos: { crearEjercicio: () => new Error(`duplicate key ${CENTINELA} at postgresql://u:contrasena-secreta@db.local`) } });
    const e = entorno({ almacen });
    const r = await imp(confirmada(t), e.deps);
    const todoTexto = r.crudo + JSON.stringify(e.auditoria) + JSON.stringify(e.registros);
    check("18. fallo del almacén con texto sensible → no sale", fuga(todoTexto).length === 0 && r.status >= 500, `filtra: ${fuga(todoTexto)} :: ${r.crudo.slice(0, 200)}`);
  }
  {
    // El puente REAL sin configurar: sin catálogo ni Python (lo que pasaría hoy en Vercel con la bandera activada).
    const validar = crearValidadorCurricular(leerConfiguracion({ INGESTA_PYTHON: path.join("no-existe", "python-t7.exe") }, RAIZ));
    for (const [op, h] of [["previsualizar", prev], ["importar", imp]]) {
      const e = entorno({ validar });
      const antes = contenido(e.almacen);
      const r = await h(op === "importar" ? confirmada(t) : peticion(t), e.deps);
      const cuerpo = r.cuerpo?.previsualizacion ?? r.cuerpo?.importacion;
      check(`18. ${op} con el puente REAL sin configurar (sin catálogo ni Python) → 5xx, mensaje fijo, sin rutas`, r.status >= 500 && cuerpo?.codigo === "validacion_no_disponible" && cuerpo?.mensaje === "La validación curricular no está disponible en este momento." && !r.crudo.includes("python-t7") && !r.crudo.includes(RAIZ) && fuga(r.crudo).length === 0, `${r.status} ${r.crudo.slice(0, 200)}`);
      check(`18. ${op} con el puente REAL sin configurar (sin catálogo ni Python) → nada importado`, contenido(e.almacen) === antes);
    }
  }
  check("18. sanear quita rutas Windows", !sanear("leer C:\\Users\\a\\b.json falló").includes("C:\\"));
  check("18. sanear quita rutas UNC", !sanear("en \\\\servidor\\share\\x").includes("servidor"));
  check("18. sanear quita rutas POSIX", !sanear("abrir /home/app/x.json").includes("/home"));
  check("18. sanear quita líneas de traza", !sanear("Error: x\n    at f (a.js:1:1)").includes("at f"));
  check("18. sanear limita la longitud", sanear("x".repeat(5000)).length <= 300);
  check("18. sanear conserva «1/2» y rutas JSON", sanear("respuesta 1/2 en $.ejercicios[0]") === "respuesta 1/2 en $.ejercicios[0]");
  {
    const muchos = Array.from({ length: 500 }, (_, i) => ({ codigo: "x", ruta: `$.ejercicios[${i}]`, mensaje: "m", componente: "T2" }));
    const e = entorno({ validar: validadorFalso(() => ({ ok: false, importable: false, errores: muchos })) });
    const r = await prev(peticion(t), e.deps);
    check(`18. la lista de errores se limita a ${MAX_HALLAZGOS} y dice cuántos se omitieron`, r.cuerpo?.previsualizacion?.errores?.length === MAX_HALLAZGOS && r.cuerpo?.previsualizacion?.erroresOmitidos === 500 - MAX_HALLAZGOS && r.cuerpo?.previsualizacion?.validacion?.errores === 500);
  }

  // Auditoría.
  {
    const e = entorno();
    await prev(peticion(t), e.deps);
    await imp(confirmada(t), e.deps);
    await imp(confirmada(t), e.deps);
    const [a, b, c] = e.auditoria;
    const CLAVES = ["capituloId", "codigo", "codigoPaquete", "competenciaId", "cuando", "estado", "operacion", "origenCapitulo", "sha256", "usuarioId", "version"].join();
    check("F. un evento por operación (previsualizar, importar, duplicado)", e.auditoria.length === 3 && a.operacion === "previsualizar" && b.operacion === "importar" && c.estado === "duplicado");
    check("F. el evento trae SUPERADMIN, operación, identidad, hash, estado y fecha", a.usuarioId === SUPER.usuarioId && a.sha256 === sha(t) && a.capituloId === "SINT-CAP-07" && a.competenciaId === "COMP_SINT_ALG" && b.estado === "importado" && b.version === 1 && b.cuando instanceof Date);
    check("F. el evento tiene SÓLO metadatos (claves fijas, sin contenido)", e.auditoria.every((x) => Object.keys(x).sort().join() === CLAVES) && !JSON.stringify(e.auditoria).includes(CENTINELA) && !JSON.stringify(e.auditoria).includes("x + 5"));
    const er = entorno({ validar: validadorFalso(() => ({ ok: false, importable: false, errores: [{ codigo: "respuesta_incorrecta", ruta: "$", mensaje: "m", componente: "T2" }] })) });
    await imp(confirmada(t), er.deps);
    check("F. un rechazo se audita con su categoría", er.auditoria.length === 1 && er.auditoria[0].estado === "rechazado" && er.auditoria[0].codigo === "validacion_con_errores");
    const ei = entorno({ validar: validadorFalso(() => new Error("x")) });
    await imp(confirmada(t), ei.deps);
    check("F. un error interno se audita como fallido/error_interno", ei.auditoria.length === 1 && ei.auditoria[0].estado === "fallido" && ei.auditoria[0].codigo === "error_interno");
  }
  {
    const e = entorno({ auditar: async () => { throw new Error("BD de auditoría caída postgresql://u:contrasena-secreta@h"); } });
    const r = await imp(confirmada(t), e.deps);
    check("F. si la auditoría falla, la importación ya confirmada responde igual (201) y sin filtrar", r.status === 201 && fuga(r.crudo + JSON.stringify(e.registros)).length === 0);
    check("F. …y queda un registro operativo sin detalle", e.registros.some((x) => x.evento === "auditoria_ingesta_fallida"));
  }
  {
    const e = entorno({ usuario: { usuarioId: "usuario-docente-1", rol: "DOCENTE" } });
    await imp(confirmada(t), e.deps);
    check("F. los rechazos de la puerta (401/403/503/4xx) no escriben auditoría (no se puede inundar la tabla sin ser SUPERADMIN)", e.auditoria.length === 0);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · G. Protección frente a la semilla (pura y estática; la real, en PGlite §S)");
{
  // Lo que crea el importador lleva la marca.
  const e = entorno();
  await imp(confirmada(texto(paquete())), e.deps);
  const s = e.almacen.instantanea();
  check("16. todo ejercicio importado lleva la marca que la semilla respeta", s.ejercicios.length > 0 && s.ejercicios.every(esEjercicioImportado));
  check("16. todo tema importado tiene clave cneb:", s.nodos.length > 0 && s.nodos.every((n) => esClaveImportada(n.clave)));
  check("16. un ejercicio de la semilla NO cuenta como importado", !esEjercicioImportado({ metadatos: { nivelMotor: 1 }, informeValidacion: null }) && !esEjercicioImportado({ metadatos: null }) && !esEjercicioImportado({}));
  check("16. ni con metadatos de forma rara", !esEjercicioImportado({ metadatos: ["ingesta"] }) && !esEjercicioImportado({ metadatos: "ingesta" }));
  check("16. con paqueteId (esquema adoptado) sí cuenta", esEjercicioImportado({ paqueteId: "paq-1", metadatos: null }));

  const semilla = leer("prisma/seed.ts");
  const claves = [...semilla.matchAll(/clave:\s*"([^"]+)"/g)].map((m) => m[1]);
  check(`16. ninguna clave de tema de la semilla (${claves.length}) cae en el espacio cneb:`, claves.length > 5 && !claves.some(esClaveImportada));
  const iGuarda = semilla.indexOf("esEjercicioImportado(existente)");
  const iUpdate = semilla.indexOf("prisma.ejercicio.update(");
  check("16. la semilla comprueba la marca ANTES de actualizar un ejercicio", iGuarda > 0 && iUpdate > iGuarda);
  check("16. la semilla lee metadatos e informeValidacion para decidir", /select:\s*\{\s*id:\s*true,\s*metadatos:\s*true,\s*informeValidacion:\s*true\s*\}/.test(semilla));
  check("16. la semilla aborta si una clave suya cayera en cneb:", semilla.includes("clavesSemilla.some(esClaveImportada)"));
  check("16. la semilla no borra ejercicios ni temas ni paquetes", !/(ejercicio|nodoConocimiento|paqueteCurricular|plantillaEjercicio|procedimiento)\.(delete|deleteMany)\(/.test(semilla));
  check("16. la semilla no usa updateMany sobre ejercicios ni temas", !/(ejercicio|nodoConocimiento)\.updateMany\(/.test(semilla));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · H. Comprobaciones estáticas: rutas, bandera y cableado");
{
  for (const op of ["previsualizar", "importar"]) {
    const ruta = leer(`app/api/admin/ingesta/${op}/route.ts`);
    const iPuerta = ruta.indexOf("await exigirSuperadmin()");
    const iManejador = ruta.search(/return manejar(Previsualizacion|Importacion)\(/);
    check(`17. ${op}/route.ts: exigirSuperadmin() antes del manejador`, iPuerta > 0 && iManejador > iPuerta && /if \(!permiso\.ok\) return permiso\.respuesta;/.test(ruta));
    check(`17. ${op}/route.ts: sólo POST (nada de GET/PUT/DELETE)`, /export async function POST\(/.test(ruta) && !/export (async )?function (GET|PUT|PATCH|DELETE)\b/.test(ruta));
    check(`17. ${op}/route.ts: runtime nodejs, dinámica`, ruta.includes('runtime = "nodejs"') && ruta.includes('dynamic = "force-dynamic"'));
    check(`5. ${op}/route.ts: el usuario sale de la sesión (permiso.quien), no de la petición`, ruta.includes("permiso.quien.usuarioId") && !/req\.(json|formData|headers)|searchParams/.test(ruta));
  }
  const sinComentarios = (s) => s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  const servidor = leer("lib/ingesta/admin-servidor.ts");
  check("B. admin-servidor: server-only", servidor.includes('import "server-only"'));
  check("B. admin-servidor: la bandera sale de process.env con el analizador estricto", servidor.includes("ingestaHabilitada(process.env)"));
  check("D. admin-servidor: almacén null hasta adoptar el esquema (sin `as any`)", /const ALMACEN: AlmacenImportacion \| null = null;/.test(servidor) && !/as any|as unknown as/.test(sinComentarios(servidor)));
  check("D. admin-servidor: sin SQL a mano", !/\$queryRaw|\$executeRaw/.test(sinComentarios(servidor)));
  const manejador = leer("lib/ingesta/admin-importacion.ts");
  check("B. el manejador no lee opciones, rol ni colegio de la petición", !/searchParams|formData|\.json\(\)|get\("x-rol|institucion/i.test(manejador.replace(/institucionId: null/g, "").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")));
  check("B. el manejador no registra contenido (sin console.*)", !/console\./.test(manejador));

  // La bandera no está activada en ningún archivo del repositorio.
  const archivos = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: RAIZ, encoding: "utf8" }).split("\n").filter(Boolean);
  const permitidos = new Set(["lib/ingesta/admin-importacion.ts", "lib/ingesta/admin-servidor.ts", "qa/ingesta-admin.mjs", "ingesta/T7_IMPORTACION_ADMIN.md", "app/api/admin/ingesta/previsualizar/route.ts", "app/api/admin/ingesta/importar/route.ts"]);
  // Documentos que pueden NOMBRAR la bandera pero no activarla (siguen sujetos
  // a la comprobación de activación de abajo).
  const soloMencion = new Set(["ingesta/T8_PLAN_TECNICO.md"]);
  const conBandera = [];
  const activada = [];
  for (const f of archivos) {
    if (f.startsWith("node_modules/") || /\.(png|jpe?g|gif|ico|webp|woff2?|pdf|zip)$/i.test(f)) continue;
    let s;
    try {
      s = readFileSync(path.join(RAIZ, f), "utf8");
    } catch {
      continue;
    }
    if (!s.includes(BANDERA_INGESTA)) continue;
    conBandera.push(f);
    if (/INGESTA_CURRICULAR_HABILITADA\s*[=:]\s*["']?true/i.test(s) && !permitidos.has(f)) activada.push(f);
  }
  check(`4. ningún archivo del repositorio (${archivos.length}) activa la bandera`, activada.length === 0, activada.join(", "));
  check("4. la bandera sólo aparece en los archivos de T7", conBandera.every((f) => permitidos.has(f) || soloMencion.has(f)), conBandera.filter((f) => !permitidos.has(f) && !soloMencion.has(f)).join(", "));
  // `.env.example` (plantilla ya versionada) es el único permitido; la comprobación
  // de arriba ya garantiza que no activa la bandera.
  check("4. ningún archivo .env* (salvo .env.example) versionado ni pendiente de versionar", !archivos.some((f) => /(^|\/)\.env/.test(f) && !/(^|\/)\.env\.example$/.test(f)));
  check("4. nada usa NEXT_PUBLIC_ para la ingesta", !archivos.some((f) => !f.startsWith("node_modules/") && f !== "qa/ingesta-admin.mjs" && /\.(ts|tsx|js|mjs|json)$/.test(f) && readFileSync(path.join(RAIZ, f), "utf8").includes("NEXT_PUBLIC_INGESTA")));
  // T8 (revisión curricular): /admin/revision YA existe, pero sólo revisa y valida.
  // Lo que T7 protegía sigue igual: ni la página, ni su ruta, ni sus módulos
  // alcanzan la importación ni la publicación, ni miran la bandera.
  const revision = archivos.filter((f) => /^(app\/admin\/revision|app\/api\/admin\/revision|components\/admin\/revision|lib\/revision)\//.test(f) && /\.(tsx?|jsx?)$/.test(f));
  check("A. /admin/revision existe y no importa ni publica (sin importador, sin flujo T7, sin bandera)", revision.length > 0 && revision.every((f) => !/lib\/ingesta\/(importador|admin-|almacen)|INGESTA_CURRICULAR_HABILITADA|publicarCorreccionPendiente/.test(readFileSync(path.join(RAIZ, f), "utf8"))), revision.join(", "));
  check("A. ninguna página ni componente de cliente importa el flujo", !archivos.some((f) => /\.(tsx?|jsx?)$/.test(f) && !f.startsWith("qa/") && !f.startsWith("lib/ingesta/") && !f.startsWith("app/api/admin/ingesta/") && /lib\/ingesta\/admin-/.test(readFileSync(path.join(RAIZ, f), "utf8"))));
}

console.log(`\nIngesta T7 (manejador admin, sin base de datos): ${ok} correctas, ${fallos.length} fallidas`);
if (fallos.length) {
  for (const f of fallos) console.log(`  ✗ ${f}`);
  process.exit(1);
}
