// T6.2 — VERIFICACIÓN DEL BORRADOR DE MIGRACIÓN EN UN POSTGRESQL DESECHABLE (PGlite).
//
//   INGESTA_PGLITE_DIR=<carpeta FUERA del proyecto con node_modules/@electric-sql/{pglite,pglite-socket}> \
//   node --experimental-strip-types --no-warnings qa/ingesta-bd-pglite.mjs
//
// Qué es y qué NO es:
//
//   · PGlite es PostgreSQL compilado a WebAssembly, EN MEMORIA, dentro de este
//     proceso. No hay red: el servidor de protocolo (pglite-socket) escucha sólo
//     en 127.0.0.1 con un puerto efímero y desaparece al terminar.
//   · NUNCA lee DATABASE_URL ni ninguna credencial: la única URL que usa es la de
//     ese servidor local, construida aquí. No toca Supabase ni producción.
//   · Prisma REAL (el cliente generado del esquema del borrador por
//     `qa/ingesta-tipos-prisma.mjs`) habla con él por el protocolo de PostgreSQL.
//   · LÍMITES: todas las conexiones comparten UNA sesión de PGlite. Por eso NO
//     se prueba concurrencia real entre sesiones (bloqueo consultivo entre dos
//     transacciones, aislamiento). La versión es la de PGlite (PostgreSQL 17+),
//     no necesariamente la de Supabase. Los roles de Supabase se EMULAN.
//
// T7 · Sección S: la semilla REAL (`prisma/seed.ts`, como en `vercel-build`)
// contra otra base PGlite desechable, para comprobar que no toca el contenido
// importado (prueba 16 de T7).
//
// Sin INGESTA_PGLITE_DIR, la prueba se OMITE (código 0) y lo dice: no instala
// nada ni añade dependencias al proyecto.

import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { crearAlmacenPrisma, restriccionDeP2002 } from "../lib/ingesta/almacen-prisma.ts";
import { descartarCorreccionPendiente, importarPaqueteCurricular, publicarCorreccionPendiente } from "../lib/ingesta/importador.ts";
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
const ver = (r) => JSON.stringify({ estado: r.estado, codigo: r.codigo, errores: r.errores?.slice(0, 2) });
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── Entorno ─────────────────────────────────────────────────────────────────

const DIR = process.env.INGESTA_PGLITE_DIR;
if (!DIR) {
  console.log("\nT6.2 · PGlite: OMITIDA — falta INGESTA_PGLITE_DIR (carpeta fuera del proyecto con @electric-sql/pglite y pglite-socket).");
  process.exit(0);
}
const dirAbs = path.resolve(DIR);
if (dirAbs === RAIZ || dirAbs.startsWith(RAIZ + path.sep)) {
  console.log("✗ INGESTA_PGLITE_DIR debe estar FUERA del proyecto (no se añaden dependencias al repositorio).");
  process.exit(1);
}
const req = createRequire(path.join(dirAbs, "noop.js"));
const { PGlite } = req("@electric-sql/pglite");
const { PGLiteSocketServer } = req("@electric-sql/pglite-socket");
const versionPglite = JSON.parse(readFileSync(path.join(dirAbs, "node_modules", "@electric-sql", "pglite", "package.json"), "utf8")).version;

const CLIENTE_BORRADOR = path.join(RAIZ, "node_modules", ".cache", "ingesta-t6-prisma", "cliente");
if (!existsSync(CLIENTE_BORRADOR)) {
  console.log("✗ Falta el cliente Prisma del borrador: ejecuta antes `npm run qa:ingesta-tipos-prisma`.");
  process.exit(1);
}
const { PrismaClient } = createRequire(import.meta.url)(CLIENTE_BORRADOR);

// ── Datos sintéticos (misma forma que qa/ingesta-importador.mjs) ────────────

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
  capitulos: [
    { id: "SINT-CAP-07", competencia_ids: ["COMP_SINT_ALG", "COMP_SINT_NUM"], grado: "1.º Grado", rama: "Álgebra" },
    { id: "SINT-CAP-08", competencia_ids: ["COMP_SINT_ALG"], grado: "1.º Grado", rama: "Álgebra" },
    // S2: unidad propia para la corrección de una unidad publicada.
    { id: "SINT-CAP-09", competencia_ids: ["COMP_SINT_ALG"], grado: "1.º Grado", rama: "Álgebra" },
  ],
};
const PISTAS = ["Observa qué operación acompaña a la incógnita.", "Aplica la operación inversa en ambos lados.", "Comprueba el resultado en la ecuación original."];

/** `ej` = [enunciado, respuesta]; `plantilla` = [enunciado con huecos, fórmula]. */
function paquete({ capitulo = "SINT-CAP-07", competencia = 0, motorId = "lineales", tema = "Tema sintético de ecuaciones", ej = ["x + 5 = 12", "7"], plantilla = ["x + {a} = {b}", "{b} - {a}"] } = {}) {
  return {
    metadata_catalogo: {
      es_catalogo_maestro: true, institucion_id: null, codigo_paquete: "SEC-1-ALG-CAP07-V2_2", version: "2.2",
      marco_curricular: CATALOGO.marco_curricular, ...(capitulo === null ? {} : { capitulo_id: capitulo }),
    },
    unidad: {
      rama_disciplinaria: "Álgebra", competencia_minedu: COMPETENCIAS[competencia].nombre, capacidades_minedu: [...CAP],
      desempeno_minedu: "Desempeño sintético de primer grado.", etapa: "Secundaria", grado_minimo: "1.º Grado", tema,
      activo_por_defecto: true, tiene_motor: motorId !== null, motor_id: motorId,
    },
    metodos: [{
      orden: 1, titulo: "Método sintético de despeje",
      explicacion_avatar: "Cuando un número resta en un lado, pasa sumando al otro. Así la igualdad se mantiene.",
      formula_katex: "x - a = b \\implies x = a + b", ejemplo_katex: "x - 4 = 6 \\implies x = 6 + 4 = 10",
      locucion_avatar: "Si a equis le quitamos cuatro y queda seis, sumamos cuatro y equis vale diez.", grafico_svg: null,
    }],
    procedimientos: [{
      orden: 1, titulo: "Procedimiento sintético", dificultad: "Básico", capacidad_asociada: CAP[2], enunciado_katex: "3(x - 1) = 9",
      grafico_svg: null, introduccion_avatar: "Vamos a resolver este ejercicio con calma.",
      pasos: [
        { orden: 1, titulo: "Paso 1", formula_katex: "3x - 3 = 9", locucion_avatar: "Aplicamos la operación inversa." },
        { orden: 2, titulo: "Paso 2", formula_katex: "3x = 12 \\implies x = 4", locucion_avatar: "Despejamos la incógnita." },
      ],
      ahora_tu: { enunciado_katex: "4(x + 1) = 20", respuesta_correcta: "4", pista: "Haz lo mismo que en el ejemplo." },
    }],
    ejercicios: [
      { orden: 1, dificultad: "Básico", capacidad_asociada: CAP[2], es_plantilla: false, enunciado_katex: ej[0], grafico_svg: null,
        respuesta_correcta: ej[1], verificado_sympy: true, pistas: PISTAS },
      { orden: 2, dificultad: "Intermedio", capacidad_asociada: CAP[2], es_plantilla: true, variables: { a: [3, 1], b: [20, 10] },
        enunciado_katex: plantilla[0], grafico_svg: null, formula_respuesta: plantilla[1], verificado_sympy: true, pistas: PISTAS },
    ],
  };
}
const texto = (p) => JSON.stringify(p);

/** Validador FALSO: informe T3 «validado» coherente con los bytes. `modo`: true (catálogo) / false (derivado). */
function validadorFalso({ conCapitulos = true } = {}) {
  return async (solicitud) => {
    const bytes = solicitud.paquete;
    const p = JSON.parse(Buffer.from(bytes).toString("utf8"));
    const comp = COMPETENCIAS.find((c) => c.nombre === p.unidad?.competencia_minedu);
    const capituloId = p.metadata_catalogo?.capitulo_id ?? null;
    const cap = CATALOGO.capitulos.find((c) => c.id === capituloId);
    return {
      estado: "validado", ok: true, importable: true, versionContrato: "2.2",
      politicaLote: solicitud.ajustes?.politicaLote ?? "revertir",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      catalogoConCapitulos: conCapitulos,
      identificacion: {
        codigoPaquete: p.metadata_catalogo?.codigo_paquete ?? null, version: "2.2", capitulo: 7, etapa: "Secundaria",
        grado: "1.º Grado", ciclo: "Ciclo VI", rama: "Álgebra", competenciaId: comp?.id ?? null, capituloId,
        capituloVerificado: conCapitulos && Boolean(cap && comp && cap.competencia_ids.includes(comp.id)),
      },
      resumen: { errores: 0, advertencias: 0, metodos: 1, procedimientos: 1, ejercicios: 2, plantillas: 1, verificacionesMatematicas: 4, combinacionesVerificadas: 6 },
      itemsInvalidos: [], errores: [], advertencias: [],
      ejecucion: { duracionMs: 1, bytesEntrada: bytes.byteLength, modo: "predeterminada", versionInforme: 1 },
    };
  };
}

// ── Base desechable ─────────────────────────────────────────────────────────

const db = await PGlite.create();
const version = (await db.query("select version() v")).rows[0].v;
console.log(`\nT6.2 · PGlite ${versionPglite} — ${version.split(" on ")[0]} (en memoria, desechable)`);

/** Código SQLSTATE de una sentencia que debe fallar; null si no falla. */
async function sqlstate(sql, params = []) {
  try {
    await db.query(sql, params);
    return null;
  } catch (e) {
    return e.code ?? "desconocido";
  }
}
const filas = async (sql, params = []) => (await db.query(sql, params)).rows;

// Emulación de Supabase: el rol que migra y con el que se conecta Prisma (dueño
// de las tablas, SIN superusuario ni BYPASSRLS), los roles de la Data API y
// `service_role` (BYPASSRLS), y un rol cualquiera sin BYPASSRLS para comprobar RLS.
await db.exec(`
  CREATE ROLE app_owner NOLOGIN NOSUPERUSER NOBYPASSRLS;
  CREATE ROLE anon NOLOGIN NOBYPASSRLS;
  CREATE ROLE authenticated NOLOGIN NOBYPASSRLS;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE ROLE app_lector NOLOGIN NOBYPASSRLS;
  GRANT USAGE, CREATE ON SCHEMA public TO app_owner;
  GRANT CREATE ON DATABASE postgres TO app_owner; -- la 1.ª migración hace CREATE SCHEMA IF NOT EXISTS (Supabase: el rol postgres lo tiene)
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, app_lector;
  ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  SET ROLE app_owner;
`);

const instantanea = async () => ({
  indices: Object.fromEntries((await filas("select indexname, indexdef from pg_indexes where schemaname='public'")).map((r) => [r.indexname, r.indexdef])),
  restricciones: Object.fromEntries((await filas("select conrelid::regclass::text || '.' || conname k, pg_get_constraintdef(oid) d from pg_constraint where connamespace='public'::regnamespace")).map((r) => [r.k, r.d])),
  columnas: Object.fromEntries((await filas("select table_name || '.' || column_name k, data_type, is_nullable, column_default from information_schema.columns where table_schema='public'")).map((r) => [r.k, [r.data_type, r.is_nullable, r.column_default]])),
});

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · P1. Migraciones existentes + borrador, aplicados como rol dueño (no superusuario)");
const dirMig = path.join(RAIZ, "prisma", "migrations");
const migraciones = readdirSync(dirMig).filter((d) => /^\d/.test(d)).sort();
let fallo = null;
for (const m of migraciones) {
  try {
    await db.exec(readFileSync(path.join(dirMig, m, "migration.sql"), "utf8"));
  } catch (e) {
    fallo = `${m}: ${e.message}`;
    break;
  }
}
check(`las ${migraciones.length} migraciones existentes se aplican en una base vacía`, fallo === null, fallo ?? "");
if (fallo) {
  console.log(`
T6.2 · PGlite: ${ok} correctas, ${fallos.length} fallidas (se detiene: sin migraciones no hay nada que verificar)`);
  process.exit(1);
}

// Datos que ya existirían antes de la migración: superadmin, materia, colegio y
// un ejercicio del catálogo PROPIO del colegio (ambito MAESTRO + institucionId).
await db.exec(`
  INSERT INTO usuarios (id, email, "passwordHash", nombre, rol, "actualizadoEn") VALUES ('usuario-superadmin-1', 'sa@ejemplo.invalid', 'x', 'SA', 'SUPERADMIN', now());
  INSERT INTO materias (id, codigo, nombre) VALUES ('materia-mat', 'MAT', 'Matemática');
  INSERT INTO instituciones (id, nombre, "actualizadoEn") VALUES ('colegio-1', 'Colegio sintético', now());
  INSERT INTO ejercicios (id, nivel, enunciado, "respuestaCorrecta", motor, ambito, "institucionId", estado)
    VALUES ('ej-colegio-1', 'BASICO', 'x + 9 = 15', '6', 'ECUACIONES_LINEALES', 'MAESTRO', 'colegio-1', 'PUBLICADO');
`);
const antes = await instantanea();
const filasAntes = await filas(`select id, enunciado, "institucionId", ambito, estado from ejercicios order by id`);

const BORRADOR = readFileSync(path.join(RAIZ, "ingesta", "bd_t5", "A_paquetes_curriculares.sql"), "utf8");
let falloBorrador = null;
try {
  await db.exec(BORRADOR);
} catch (e) {
  falloBorrador = e.message;
}
check("el borrador ingesta/bd_t5/A_paquetes_curriculares.sql se aplica sobre ellas, con datos previos", falloBorrador === null, falloBorrador ?? "");
if (falloBorrador) {
  console.log(`
T6.2 · PGlite: ${ok} correctas, ${fallos.length} fallidas (se detiene)`);
  process.exit(1);
}
const despues = await instantanea();

check("ejercicios_maestro_unico queda IDÉNTICO (motor, nivel, enunciado) WHERE ambito = 'MAESTRO'",
  antes.indices.ejercicios_maestro_unico === despues.indices.ejercicios_maestro_unico
  && /\(motor, nivel, enunciado\) WHERE \(ambito = 'MAESTRO'::"AmbitoContenido"\)$/.test(despues.indices.ejercicios_maestro_unico ?? ""), despues.indices.ejercicios_maestro_unico);
const indicesCambiados = Object.keys(antes.indices).filter((k) => antes.indices[k] !== despues.indices[k]);
check(`ningún índice existente cambia ni desaparece (${Object.keys(antes.indices).length})`, indicesCambiados.length === 0, indicesCambiados.join(", "));
const restrCambiadas = Object.keys(antes.restricciones).filter((k) => antes.restricciones[k] !== despues.restricciones[k]);
check(`ninguna restricción existente cambia ni desaparece (${Object.keys(antes.restricciones).length})`, restrCambiadas.length === 0, restrCambiadas.join(", "));
const colsCambiadas = Object.keys(antes.columnas).filter((k) => !igual(antes.columnas[k], despues.columnas[k]));
check("ninguna columna existente cambia", colsCambiadas.length === 0, colsCambiadas.join(", "));
const nuevasEnExistentes = Object.keys(despues.columnas).filter((k) => !(k in antes.columnas) && !/^paquete(s_curriculares|_curricular_ejercicios)\./.test(k)).sort();
check("columnas nuevas en tablas existentes: sólo paqueteId/capacidadCneb, todas NULL y sin DEFAULT",
  igual(nuevasEnExistentes, ["ejercicios.capacidadCneb", "ejercicios.paqueteId", "nodos_conocimiento.paqueteId", "procedimientos.capacidadCneb", "procedimientos.paqueteId"])
  && nuevasEnExistentes.every((k) => despues.columnas[k][1] === "YES" && despues.columnas[k][2] === null), nuevasEnExistentes.join(", "));
check("los datos previos siguen intactos", igual(filasAntes, await filas(`select id, enunciado, "institucionId", ambito, estado from ejercicios order by id`)));

const tablas = await filas(`select c.relname, c.relrowsecurity rls, c.relforcerowsecurity forzada, pg_get_userbyid(c.relowner) dueno
  from pg_class c where c.relname in ('paquetes_curriculares','paquete_curricular_ejercicios') order by c.relname`);
check("las 2 tablas nuevas existen, con RLS activada (sin FORCE) y su dueño es el rol que migró",
  tablas.length === 2 && tablas.every((t) => t.rls === true && t.forzada === false && t.dueno === "app_owner"), JSON.stringify(tablas));
check("…sin ninguna política RLS", (await filas("select count(*)::int n from pg_policies where tablename in ('paquetes_curriculares','paquete_curricular_ejercicios')"))[0].n === 0);
const enums = Object.fromEntries((await filas(`select t.typname, array_agg(e.enumlabel order by e.enumsortorder)::text v from pg_type t join pg_enum e on e.enumtypid=t.oid
  where t.typname in ('EstadoPaquete','OrigenCapitulo','AccionEjercicioPaquete') group by t.typname`)).map((r) => [r.typname, r.v]));
check("los 3 enums nuevos con sus valores", igual(enums, { AccionEjercicioPaquete: "{CREADO,REUTILIZADO,ACTUALIZADO,REACTIVADO}", EstadoPaquete: "{IMPORTADO,RECHAZADO,FALLIDO}", OrigenCapitulo: "{CATALOGO,DERIVADA}" }), JSON.stringify(enums));
const colsSql = (tabla) => [...BORRADOR.split(`CREATE TABLE "${tabla}" (`)[1].split(");")[0].matchAll(/^\s+"(\w+)"/gm)].map((m) => m[1]).sort();
for (const t of ["paquetes_curriculares", "paquete_curricular_ejercicios"]) {
  const reales = Object.keys(despues.columnas).filter((k) => k.startsWith(`${t}.`)).map((k) => k.slice(t.length + 1)).sort();
  check(`${t}: las columnas creadas son exactamente las del borrador (${reales.length})`, igual(reales, colsSql(t)), reales.join(","));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · P2. Restricciones del borrador en PostgreSQL (SQL directo, rol dueño)");
const sha = (n) => createHash("sha256").update(`archivo-${n}`).digest("hex");
const COLS_PAQ = `(id, sha256, estado, "codigoPaquete", "capituloId", "origenCapitulo", "competenciaId", version, vigente, tema, "versionContrato", "marcoCurricular", etapa, grado, rama, competencia, capacidades, desempeno, resumen, informe, "importadoPorId")`;
const insPaq = (id, { s = sha(id), estado = "IMPORTADO", cap = "SINT-CAP-07", origen = "CATALOGO", comp = "COMP_SINT_ALG", version = 1, vigente = false, grado = 1 } = {}) =>
  sqlstate(`INSERT INTO paquetes_curriculares ${COLS_PAQ} VALUES ($1,$2,$3,'COD',$4,$5,$6,$7,$8,'Tema','2.2','CNEB','SECUNDARIA',$9,'Álgebra','Comp',ARRAY['c'],'d','{}','{}','usuario-superadmin-1')`,
    [id, s, estado, cap, origen, comp, version, vigente, grado]);
check("un IMPORTADO completo se inserta", (await insPaq("p1", { vigente: true })) === null);
check("sha256 repetido entre IMPORTADO → 23505 (sha256_importado)", (await insPaq("p2", { s: sha("p1"), version: 2 })) === "23505");
check("…pero dos RECHAZADO con el mismo sha256 sí (reintentos)", (await insPaq("r1", { s: sha("x"), estado: "RECHAZADO", version: null })) === null && (await insPaq("r2", { s: sha("x"), estado: "RECHAZADO", version: null })) === null);
check("dos vigentes de la misma unidad → 23505 (vigente_unico)", (await insPaq("p3", { version: 2, vigente: true })) === "23505");
check("…la misma versión en la misma unidad → 23505 (version_unica)", (await insPaq("p4", { version: 1 })) === "23505");
check("…la misma versión en OTRA competencia sí", (await insPaq("p5", { comp: "COMP_SINT_NUM", version: 1, vigente: true })) === null);
check("IMPORTADO sin origenCapitulo → 23514 (importado_completo)", (await insPaq("p6", { version: 3, origen: null })) === "23514");
check("DERIVADA con id sin der. → 23514 (origen_capitulo)", (await insPaq("p7", { version: 3, origen: "DERIVADA" })) === "23514");
check("CATALOGO con id der.… → 23514", (await insPaq("p8", { cap: "der.x", version: 1 })) === "23514");
check("CATALOGO con id DER.… (mayúsculas) → 23514", (await insPaq("p9", { cap: "DER.x", version: 1 })) === "23514");
check("DERIVADA con der.… → se admite", (await insPaq("p10", { cap: "der.secundaria-1.algebra.x", origen: "DERIVADA", version: 1, vigente: true })) === null);
check("capituloId fuera del patrón → 23514", (await insPaq("p11", { cap: "-mal", version: 1 })) === "23514");
check("sha256 no hexadecimal → 23514", (await insPaq("p12", { s: "ZZ", version: 4 })) === "23514");
check("versión 0 → 23514", (await insPaq("p13", { version: 0 })) === "23514");
check("grado 11 → 23514", (await insPaq("p14", { version: 5, grado: 11 })) === "23514");
check("RECHAZADO vigente → 23514 (vigente_importado)", (await insPaq("p15", { estado: "RECHAZADO", version: null, vigente: true })) === "23514");
const nodoPrueba = await sqlstate(`INSERT INTO nodos_conocimiento (id, clave, titulo, "materiaId", "paqueteId", "actualizadoEn") VALUES ('n1', 'cneb:SINT-CAP-07:COMP_SINT_ALG', 'Tema', 'materia-mat', 'p1', now())`);
check("un tema puede apuntar a una versión (FK nodos_conocimiento.paqueteId)", nodoPrueba === null, String(nodoPrueba));
const borrarP1 = await sqlstate(`DELETE FROM paquetes_curriculares WHERE id='p1'`);
check("borrar una versión con contenido → 23001 restrict_violation (ON DELETE RESTRICT)", borrarP1 === "23001", `${borrarP1} · filas p1: ${JSON.stringify(await filas("select id from paquetes_curriculares where id='p1'"))} · nodo: ${JSON.stringify(await filas("select \"paqueteId\" from nodos_conocimiento where id='n1'"))}`);
check("paqueteId inexistente en un tema → 23503", (await sqlstate(`UPDATE nodos_conocimiento SET "paqueteId"='no-existe' WHERE id='n1'`)) === "23503");
// Limpieza para la parte del importador.
await db.exec(`DELETE FROM nodos_conocimiento WHERE id='n1'; DELETE FROM paquetes_curriculares;`);

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · P3. RLS y permisos (roles de Supabase EMULADOS)");
await db.exec(`INSERT INTO paquetes_curriculares ${COLS_PAQ} VALUES ('pr','${sha("pr")}','RECHAZADO',NULL,NULL,NULL,NULL,NULL,false,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'{}',NULL,'{}','{}','usuario-superadmin-1')`);
async function comoRol(rol, fn) {
  await db.exec(`RESET ROLE; SET ROLE ${rol};`);
  try {
    return await fn();
  } finally {
    await db.exec("RESET ROLE; SET ROLE app_owner;");
  }
}
for (const rol of ["anon", "authenticated"]) {
  check(`${rol}: SELECT en paquetes_curriculares → 42501 (REVOKE)`, (await comoRol(rol, () => sqlstate("select * from paquetes_curriculares"))) === "42501");
  check(`${rol}: INSERT en paquete_curricular_ejercicios → 42501`, (await comoRol(rol, () => sqlstate(`insert into paquete_curricular_ejercicios (id) values ('x')`))) === "42501");
}
const anonEjercicios = await comoRol("anon", () => sqlstate("select id from ejercicios limit 1"));
check("HALLAZGO previo (no cambia): con los privilegios por defecto de Supabase, anon SÍ lee tablas existentes como ejercicios", anonEjercicios === null,
  `sqlstate ${anonEjercicios}`);
await db.exec("GRANT SELECT, INSERT ON paquetes_curriculares TO app_lector;");
check("rol con permisos pero sin BYPASSRLS ni ser dueño: ve 0 filas (RLS sin políticas)", (await comoRol("app_lector", () => filas("select count(*)::int n from paquetes_curriculares")))[0].n === 0);
check("…y no puede insertar → 42501 (política RLS)", (await comoRol("app_lector", () => sqlstate(`INSERT INTO paquetes_curriculares (id, sha256, estado, informe, "importadoPorId") VALUES ('y','${sha("y")}','RECHAZADO','{}','usuario-superadmin-1')`))) === "42501");
check("service_role (BYPASSRLS + privilegios por defecto) SÍ ve las filas: su clave debe quedarse en el servidor",
  (await comoRol("service_role", () => filas("select count(*)::int n from paquetes_curriculares")))[0].n === 1);
check("el dueño (rol de Prisma emulado) ve las filas sin BYPASSRLS", (await filas("select count(*)::int n from paquetes_curriculares"))[0].n === 1);
await db.exec("REVOKE ALL ON paquetes_curriculares FROM app_lector; DELETE FROM paquetes_curriculares;");

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · P4. Importador REAL + adaptador Prisma REAL → PostgreSQL (PGlite)");
const servidor = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1" });
await servidor.start();
const puerto = servidor.server.address().port;
// URL local construida aquí (NO viene del entorno). Una conexión: la sesión es una sola.
const URL_LOCAL = `postgresql://app_owner:local@127.0.0.1:${puerto}/postgres?sslmode=disable&connection_limit=1`;
const prisma = new PrismaClient({ datasources: { db: { url: URL_LOCAL } } });
const temporal = mkdtempSync(path.join(tmpdir(), "ingesta-t6-2-"));
try {
  const quien = await prisma.$queryRawUnsafe("select current_user u, (select rolsuper from pg_roles where rolname=current_user) s, (select rolbypassrls from pg_roles where rolname=current_user) b");
  check("Prisma conecta como el rol dueño, sin superusuario ni BYPASSRLS", quien[0].u === "app_owner" && quien[0].s === false && quien[0].b === false, JSON.stringify(quien));

  const SUPERADMIN = { usuarioId: "usuario-superadmin-1", rol: "SUPERADMIN", institucionId: null };
  const importar = (p, { validar = validadorFalso(), almacen = crearAlmacenPrisma(prisma) } = {}) =>
    importarPaqueteCurricular(typeof p === "string" ? p : texto(p), SUPERADMIN, { validar, almacen, ahora: () => new Date() });
  const cuenta = async () => {
    const [paq, nodos, proc, ej, miem, vers] = await Promise.all([
      prisma.paqueteCurricular.count({ where: { estado: "IMPORTADO" } }), prisma.nodoConocimiento.count(), prisma.procedimiento.count(),
      prisma.ejercicio.count(), prisma.paqueteEjercicio.count(), prisma.ejercicioVersion.count(),
    ]);
    return { paq, nodos, proc, ej, miem, vers };
  };

  // v1
  const p1 = paquete();
  const r1 = await importar(p1);
  check("v1 (con motor «lineales») → importado en PostgreSQL", r1.estado === "importado" && r1.version === 1, ver(r1));
  const v1 = await prisma.paqueteCurricular.findUnique({ where: { id: r1.paqueteId }, include: { miembros: true } });
  check("…fila de versión: IMPORTADO, vigente, origenCapitulo CATALOGO, sha256 de los bytes", v1?.estado === "IMPORTADO" && v1.vigente && v1.origenCapitulo === "CATALOGO"
    && v1.sha256 === createHash("sha256").update(texto(p1)).digest("hex"));
  check("…2 miembros CREADO", v1?.miembros.length === 2 && v1.miembros.every((m) => m.accion === "CREADO" && m.versionEjercicio === 1));
  const ejV1 = await prisma.ejercicio.findMany({ where: { paqueteId: r1.paqueteId }, orderBy: { enunciado: "asc" } });
  check("…ejercicios MAESTRO sin colegio, con motor ECUACIONES_LINEALES", ejV1.length === 2 && ejV1.every((e) => e.ambito === "MAESTRO" && e.institucionId === null && e.motor === "ECUACIONES_LINEALES"));

  // Idempotencia
  const c1 = await cuenta();
  const dup = await importar(p1);
  check("reimportar los MISMOS bytes → duplicado y nada cambia", dup.estado === "duplicado" && igual(await cuenta(), c1), ver(dup));

  // Corrección (v2): pistas del ejercicio 1 cambiadas
  const p2 = paquete();
  p2.ejercicios[0].pistas = ["Pista corregida uno.", "Pista corregida dos.", "Pista corregida tres."];
  const v1Antes = await prisma.paqueteCurricular.findUnique({ where: { id: r1.paqueteId } });
  const r2 = await importar(p2);
  check("corrección → v2 sin P2002 de ejercicios_maestro_unico (B6 contra el índice REAL)", r2.estado === "importado" && r2.version === 2 && r2.versionAnteriorId === r1.paqueteId, ver(r2));
  const v1Despues = await prisma.paqueteCurricular.findUnique({ where: { id: r1.paqueteId }, include: { miembros: true } });
  const { vigente: _a, reemplazadoEn: _b, ...restoAntes } = v1Antes;
  const { vigente: _c, reemplazadoEn: _d, miembros: miembrosV1, ...restoDespues } = v1Despues;
  check("N2: v1 sigue consultable e INALTERADA (salvo vigente/reemplazadoEn)", igual(restoAntes, restoDespues) && v1Despues.vigente === false && v1Despues.reemplazadoEn instanceof Date);
  check("N2: su pertenencia histórica sigue (2 miembros con su copia de contenido)", miembrosV1.length === 2 && miembrosV1.every((m) => m.contenido && m.ejercicioId));
  const vigentes = await prisma.paqueteCurricular.count({ where: { capituloId: "SINT-CAP-07", competenciaId: "COMP_SINT_ALG", vigente: true } });
  check("N2: una sola vigente por identidad", vigentes === 1);
  const ejV2 = await prisma.ejercicio.findMany({ where: { nodo: { clave: "cneb:SINT-CAP-07:COMP_SINT_ALG" } }, orderBy: { enunciado: "asc" } });
  check("B6: los MISMOS ejercicios (mismos ids), el corregido con version 2 y su instantánea en ejercicio_versiones",
    igual(ejV2.map((e) => e.id), ejV1.map((e) => e.id)) && ejV2.find((e) => e.enunciado === "x + 5 = 12")?.version === 2
    && (await prisma.ejercicioVersion.count({ where: { ejercicioId: ejV2.find((e) => e.enunciado === "x + 5 = 12").id } })) === 1);

  // Corrección que FALLA al final (después de escribir todo) → reversión real
  const p3 = paquete();
  p3.metodos[0].titulo = "Método corregido que no llegará";
  const c2 = await cuenta();
  const base = crearAlmacenPrisma(prisma);
  const conFallo = {
    ...base,
    transaccion: (fn) => base.transaccion((ops) => fn({ ...ops, marcarVigente: async () => { throw new Error("fallo inyectado al final"); } })),
  };
  const r3 = await importar(p3, { almacen: conFallo });
  const vig = await prisma.paqueteCurricular.findFirst({ where: { capituloId: "SINT-CAP-07", competenciaId: "COMP_SINT_ALG", vigente: true } });
  check("corrección que falla tras escribir → fallido y ROLLBACK real (mismos conteos)", r3.estado === "fallido" && igual(await cuenta(), c2), ver(r3) + JSON.stringify([await cuenta(), c2]));
  check("…la v2 sigue vigente: la unidad nunca queda sin versión vigente", vig?.id === r2.paqueteId);
  check("…el intento queda registrado como FALLIDO fuera de la transacción", (await prisma.paqueteCurricular.count({ where: { estado: "FALLIDO" } })) === 1);

  // Choque REAL con el índice: ejercicio del catálogo propio del colegio
  const choque = paquete({ capitulo: "SINT-CAP-08", tema: "Otro tema", ej: ["x + 9 = 15", "6"], plantilla: ["{a} + x = {b}", "{b} - {a}"] });
  const c3 = await cuenta();
  const r4 = await importar(choque);
  check("enunciado igual al de un colegio (ambito MAESTRO) → colision_ejercicio_maestro, P2002 real traducido", r4.estado === "fallido" && r4.codigo === "colision_ejercicio_maestro", ver(r4));
  check("…ROLLBACK: nada del paquete queda escrito y el ejercicio del colegio no cambia",
    igual(await cuenta(), c3) && (await prisma.ejercicio.findUnique({ where: { id: "ej-colegio-1" } }))?.institucionId === "colegio-1");

  // Colegio («clon») y corrección del maestro
  const clon = await prisma.ejercicio.create({ data: { nivel: "BASICO", enunciado: "x + 5 = 12 (colegio)", respuestaCorrecta: "7", motor: "ECUACIONES_LINEALES", ambito: "MAESTRO", institucionId: "colegio-1", estado: "PUBLICADO" } });
  const p5 = paquete();
  p5.ejercicios[0].pistas = ["Tercera versión, pista uno.", "Pista dos.", "Pista tres."];
  const r5 = await importar(p5);
  const clonDespues = await prisma.ejercicio.findUnique({ where: { id: clon.id } });
  check("una nueva versión del maestro no toca las filas de un colegio", r5.estado === "importado" && r5.version === 3 && clonDespues.estado === "PUBLICADO" && clonDespues.paqueteId === null, ver(r5));
  const clonIgual = await prisma.ejercicio.create({ data: { nivel: "BASICO", enunciado: "x + 5 = 12", respuestaCorrecta: "7", motor: "ECUACIONES_LINEALES", ambito: "MAESTRO", institucionId: "colegio-1" } }).then(() => null, (e) => e.code);
  check("HALLAZGO previo (no cambia): una copia de colegio con el MISMO enunciado y ambito MAESTRO choca con ejercicios_maestro_unico (P2002)", clonIgual === "P2002", String(clonIgual));

  // S2 · Corrección de una unidad PUBLICADA con Prisma REAL (otra unidad: SINT-CAP-09)
  {
    const almacen = crearAlmacenPrisma(prisma);
    const importarCon = (p, opciones = {}, alm = almacen) =>
      importarPaqueteCurricular(texto(p), SUPERADMIN, { validar: validadorFalso(), almacen: alm, ahora: () => new Date() }, opciones);
    const clave = "cneb:SINT-CAP-09:COMP_SINT_ALG";
    const visible = async () => {
      const nodo = await prisma.nodoConocimiento.findUnique({ where: { clave }, select: { id: true, titulo: true, estado: true } });
      const ej = await prisma.ejercicio.findMany({ where: { nodoId: nodo.id, estado: "PUBLICADO" }, select: { id: true, enunciado: true, respuestaCorrecta: true, pistas: true, version: true }, orderBy: { id: "asc" } });
      const pr = await prisma.procedimiento.findMany({ where: { nodoId: nodo.id, estado: "PUBLICADO" }, select: { id: true, titulo: true }, orderBy: { id: "asc" } });
      return JSON.stringify({ nodo, ej, pr });
    };
    const base = { capitulo: "SINT-CAP-09", tema: "Unidad publicada S2", ej: ["x + 11 = 20", "9"], plantilla: ["{a} + x = {b}", "{b} - {a}"] };
    const u1 = await importarCon(paquete(base), { estadoInicial: "PUBLICADO" });
    check("S2 · unidad publicada (v1) importada en PostgreSQL", u1.estado === "importado" && u1.pendientePublicacion === false, ver(u1));
    const publicado = await visible();
    const historial0 = await prisma.ejercicioVersion.count();

    const corr = paquete({ ...base, tema: "Unidad publicada S2 corregida", ej: ["x + 12 = 21", "9"] });
    corr.ejercicios[1].pistas = ["Pista S2 corregida uno.", "Pista dos.", "Pista tres."];
    const u2 = await importarCon(corr);
    const fila2 = await prisma.paqueteCurricular.findUnique({ where: { id: u2.paqueteId ?? "" } });
    check("S2 · corrección → pendiente: IMPORTADA, no vigente, no reemplazada (CHECK reales satisfechos)", u2.estado === "importado" && u2.pendientePublicacion === true
      && fila2?.estado === "IMPORTADO" && fila2.vigente === false && fila2.reemplazadoEn === null, ver(u2));
    check("  …lo que ven los alumnos no cambia y no hay historial nuevo", (await visible()) === publicado && (await prisma.ejercicioVersion.count()) === historial0);
    check("  …lo nuevo está en BORRADOR", (await prisma.ejercicio.findMany({ where: { paqueteId: u2.paqueteId } })).every((e) => e.estado === "BORRADOR")
      && (await prisma.procedimiento.findMany({ where: { paqueteId: u2.paqueteId } })).every((p) => p.estado === "BORRADOR"));

    const unidad = { capituloId: "SINT-CAP-09", competenciaId: "COMP_SINT_ALG", paqueteId: u2.paqueteId };
    const conFallo = { ...almacen, transaccion: (fn) => almacen.transaccion((ops) => fn({ ...ops, marcarVigente: async () => { throw new Error("fallo inyectado al publicar"); } })) };
    const pf = await publicarCorreccionPendiente(unidad, SUPERADMIN, { almacen: conFallo });
    check("S2 · fallo al final de la publicación → fallido y ROLLBACK real: nada visible cambia, sigue pendiente", pf.estado === "fallido" && (await visible()) === publicado
      && (await prisma.paqueteCurricular.findUnique({ where: { id: u2.paqueteId } })).vigente === false && (await prisma.ejercicioVersion.count()) === historial0, ver(pf));
    const pn = await publicarCorreccionPendiente(unidad, { usuarioId: "usuario-superadmin-1", rol: "DOCENTE", institucionId: null }, { almacen });
    check("  …publicar sin ser SUPERADMIN → no_autorizado, nada cambia", pn.codigo === "no_autorizado" && (await visible()) === publicado);

    const pp = await publicarCorreccionPendiente(unidad, SUPERADMIN, { almacen });
    const tras = JSON.parse(await visible());
    check("S2 · publicar → v2 vigente, v1 reemplazada, una sola vigente", pp.estado === "publicado" && pp.versionAnteriorId === u1.paqueteId
      && (await prisma.paqueteCurricular.findUnique({ where: { id: u2.paqueteId } })).vigente
      && (await prisma.paqueteCurricular.findUnique({ where: { id: u1.paqueteId } })).reemplazadoEn instanceof Date
      && (await prisma.paqueteCurricular.count({ where: { capituloId: "SINT-CAP-09", vigente: true } })) === 1, ver(pp));
    check("  …título corregido; el nuevo ejercicio PUBLICADO; el retirado archivado; la plantilla corregida en versión 2 con su historial",
      tras.nodo.titulo === "Unidad publicada S2 corregida" && tras.ej.some((e) => e.enunciado === "x + 12 = 21") && !tras.ej.some((e) => e.enunciado === "x + 11 = 20")
      && tras.ej.some((e) => e.version === 2 && e.pistas[0] === "Pista S2 corregida uno.") && (await prisma.ejercicioVersion.count()) === historial0 + 1, JSON.stringify(tras).slice(0, 300));
    check("  …procedimientos: los de v2 PUBLICADOS, los de v1 ARCHIVADOS",
      (await prisma.procedimiento.findMany({ where: { paqueteId: u2.paqueteId } })).every((p) => p.estado === "PUBLICADO")
      && (await prisma.procedimiento.findMany({ where: { paqueteId: u1.paqueteId } })).every((p) => p.estado === "ARCHIVADO" && p.estadoAntesDeArchivar === "PUBLICADO"));
    check("  …auditado en el registro real", (await prisma.logAuditoria.count({ where: { accion: "publicar_correccion", entidadId: u2.paqueteId } })) === 1);

    // Descartar con las restricciones reales: RECHAZADO libera el sha256 y el número de versión.
    const corr3 = paquete({ ...base, tema: "Unidad publicada S2 tercera", ej: ["x + 12 = 21", "9"] });
    const u3 = await importarCon(corr3);
    const antes3 = await visible();
    const dx = await descartarCorreccionPendiente({ ...unidad, paqueteId: u3.paqueteId }, SUPERADMIN, { almacen });
    check("S2 · descartar → RECHAZADO, lo publicado intacto", u3.pendientePublicacion && dx.estado === "descartado" && (await visible()) === antes3
      && (await prisma.paqueteCurricular.findUnique({ where: { id: u3.paqueteId } })).estado === "RECHAZADO", ver(dx));
    const u3b = await importarCon(corr3);
    check("  …los mismos bytes vuelven a importarse como pendiente (versión 3 otra vez)", u3b.estado === "importado" && u3b.pendientePublicacion && u3b.version === 3, ver(u3b));
    await descartarCorreccionPendiente({ ...unidad, paqueteId: u3b.paqueteId }, SUPERADMIN, { almacen });
  }

  // Identidad derivada (D2) en PostgreSQL
  const der = paquete({ capitulo: null, competencia: 1, motorId: null, tema: "Tema derivado de prueba" });
  const rd = await importar(der, { validar: validadorFalso({ conCapitulos: false }) });
  const filaDer = await prisma.paqueteCurricular.findUnique({ where: { id: rd.paqueteId ?? "" } });
  const ejSinMotor = await prisma.ejercicio.findMany({ where: { paqueteId: rd.paqueteId ?? "" } });
  const nodoSinMotor = await prisma.nodoConocimiento.findFirst({ where: { paqueteId: rd.paqueteId ?? "" } });
  check("decisión del cliente: tiene_motor=false + motor_id=null se importa al catálogo maestro y se consulta normal (motor NULL)",
    rd.estado === "importado" && ejSinMotor.length === 2 && ejSinMotor.every((e) => e.motor === null && e.ambito === "MAESTRO") && nodoSinMotor?.motor === null, ver(rd));
  check("modo derivado → origenCapitulo DERIVADA y capituloId der.… (CHECK satisfecho)", rd.estado === "importado" && filaDer?.origenCapitulo === "DERIVADA"
    && filaDer.capituloId === "der.secundaria-1.algebra.tema-derivado-de-prueba", ver(rd));
  const oficial = paquete({ capitulo: "SINT-CAP-07", competencia: 1, motorId: null, tema: "Tema derivado de prueba", ej: ["x + 2 = 10", "8"] });
  const c4 = await cuenta();
  const ro = await importar(oficial);
  check("la misma unidad con id oficial → unidad_con_clave_derivada y ROLLBACK", ro.estado === "fallido" && ro.codigo === "unidad_con_clave_derivada" && igual(await cuenta(), c4), ver(ro));
  const ren = paquete({ capitulo: null, competencia: 1, motorId: null, tema: "Tema derivado de prueba renombrado" });
  const rr = await importar(ren, { validar: validadorFalso({ conCapitulos: false }) });
  check("cambio de tema → otra unidad (v1); la anterior sigue vigente",
    rr.estado === "importado" && rr.version === 1 && (await prisma.paqueteCurricular.findUnique({ where: { id: rd.paqueteId } })).vigente === true, ver(rr));

  // P2002: qué `meta.target` da Prisma 6 en PostgreSQL y cómo se traduce
  const vigenteActual = await prisma.paqueteCurricular.findFirst({ where: { capituloId: "SINT-CAP-07", competenciaId: "COMP_SINT_ALG", vigente: true } });
  const { id: _id, creadoEn: _ce, ...copia } = vigenteActual;
  const capturar = (p) => p.then(() => ({ code: null, target: null }), (e) => ({ code: e.code, target: e.meta?.target }));
  const casosP2002 = [
    ["sha256_importado", capturar(prisma.paqueteCurricular.create({ data: { ...copia, vigente: false, version: 99, resumen: {}, informe: {} } }))],
    ["version_unica", capturar(prisma.paqueteCurricular.create({ data: { ...copia, sha256: sha("v"), vigente: false, resumen: {}, informe: {} } }))],
    ["vigente_unico", capturar(prisma.paqueteCurricular.create({ data: { ...copia, sha256: sha("w"), version: 98, resumen: {}, informe: {} } }))],
    ["clave_tema", capturar(prisma.nodoConocimiento.create({ data: { clave: "cneb:SINT-CAP-07:COMP_SINT_ALG", titulo: "x", materiaId: "materia-mat" } }))],
    ["ejercicio_maestro", capturar(prisma.ejercicio.create({ data: { nivel: "BASICO", enunciado: "x + 9 = 15", respuestaCorrecta: "6", motor: "ECUACIONES_LINEALES", ambito: "MAESTRO" } }))],
  ];
  const targets = {};
  for (const [esperado, promesa] of casosP2002) {
    const r = await promesa;
    targets[esperado] = r.target;
    check(`P2002 real de ${esperado}: meta.target = ${JSON.stringify(r.target)} → restriccionDeP2002 = ${esperado}`, r.code === "P2002" && restriccionDeP2002(r.target) === esperado, JSON.stringify(r));
  }

  // FK con datos reales
  const borrarVersion = await prisma.paqueteCurricular.delete({ where: { id: r1.paqueteId } }).then(() => null, (e) => e.code);
  check("borrar una versión con contenido falla (RESTRICT) y sigue consultable", borrarVersion !== null && (await prisma.paqueteCurricular.findUnique({ where: { id: r1.paqueteId } })) !== null, String(borrarVersion));
  const miembro = (await prisma.paqueteEjercicio.findMany({ where: { paqueteId: r1.paqueteId } }))[0];
  await db.query(`DELETE FROM ejercicio_versiones WHERE "ejercicioId"=$1`, [miembro.ejercicioId]);
  await db.query(`DELETE FROM ejercicios WHERE id=$1`, [miembro.ejercicioId]);
  const miembroTras = await prisma.paqueteEjercicio.findUnique({ where: { id: miembro.id } });
  check("borrar un ejercicio deja su pertenencia con ejercicioId NULL y conserva el contenido (SET NULL)", miembroTras?.ejercicioId === null && igual(miembroTras.contenido, miembro.contenido));

  // «Concurrencia» con UNA conexión: queda serializada por el pool (no es la prueba real)
  const pa = paquete({ capitulo: "SINT-CAP-08", motorId: null, tema: "Tema concurrente" });
  const pb = paquete({ capitulo: "SINT-CAP-08", motorId: null, tema: "Tema concurrente", ej: ["x + 4 = 10", "6"] });
  const [ra, rb] = await Promise.all([importar(pa), importar(pb)]);
  check("dos importaciones simultáneas de la misma unidad (serializadas por el pool) → v1 y v2, una vigente",
    ra.estado === "importado" && rb.estado === "importado" && igual([ra.version, rb.version].sort(), [1, 2])
    && (await prisma.paqueteCurricular.count({ where: { capituloId: "SINT-CAP-08", competenciaId: "COMP_SINT_ALG", vigente: true } })) === 1, ver(ra) + ver(rb));

  // Punta a punta: puente T4 → Python REAL → importador → PostgreSQL
  const catalogo = path.join(temporal, "catalogo.json");
  writeFileSync(catalogo, JSON.stringify(CATALOGO), "utf8");
  const config = leerConfiguracion({ INGESTA_CATALOGO_CNEB: catalogo, INGESTA_TIEMPO_MAXIMO_MS: "180000" }, RAIZ);
  if (config.ok && existsSync(config.configuracion.python)) {
    const real = paquete({ capitulo: "SINT-CAP-08", motorId: null, tema: "Tema con validación real", ej: ["x + 6 = 13", "7"] });
    const rp = await importar(real, { validar: crearValidadorCurricular(config) });
    check("Python REAL (T1–T3) + Prisma → PostgreSQL: importado con advertencias conservadas", rp.estado === "importado" && rp.advertencias.length > 0, ver(rp));
  } else {
    console.log("  · (omitido) no hay .venv con Python para la prueba de punta a punta");
  }

  // T7: el MANEJADOR de las rutas admin con el adaptador Prisma REAL.
  {
    const { manejarPrevisualizacion, manejarImportacion, CABECERA_CONFIRMACION } = await import("../lib/ingesta/admin-importacion.ts");
    const auditoria = [];
    const deps = {
      usuario: { usuarioId: "usuario-superadmin-1", rol: "SUPERADMIN" },
      habilitada: true,
      validar: validadorFalso(),
      almacen: crearAlmacenPrisma(prisma),
      auditar: async (e) => void auditoria.push(e),
    };
    const t = texto(paquete({ competencia: 1, motorId: null, tema: "Tema T7 por la ruta", ej: ["x + 8 = 15", "7"] }));
    const req = (cab = {}) => new Request("http://local/x", { method: "POST", headers: { "content-type": "application/json", ...cab }, body: t });
    const c0 = await cuenta();
    const filas0 = await prisma.paqueteCurricular.count();
    const rp = await manejarPrevisualizacion(req(), deps);
    const jp = await rp.json();
    check("T7: previsualizar (manejador + Prisma real) → 200, efecto nueva_unidad", rp.status === 200 && jp.previsualizacion?.estado === "importable" && jp.previsualizacion?.efecto?.tipo === "nueva_unidad", JSON.stringify(jp).slice(0, 300));
    check("T7: …y no escribe NADA en PostgreSQL (ni contenido ni intento)", igual(await cuenta(), c0) && (await prisma.paqueteCurricular.count()) === filas0);
    const sinConf = await manejarImportacion(req(), deps);
    check("T7: importar sin confirmación → 428 y nada escrito", sinConf.status === 428 && igual(await cuenta(), c0) && (await prisma.paqueteCurricular.count()) === filas0);
    const ri = await manejarImportacion(req({ [CABECERA_CONFIRMACION]: jp.previsualizacion?.sha256 }), deps);
    const ji = await ri.json();
    check("T7: importar confirmado (manejador + Prisma real) → 201, versión 1", ri.status === 201 && ji.importacion?.version === 1, JSON.stringify(ji).slice(0, 300));
    const creados = await prisma.ejercicio.findMany({ where: { paqueteId: ji.importacion?.paqueteId ?? "-" } });
    check("T7: …contenido en BORRADOR, MAESTRO y sin colegio", creados.length > 0 && creados.every((e) => e.estado === "BORRADOR" && e.ambito === "MAESTRO" && e.institucionId === null));
    const jp2 = await (await manejarPrevisualizacion(req(), deps)).json();
    check("T7: previsualizar el mismo archivo ya importado → efecto «identico»", jp2.previsualizacion?.efecto?.tipo === "identico");
    const c1 = await cuenta();
    const rd = await manejarImportacion(req({ [CABECERA_CONFIRMACION]: jp.previsualizacion?.sha256 }), deps);
    check("T7: reimportar → 200 duplicado, PostgreSQL sin cambios", rd.status === 200 && igual(await cuenta(), c1));
    check("T7: auditoría con sólo metadatos (4 eventos: 2 previsualizaciones, importación, duplicado; el 428 no se audita)", auditoria.length === 4 && auditoria.every((e) => !JSON.stringify(e).includes("x + 8")));
  }

  // Rol SIN ser dueño ni BYPASSRLS: el importador no puede escribir
  await db.exec("RESET ROLE; GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO app_lector; SET ROLE app_lector;");
  const c5 = await cuenta().catch(() => null);
  const rl = await importar(paquete({ capitulo: "SINT-CAP-08", motorId: null, tema: "Tema sin permiso" }));
  await db.exec("RESET ROLE; REVOKE ALL ON ALL TABLES IN SCHEMA public FROM app_lector; SET ROLE app_owner;");
  check("con un rol que no es dueño ni tiene BYPASSRLS, el importador NO puede (RLS sin políticas lo bloquea)", rl.estado !== "importado", ver(rl) + JSON.stringify(c5));

  console.log(`\n   meta.target observados: ${JSON.stringify(targets)}`);
} finally {
  await prisma.$disconnect();
  await servidor.stop();
  rmSync(temporal, { recursive: true, force: true });
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · P5. Prisma frente a la base migrada (sin deriva de tablas ni columnas)");
{
  // Base NUEVA (la anterior arrastra sentencias preparadas del cliente Prisma en su única sesión).
  const db2 = await PGlite.create();
  await db2.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;");
  for (const m of migraciones) await db2.exec(readFileSync(path.join(dirMig, m, "migration.sql"), "utf8"));
  await db2.exec(BORRADOR);
  const servidor2 = new PGLiteSocketServer({ db: db2, port: 0, host: "127.0.0.1" });
  await servidor2.start();
  const url = `postgresql://postgres:local@127.0.0.1:${servidor2.server.address().port}/postgres?sslmode=disable&connection_limit=1`;
  const prismaCli = path.join(RAIZ, "node_modules", "prisma", "build", "index.js");
  const esquema = path.join(CLIENTE_BORRADOR, "schema.prisma");
  const diff = await new Promise((resolve) => {
    // Asíncrono: el servidor de PGlite vive en ESTE proceso y debe seguir atendiendo.
    import("node:child_process").then(({ execFile }) =>
      execFile(process.execPath, [prismaCli, "migrate", "diff", "--from-url", url, "--to-schema-datamodel", esquema, "--script"],
        { cwd: RAIZ, env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT ?? "" }, maxBuffer: 8 << 20 },
        (error, stdout, stderr) => resolve({ codigo: error ? error.code ?? 1 : 0, salida: `${stdout}${stderr}` })));
  });
  await servidor2.stop();
  await db2.close();
  const sentencias = diff.salida.split(/;\s*\n/).map((s) => s.replace(/--.*$/gm, "").trim()).filter((s) => /^(CREATE|ALTER|DROP)/i.test(s));
  const estructurales = sentencias.filter((s) => /CREATE TABLE|ADD COLUMN|ALTER COLUMN|DROP COLUMN|CREATE TYPE|ALTER TYPE|DROP TABLE|ADD CONSTRAINT .* FOREIGN KEY/i.test(s));
  check("prisma migrate diff (base migrada → esquema del borrador) se ejecuta", diff.codigo === 0, diff.salida.slice(0, 400));
  check("…sin diferencias de tablas, columnas, enums ni FK", estructurales.length === 0, estructurales.join(" | ").slice(0, 600));
  const resto = sentencias.filter((s) => !estructurales.includes(s));
  console.log(`   (lo que Prisma no modela y propondría quitar: ${resto.length} sentencias — índices parciales y CHECK hechos a mano, como ejercicios_maestro_unico)`);
  for (const s of resto) console.log(`     · ${s.split("\n")[0].slice(0, 110)}`);
  check("…y lo demás son sólo índices parciales/CHECK manuales (Prisma no los modela)", resto.every((s) => /^(DROP INDEX|ALTER TABLE "[^"]+" DROP CONSTRAINT)/i.test(s)), resto.join(" | ").slice(0, 400));
  check("…ningún índice de las tablas nuevas que Prisma SÍ modela queda como deriva (antes: paquete_curricular_ejercicios_ejercicio_unico)",
    !resto.some((s) => s.includes("paquete_curricular_ejercicios_ejercicio_unico")), resto.join(" | ").slice(0, 400));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · S. T7 — la semilla REAL (prisma/seed.ts) no toca el contenido importado");
{
  // Base NUEVA con las migraciones + el borrador (el estado tras adoptar el esquema).
  const db3 = await PGlite.create();
  await db3.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;");
  for (const m of migraciones) await db3.exec(readFileSync(path.join(dirMig, m, "migration.sql"), "utf8"));
  await db3.exec(BORRADOR);
  const servidor3 = new PGLiteSocketServer({ db: db3, port: 0, host: "127.0.0.1" });
  await servidor3.start();
  // La ÚNICA URL que ve la semilla es la de este servidor local. Entorno mínimo:
  // nada del entorno real (ni DATABASE_URL ni SEED_*) llega al proceso hijo, y
  // las variables explícitas tienen prioridad sobre cualquier .env.
  const url3 = `postgresql://postgres:local@127.0.0.1:${servidor3.server.address().port}/postgres?sslmode=disable&connection_limit=1&pgbouncer=true`;
  const sembrar = () =>
    new Promise((resolve) =>
      execFile(process.execPath, ["--experimental-strip-types", "--no-warnings", path.join(RAIZ, "prisma", "seed.ts")],
        { cwd: RAIZ, env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT ?? "", DATABASE_URL: url3, DIRECT_URL: url3 }, maxBuffer: 8 << 20, timeout: 600_000 },
        (error, stdout, stderr) => resolve({ codigo: error ? error.code ?? 1 : 0, salida: String(stdout), error: String(stderr) })));
  const q = async (sql, params = []) => (await db3.query(sql, params)).rows;
  const fila = async (tabla, id) => JSON.stringify((await q(`select row_to_json(t)::text j from ${tabla} t where id = $1`, [id]))[0]?.j ?? null);
  const ids = async (tabla) => (await q(`select id from ${tabla} order by id`)).map((r) => r.id);
  try {
    const s1 = await sembrar();
    check("S. la semilla real se ejecuta en una base vacía (migraciones + borrador)", s1.codigo === 0, s1.error.slice(-300));
    if (s1.codigo === 0) {
      const banco = await q(`select id from ejercicios where ambito = 'MAESTRO' and "institucionId" is null and estado = 'PUBLICADO' order by id limit 2`);
      check("S. la semilla sembró el banco maestro", banco.length === 2);
      const [imp, control] = banco.map((r) => r.id);
      const sa = (await q(`select id from usuarios where rol = 'SUPERADMIN' order by id limit 1`))[0]?.id;
      const mat = (await q(`select id from materias where codigo = 'MAT'`))[0]?.id;

      // Una unidad IMPORTADA (borrador, versión 1) cuyo ejercicio coincide en
      // (motor, nivel, enunciado) con uno del banco de la semilla: la colisión
      // que la semilla antes resolvía publicándolo y reescribiéndolo.
      const shaImp = createHash("sha256").update("archivo-importado-t7").digest("hex");
      await db3.query(`INSERT INTO paquetes_curriculares ${COLS_PAQ} VALUES ('paq-imp-1',$1,'IMPORTADO','COD','SINT-CAP-07','CATALOGO','COMP_SINT_ALG',1,true,'Tema','2.2','CNEB','SECUNDARIA',1,'Álgebra','Comp',ARRAY['c'],'d','{}','{}',$2)`, [shaImp, sa]);
      await db3.query(`INSERT INTO nodos_conocimiento (id, clave, titulo, "materiaId", "paqueteId", estado, "actualizadoEn") VALUES ('nodo-imp-1', 'cneb:SINT-CAP-07:COMP_SINT_ALG', 'Tema importado', $1, 'paq-imp-1', 'BORRADOR', now())`, [mat]);
      await db3.query(`UPDATE ejercicios SET estado = 'BORRADOR', validado = false, "respuestaCorrecta" = 'respuesta-del-paquete', "nodoId" = 'nodo-imp-1', "paqueteId" = 'paq-imp-1',
        metadatos = '{"ingesta":{"ordenPaquete":1,"ruta":"$.ejercicios[0]"}}', "informeValidacion" = $2 WHERE id = $1`, [imp, JSON.stringify({ ingesta: { sha256: shaImp } })]);
      // Control: un ejercicio de la semilla alterado SIN marca → la semilla lo restaura
      // (prueba que el camino de actualización sí se ejecutó en la segunda pasada).
      await db3.query(`UPDATE ejercicios SET estado = 'BORRADOR', validado = false WHERE id = $1`, [control]);

      const antesEj = await fila("ejercicios", imp);
      const antesNodo = await fila("nodos_conocimiento", "nodo-imp-1");
      const antesPaq = await fila("paquetes_curriculares", "paq-imp-1");
      const antesIds = { ejercicios: await ids("ejercicios"), nodos: await ids("nodos_conocimiento"), paquetes: await ids("paquetes_curriculares") };

      const s2 = await sembrar();
      check("S. la semilla se vuelve a ejecutar sin error con contenido importado presente", s2.codigo === 0, s2.error.slice(-300));
      check("16. el ejercicio importado queda IDÉNTICO (ni publicado, ni respuesta, ni tema, ni metadatos, ni alcance)", (await fila("ejercicios", imp)) === antesEj);
      const tras = (await q(`select estado, validado, "respuestaCorrecta", "nodoId", "paqueteId", ambito, "institucionId" from ejercicios where id = $1`, [imp]))[0];
      check("16. …sigue en BORRADOR y en su paquete (la semilla no publica borradores importados)", tras?.estado === "BORRADOR" && tras?.validado === false && tras?.paqueteId === "paq-imp-1");
      check("16. …sigue MAESTRO y sin colegio (no se mueve de ámbito)", tras?.ambito === "MAESTRO" && tras?.institucionId === null);
      check("16. el tema importado (cneb:) queda idéntico", (await fila("nodos_conocimiento", "nodo-imp-1")) === antesNodo);
      check("16. la versión importada queda idéntica (vigente, versión 1: no se reinicia)", (await fila("paquetes_curriculares", "paq-imp-1")) === antesPaq);
      const despuesIds = { ejercicios: await ids("ejercicios"), nodos: await ids("nodos_conocimiento"), paquetes: await ids("paquetes_curriculares") };
      check("16. no se borra ni se añade ninguna fila (ni un duplicado del ejercicio importado)", igual(antesIds, despuesIds));
      check("16. la semilla lo declara: «ya importados … no se tocan»", /1 ya importados desde un paquete curricular: no se tocan/.test(s2.salida));
      const c = (await q(`select estado, validado from ejercicios where id = $1`, [control]))[0];
      check("S. control: el ejercicio de la semilla alterado SIN marca se restaura (la semilla sí actualizó)", c?.estado === "PUBLICADO" && c?.validado === true);
      check("S. el índice ejercicios_maestro_unico sigue en su sitio", (await q(`select 1 from pg_indexes where indexname = 'ejercicios_maestro_unico'`)).length === 1);
    }
  } finally {
    await servidor3.stop();
    await db3.close();
  }
}

await db.close();
console.log(`\nT6.2 · migración en PostgreSQL desechable (PGlite): ${ok} correctas, ${fallos.length} fallidas`);
if (fallos.length) {
  for (const f of fallos) console.log(`  ✗ ${f}`);
  process.exit(1);
}
