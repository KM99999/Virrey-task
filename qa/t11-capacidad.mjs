// T11 — CAPACIDAD DEL COLEGIO (`max_alumnos`) en las CINCO vías de matrícula,
// sobre los MANEJADORES REALES de las rutas.
//
//   Por defecto (PGlite en memoria, desechable):
//     INGESTA_PGLITE_DIR=<carpeta FUERA del proyecto con node_modules/@electric-sql/{pglite,pglite-socket}> \
//     node --experimental-transform-types --no-warnings qa/t11-capacidad.mjs
//
//   Contra un PostgreSQL REAL y DESECHABLE (para probar el bloqueo de verdad):
//     T11_PG_URL=postgresql://usuario:clave@127.0.0.1:5432/basedesechable \
//     node --experimental-transform-types --no-warnings qa/t11-capacidad.mjs
//   La base tiene que tener YA aplicadas las migraciones del repositorio
//   (`DATABASE_URL=… npx prisma migrate deploy` contra ESA base desechable).
//   Sólo se acepta 127.0.0.1 / localhost. La prueba crea sus filas con un
//   sufijo propio y las borra al terminar.
//
// Qué se prueba (rutas reales; sólo `@/auth` se sustituye, ver s1-cargador):
//   · Semántica: NULL sin límite, 0 sin plazas, n > 0; valores inválidos.
//   · Recuento: alumnos distintos por colegio; varias aulas = 1; dos colegios
//     = 1 en cada uno; suspendido sigue contando; borrar la matrícula libera.
//   · Las cinco vías: gestor/estudiantes, gestor/importar, gestor/matriculas,
//     admin/matriculas, estudiante/unirse.
//   · CSV: duplicados, alumnos ya del colegio, lote que cabe, lote que no cabe
//     SIN escrituras parciales.
//   · Autorización: nadie se salta el tope con otro rol u otro colegio.
//   · Concurrencia: N altas simultáneas contra las plazas restantes.
//     ATENCIÓN: con PGlite hay UNA conexión; Prisma pone las transacciones en
//     fila y la prueba pasa aunque no hubiera bloqueo. Sólo con T11_PG_URL
//     (pool de 10 conexiones) prueba de verdad el `SELECT … FOR UPDATE`.

import { readFileSync, readdirSync } from "node:fs";
import { createRequire, register } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let ok = 0;
const fallos = [];
function check(nombre, condicion, detalle = "") {
  if (condicion) {
    ok++;
    console.log(`  ✓ ${nombre}`);
  } else {
    fallos.push(nombre);
    console.log(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ""}`);
  }
}
let modo = "";
function fin(omitida = false) {
  console.log(`\nT11 · capacidad (${modo || "sin base"}): ${ok} correctas, ${fallos.length} fallidas${omitida ? " (parte de base de datos OMITIDA)" : ""}`);
  process.exit(fallos.length ? 1 : 0);
}
const leer = (f) => readFileSync(path.join(RAIZ, f), "utf8").replace(/\r\n/g, "\n");

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · A. Estático: las cinco vías reservan plaza DENTRO de su transacción");
const RUTAS = {
  "gestor/estudiantes": "app/api/gestor/estudiantes/route.ts",
  "gestor/importar": "app/api/gestor/importar/route.ts",
  "gestor/matriculas": "app/api/gestor/matriculas/route.ts",
  "admin/matriculas": "app/api/admin/matriculas/route.ts",
  "estudiante/unirse": "app/api/estudiante/unirse/route.ts",
};
for (const [nombre, f] of Object.entries(RUTAS)) {
  const s = leer(f);
  const tx = s.indexOf("prisma.$transaction(");
  const reserva = s.indexOf("await reservarCupo(tx,");
  const escritura = Math.min(...["matricula.create", "usuario.createMany", "crearAlumno(tx", "matricularEnAula(tx"].map((k) => s.indexOf(k, tx)).filter((i) => i >= 0));
  check(`${nombre}: reservarCupo(tx, …) dentro de $transaction y antes de escribir`, tx >= 0 && reserva > tx && reserva < escritura);
  check(`${nombre}: CupoAgotadoError → 409`, /CupoAgotadoError\) return NextResponse\.json\(cuerpoCupoAgotado(Alumno)?\(e?\), \{ status: 409 \}\)/.test(s) || (nombre === "gestor/importar" && /instanceof CupoAgotadoError/.test(s) && /status: 409/.test(s)));
}
{
  // Ninguna otra escritura de matrícula fuera de esas vías (salvo borrados).
  const crean = [];
  const usanMatricular = [];
  const recorrer = (dir) => {
    for (const e of readdirSync(path.join(RAIZ, dir), { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) recorrer(p);
      else if (/\.tsx?$/.test(e.name)) {
        const s = leer(p);
        if (/matricula\.(create|createMany|createManyAndReturn|upsert)\(/.test(s)) crean.push(p.replace(/\\/g, "/"));
        if (/matricularEnAula\(/.test(s) && !/export async function matricularEnAula/.test(s)) usanMatricular.push(p.replace(/\\/g, "/"));
      }
    }
  };
  recorrer("app");
  recorrer("lib");
  const esperados = ["app/api/admin/matriculas/route.ts", "app/api/estudiante/unirse/route.ts", "app/api/gestor/importar/route.ts", "lib/gestor/servidor.ts"];
  check("sólo esas vías crean matrículas (admin/matriculas, unirse, gestor/importar y lib/gestor/servidor.ts)", JSON.stringify(crean.sort()) === JSON.stringify(esperados), crean.join(", "));
  const usos = ["app/api/gestor/estudiantes/route.ts", "app/api/gestor/matriculas/route.ts"];
  check("matricularEnAula (no reserva plaza por sí sola) sólo se usa desde gestor/estudiantes y gestor/matriculas", JSON.stringify(usanMatricular.sort()) === JSON.stringify(usos), usanMatricular.join(", "));
  const migr = leer("prisma/migrations/20261209100000_instituciones_licencia/migration.sql");
  check("migración aditiva: dos columnas NULL, sin DEFAULT, con CHECK ≥ 0", /ADD COLUMN\s+"fecha_expiracion" DATE,/.test(migr) && /ADD COLUMN\s+"max_alumnos" INTEGER;/.test(migr) && !/DEFAULT|DROP|UPDATE |DELETE /i.test(migr.replace(/--.*$/gm, "")) && /CHECK \("max_alumnos" IS NULL OR "max_alumnos" >= 0\)/.test(migr));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · B. Reglas puras (lib/instituciones/capacidad.ts)");
const cap = await import(pathToFileURL(path.join(RAIZ, "lib/instituciones/capacidad.ts")).href);
check("NULL → sin límite", cap.maximoEfectivo(null) === null && cap.maximoEfectivo(undefined) === null);
check("0 → 0 plazas", cap.maximoEfectivo(0) === 0);
check("negativo / NaN / infinito → 0 (lo seguro)", cap.maximoEfectivo(-3) === 0 && cap.maximoEfectivo(Number.NaN) === 0 && cap.maximoEfectivo(Number.POSITIVE_INFINITY) === 0);
check("decimal → se trunca hacia abajo", cap.maximoEfectivo(2.9) === 2);
check("sin límite: siempre cabe", cap.evaluarCupo(null, 10_000, 500).cabe && cap.evaluarCupo(null, 0, 1).disponibles === null);
check("0 plazas: no cabe ni 1", !cap.evaluarCupo(0, 0, 1).cabe);
check("pedir 0 plazas siempre cabe (alumno ya del colegio), incluso con límite 0", cap.evaluarCupo(0, 0, 0).cabe && cap.evaluarCupo(3, 5, 0).cabe);
check("3 de 5 + 2 cabe; 3 de 5 + 3 no", cap.evaluarCupo(5, 3, 2).cabe && !cap.evaluarCupo(5, 3, 3).cabe);
check("ocupadas por encima del tope (tope bajado después): disponibles = 0, no negativo", cap.evaluarCupo(2, 5, 1).disponibles === 0 && !cap.evaluarCupo(2, 5, 1).cabe);
{
  const e = new cap.CupoAgotadoError("Colegio X", cap.evaluarCupo(5, 5, 2));
  const c = cap.cuerpoCupoAgotado(e);
  check("mensaje de capacidad: ocupadas, máximo, libres y solicitadas", c.codigo === "capacidad_excedida" && /5 de 5 ocupadas, quedan 0 y la operación necesita 2/.test(c.error) && c.capacidad.solicitadas === 2);
  const a = cap.cuerpoCupoAgotadoAlumno();
  check("mensaje para el alumno: sin cifras del colegio", a.codigo === "capacidad_excedida" && !/\d/.test(a.error));
}

// ═══════════════════════════════════════════════════════════════════════════
const URL_REAL = process.env.T11_PG_URL;
const DIR = process.env.INGESTA_PGLITE_DIR;
let servidor = null;
let db = null;
let URL_LOCAL;
let conexiones;
if (URL_REAL) {
  const host = (() => { try { return new URL(URL_REAL).hostname; } catch { return ""; } })();
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    check("T11_PG_URL apunta a esta máquina (127.0.0.1/localhost)", false, `host=${host || "inválido"}`);
    fin();
  }
  modo = "PostgreSQL real local";
  conexiones = 10;
  const u = new URL(URL_REAL);
  u.searchParams.set("connection_limit", String(conexiones));
  URL_LOCAL = u.toString();
} else {
  if (!DIR) {
    console.log("\n · Base de datos: OMITIDA — falta INGESTA_PGLITE_DIR (o T11_PG_URL para un PostgreSQL local desechable).");
    fin(true);
  }
  if (path.resolve(DIR).toLowerCase().startsWith(RAIZ.toLowerCase())) {
    check("INGESTA_PGLITE_DIR está FUERA del proyecto", false);
    fin();
  }
  modo = "PGlite en memoria";
  conexiones = 1;
  const reqPg = createRequire(path.join(path.resolve(DIR), "package.json"));
  const { PGlite } = reqPg("@electric-sql/pglite");
  const { PGLiteSocketServer } = reqPg("@electric-sql/pglite-socket");
  console.log("\n · P. PGlite desechable con TODAS las migraciones del repositorio (incluida la de T11)");
  db = new PGlite();
  let falloMig = null;
  const dirMig = path.join(RAIZ, "prisma", "migrations");
  for (const m of readdirSync(dirMig).filter((d) => /^\d/.test(d)).sort()) {
    try {
      await db.exec(readFileSync(path.join(dirMig, m, "migration.sql"), "utf8"));
    } catch (e) {
      falloMig = `${m}: ${e.message}`;
      break;
    }
  }
  check("todas las migraciones (con 20261209100000_instituciones_licencia) se aplican en una base vacía", falloMig === null, falloMig ?? "");
  if (falloMig) fin();
  servidor = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1" });
  await servidor.start();
  URL_LOCAL = `postgresql://postgres:local@127.0.0.1:${servidor.server.address().port}/postgres?sslmode=disable&connection_limit=1`;
}

register("./s1-cargador.mjs", import.meta.url);
const { PrismaClient } = createRequire(path.join(RAIZ, "package.json"))("@prisma/client");
const prisma = new PrismaClient({ datasources: { db: { url: URL_LOCAL } } });
globalThis.prisma = prisma; // lib/prisma.ts reutiliza ESTE cliente: las rutas hablan sólo con esta base.

const SUF = `t11${Date.now().toString(36)}`;
const id = (x) => `${x}-${SUF}`;
// En minúsculas, como los guarda la aplicación (los esquemas de alta y el CSV las normalizan).
const correo = (x) => `${x}.${SUF}@ejemplo.invalid`.toLowerCase();
let codigo = 0;
try {
  // ── Datos sintéticos ──────────────────────────────────────────────────────
  console.log(`\n · Datos sintéticos (${modo}, ${conexiones} conexión/es)`);
  const COLEGIOS = { A: null, B: null, C: 0, D: 2, E: 5, F: 1, G: 0, H: 3 };
  for (const [k, max] of Object.entries(COLEGIOS)) {
    await prisma.institucion.create({ data: { id: id(`col${k}`), nombre: `Colegio ${k} ${SUF}`, maxAlumnos: max } });
  }
  const instNueva = await prisma.institucion.findUnique({ where: { id: id("colA") }, select: { maxAlumnos: true, fechaExpiracion: true } });
  check("un colegio creado sin datos de licencia queda con max_alumnos y fecha_expiracion NULL", instNueva.maxAlumnos === null && instNueva.fechaExpiracion === null);

  const U = (k, rol, inst) => ({ id: id(k), email: correo(k), passwordHash: "x", nombre: k, rol, institucionId: inst ? id(`col${inst}`) : null });
  await prisma.usuario.createMany({
    data: [
      U("sa", "SUPERADMIN", null),
      ...Object.keys(COLEGIOS).map((k) => U(`g${k}`, "GESTOR", k)),
      U("docA", "DOCENTE", "A"),
      U("dirA", "DIRECTOR", "A"),
      ...["e1", "e2", "x1", "x2", "x3", "x4", "z1", "z2", "z3", "z4", "z5"].map((k) => U(k, "ESTUDIANTE", null)),
    ],
  });
  await prisma.perfilEstudiante.createMany({ data: ["e1", "e2", "x1", "x2", "x3", "x4", "z1", "z2", "z3", "z4", "z5"].map((k) => ({ usuarioId: id(k), metadatos: {} })) });
  // Código de acceso: 4–12 caracteres (unirseSchema).
  const codigoDe = (k) => `${k}${SUF.slice(-8)}`.toUpperCase();
  const AULAS = { A1: "A", A2: "A", B1: "B", C1: "C", D1: "D", D2: "D", E1: "E", E2: "E", F1: "F", G1: "G", H1: "H" };
  for (const [k, inst] of Object.entries(AULAS)) {
    await prisma.aula.create({ data: { id: id(k), nombre: `Aula ${k}`, grado: 3, seccion: k, codigoAcceso: codigoDe(k), etapa: "SECUNDARIA", institucionId: id(`col${inst}`) } });
  }

  // ── Rutas reales ──────────────────────────────────────────────────────────
  const ruta = (r) => import(pathToFileURL(path.join(RAIZ, "app/api", r, "route.ts")).href);
  const R = {
    estudiantes: (await ruta("gestor/estudiantes")).POST,
    importar: (await ruta("gestor/importar")).POST,
    gMatriculas: (await ruta("gestor/matriculas")).POST,
    aMatriculas: (await ruta("admin/matriculas")).POST,
    unirse: (await ruta("estudiante/unirse")).POST,
  };
  const SES = (k) => {
    const u = { sa: "SUPERADMIN", docA: "DOCENTE", dirA: "DIRECTOR" }[k] ?? (k.startsWith("g") ? "GESTOR" : "ESTUDIANTE");
    return { user: { id: id(k), rol: u, name: k, institucionId: null } };
  };
  const llamar = async (quien, manejador, cuerpo) => {
    globalThis.__s1Sesion = quien ? SES(quien) : null;
    const res = await manejador(new Request("http://local.invalid/api/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) }));
    const texto = await res.text();
    let json = null;
    try { json = JSON.parse(texto); } catch {}
    return { status: res.status, json, texto };
  };
  const ocupadas = async (k) => {
    const f = await prisma.$queryRaw`SELECT COUNT(DISTINCT m."estudianteId")::int AS n FROM "matriculas" m JOIN "aulas" a ON a."id" = m."aulaId" JOIN "usuarios" u ON u."id" = m."estudianteId" WHERE a."institucionId" = ${id(`col${k}`)} AND u."rol" = 'ESTUDIANTE'`;
    return f[0].n;
  };
  const existe = async (k) => Boolean(await prisma.usuario.findUnique({ where: { email: correo(k) }, select: { id: true } }));
  const esCupo = (r) => r.status === 409 && r.json?.codigo === "capacidad_excedida";
  const sinFiltrar = (r) => !/prisma|P20\d\d|FOR UPDATE|SELECT|stack|postgres/i.test(r.texto);
  const alta = (g, k, aula) => llamar(g, R.estudiantes, { nombre: `Alumno ${k}`, email: correo(k), password: "Clave-T11-2026", aulaId: id(aula) });

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · C. NULL = sin límite · 0 = sin plazas · n > 0");
  {
    const r = await alta("gA", "a-nuevo1", "A1");
    check("NULL: el gestor da de alta un alumno → 201", r.status === 201, `${r.status} ${r.texto.slice(0, 120)}`);
    const r0 = await alta("gC", "c-nuevo1", "C1");
    check("0: el alta se rechaza → 409 capacidad_excedida", esCupo(r0), `${r0.status}`);
    check("  …mensaje legible con «límite 0», sin detalles internos", /límite 0/.test(r0.json?.error ?? "") && sinFiltrar(r0));
    check("  …y la cuenta NO se creó (la transacción se deshizo entera)", !(await existe("c-nuevo1")));
    const r1 = await alta("gD", "d-1", "D1");
    const r2 = await alta("gD", "d-2", "D1");
    check("D (2 plazas): 1.º y 2.º alumno → 201", r1.status === 201 && r2.status === 201, `${r1.status} ${r2.status}`);
    const r3 = await alta("gD", "d-3", "D1");
    check("D lleno (2/2): 3.º alumno → 409 capacidad_excedida", esCupo(r3) && r3.json.capacidad.ocupadas === 2 && r3.json.capacidad.maximo === 2 && r3.json.capacidad.solicitadas === 1, r3.texto.slice(0, 160));
    check("  …y no existe la cuenta del 3.º", !(await existe("d-3")));
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · D. Qué cuenta como plaza");
  {
    const d1 = (await prisma.usuario.findUnique({ where: { email: correo("d-1") } })).id;
    const r = await llamar("gD", R.gMatriculas, { email: correo("d-1"), aulaId: id("D2") });
    check("D lleno: matricular en OTRA aula del mismo colegio a un alumno que ya es del colegio → 201 (no pide plaza)", r.status === 201, `${r.status} ${r.texto.slice(0, 120)}`);
    check("  …y el colegio sigue con 2 alumnos distintos", (await ocupadas("D")) === 2);
    const antesA = await ocupadas("A");
    const rA = await llamar("gA", R.gMatriculas, { email: correo("d-1"), aulaId: id("A1") });
    check("el mismo alumno, matriculado también en el colegio A → 201", rA.status === 201);
    check("  …cuenta 1 en A (A sube en 1) y D no cambia", (await ocupadas("A")) === antesA + 1 && (await ocupadas("D")) === 2);
    check("docentes, director y gestores no ocupan plaza (A sólo cuenta alumnos matriculados)", (await ocupadas("A")) === 2);

    await prisma.usuario.update({ where: { email: correo("d-2") }, data: { activo: false } });
    const rS = await alta("gD", "d-4", "D1");
    check("alumno SUSPENDIDO con matrícula sigue ocupando plaza: D sigue lleno → 409", esCupo(rS));
    await prisma.matricula.deleteMany({ where: { estudiante: { email: correo("d-2") } } });
    check("borrar su matrícula libera la plaza (D: 1 alumno)", (await ocupadas("D")) === 1);
    const rL = await alta("gD", "d-4", "D1");
    check("  …y entonces el alta cabe → 201", rL.status === 201, `${rL.status}`);
    void d1;
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · E. Importación CSV");
  {
    // E: 5 plazas, 2 ya ocupadas por e1 (aula E1) y e2 (aula E2).
    await prisma.matricula.createMany({ data: [{ aulaId: id("E1"), estudianteId: id("e1") }, { aulaId: id("E2"), estudianteId: id("e2") }] });
    const csv = (filas) => ["nombre,email,password,aula", ...filas].join("\n");
    const cabe = csv([
      `Alumno E1,${correo("e1")},,${codigoDe("E2")}`, // ya es del colegio (otra aula): no pide plaza
      `Nuevo 1,${correo("n1")},Clave-T11-2026,`,
      `Nuevo 1 repetido,${correo("n1")},Clave-T11-2026,`, // duplicado: error de fila, no cuenta
      `Nuevo 2,${correo("n2")},,`,
      `Nuevo 3,${correo("n3")},,`,
      `Docente,${correo("docA")},,`, // otra cuenta: error de fila, no cuenta
    ]);
    const r = await llamar("gE", R.importar, { csv: cabe, aulaId: id("E1") });
    const s = r.json?.resumen;
    check("lote que cabe justo (2 ocupadas + 3 nuevas = 5) → 200", r.status === 200, `${r.status} ${r.texto.slice(0, 200)}`);
    check("  …3 cuentas nuevas, 1 matrícula de alumno existente, 2 errores de fila (duplicado y docente)", s?.creados === 3 && s?.matriculados === 1 && s?.errores === 2, JSON.stringify(s));
    check("  …el duplicado y el alumno ya del colegio NO inflaron el recuento: E = 5 de 5", (await ocupadas("E")) === 5);
    // T11.1: la escritura por conjuntos deja lo mismo que crearAlumno + matricularEnAula.
    {
      const nuevos = await prisma.usuario.findMany({ where: { email: { in: [correo("n1"), correo("n2"), correo("n3")] } }, select: { id: true, rol: true, passwordHash: true, perfilEstudiante: { select: { etapa: true, curso: true } } } });
      check("  …cuentas nuevas: ESTUDIANTE, contraseña cifrada (bcrypt) y perfil con el grado del aula", nuevos.length === 3 && nuevos.every((u) => u.rol === "ESTUDIANTE" && /^\$2[aby]\$10\$/.test(u.passwordHash) && u.perfilEstudiante?.etapa === "SECUNDARIA" && u.perfilEstudiante?.curso === 3));
      const ids = nuevos.map((u) => u.id);
      const mats = await prisma.matricula.findMany({ where: { estudianteId: { in: [...ids, id("e1")] }, aula: { institucionId: id("colE") }, origen: "GESTOR" }, select: { id: true, creadoPorId: true } });
      check("  …4 matrículas GESTOR creadas por el gestor (3 nuevas + e1 en su 2.ª aula)", mats.length === 4 && mats.every((m) => m.creadoPorId === id("gE")));
      const aud = await prisma.logAuditoria.findMany({ where: { usuarioId: id("gE") }, select: { accion: true, entidadId: true } });
      check("  …auditoría: 3 USUARIO_CREADO y 4 MATRICULA_CREADA, una por fila escrita", aud.filter((a) => a.accion === "USUARIO_CREADO" && ids.includes(a.entidadId)).length === 3 && aud.filter((a) => a.accion === "MATRICULA_CREADA" && mats.some((m) => m.id === a.entidadId)).length === 4);
      check("  …un alumno existente sin etapa recibe la del aula (regla de matricularEnAula)", (await prisma.perfilEstudiante.findUnique({ where: { usuarioId: id("e1") } })).etapa === "SECUNDARIA");
    }

    const usuariosAntes = await prisma.usuario.count();
    const matriculasAntes = await prisma.matricula.count();
    const auditAntes = await prisma.logAuditoria.count();
    const grande = csv([`Nuevo 4,${correo("n4")},,`, `Nuevo 5,${correo("n5")},,`, `Alumno E2,${correo("e2")},,`]);
    const r2 = await llamar("gE", R.importar, { csv: grande, aulaId: id("E1") });
    check("lote que NO cabe (5/5 + 2 nuevas) → 409 capacidad_excedida", esCupo(r2), `${r2.status} ${r2.texto.slice(0, 160)}`);
    check("  …dice uso, máximo y plazas pedidas (5, 5, 2)", r2.json?.capacidad?.ocupadas === 5 && r2.json?.capacidad?.maximo === 5 && r2.json?.capacidad?.solicitadas === 2 && /5 de 5 ocupadas/.test(r2.json?.error ?? ""));
    check("  …SIN escrituras parciales: ni usuarios, ni matrículas, ni auditoría nuevos", (await prisma.usuario.count()) === usuariosAntes && (await prisma.matricula.count()) === matriculasAntes && (await prisma.logAuditoria.count()) === auditAntes && !(await existe("n4")) && !(await existe("n5")));
    check("  …sin detalles internos", sinFiltrar(r2));

    // F: 1 plaza. Un alumno de OTRO colegio (x1, matriculado en A) sí pide plaza en F.
    await prisma.matricula.create({ data: { aulaId: id("A2"), estudianteId: id("x1") } });
    const rF = await llamar("gF", R.importar, { csv: csv([`X1,${correo("x1")},,`, `Nuevo F,${correo("nf")},,`]), aulaId: id("F1") });
    check("F (1 plaza): alumno de otro colegio + 1 nuevo = 2 plazas → 409, nada escrito", esCupo(rF) && rF.json.capacidad.solicitadas === 2 && !(await existe("nf")) && (await ocupadas("F")) === 0);
    const rF2 = await llamar("gF", R.importar, { csv: csv([`X1,${correo("x1")},,`]), aulaId: id("F1") });
    check("F: sólo el alumno de otro colegio → 200; cuenta 1 en F y A no cambia", rF2.status === 200 && (await ocupadas("F")) === 1 && (await ocupadas("A")) === 3, `${rF2.status} A=${await ocupadas("A")}`);
    const rF3 = await llamar("gF", R.importar, { csv: csv([`X1 otra vez,${correo("x1")},,`]), aulaId: id("F1") });
    check("F lleno: re-importar al MISMO alumno no pide plaza → 200 «ya-matriculado»", rF3.status === 200 && rF3.json?.resumen?.yaMatriculados === 1);

    // Regresión: el archivo mixto de qa/pmv3-ronda6.mjs (separador «;», errores
    // de fila que no impiden importar el resto), en un colegio SIN límite.
    await prisma.matricula.create({ data: { aulaId: id("B1"), estudianteId: id("z1") } });
    const mixto = [
      "nombre;correo;contraseña;aula",
      `CSV Uno;${correo("csv1")};;`,
      `CSV Dos;${correo("csv2")};Clave-QA-22;${codigoDe("B1")}`,
      `Ya matriculado;${correo("z1")};;`,
      `Docente;${correo("docA")};;`,
      "Mal;no-es-correo;;",
      `Sin aula;${correo("sinaula")};;AULA-QUE-NO-EXISTE`,
    ].join("\n");
    const rM = await llamar("gB", R.importar, { csv: mixto, aulaId: id("B1") });
    const sM = rM.json?.resumen ?? {};
    check("sin límite (NULL): el CSV mixto de ronda6 da 2 creados, 1 ya matriculado, 3 errores de fila", rM.status === 200 && sM.creados === 2 && sM.yaMatriculados === 1 && sM.errores === 3, `${rM.status} ${JSON.stringify(sM)}`);
    const f1 = rM.json?.resultados?.find((r) => r.email === correo("csv1"));
    check("  …la contraseña generada vuelve UNA vez (Mate-…) y la cuenta del docente no se toca", f1?.estado === "creado" && f1?.generada === true && /^Mate-/.test(f1?.password ?? "") && (await prisma.usuario.findUnique({ where: { email: correo("docA") } })).rol === "DOCENTE");
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · F. Las cinco vías aplican la MISMA regla (colegio G, 0 plazas)");
  {
    const rs = {
      "gestor/estudiantes": await alta("gG", "g-nuevo", "G1"),
      "gestor/importar": await llamar("gG", R.importar, { csv: `nombre,email\nG nuevo,${correo("g-csv")}`, aulaId: id("G1") }),
      "gestor/matriculas": await llamar("gG", R.gMatriculas, { email: correo("x2"), aulaId: id("G1") }),
      "admin/matriculas": await llamar("sa", R.aMatriculas, { estudianteId: id("x3"), aulaId: id("G1") }),
      "estudiante/unirse": await llamar("x4", R.unirse, { codigoAcceso: codigoDe("G1") }),
    };
    for (const [nombre, r] of Object.entries(rs)) check(`${nombre} → 409 capacidad_excedida`, esCupo(r) && sinFiltrar(r), `${r.status} ${r.texto.slice(0, 120)}`);
    check("el alumno que se une con código NO ve cifras del colegio", !/\d/.test(rs["estudiante/unirse"].json?.error ?? "x"));
    check("G sigue con 0 alumnos y sin cuentas nuevas", (await ocupadas("G")) === 0 && !(await existe("g-nuevo")) && !(await existe("g-csv")));
    // Y con plazas, las mismas vías funcionan (B, sin límite).
    const ok1 = await llamar("sa", R.aMatriculas, { estudianteId: id("x3"), aulaId: id("B1") });
    const ok2 = await llamar("x4", R.unirse, { codigoAcceso: codigoDe("B1") });
    const ok3 = await llamar("gB", R.gMatriculas, { email: correo("x2"), aulaId: id("B1") });
    check("con plazas (B, sin límite): admin/matriculas, unirse y gestor/matriculas → 201", ok1.status === 201 && ok2.status === 201 && ok3.status === 201, `${ok1.status} ${ok2.status} ${ok3.status}`);
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · G. Nadie se salta el tope con otro rol u otro colegio");
  {
    const antesD = await ocupadas("D");
    const intentos = [
      ["alumno → gestor/estudiantes", await llamar("z1", R.estudiantes, { nombre: "Z", email: correo("zz1"), password: "Clave-T11-2026", aulaId: id("D1") }), 403],
      ["docente → gestor/importar", await llamar("docA", R.importar, { csv: `nombre,email\nZ,${correo("zz2")}`, aulaId: id("D1") }), 403],
      ["director → admin/matriculas", await llamar("dirA", R.aMatriculas, { estudianteId: id("z2"), aulaId: id("D1") }), 403],
      ["anónimo → gestor/matriculas", await llamar(null, R.gMatriculas, { email: correo("z3"), aulaId: id("D1") }), 401],
      ["gestor de B → alta en un aula de D", await alta("gB", "zz3", "D1"), 404],
      ["gestor de B → CSV con aula por defecto de D", await llamar("gB", R.importar, { csv: `nombre,email\nZ,${correo("zz4")}`, aulaId: id("D1") }), 404],
      ["docente → estudiante/unirse", await llamar("docA", R.unirse, { codigoAcceso: codigoDe("D1") }), 403],
    ];
    for (const [n, r, esperado] of intentos) check(`${n} → ${esperado}`, r.status === esperado, `${r.status}`);
    check("D no cambió y no se creó ninguna cuenta", (await ocupadas("D")) === antesD && !(await existe("zz1")) && !(await existe("zz2")) && !(await existe("zz3")) && !(await existe("zz4")));
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · T11.1 — Administración del tope (PUT /api/admin/instituciones/[id]/capacidad)");
  {
    const { PUT } = await ruta("admin/instituciones/[id]/capacidad");
    const poner = async (quien, idColegio, cuerpo) => {
      globalThis.__s1Sesion = quien ? SES(quien) : null;
      const res = await PUT(
        new Request("http://local.invalid/api/x", { method: "PUT", headers: { "content-type": "application/json" }, body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo) }),
        { params: Promise.resolve({ id: idColegio }) },
      );
      const texto = await res.text();
      let json = null;
      try { json = JSON.parse(texto); } catch {}
      return { status: res.status, json, texto };
    };
    const maxDe = async (k) => (await prisma.institucion.findUnique({ where: { id: id(`col${k}`) }, select: { maxAlumnos: true } })).maxAlumnos;
    const auditAntes = await prisma.logAuditoria.count({ where: { accion: "CAPACIDAD_MODIFICADA" } });

    // B: sin límite, con alumnos (z1, x2, x3, x4, csv1, csv2 → los cuenta la ruta).
    const usadosB = await ocupadas("B");
    let r = await poner("sa", id("colB"), { maxAlumnos: usadosB + 3 });
    check("SUPERADMIN fija un tope → 200 con alumnos/máximo/libres", r.status === 200 && r.json?.capacidad?.maximo === usadosB + 3 && r.json?.capacidad?.disponibles === 3 && r.json?.excedido === false && (await maxDe("B")) === usadosB + 3, r.texto.slice(0, 160));
    r = await poner("sa", id("colB"), { maxAlumnos: usadosB + 10 });
    check("SUPERADMIN lo amplía → 200", r.status === 200 && (await maxDe("B")) === usadosB + 10);
    r = await poner("sa", id("colB"), { maxAlumnos: usadosB + 1 });
    check("SUPERADMIN lo reduce sin bajar del uso → 200 sin pedir confirmación", r.status === 200 && (await maxDe("B")) === usadosB + 1);

    const matriculasB = await prisma.matricula.count({ where: { aula: { institucionId: id("colB") } } });
    r = await poner("sa", id("colB"), { maxAlumnos: 1 });
    check("bajar POR DEBAJO del uso sin confirmar → 409 confirmar_reduccion, sin guardar", r.status === 409 && r.json?.codigo === "confirmar_reduccion" && r.json?.capacidad?.alumnos === usadosB && (await maxDe("B")) === usadosB + 1, r.texto.slice(0, 160));
    r = await poner("sa", id("colB"), { maxAlumnos: 1, confirmarReduccion: true });
    check("…confirmado → 200, excedido = true", r.status === 200 && r.json?.excedido === true && (await maxDe("B")) === 1);
    check("…NO se borra ninguna matrícula ni se suspende a nadie", (await prisma.matricula.count({ where: { aula: { institucionId: id("colB") } } })) === matriculasB && (await prisma.usuario.count({ where: { id: { in: [id("z1"), id("x2"), id("x3"), id("x4")] }, activo: false } })) === 0);
    const bloqueada = await alta("gB", "b-tras-reducir", "B1");
    const unirseB = await llamar("z2", R.unirse, { codigoAcceso: codigoDe("B1") });
    check("…y las matrículas NUEVAS quedan bloqueadas (gestor y código) → 409", esCupo(bloqueada) && esCupo(unirseB) && !(await existe("b-tras-reducir")));
    const yaDelColegio = await llamar("gB", R.gMatriculas, { email: correo("x2"), aulaId: id("B1") });
    check("…un alumno que ya es del colegio no pide plaza (409 «ya matriculado», no de capacidad)", yaDelColegio.status === 409 && yaDelColegio.json?.codigo !== "capacidad_excedida");
    r = await poner("sa", id("colB"), { maxAlumnos: null });
    check("SUPERADMIN restaura «sin límite» (null) → 200", r.status === 200 && r.json?.capacidad?.maximo === null && r.json?.capacidad?.disponibles === null && (await maxDe("B")) === null);
    const trasRestaurar = await alta("gB", "b-tras-restaurar", "B1");
    check("…y vuelven a admitirse matrículas nuevas → 201", trasRestaurar.status === 201);
    r = await poner("sa", id("colB"), { maxAlumnos: null });
    check("guardar el mismo valor → 200 sin cambio (cambiado = false)", r.status === 200 && r.json?.cambiado === false);
    const auditDespues = await prisma.logAuditoria.findMany({ where: { accion: "CAPACIDAD_MODIFICADA", entidadId: id("colB") }, orderBy: { creadoEn: "asc" } });
    check("cada cambio real queda en la auditoría (5) con valor previo y nuevo", auditDespues.length === 5 && (await prisma.logAuditoria.count({ where: { accion: "CAPACIDAD_MODIFICADA" } })) === auditAntes + 5 && auditDespues[4].datosPrevios?.maxAlumnos === 1 && auditDespues[4].datosNuevos?.maxAlumnos === null);

    const invalidos = [
      ["negativo", { maxAlumnos: -1 }],
      ["decimal", { maxAlumnos: 2.5 }],
      ["texto", { maxAlumnos: "10" }],
      ["sin el campo", {}],
      ["demasiado grande", { maxAlumnos: 100_001 }],
      ["campo extra (institucionId)", { maxAlumnos: 5, institucionId: id("colA") }],
      ["JSON roto", "{no es json"],
    ];
    for (const [n, cuerpo] of invalidos) {
      const x = await poner("sa", id("colA"), cuerpo);
      check(`inválido (${n}) → 400 con mensaje`, x.status === 400 && typeof x.json?.error === "string" && x.json.error.length > 0, `${x.status} ${x.texto.slice(0, 100)}`);
    }
    check("…y A sigue sin límite", (await maxDe("A")) === null);
    const noExiste = await poner("sa", "no-existe-" + SUF, { maxAlumnos: 5 });
    check("colegio inexistente → 404", noExiste.status === 404);
    for (const [quien, esperado] of [["gA", 403], ["docA", 403], ["dirA", 403], ["z1", 403], [null, 401]]) {
      const x = await poner(quien, id("colA"), { maxAlumnos: 0 });
      check(`${quien ?? "anónimo"} no cambia el tope → ${esperado}`, x.status === esperado && (await maxDe("A")) === null, `${x.status}`);
    }
  }

  console.log("\n · T11.1 — El gestor ve las plazas de SU colegio (GET /api/gestor/resumen)");
  {
    const { GET } = await ruta("gestor/resumen");
    globalThis.__s1Sesion = SES("gE");
    const r = await GET(new Request("http://local.invalid/api/gestor/resumen"));
    const d = await r.json();
    check("gestor de E: capacidad { alumnos 5, máximo 5, libres 0 }", r.status === 200 && JSON.stringify(d.capacidad) === JSON.stringify({ alumnos: 5, maximo: 5, disponibles: 0 }), JSON.stringify(d.capacidad));
    check("…sin el campo crudo max_alumnos ni datos de otro colegio", !("maxAlumnos" in (d.colegio ?? {})) && d.colegio?.id === id("colE"));
    globalThis.__s1Sesion = SES("docA");
    check("un docente no ve el resumen del gestor (403)", (await GET(new Request("http://local.invalid/api/gestor/resumen"))).status === 403);
  }

  console.log("\n · Vista del administrador (GET /api/admin/instituciones, sólo lectura)");
  {
    const { GET } = await ruta("admin/instituciones");
    globalThis.__s1Sesion = SES("sa");
    const r = await GET(new Request("http://local.invalid/api/admin/instituciones"));
    const lista = (await r.json()).instituciones ?? [];
    const de = (k) => lista.find((c) => c.id === id(`col${k}`))?.capacidad;
    check("E (5 de 5): alumnos 5, máximo 5, disponibles 0", JSON.stringify(de("E")) === JSON.stringify({ alumnos: 5, maximo: 5, disponibles: 0 }), JSON.stringify(de("E")));
    check("A sin límite: máximo null y disponibles null", de("A")?.maximo === null && de("A")?.disponibles === null && de("A")?.alumnos === 3, JSON.stringify(de("A")));
    globalThis.__s1Sesion = SES("gA");
    const r2 = await GET(new Request("http://local.invalid/api/admin/instituciones"));
    check("un gestor no ve esa vista (403)", r2.status === 403);
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · H. Valores de capacidad inválidos");
  {
    let rechazado = false;
    try {
      await prisma.institucion.update({ where: { id: id("colA") }, data: { maxAlumnos: -1 } });
    } catch {
      rechazado = true;
    }
    check("la base rechaza max_alumnos negativo (CHECK)", rechazado);
    const filas = await prisma.$queryRaw`SELECT "max_alumnos" FROM "instituciones" WHERE "id" = ${id("colA")} FOR UPDATE`;
    check("SELECT … FOR UPDATE sobre instituciones es SQL válido en esta base", Array.isArray(filas) && filas.length === 1);
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log(`\n · I. Concurrencia: 8 altas simultáneas contra 3 plazas (colegio H) — ${modo}`);
  {
    globalThis.__s1Sesion = SES("gH");
    const req = (i) => new Request("http://local.invalid/api/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nombre: `Simultáneo ${i}`, email: correo(`h-${i}`), password: "Clave-T11-2026", aulaId: id("H1") }) });
    const respuestas = await Promise.all(Array.from({ length: 8 }, (_, i) => R.estudiantes(req(i))));
    const estados = respuestas.map((r) => r.status);
    const creados = estados.filter((s) => s === 201).length;
    const rechazados = estados.filter((s) => s === 409).length;
    check("exactamente 3 altas (201) y 5 rechazos (409)", creados === 3 && rechazados === 5, estados.join(","));
    check("H termina con 3 alumnos: nunca por encima del tope", (await ocupadas("H")) === 3);
    // Y mezclando vías: CSV + matrícula + unirse a la vez contra 0 plazas libres.
    await prisma.institucion.update({ where: { id: id("colH") }, data: { maxAlumnos: 4 } });
    const mezcla = await Promise.all([
      llamar("gH", R.importar, { csv: `nombre,email\nM1,${correo("hm1")}\nM2,${correo("hm2")}`, aulaId: id("H1") }),
      llamar("sa", R.aMatriculas, { estudianteId: id("z4"), aulaId: id("H1") }),
      llamar("z5", R.unirse, { codigoAcceso: codigoDe("H1") }),
    ]);
    check("vías mezcladas a la vez contra 1 plaza libre: H nunca pasa de 4", (await ocupadas("H")) <= 4, `H=${await ocupadas("H")} estados=${mezcla.map((r) => r.status).join(",")}`);
    if (conexiones === 1) {
      console.log("  · AVISO: con PGlite (1 conexión) estas transacciones se ejecutaron EN FILA. Esto NO demuestra el bloqueo");
      console.log("    FOR UPDATE entre transacciones concurrentes; para eso, repetir con T11_PG_URL (PostgreSQL local desechable).");
    } else {
      console.log(`  · Ejecutado con un pool de ${conexiones} conexiones contra PostgreSQL real: transacciones concurrentes de verdad.`);
    }
  }
} catch (e) {
  codigo = 1;
  check("la prueba se ejecuta sin errores", false, e?.stack?.split("\n").slice(0, 3).join(" | ") ?? String(e));
} finally {
  if (URL_REAL) {
    // Limpieza de lo creado en la base desechable (por sufijo).
    try {
      await prisma.institucion.deleteMany({ where: { id: { endsWith: SUF } } });
      await prisma.usuario.deleteMany({ where: { email: { endsWith: `.${SUF}@ejemplo.invalid` } } });
    } catch (e) {
      console.log(`  · Limpieza incompleta: ${e?.message?.split("\n")[0]}`);
    }
  }
  await prisma.$disconnect();
  if (servidor) await servidor.stop();
  if (db) await db.close();
}
if (codigo) fin();
fin();
