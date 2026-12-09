// T11.1 — CONCURRENCIA REAL de la capacidad del colegio en PostgreSQL.
//
//   T11_PG_URL=postgresql://postgres@127.0.0.1:54330/basedesechable \
//   node --experimental-transform-types --no-warnings qa/t11-1-concurrencia-pg.mjs
//
// Requisitos: un PostgreSQL LOCAL y DESECHABLE con las migraciones del
// repositorio ya aplicadas (`DATABASE_URL=<url> npx prisma migrate deploy`).
// Sólo acepta 127.0.0.1/localhost. Sin T11_PG_URL no hace nada y lo dice:
// la concurrencia queda NO VERIFICADA (PGlite tiene una sola conexión y no
// sirve para esto).
//
// Las rutas son las reales (sólo `@/auth` se sustituye; la sesión de cada
// petición va en un AsyncLocalStorage, así que peticiones simultáneas de
// usuarios distintos no se pisan). El cliente Prisma de las rutas usa un pool
// de POOL conexiones independientes; la prueba comprueba que de verdad se
// abrieron y que hubo esperas por bloqueo.
//
//   C0 · Control negativo: el MISMO patrón «contar y luego insertar» SIN
//        bloqueo sobre-reserva plazas en esta base → la prueba es capaz de
//        detectar la carrera. Con FOR UPDATE, no.
//   C1 · Sonda de bloqueo: con la fila del colegio bloqueada por otra
//        transacción, la ruta ESPERA (wait_event Lock) y, al soltarla, decide
//        con el valor que dejó esa transacción.
//   C2 · 8 altas simultáneas contra 3 plazas, 5 rondas.
//   C3 · 4 importaciones CSV simultáneas (2 alumnos cada una) contra 3 plazas.
//   C4 · Las cinco vías a la vez contra 1 plaza.
//   C5 · Alumno ya del colegio: no pide plaza, aunque se matricule a la vez
//        por varias vías; sin matrículas duplicadas ni errores 500.
//   C6 · Alumno de otro colegio: pide plaza en el nuevo; el suyo no cambia.
//   C7 · Suspendidos siguen ocupando plaza bajo concurrencia.
//   C8 · Colegio sin límite: 12 altas simultáneas, todas 201.
//   C9 · Cambiar el tope (SUPERADMIN) mientras se matricula: nunca por encima
//        del tope vigente cuando se reservó.
//   Global · ningún 500, ninguna matrícula duplicada, ningún deadlock.

import { AsyncLocalStorage } from "node:async_hooks";
import { createRequire, register } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const POOL = 16;
let ok = 0;
const fallos = [];
function check(nombre, condicion, detalle = "") {
  if (condicion) {
    ok++;
    console.log(`  ✓ ${nombre}${detalle ? `  (${detalle})` : ""}`);
  } else {
    fallos.push(nombre);
    console.log(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ""}`);
  }
}
function fin() {
  console.log(`\nT11.1 · concurrencia en PostgreSQL: ${ok} correctas, ${fallos.length} fallidas`);
  process.exit(fallos.length ? 1 : 0);
}

const URL_REAL = process.env.T11_PG_URL;
if (!URL_REAL) {
  console.log("\nT11.1 · concurrencia: NO VERIFICADA — falta T11_PG_URL (PostgreSQL local desechable con las migraciones aplicadas).");
  process.exit(0);
}
const host = (() => { try { return new URL(URL_REAL).hostname; } catch { return ""; } })();
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
  check("T11_PG_URL apunta a esta máquina (127.0.0.1/localhost)", false, `host=${host || "inválido"}`);
  fin();
}
const APP = `t11conc${Date.now().toString(36)}`;
const u = new URL(URL_REAL);
u.searchParams.set("connection_limit", String(POOL));
u.searchParams.set("pool_timeout", "60");
u.searchParams.set("application_name", APP);

register("./s1-cargador.mjs", import.meta.url);
const { PrismaClient } = createRequire(path.join(RAIZ, "package.json"))("@prisma/client");
const prisma = new PrismaClient({ datasources: { db: { url: u.toString() } } });
globalThis.prisma = prisma;
// Una conexión APARTE (fuera del pool de las rutas) para observar y para la sonda.
const uObs = new URL(URL_REAL);
uObs.searchParams.set("connection_limit", "2");
uObs.searchParams.set("application_name", `${APP}obs`);
const observador = new PrismaClient({ datasources: { db: { url: uObs.toString() } } });

const contexto = new AsyncLocalStorage();
globalThis.__s1Contexto = contexto;

const SUF = `c${Date.now().toString(36)}`;
const id = (x) => `${x}-${SUF}`;
const correo = (x) => `${x}.${SUF}@ejemplo.invalid`.toLowerCase();
const codigoDe = (k) => `${k}${SUF.slice(-7)}`.toUpperCase().slice(0, 12);
const respuestas = [];

let codigoSalida = 0;
try {
  const version = (await observador.$queryRaw`SELECT version() AS v`)[0].v;
  console.log(`\n · Base: ${version.split(",")[0]} · pool de las rutas: ${POOL} conexiones`);

  const ruta = (r) => import(pathToFileURL(path.join(RAIZ, "app/api", r, "route.ts")).href);
  const R = {
    estudiantes: (await ruta("gestor/estudiantes")).POST,
    importar: (await ruta("gestor/importar")).POST,
    gMatriculas: (await ruta("gestor/matriculas")).POST,
    aMatriculas: (await ruta("admin/matriculas")).POST,
    unirse: (await ruta("estudiante/unirse")).POST,
    capacidad: (await ruta("admin/instituciones/[id]/capacidad")).PUT,
  };
  const { reservarCupo } = await import(pathToFileURL(path.join(RAIZ, "lib/instituciones/capacidad.ts")).href);

  // ── Datos sintéticos ──────────────────────────────────────────────────────
  const colegio = async (k, max) => {
    await prisma.institucion.create({ data: { id: id(`col${k}`), nombre: `Colegio ${k} ${SUF}`, maxAlumnos: max } });
    await prisma.usuario.create({ data: { id: id(`g${k}`), email: correo(`g${k}`), passwordHash: "x", nombre: `Gestor ${k}`, rol: "GESTOR", institucionId: id(`col${k}`) } });
    for (const a of ["1", "2", "3"]) {
      await prisma.aula.create({ data: { id: id(`${k}${a}`), nombre: `Aula ${k}${a}`, grado: 3, seccion: a, codigoAcceso: codigoDe(`${k}${a}`), etapa: "SECUNDARIA", institucionId: id(`col${k}`) } });
    }
  };
  const alumno = async (k) => {
    await prisma.usuario.create({ data: { id: id(k), email: correo(k), passwordHash: "x", nombre: k, rol: "ESTUDIANTE", perfilEstudiante: { create: { metadatos: {} } } } });
    return id(k);
  };
  const matricular = (k, aula) => prisma.matricula.create({ data: { aulaId: id(aula), estudianteId: id(k) } });
  await prisma.usuario.create({ data: { id: id("sa"), email: correo("sa"), passwordHash: "x", nombre: "SA", rol: "SUPERADMIN" } });

  const SES = (k, rol) => ({ user: { id: id(k), rol, name: k, institucionId: null } });
  const llamar = (sesion, manejador, cuerpo, params, metodo = "POST") =>
    contexto.run(sesion, async () => {
      const res = await manejador(
        new Request("http://local.invalid/api/x", { method: metodo, headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) }),
        params ? { params: Promise.resolve(params) } : undefined,
      );
      const texto = await res.text();
      let json = null;
      try { json = JSON.parse(texto); } catch {}
      const r = { status: res.status, json, texto };
      respuestas.push(r);
      return r;
    });
  const gestor = (k) => SES(`g${k}`, "GESTOR");
  const est = (k) => SES(k, "ESTUDIANTE");
  const SA = SES("sa", "SUPERADMIN");
  const alta = (k, aula, emailK) => llamar(gestor(k), R.estudiantes, { nombre: `N ${emailK}`, email: correo(emailK), password: "Clave-T11-2026", aulaId: id(aula) });
  const ocupadas = async (k) => (await observador.$queryRaw`SELECT COUNT(DISTINCT m."estudianteId")::int AS n FROM "matriculas" m JOIN "aulas" a ON a."id" = m."aulaId" JOIN "usuarios" u ON u."id" = m."estudianteId" WHERE a."institucionId" = ${id(`col${k}`)} AND u."rol" = 'ESTUDIANTE'`)[0].n;
  const existe = async (k) => Boolean(await observador.usuario.findUnique({ where: { email: correo(k) }, select: { id: true } }));
  const esCupo = (r) => r.status === 409 && r.json?.codigo === "capacidad_excedida";
  const estados = (rs) => rs.map((r) => r.status).join(",");

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · C0. Control negativo: «contar y luego insertar» SIN bloqueo frente a CON bloqueo (8 transacciones, 3 plazas)");
  {
    for (const [k, conBloqueo] of [["N", false], ["L", true]]) {
      await colegio(k, 3);
      const ids = await Promise.all(Array.from({ length: 8 }, (_, i) => alumno(`${k}a${i}`)));
      const intentos = await Promise.allSettled(
        ids.map((estudianteId) =>
          prisma.$transaction(
            async (tx) => {
              if (conBloqueo) await tx.$queryRaw`SELECT 1 FROM "instituciones" WHERE "id" = ${id(`col${k}`)} FOR UPDATE`;
              const n = (await tx.$queryRaw`SELECT COUNT(DISTINCT m."estudianteId")::int AS n FROM "matriculas" m JOIN "aulas" a ON a."id" = m."aulaId" WHERE a."institucionId" = ${id(`col${k}`)}`)[0].n;
              await tx.$executeRaw`SELECT pg_sleep(0.3)`; // ventana de carrera deliberada
              if (n >= 3) throw new Error("lleno");
              await tx.matricula.create({ data: { aulaId: id(`${k}1`), estudianteId } });
            },
            { timeout: 30_000, maxWait: 30_000 },
          ),
        ),
      );
      const hechas = intentos.filter((x) => x.status === "fulfilled").length;
      if (!conBloqueo) {
        check("SIN bloqueo, la carrera SE PRODUCE en esta base (más de 3 matrículas): la prueba detecta sobre-reservas", hechas > 3 && (await ocupadas(k)) > 3, `${hechas} matrículas para 3 plazas`);
      } else {
        check("CON SELECT … FOR UPDATE, exactamente 3", hechas === 3 && (await ocupadas(k)) === 3, `${hechas} matrículas`);
      }
    }
    const conexiones = (await observador.$queryRaw`SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE application_name = ${APP}`)[0].n;
    check(`el pool de las rutas abrió varias conexiones independientes (> 1)`, conexiones > 1, `${conexiones} conexiones con application_name=${APP}`);
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · C1. Sonda: la ruta ESPERA al bloqueo del colegio y decide con el valor posterior");
  {
    await colegio("P", 5);
    let soltar;
    const liberada = new Promise((r) => { soltar = r; });
    let bloqueado;
    const tieneBloqueo = new Promise((r) => { bloqueado = r; });
    const sostener = observador.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "instituciones" WHERE "id" = ${id("colP")} FOR UPDATE`;
        bloqueado();
        await liberada;
        // Antes de soltar, otra «administración» deja el colegio sin plazas.
        await tx.institucion.update({ where: { id: id("colP") }, data: { maxAlumnos: 0 } });
      },
      { timeout: 30_000 },
    );
    await tieneBloqueo;
    let resuelta = false;
    const peticion = alta("P", "P1", "p-sonda").then((r) => { resuelta = true; return r; });
    await new Promise((r) => setTimeout(r, 1500));
    const esperando = (await observador.$queryRaw`SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE application_name = ${APP} AND wait_event_type = 'Lock'`)[0].n;
    check("con el colegio bloqueado por otra transacción, la ruta NO ha respondido aún", !resuelta);
    check("…y PostgreSQL la muestra esperando un bloqueo (wait_event_type = Lock)", esperando >= 1, `${esperando} sesión(es) esperando`);
    soltar();
    await sostener;
    const r = await peticion;
    check("al soltar, la ruta decide con el tope que dejó la otra transacción (0) → 409, sin crear la cuenta", esCupo(r) && !(await existe("p-sonda")), `${r.status}`);
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · C2. 8 altas simultáneas (gestor/estudiantes) contra 3 plazas · 5 rondas");
  for (let ronda = 1; ronda <= 5; ronda++) {
    const k = `R${ronda}`;
    await colegio(k, 5);
    await alumno(`${k}x`);
    await alumno(`${k}y`);
    await matricular(`${k}x`, `${k}1`);
    await matricular(`${k}y`, `${k}2`);
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => alta(k, `${k}${1 + (i % 3)}`, `${k}n${i}`)));
    const creados = rs.filter((r) => r.status === 201).length;
    check(`ronda ${ronda}: exactamente 3 × 201 y 5 × 409 capacidad; el colegio acaba en 5 de 5`, creados === 3 && rs.filter(esCupo).length === 5 && (await ocupadas(k)) === 5, estados(rs));
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · C3. 4 importaciones CSV simultáneas (2 alumnos nuevos cada una) contra 3 plazas");
  {
    await colegio("C", 3);
    const lotes = [0, 1, 2, 3].map((i) => `nombre,email\nCSV ${i}a,${correo(`c${i}a`)}\nCSV ${i}b,${correo(`c${i}b`)}`);
    const rs = await Promise.all(lotes.map((csv) => llamar(gestor("C"), R.importar, { csv, aulaId: id("C1") })));
    const bien = rs.map((r, i) => [r, i]).filter(([r]) => r.status === 200);
    check("exactamente 1 importación entra (200) y 3 se rechazan enteras (409 capacidad)", bien.length === 1 && rs.filter(esCupo).length === 3, estados(rs));
    check("el colegio queda en 2 de 3: nunca por encima", (await ocupadas("C")) === 2);
    const perdedoras = rs.map((r, i) => i).filter((i) => rs[i].status !== 200);
    let parciales = 0;
    for (const i of perdedoras) for (const s of ["a", "b"]) if (await existe(`c${i}${s}`)) parciales++;
    check("ninguna importación rechazada dejó cuentas a medias", parciales === 0, `${parciales} cuentas sobrantes`);
    const r2 = await Promise.all([0, 1].map((i) => llamar(gestor("C"), R.importar, { csv: `nombre,email\nUna ${i},${correo(`c-uno${i}`)}`, aulaId: id("C2") })));
    check("después, 2 importaciones de 1 alumno contra 1 plaza: exactamente 1 entra", r2.filter((r) => r.status === 200).length === 1 && r2.filter(esCupo).length === 1 && (await ocupadas("C")) === 3, estados(r2));
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · C4. Las cinco vías a la vez contra 1 plaza");
  {
    await colegio("V", 1);
    for (const k of ["v-un", "v-gm", "v-am", "v-csvx"]) await alumno(k);
    const rs = await Promise.all([
      llamar(est("v-un"), R.unirse, { codigoAcceso: codigoDe("V1") }),
      alta("V", "V2", "v-alta"),
      llamar(gestor("V"), R.gMatriculas, { email: correo("v-gm"), aulaId: id("V3") }),
      llamar(SA, R.aMatriculas, { estudianteId: id("v-am"), aulaId: id("V1") }),
      llamar(gestor("V"), R.importar, { csv: `nombre,email\nCSV V,${correo("v-csv")}`, aulaId: id("V2") }),
    ]);
    const ganadoras = rs.filter((r) => r.status === 201 || r.status === 200).length;
    check("exactamente 1 vía consigue la plaza; las otras 4 → 409 capacidad", ganadoras === 1 && rs.filter(esCupo).length === 4 && (await ocupadas("V")) === 1, estados(rs));
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · C5. Un alumno YA del colegio no pide plaza, ni a la vez por varias vías");
  {
    await colegio("Y", 2);
    await alumno("y-a");
    await alumno("y-b");
    await matricular("y-a", "Y1");
    await matricular("y-b", "Y1"); // colegio lleno: 2 de 2
    const rs = await Promise.all([
      llamar(est("y-a"), R.unirse, { codigoAcceso: codigoDe("Y2") }),
      llamar(SA, R.aMatriculas, { estudianteId: id("y-a"), aulaId: id("Y2") }), // misma aula que unirse: compiten
      llamar(gestor("Y"), R.gMatriculas, { email: correo("y-a"), aulaId: id("Y3") }),
      llamar(gestor("Y"), R.importar, { csv: `nombre,email,password,aula\nYA,${correo("y-b")},,${codigoDe("Y3")}`, aulaId: id("Y3") }),
    ]);
    check("ninguna se rechaza por capacidad (el colegio está lleno, pero no piden plaza)", !rs.some(esCupo), estados(rs));
    const enY2 = rs.slice(0, 2).map((r) => r.status).sort().join(",");
    check("unirse y admin/matriculas a la MISMA aula a la vez: una 201 y otra 409 «ya matriculado» (no 500)", enY2 === "201,409", enY2);
    check("gestor/matriculas a otra aula → 201; CSV del otro alumno → 200", rs[2].status === 201 && rs[3].status === 200, `${rs[2].status} ${rs[3].status}`);
    const dup = (await observador.$queryRaw`SELECT COUNT(*)::int AS n FROM (SELECT 1 FROM "matriculas" m JOIN "aulas" a ON a."id" = m."aulaId" WHERE a."institucionId" = ${id("colY")} GROUP BY m."aulaId", m."estudianteId" HAVING COUNT(*) > 1) d`)[0].n;
    check("sin matrículas duplicadas y el colegio sigue en 2 alumnos", dup === 0 && (await ocupadas("Y")) === 2);
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · C6. Alumno de OTRO colegio: pide plaza en el nuevo; el suyo no cambia");
  {
    await colegio("O", null);
    await colegio("Q", 1);
    await alumno("o-s");
    await alumno("o-t");
    await matricular("o-s", "O1");
    const antesO = await ocupadas("O");
    const rs = await Promise.all([
      llamar(gestor("Q"), R.gMatriculas, { email: correo("o-s"), aulaId: id("Q1") }),
      llamar(est("o-t"), R.unirse, { codigoAcceso: codigoDe("Q2") }),
    ]);
    check("1 plaza en Q, dos aspirantes a la vez (uno ya es de O): exactamente 1 entra", rs.filter((r) => r.status === 201).length === 1 && rs.filter(esCupo).length === 1 && (await ocupadas("Q")) === 1, estados(rs));
    check("O no cambia", (await ocupadas("O")) === antesO);
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · C7. Suspendidos siguen ocupando plaza bajo concurrencia");
  {
    await colegio("S", 2);
    await alumno("s-1");
    await alumno("s-2");
    await matricular("s-1", "S1");
    await matricular("s-2", "S1");
    await prisma.usuario.updateMany({ where: { id: { in: [id("s-1"), id("s-2")] } }, data: { activo: false } });
    const rs = await Promise.all(Array.from({ length: 5 }, (_, i) => alta("S", "S2", `s-n${i}`)));
    check("colegio lleno de suspendidos: 5 altas simultáneas → 5 × 409", rs.filter(esCupo).length === 5 && (await ocupadas("S")) === 2, estados(rs));
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · C8. Colegio SIN límite: no se ve afectado");
  {
    await colegio("U", null);
    const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => alta("U", `U${1 + (i % 3)}`, `u-n${i}`)));
    check("12 altas simultáneas → 12 × 201", rs.every((r) => r.status === 201) && (await ocupadas("U")) === 12, estados(rs));
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · C9. El SUPERADMIN cambia el tope mientras se matricula");
  {
    await colegio("T", 10);
    const altas = Array.from({ length: 8 }, (_, i) => alta("T", "T1", `t-n${i}`));
    const cambio = llamar(SA, R.capacidad, { maxAlumnos: 3, confirmarReduccion: true }, { id: id("colT") }, "PUT");
    const rs = await Promise.all(altas);
    const rc = await cambio;
    const n = await ocupadas("T");
    const creados = rs.filter((r) => r.status === 201).length;
    // Serializados por el bloqueo: las altas anteriores al cambio ven 10, las
    // posteriores ven 3. Si el cambio entró con k alumnos ya dentro, después
    // sólo caben max(0, 3 − k): en ningún orden se superan max(k, 3).
    check("el cambio de tope responde 200 en medio de las altas", rc.status === 200, `${rc.status}`);
    check("todas las respuestas son 201 o 409 capacidad (ningún error)", rs.every((r) => r.status === 201 || esCupo(r)), estados(rs));
    check("total coherente con el orden serializado: n = creados y n ≤ max(alumnos al cambiar, 3)", n === creados && n <= Math.max(rc.json?.capacidad?.alumnos ?? 0, 3), `n=${n} alumnos al cambiar=${rc.json?.capacidad?.alumnos}`);
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · Global");
  {
    const quinientos = respuestas.filter((r) => r.status >= 500);
    check(`ninguna de las ${respuestas.length} respuestas fue un 5xx (sin fallos de transacción sin explicar)`, quinientos.length === 0, quinientos.map((r) => r.texto.slice(0, 80)).join(" | "));
    const sinDetalles = respuestas.every((r) => !/prisma|P20\d\d|FOR UPDATE|deadlock|stack/i.test(r.texto));
    check("ninguna respuesta filtra SQL ni detalles internos", sinDetalles);
    const deadlocks = (await observador.$queryRaw`SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()`)[0].n;
    check("PostgreSQL no registró ningún deadlock en esta base", deadlocks === 0, `pg_stat_database.deadlocks = ${deadlocks}`);
  }
} catch (e) {
  codigoSalida = 1;
  check("la prueba se ejecuta sin errores", false, e?.stack?.split("\n").slice(0, 3).join(" | ") ?? String(e));
} finally {
  try {
    await observador.logAuditoria.deleteMany({ where: { usuarioId: { endsWith: SUF } } });
    await observador.institucion.deleteMany({ where: { id: { endsWith: SUF } } });
    await observador.usuario.deleteMany({ where: { email: { endsWith: `.${SUF}@ejemplo.invalid` } } });
  } catch (e) {
    console.log(`  · Limpieza incompleta: ${e?.message?.split("\n")[0]}`);
  }
  await prisma.$disconnect();
  await observador.$disconnect();
}
if (codigoSalida) fin();
fin();
