// S1 — REGRESIÓN DE AUTORIZACIÓN sobre los MANEJADORES REALES de las rutas.
//
//   INGESTA_PGLITE_DIR=<carpeta FUERA del proyecto con node_modules/@electric-sql/{pglite,pglite-socket}> \
//   node --experimental-transform-types --no-warnings qa/s1-autorizacion.mjs
//
// (`transform-types`, no `strip-types`: alguna ruta usa propiedades de
// parámetro de TypeScript, que el modo «strip» no admite.)
//
// Qué se prueba:
//   S1-A · GET /api/docente/temas/[id] sólo devuelve los ejercicios que quien
//          pregunta puede ver: nunca el banco privado de otro docente (ni el
//          enunciado ni la respuesta), en ningún campo de la respuesta.
//   S1-B · Un docente no puede mover el catálogo de su colegio a un tema del
//          catálogo base (lo único que escribe SUPERADMIN) desde la edición de
//          procedimientos y fichas; ni tocar el catálogo base, ni el de otro
//          colegio, ni el banco privado de otro docente. La base queda igual
//          tras cada rechazo. Lo legítimo (su banco, el catálogo de su colegio
//          dentro de su colegio, SUPERADMIN) sigue funcionando.
//   R7   · Borrar un tema no borra el banco privado de otro docente, ni
//          catálogo que quien borra no puede escribir, ni contenido importado,
//          ni deja procedimientos o fichas sin tema. Todo o nada.
//
// Cómo:
//   · PostgreSQL REAL en memoria (PGlite) con TODAS las migraciones del
//     repositorio; servidor de protocolo sólo en 127.0.0.1, puerto efímero.
//   · Cliente Prisma REAL del esquema actual, conectado SÓLO a esa URL local
//     (construida aquí; no se lee DATABASE_URL ni credencial alguna).
//   · Las rutas se importan tal cual; sólo `@/auth` se sustituye por una
//     sesión fijada por la prueba (ver `qa/s1-cargador.mjs`).
//   · Datos 100 % sintéticos.
//
// Sin INGESTA_PGLITE_DIR, la parte de base de datos se OMITE (código 0) y lo
// dice; las comprobaciones estáticas se ejecutan siempre.

import { existsSync, readFileSync } from "node:fs";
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
function fin(omitida = false) {
  console.log(`\nS1 · autorización: ${ok} correctas, ${fallos.length} fallidas${omitida ? " (parte de base de datos OMITIDA)" : ""}`);
  process.exit(fallos.length ? 1 : 0);
}

const leer = (f) => readFileSync(path.join(RAIZ, f), "utf8").replace(/\r\n/g, "\n");

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · E. Comprobaciones estáticas");
{
  const tema = leer("app/api/docente/temas/[id]/route.ts");
  const get = tema.slice(tema.indexOf("export async function GET"), tema.indexOf("export async function PATCH"));
  const sel = get.slice(get.indexOf("ejercicios: {"));
  check("S1-A · GET tema: la relación `ejercicios` se filtra con dondeEjerciciosVisibles(permiso.quien)", /ejercicios: \{\s*where: dondeEjerciciosVisibles\(permiso\.quien\),/.test(sel));
  for (const f of ["app/api/docente/procedimientos/[id]/route.ts", "app/api/docente/fichas-metodo/[id]/route.ts"]) {
    const s = leer(f);
    const patch = s.slice(s.indexOf("export async function PATCH"), s.indexOf("export async function DELETE"));
    check(`S1-B · ${f.split("/")[3]} PATCH: mover catálogo exige puedeEscribirEnInstitucion sobre el tema destino`, /actual\.ambito === "DOCENTE"\s*\?\s*puedeLeerDeInstitucion\(quien, tema\.institucionId\)\s*:\s*puedeEscribirEnInstitucion\(quien, tema\.institucionId\)/.test(patch));
    check(`S1-B · ${f.split("/")[3]} PATCH: ya no basta con poder LEER el tema destino`, !/if \(!tema \|\| !puedeLeerDeInstitucion\(quien, tema\.institucionId\)\)/.test(patch));
  }
  const del = tema.slice(tema.indexOf("export async function DELETE"));
  check("R7 · DELETE tema: comprueba y borra en UNA transacción con el tema bloqueado (FOR UPDATE)", /\$transaction\(async \(tx\)/.test(del) && /FOR UPDATE/.test(del) && /motivoParaNoBorrarTema\(/.test(del));
  check("R7 · DELETE tema: ya no borra todos los ejercicios del tema sin mirar de quién son", !/deleteMany\(\{ where: \{ nodoId: id \} \}\)/.test(del) && /id: \{ in: ejercicios\.map/.test(del));
}

// ═══════════════════════════════════════════════════════════════════════════
const DIR = process.env.INGESTA_PGLITE_DIR;
if (!DIR) {
  console.log("\n · Base de datos: OMITIDA — falta INGESTA_PGLITE_DIR (carpeta fuera del proyecto con @electric-sql/pglite y pglite-socket).");
  fin(true);
}
if (path.resolve(DIR).toLowerCase().startsWith(RAIZ.toLowerCase())) {
  check("INGESTA_PGLITE_DIR está FUERA del proyecto", false);
  fin();
}
const reqPg = createRequire(path.join(path.resolve(DIR), "package.json"));
const { PGlite } = reqPg("@electric-sql/pglite");
const { PGLiteSocketServer } = reqPg("@electric-sql/pglite-socket");
// Resolución de `@/…` y sesión falsa para importar las rutas reales.
register("./s1-cargador.mjs", import.meta.url);

console.log("\n · P. PostgreSQL desechable (PGlite) con las migraciones del repositorio");
const db = new PGlite();
const dirMig = path.join(RAIZ, "prisma", "migrations");
const { readdirSync } = await import("node:fs");
let falloMig = null;
for (const m of readdirSync(dirMig).filter((d) => /^\d/.test(d)).sort()) {
  try {
    await db.exec(readFileSync(path.join(dirMig, m, "migration.sql"), "utf8"));
  } catch (e) {
    falloMig = `${m}: ${e.message}`;
    break;
  }
}
check("todas las migraciones se aplican en una base vacía", falloMig === null, falloMig ?? "");
if (falloMig) fin();

const servidor = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1" });
await servidor.start();
const puerto = servidor.server.address().port;
// URL local construida aquí (NO viene del entorno). Una sola conexión: PGlite es una sesión.
const URL_LOCAL = `postgresql://postgres:local@127.0.0.1:${puerto}/postgres?sslmode=disable&connection_limit=1`;
const { PrismaClient } = createRequire(path.join(RAIZ, "package.json"))("@prisma/client");
const prisma = new PrismaClient({ datasources: { db: { url: URL_LOCAL } } });
// `lib/prisma.ts` reutiliza este singleton: las rutas hablan con ESTA base y con ninguna otra.
globalThis.prisma = prisma;

let codigo = 0;
try {
  // ── Datos sintéticos ──────────────────────────────────────────────────────
  await prisma.institucion.createMany({ data: [{ id: "col-a", nombre: "Colegio A (sintético)" }, { id: "col-b", nombre: "Colegio B (sintético)" }] });
  const U = (id, rol, institucionId) => ({ id, email: `${id}@ejemplo.invalid`, passwordHash: "x", nombre: id, rol, institucionId });
  await prisma.usuario.createMany({
    data: [U("sa", "SUPERADMIN", null), U("d1", "DOCENTE", "col-a"), U("d2", "DOCENTE", "col-a"), U("dir", "DIRECTOR", "col-a"), U("d3", "DOCENTE", "col-b"), U("est", "ESTUDIANTE", "col-a")],
  });
  const T = (id, institucionId) => ({ id, clave: id, titulo: `Tema ${id}`, motor: "FRACCIONES", institucionId, estado: "PUBLICADO" });
  await prisma.nodoConocimiento.createMany({ data: [T("t-base", null), T("t-a", "col-a"), T("t-a2", "col-a"), T("t-b", "col-b")] });
  const E = (id, nodoId, ambito, institucionId, autorId, estado = "PUBLICADO") => ({
    id, nodoId, ambito, institucionId, autorId, estado, nivel: "BASICO", motor: "FRACCIONES",
    enunciado: `ENUNCIADO-${id}`, respuestaCorrecta: `RESPUESTA-${id}`,
  });
  await prisma.ejercicio.createMany({
    data: [
      E("e-base", "t-base", "MAESTRO", null, "sa"),
      E("e-a-cat", "t-a", "MAESTRO", "col-a", "d1"),
      E("e-a-borr", "t-a", "MAESTRO", "col-a", "d1", "BORRADOR"),
      E("e-d1-a", "t-a", "DOCENTE", "col-a", "d1", "BORRADOR"),
      E("e-d2-a", "t-a", "DOCENTE", "col-a", "d2"),
      E("e-d1-base", "t-base", "DOCENTE", null, "d1"),
      E("e-d2-base", "t-base", "DOCENTE", null, "d2"),
      E("e-b-cat", "t-b", "MAESTRO", "col-b", "d3"),
    ],
  });
  const P = (id, nodoId, ambito, institucionId, autorId) => ({ id, nodoId, ambito, institucionId, autorId, titulo: `Procedimiento ${id}`, ejemplo: "1/2 + 1/3", motor: "FRACCIONES" });
  await prisma.procedimiento.createMany({
    data: [P("p-a", "t-a", "MAESTRO", "col-a", "d1"), P("p-base", "t-base", "MAESTRO", null, "sa"), P("p-d1", "t-a", "DOCENTE", "col-a", "d1"), P("p-b", "t-b", "MAESTRO", "col-b", "d3")],
  });
  const { FICHA_SUMA_FRACCIONES } = await import(pathToFileURL(path.join(RAIZ, "lib/docente/fichas-demo.ts")).href);
  const F = (id, nodoId, ambito, institucionId, autorId) => ({ id, nodoId, ambito, institucionId, autorId, titulo: `Ficha ${id}`, contenido: { ...FICHA_SUMA_FRACCIONES, titulo: `Ficha ${id}` }, motor: "FRACCIONES" });
  await prisma.fichaMetodo.createMany({
    data: [F("f-a", "t-a", "MAESTRO", "col-a", "d1"), F("f-base", "t-base", "MAESTRO", null, "sa"), F("f-d1", "t-a", "DOCENTE", "col-a", "d1")],
  });

  // ── Rutas reales ──────────────────────────────────────────────────────────
  const ruta = (r) => import(pathToFileURL(path.join(RAIZ, "app/api/docente", r, "route.ts")).href);
  const rTema = await ruta("temas/[id]");
  const rProc = await ruta("procedimientos/[id]");
  const rFicha = await ruta("fichas-metodo/[id]");
  const rEj = await ruta("ejercicios/[id]");

  const SESIONES = {
    sa: { id: "sa", rol: "SUPERADMIN", institucionId: null },
    d1: { id: "d1", rol: "DOCENTE", institucionId: "col-a" },
    d2: { id: "d2", rol: "DOCENTE", institucionId: "col-a" },
    dir: { id: "dir", rol: "DIRECTOR", institucionId: "col-a" },
    d3: { id: "d3", rol: "DOCENTE", institucionId: "col-b" },
    est: { id: "est", rol: "ESTUDIANTE", institucionId: "col-a" },
  };
  // Los rechazos registran por consola en `fallo()`; aquí no debería haber ninguno.
  const llamar = async (quien, manejador, id, metodo = "GET", cuerpo) => {
    globalThis.__s1Sesion = quien ? { user: { ...SESIONES[quien], name: quien } } : null;
    const req = new Request(`http://local.invalid/api/x/${id}`, {
      method: metodo,
      ...(cuerpo !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) } : {}),
    });
    const res = await manejador(req, { params: Promise.resolve({ id }) });
    const texto = await res.text();
    let json = null;
    try { json = JSON.parse(texto); } catch {}
    return { status: res.status, texto, json };
  };
  const ids = (r) => (r.json?.tema?.ejercicios ?? []).map((e) => e.id).sort();
  const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · S1-A. GET /api/docente/temas/[id]");
  {
    const r = await llamar("d1", rTema.GET, "t-a");
    check("docente d1 · tema de su colegio → 200", r.status === 200, String(r.status));
    check("…ve el catálogo del colegio (publicado y borrador) y SU ejercicio privado", igual(ids(r), ["e-a-borr", "e-a-cat", "e-d1-a"]), ids(r).join(","));
    check("…NO ve el ejercicio privado de d2", !ids(r).includes("e-d2-a"));
    check("…ni su enunciado ni su respuesta en NINGÚN campo de la respuesta", !/e-d2-a|ENUNCIADO-e-d2|RESPUESTA-e-d2/.test(r.texto));
    check("…ve la respuesta correcta de lo que sí es suyo/del colegio", r.json?.tema?.ejercicios?.find((e) => e.id === "e-d1-a")?.respuestaCorrecta === "RESPUESTA-e-d1-a");

    const b = await llamar("d1", rTema.GET, "t-base");
    check("docente d1 · tema del catálogo base → 200 con el ejercicio base y SU privado", b.status === 200 && igual(ids(b), ["e-base", "e-d1-base"]), `${b.status} ${ids(b).join(",")}`);
    check("…sin el privado de d2 colgado del mismo tema base", !/e-d2-base|ENUNCIADO-e-d2|RESPUESTA-e-d2/.test(b.texto));

    const r2 = await llamar("d2", rTema.GET, "t-a");
    check("docente d2 · ve su privado y el catálogo, no el privado de d1", r2.status === 200 && igual(ids(r2), ["e-a-borr", "e-a-cat", "e-d2-a"]), ids(r2).join(","));

    const rd = await llamar("dir", rTema.GET, "t-a");
    check("director del colegio · catálogo del colegio, ningún banco privado (política de bancos.ts)", rd.status === 200 && igual(ids(rd), ["e-a-borr", "e-a-cat"]), `${rd.status} ${ids(rd).join(",")}`);
    check("…sin texto de ningún ejercicio privado", !/ENUNCIADO-e-d[12]|RESPUESTA-e-d[12]/.test(rd.texto));

    const rs = await llamar("sa", rTema.GET, "t-a");
    check("SUPERADMIN · lo ve todo (sin cambios)", rs.status === 200 && igual(ids(rs), ["e-a-borr", "e-a-cat", "e-d1-a", "e-d2-a"]), ids(rs).join(","));

    const rx = await llamar("d3", rTema.GET, "t-a");
    check("docente de OTRO colegio · 404, sin datos", rx.status === 404 && !/ENUNCIADO|RESPUESTA/.test(rx.texto), String(rx.status));
    const rn = await llamar(null, rTema.GET, "t-a");
    check("sin sesión · 401", rn.status === 401);
    const re = await llamar("est", rTema.GET, "t-a");
    check("estudiante · 403", re.status === 403);
    // Cierre Hito 1 (B): el recuento sigue la misma regla de visibilidad.
    check("recuento (d1): 3 — catálogo + SU privado, nunca los de d2", r.json?.tema?._count?.ejercicios === 3, String(r.json?.tema?._count?.ejercicios));
    check("recuento (d2): 3 — catálogo + SU privado", r2.json?.tema?._count?.ejercicios === 3, String(r2.json?.tema?._count?.ejercicios));
    check("recuento (director): 2 — sólo el catálogo", rd.json?.tema?._count?.ejercicios === 2, String(rd.json?.tema?._count?.ejercicios));
    check("recuento (SUPERADMIN): 4 — todo", rs.json?.tema?._count?.ejercicios === 4, String(rs.json?.tema?._count?.ejercicios));
    check("recuento del tema base (d1): 2 — sin el privado de d2", b.json?.tema?._count?.ejercicios === 2, String(b.json?.tema?._count?.ejercicios));
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · S1-B. Escritura del catálogo: rechazos (y la base no cambia)");
  const huella = async () =>
    JSON.stringify([
      await prisma.ejercicio.findMany({ orderBy: { id: "asc" } }),
      await prisma.procedimiento.findMany({ orderBy: { id: "asc" } }),
      await prisma.fichaMetodo.findMany({ orderBy: { id: "asc" } }),
      await prisma.fichaMetodoVersion.count(),
    ]);
  const SENSIBLE = /prisma|postgres|select |insert |update |stack|\bat \w|invalid `|P20\d\d|ENUNCIADO|RESPUESTA/i;
  const rechazo = async (nombre, quien, manejador, id, metodo, cuerpo, esperado) => {
    const antes = await huella();
    const r = await llamar(quien, manejador, id, metodo, cuerpo);
    const despues = await huella();
    check(`${nombre} → ${esperado}`, r.status === esperado, `${r.status} ${r.texto.slice(0, 120)}`);
    check(`  …la base queda igual`, antes === despues);
    check(`  …error breve y sin detalles internos`, typeof r.json?.error === "string" && r.json.error.length < 200 && !SENSIBLE.test(r.texto), r.texto.slice(0, 160));
  };

  // El agujero: mover el catálogo del colegio a un tema del catálogo base.
  await rechazo("d1 mueve el procedimiento del catálogo de SU colegio a un tema base", "d1", rProc.PATCH, "p-a", "PATCH", { nodoId: "t-base" }, 404);
  await rechazo("d1 mueve la ficha del catálogo de SU colegio a un tema base", "d1", rFicha.PATCH, "f-a", "PATCH", { nodoId: "t-base" }, 404);
  await rechazo("d1 mueve el ejercicio del catálogo de SU colegio a un tema base (control: ya protegido)", "d1", rEj.PATCH, "e-a-cat", "PATCH", { nodoId: "t-base" }, 404);
  await rechazo("d1 mueve el procedimiento del catálogo de su colegio a un tema de OTRO colegio", "d1", rProc.PATCH, "p-a", "PATCH", { nodoId: "t-b" }, 404);

  // El catálogo base no se toca.
  await rechazo("d1 edita un procedimiento del catálogo base", "d1", rProc.PATCH, "p-base", "PATCH", { titulo: "Cambiado por d1" }, 404);
  await rechazo("d1 edita una ficha del catálogo base", "d1", rFicha.PATCH, "f-base", "PATCH", { nota: "x", estado: "ARCHIVADO" }, 404);
  await rechazo("d1 publica/edita un ejercicio del catálogo base", "d1", rEj.PATCH, "e-base", "PATCH", { estado: "ARCHIVADO" }, 404);
  await rechazo("d1 borra un procedimiento del catálogo base", "d1", rProc.DELETE, "p-base", "DELETE", undefined, 404);
  await rechazo("d1 borra una ficha del catálogo base", "d1", rFicha.DELETE, "f-base", "DELETE", undefined, 404);
  await rechazo("d1 borra un ejercicio del catálogo base", "d1", rEj.DELETE, "e-base", "DELETE", undefined, 404);

  // Otro colegio.
  await rechazo("d3 (colegio B) edita el procedimiento del colegio A", "d3", rProc.PATCH, "p-a", "PATCH", { titulo: "Cambiado por d3" }, 404);
  await rechazo("d3 (colegio B) mueve la ficha del colegio A a su tema", "d3", rFicha.PATCH, "f-a", "PATCH", { nodoId: "t-b" }, 404);
  await rechazo("d3 (colegio B) publica un ejercicio del colegio A", "d3", rEj.PATCH, "e-a-borr", "PATCH", { estado: "PUBLICADO" }, 404);
  await rechazo("d3 (colegio B) borra el procedimiento del colegio A", "d3", rProc.DELETE, "p-a", "DELETE", undefined, 404);
  await rechazo("d1 (colegio A) edita el procedimiento del colegio B", "d1", rProc.PATCH, "p-b", "PATCH", { titulo: "Título válido de prueba" }, 404);

  // Banco privado ajeno, perfiles sin escritura, sin sesión.
  await rechazo("d2 edita el procedimiento PRIVADO de d1", "d2", rProc.PATCH, "p-d1", "PATCH", { titulo: "Título válido de prueba" }, 404);
  await rechazo("d2 borra la ficha PRIVADA de d1", "d2", rFicha.DELETE, "f-d1", "DELETE", undefined, 404);
  await rechazo("director edita el catálogo de su colegio (DIRECTOR no edita)", "dir", rProc.PATCH, "p-a", "PATCH", { titulo: "Título válido de prueba" }, 403);
  await rechazo("estudiante edita un procedimiento", "est", rProc.PATCH, "p-a", "PATCH", { titulo: "Título válido de prueba" }, 403);
  await rechazo("sin sesión edita un procedimiento", null, rProc.PATCH, "p-a", "PATCH", { titulo: "Título válido de prueba" }, 401);

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · S1-B. Lo legítimo sigue funcionando");
  {
    const a = await llamar("d1", rProc.PATCH, "p-a", "PATCH", { nodoId: "t-a2" });
    const pa = await prisma.procedimiento.findUnique({ where: { id: "p-a" } });
    check("d1 mueve el procedimiento del catálogo de su colegio a OTRO tema de su colegio → 200", a.status === 200 && pa.nodoId === "t-a2" && pa.institucionId === "col-a", `${a.status} ${a.texto.slice(0, 120)}`);
    const f = await llamar("d1", rFicha.PATCH, "f-a", "PATCH", { nodoId: "t-a2" });
    const fa = await prisma.fichaMetodo.findUnique({ where: { id: "f-a" } });
    check("d1 mueve la ficha del catálogo de su colegio a otro tema de su colegio → 200", f.status === 200 && fa.nodoId === "t-a2" && fa.institucionId === "col-a", `${f.status} ${f.texto.slice(0, 120)}`);
    const p = await llamar("d1", rProc.PATCH, "p-d1", "PATCH", { nodoId: "t-base" });
    const pd = await prisma.procedimiento.findUnique({ where: { id: "p-d1" } });
    check("d1 lleva SU procedimiento privado a un tema base → 200 (sigue siendo privado)", p.status === 200 && pd.nodoId === "t-base" && pd.ambito === "DOCENTE" && pd.autorId === "d1", `${p.status} ${p.texto.slice(0, 120)}`);
    const fp = await llamar("d1", rFicha.PATCH, "f-d1", "PATCH", { nodoId: "t-base" });
    const fd = await prisma.fichaMetodo.findUnique({ where: { id: "f-d1" } });
    check("d1 lleva SU ficha privada a un tema base → 200 (sigue siendo privada)", fp.status === 200 && fd.nodoId === "t-base" && fd.ambito === "DOCENTE", `${fp.status} ${fp.texto.slice(0, 120)}`);
    const t = await llamar("d1", rProc.PATCH, "p-d1", "PATCH", { titulo: "Mi procedimiento" });
    check("d1 edita SU procedimiento privado → 200", t.status === 200 && (await prisma.procedimiento.findUnique({ where: { id: "p-d1" } })).titulo === "Mi procedimiento");
    const ed = await llamar("d1", rProc.PATCH, "p-a", "PATCH", { titulo: "Catálogo del colegio A" });
    check("d1 edita el catálogo de SU colegio (permiso explícito del HITO 4, sin cambios) → 200", ed.status === 200);
    const s = await llamar("sa", rProc.PATCH, "p-a", "PATCH", { nodoId: "t-base" });
    const ps = await prisma.procedimiento.findUnique({ where: { id: "p-a" } });
    check("SUPERADMIN mueve un procedimiento de colegio al catálogo base → 200 (sin cambios)", s.status === 200 && ps.institucionId === null, `${s.status}`);
    const sf = await llamar("sa", rFicha.PATCH, "f-a", "PATCH", { nodoId: "t-base" });
    check("SUPERADMIN mueve una ficha de colegio al catálogo base → 200 (sin cambios)", sf.status === 200 && (await prisma.fichaMetodo.findUnique({ where: { id: "f-a" } })).institucionId === null, `${sf.status}`);
  }


  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · Cierre Hito 1 (F2). Lo importado y PUBLICADO no se edita en su sitio");
  {
    // Contenido importado: lo marca el importador (`metadatos.ingesta`; clave `cneb:` en el tema base).
    const MARCA = (ruta) => ({ ingesta: { ordenPaquete: 1, ruta } });
    await prisma.nodoConocimiento.create({ data: { id: "t-imp", clave: "cneb:SINT-CAP-07:COMP_SINT_ALG", titulo: "Unidad importada", motor: "FRACCIONES", institucionId: null, estado: "PUBLICADO" } });
    await prisma.nodoConocimiento.create({ data: { id: "t-imp-b", clave: "cneb:SINT-CAP-08:COMP_SINT_ALG", titulo: "Unidad importada en borrador", motor: "FRACCIONES", institucionId: null, estado: "BORRADOR" } });
    const EJ = (id, nodoId, enunciado, respuestaCorrecta, estado, metadatos) => ({
      id, nodoId, enunciado, respuestaCorrecta, estado, metadatos, ambito: "MAESTRO", institucionId: null, autorId: "sa", nivel: "BASICO", motor: "FRACCIONES", pistas: ["Busca un denominador común."],
    });
    await prisma.ejercicio.createMany({
      data: [
        EJ("e-imp-pub", "t-imp", "1/2 + 1/3", "5/6", "PUBLICADO", MARCA("$.ejercicios[0]")),
        EJ("e-imp-bor", "t-imp-b", "1/4 + 1/4", "1/2", "BORRADOR", MARCA("$.ejercicios[0]")),
        EJ("e-man-pub", "t-base", "3/4 + 1/8", "7/8", "PUBLICADO", {}),
      ],
    });
    const PR = (id, nodoId, tipo, estado, metadatos) => ({ id, nodoId, tipo, estado, metadatos, ambito: "MAESTRO", institucionId: null, autorId: "sa", titulo: `Procedimiento ${id}`, ejemplo: "1/2 + 1/3", motor: "FRACCIONES" });
    await prisma.procedimiento.createMany({
      data: [
        PR("p-imp-pub", "t-imp", "PROCEDIMIENTO", "PUBLICADO", MARCA("$.procedimientos[0]")),
        PR("m-imp-pub", "t-imp", "METODO", "PUBLICADO", MARCA("$.metodos[0]")),
        PR("p-imp-bor", "t-imp-b", "PROCEDIMIENTO", "BORRADOR", MARCA("$.procedimientos[0]")),
      ],
    });
    const rTemas = await ruta("temas");
    const pistas = { pistas: ["Pista corregida en el panel."] };
    const bloqueo = async (nombre, manejador, id, metodo, cuerpo) => {
      const antes = await huella();
      const temaAntes = JSON.stringify(await prisma.nodoConocimiento.findMany({ orderBy: { id: "asc" } }));
      const r = await llamar("sa", manejador, id, metodo, cuerpo);
      check(`${nombre} → 409 importado_publicado`, r.status === 409 && r.json?.codigo === "importado_publicado" && /importación curricular/.test(r.json?.error ?? ""), `${r.status} ${r.texto.slice(0, 140)}`);
      check("  …la base queda igual", antes === (await huella()) && temaAntes === JSON.stringify(await prisma.nodoConocimiento.findMany({ orderBy: { id: "asc" } })));
    };
    await bloqueo("SUPERADMIN edita un EJERCICIO importado publicado", rEj.PATCH, "e-imp-pub", "PATCH", pistas);
    await bloqueo("…cambiar contenido y estado a la vez tampoco cuela", rEj.PATCH, "e-imp-pub", "PATCH", { ...pistas, estado: "BORRADOR" });
    await bloqueo("SUPERADMIN edita un PROCEDIMIENTO importado publicado", rProc.PATCH, "p-imp-pub", "PATCH", { titulo: "Procedimiento cambiado" });
    await bloqueo("SUPERADMIN edita un MÉTODO importado publicado (procedimiento tipo METODO)", rProc.PATCH, "m-imp-pub", "PATCH", { titulo: "Método cambiado" });
    await bloqueo("SUPERADMIN edita el TEMA importado publicado", rTema.PATCH, "t-imp", "PATCH", { titulo: "Unidad renombrada" });
    await bloqueo("SUPERADMIN borra un ejercicio importado publicado", rEj.DELETE, "e-imp-pub", "DELETE", undefined);
    await bloqueo("SUPERADMIN borra un procedimiento importado publicado", rProc.DELETE, "p-imp-pub", "DELETE", undefined);
    await bloqueo("SUPERADMIN borra el tema importado publicado", rTema.DELETE, "t-imp", "DELETE", undefined);
    const d1imp = await llamar("d1", rEj.PATCH, "e-imp-pub", "PATCH", pistas);
    check("un DOCENTE sigue recibiendo 404 (catálogo base: sin pistas de que existe)", d1imp.status === 404, String(d1imp.status));

    const eb = await llamar("sa", rEj.PATCH, "e-imp-bor", "PATCH", pistas);
    check("ejercicio importado en BORRADOR → editable (200)", eb.status === 200 && (await prisma.ejercicio.findUnique({ where: { id: "e-imp-bor" } })).pistas[0] === "Pista corregida en el panel.", `${eb.status} ${eb.texto.slice(0, 140)}`);
    const pb = await llamar("sa", rProc.PATCH, "p-imp-bor", "PATCH", { titulo: "Procedimiento en borrador corregido" });
    check("procedimiento importado en BORRADOR → editable (200)", pb.status === 200, `${pb.status} ${pb.texto.slice(0, 140)}`);
    const tb = await llamar("sa", rTema.PATCH, "t-imp-b", "PATCH", { titulo: "Unidad en borrador renombrada" });
    check("tema importado en BORRADOR → editable (200)", tb.status === 200, `${tb.status} ${tb.texto.slice(0, 140)}`);
    const man = await llamar("sa", rEj.PATCH, "e-man-pub", "PATCH", pistas);
    check("ejercicio publicado NO importado → se sigue editando como siempre (200)", man.status === 200, `${man.status} ${man.texto.slice(0, 140)}`);
    const est = await llamar("sa", rProc.PATCH, "m-imp-pub", "PATCH", { estado: "ARCHIVADO" });
    check("cambiar SÓLO el estado de lo importado publicado (archivar) sigue permitido", est.status === 200 && (await prisma.procedimiento.findUnique({ where: { id: "m-imp-pub" } })).estado === "ARCHIVADO", `${est.status} ${est.texto.slice(0, 140)}`);
    const des = await llamar("sa", rEj.PATCH, "e-imp-pub", "PATCH", { estado: "BORRADOR" });
    const tras = await llamar("sa", rEj.PATCH, "e-imp-pub", "PATCH", pistas);
    check("…despublicado (acción explícita y visible), vuelve a ser editable como borrador", des.status === 200 && tras.status === 200, `${des.status} ${tras.status} ${tras.texto.slice(0, 120)}`);

    // HITO 4 intacto: el catálogo de un colegio lo sigue editando su docente (no es importado).
    const h4 = await llamar("d1", rProc.PATCH, "p-d1", "PATCH", { titulo: "Sigue siendo mío" });
    const h4b = await llamar("d1", rTema.PATCH, "t-a", "PATCH", { titulo: "Tema A editado por su docente" });
    check("HITO 4: el docente edita su banco y el catálogo de SU colegio (200)", h4.status === 200 && h4b.status === 200, `${h4.status} ${h4b.status} ${h4b.texto.slice(0, 120)}`);

    // ── Objetivo B: el recuento del listado tampoco cuenta privados ajenos ──
    const lista = await llamar("d1", rTemas.GET, "-", "GET");
    const enLista = (id) => lista.json?.temas?.find((t) => t.id === id)?._count?.ejercicios;
    check("listado de temas (d1): t-a cuenta 3 y t-base 3 (sin los privados de d2)", lista.status === 200 && enLista("t-a") === 3 && enLista("t-base") === 3, `${lista.status} t-a=${enLista("t-a")} t-base=${enLista("t-base")}`);
    const listaDir = await llamar("dir", rTemas.GET, "-", "GET");
    check("listado de temas (director): t-a cuenta 2 (sólo catálogo)", listaDir.json?.temas?.find((t) => t.id === "t-a")?._count?.ejercicios === 2);
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · R7. Borrar un tema no se lleva lo que no es de quien borra");
  {
    const TR = (id, institucionId, estado = "BORRADOR", clave = id) => ({ id, clave, titulo: `Tema ${id}`, motor: "FRACCIONES", institucionId, estado });
    await prisma.nodoConocimiento.createMany({
      data: [
        TR("r7-mixto", "col-a"), TR("r7-propio", "col-a"), TR("r7-base-en-a", "col-a"), TR("r7-imp-en-a", "col-a"),
        TR("r7-otro-col", "col-a"), TR("r7-proc", "col-a"), TR("r7-ficha", "col-a"), TR("r7-base", null),
        TR("r7-imp", null, "BORRADOR", "cneb:SINT-CAP-10:COMP_SINT_ALG"),
      ],
    });
    const MARCA_R7 = { ingesta: { ordenPaquete: 1, ruta: "$.ejercicios[0]" } };
    const ER = (id, nodoId, ambito, institucionId, autorId, metadatos = {}) => ({
      id, nodoId, ambito, institucionId, autorId, metadatos, estado: "BORRADOR", nivel: "BASICO", motor: "FRACCIONES",
      enunciado: `Calcula 1/2 + 1/3 (${id})`, respuestaCorrecta: "5/6",
    });
    await prisma.ejercicio.createMany({
      data: [
        ER("r7-d1-mixto", "r7-mixto", "DOCENTE", "col-a", "d1"),
        ER("r7-d2-mixto", "r7-mixto", "DOCENTE", "col-a", "d2"),
        ER("r7-d1-propio", "r7-propio", "DOCENTE", "col-a", "d1"),
        ER("r7-cat-propio", "r7-propio", "MAESTRO", "col-a", "d2"),
        ER("r7-d1-base", "r7-base-en-a", "DOCENTE", "col-a", "d1"),
        ER("r7-base-en-a", "r7-base-en-a", "MAESTRO", null, "sa"),
        ER("r7-d1-imp", "r7-imp-en-a", "DOCENTE", "col-a", "d1"),
        ER("r7-imp-en-a", "r7-imp-en-a", "MAESTRO", null, "sa", MARCA_R7),
        ER("r7-d1-otro", "r7-otro-col", "DOCENTE", "col-a", "d1"),
        ER("r7-b-en-a", "r7-otro-col", "MAESTRO", "col-b", "d3"),
        ER("r7-d1-proc", "r7-proc", "DOCENTE", "col-a", "d1"),
        ER("r7-sa-base", "r7-base", "DOCENTE", null, "sa"),
        ER("r7-cat-base", "r7-base", "MAESTRO", null, "sa"),
        ER("r7-imp-bor", "r7-imp", "MAESTRO", null, "sa", MARCA_R7),
      ],
    });
    await prisma.procedimiento.create({ data: { id: "r7-p-d1", nodoId: "r7-proc", ambito: "DOCENTE", institucionId: "col-a", autorId: "d1", titulo: "Procedimiento r7", ejemplo: "1/2 + 1/3", motor: "FRACCIONES" } });
    await prisma.fichaMetodo.create({ data: { id: "r7-f-d2", nodoId: "r7-ficha", ambito: "DOCENTE", institucionId: "col-a", autorId: "d2", titulo: "Ficha r7", contenido: { ...FICHA_SUMA_FRACCIONES, titulo: "Ficha r7" }, motor: "FRACCIONES" } });

    const foto = async () =>
      JSON.stringify([
        await prisma.nodoConocimiento.findMany({ where: { id: { startsWith: "r7-" } }, orderBy: { id: "asc" } }),
        await prisma.ejercicio.findMany({ where: { id: { startsWith: "r7-" } }, orderBy: { id: "asc" } }),
        await prisma.procedimiento.findMany({ where: { id: { startsWith: "r7-" } }, orderBy: { id: "asc" } }),
        await prisma.fichaMetodo.findMany({ where: { id: { startsWith: "r7-" } }, orderBy: { id: "asc" } }),
      ]);
    const rehusa = async (nombre, quien, tema, patron) => {
      const antes = await foto();
      const r = await llamar(quien, rTema.DELETE, tema, "DELETE");
      check(`${nombre} → 409`, r.status === 409 && patron.test(r.json?.error ?? ""), `${r.status} ${r.texto.slice(0, 160)}`);
      check("  …no se borra NADA: tema, ejercicios, procedimientos y fichas intactos", antes === (await foto()));
    };
    const existe = async (id) => Boolean(await prisma.ejercicio.findUnique({ where: { id } }));

    await rehusa("d1 borra un tema con su banco Y el banco privado de d2", "d1", "r7-mixto", /banco privado de otros docentes/);
    check("  …el ejercicio privado de d2 sigue ahí, con su tema", (await prisma.ejercicio.findUnique({ where: { id: "r7-d2-mixto" } }))?.nodoId === "r7-mixto");
    check("  …y el de d1 también (todo o nada)", await existe("r7-d1-mixto"));
    const sinNumeros = (await llamar("d1", rTema.DELETE, "r7-mixto", "DELETE")).json?.error ?? "";
    check("  …el mensaje no cuenta ni nombra los ejercicios ajenos", !/\d/.test(sinNumeros.replace(/"[^"]*"/, "")) && !sinNumeros.includes("r7-d2"), sinNumeros);
    await rehusa("SUPERADMIN tampoco borra un tema con el banco privado de un docente", "sa", "r7-mixto", /banco privado de otros docentes/);
    await rehusa("d1 borra un tema de su colegio con un ejercicio del CATÁLOGO BASE dentro", "d1", "r7-base-en-a", /catálogo que no puedes borrar/);
    await rehusa("d1 borra un tema de su colegio con un ejercicio IMPORTADO dentro", "d1", "r7-imp-en-a", /importación curricular/);
    await rehusa("d1 borra un tema de su colegio con catálogo de OTRO colegio dentro", "d1", "r7-otro-col", /catálogo que no puedes borrar/);
    await rehusa("SUPERADMIN borra un tema importado en BORRADOR con sus ejercicios importados", "sa", "r7-imp", /importación curricular/);
    await rehusa("d1 borra un tema con un PROCEDIMIENTO (no se deja huérfano)", "d1", "r7-proc", /procedimientos asociados/);
    await rehusa("d1 borra un tema con la FICHA privada de d2 (no se deja huérfana)", "d1", "r7-ficha", /fichas de método asociados/);
    const d3 = await llamar("d3", rTema.DELETE, "r7-mixto", "DELETE");
    check("aislamiento: d3 (colegio B) borra el tema del colegio A → 404", d3.status === 404, String(d3.status));

    // Lo que sigue siendo legítimo se borra como siempre.
    const ok1 = await llamar("d1", rTema.DELETE, "r7-propio", "DELETE");
    check("HITO 4: d1 borra un tema de su colegio con SU banco y catálogo de SU colegio → 200", ok1.status === 200 && ok1.json?.ejercicios === 2, `${ok1.status} ${ok1.texto.slice(0, 140)}`);
    check("  …el tema y esos dos ejercicios desaparecen (nada huérfano)", !(await prisma.nodoConocimiento.findUnique({ where: { id: "r7-propio" } })) && !(await existe("r7-d1-propio")) && !(await existe("r7-cat-propio")));
    const ok2 = await llamar("sa", rTema.DELETE, "r7-base", "DELETE");
    check("SUPERADMIN borra un tema base con catálogo base NO importado y su propio banco → 200", ok2.status === 200 && !(await existe("r7-cat-base")) && !(await existe("r7-sa-base")), `${ok2.status} ${ok2.texto.slice(0, 140)}`);
    await prisma.procedimiento.delete({ where: { id: "r7-p-d1" } });
    const ok3 = await llamar("d1", rTema.DELETE, "r7-proc", "DELETE");
    check("…y, retirado el procedimiento, d1 ya puede borrar ese tema (200)", ok3.status === 200 && !(await existe("r7-d1-proc")), `${ok3.status} ${ok3.texto.slice(0, 140)}`);
  }

  // ═════════════════════════════════════════════════════════════════════════
  console.log("\n · Informativo (NO es una comprobación): la regla pendiente de decisión del cliente");
  {
    const r = await llamar("d1", rEj.PATCH, "e-a-borr", "PATCH", { estado: "PUBLICADO" });
    const e = await prisma.ejercicio.findUnique({ where: { id: "e-a-borr" } });
    console.log(`  · d1 publica un ejercicio BORRADOR del catálogo de su colegio sin revisión: HTTP ${r.status}, estado final ${e.estado}.`);
    console.log("    Es el comportamiento que autoriza hoy el HITO 4. Cambiarlo exige una decisión del cliente (ver ingesta/S1_AUTORIZACION.md).");
  }
} catch (e) {
  codigo = 1;
  check("la prueba se ejecuta sin errores", false, e?.message?.split("\n")[0] ?? String(e));
} finally {
  await prisma.$disconnect();
  await servidor.stop();
  await db.close();
}
if (codigo) fin();
fin();
