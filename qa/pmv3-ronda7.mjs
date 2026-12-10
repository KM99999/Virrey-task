// RONDA 7 (10/12/2026) — dos ajustes que el cliente encontró en staging:
//
//   1. TEMAS BORRADOS QUE SEGUÍAN EN /estudiante/leccion. El borrado sí
//      funcionaba; lo que pasaba es que cada despliegue de Vercel corre la
//      semilla, y la semilla volvía a crear los cinco temas base (y a ponerlos
//      en «publicado» aunque estuvieran archivados). Ahora `vercel-build` la
//      corre con `--despliegue`: en una instalación en uso sólo sincroniza el
//      banco del diagnóstico. Además la lección ya no tiene lista de respaldo
//      escrita en el código: sin base, ningún tema.
//   2. INICIO DE SESIÓN sin «¿No tienes cuenta? Regístrate como estudiante» ni
//      «¿Primera vez? Mira los tutoriales», y el registro público cerrado salvo
//      REGISTRO_PUBLICO="true".
//
//   node qa/pmv3-ronda7.mjs
//       contra un servidor con REGISTRO_PUBLICO="true" (local: las baterías dan
//       de alta alumnos por /api/registro). Prueba la semilla, la lección y el
//       inicio de sesión.
//   BASE_URL=http://localhost:3001 node qa/pmv3-ronda7.mjs --registro-cerrado
//       contra un servidor SIN la variable (como staging y producción). Prueba
//       que el registro está cerrado de verdad: portada, /registro y la API.

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { PrismaClient } from "@prisma/client";

import { BASE_URL as BASE, exigirServidor } from "./base-url.mjs";
import { iniciarSesion, registrarAlumno } from "./sesion.mjs";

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

await exigirServidor();
const prisma = new PrismaClient();
const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const CERRADO = process.argv.includes("--registro-cerrado");

const json = async (sesion, ruta, metodo = "GET", cuerpo) => {
  const r = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: { ...(sesion ? { cookie: sesion } : {}), ...(cuerpo ? { "Content-Type": "application/json" } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    redirect: "manual",
  });
  return { status: r.status, cuerpo: await r.json().catch(() => ({})) };
};
const html = async (sesion, ruta) => {
  const r = await fetch(`${BASE}${ruta}`, { headers: sesion ? { cookie: sesion } : {} });
  return { status: r.status, texto: await r.text() };
};
const semilla = (...args) =>
  execFileSync(process.execPath, ["--experimental-strip-types", "prisma/seed.ts", ...args], { cwd: RAIZ, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

// ── Inicio de sesión: sin los dos enlaces (vale con el registro abierto o cerrado) ──
console.log("\n · Inicio de sesión");
const login = await html(null, "/login");
// (El formulario va dentro de un Suspense —useSearchParams—: en el HTML del
// servidor sale la tarjeta con su título, y el formulario lo pinta el navegador.)
check("/login carga la tarjeta «Iniciar sesión»", login.status === 200 && login.texto.includes("Accede con tu correo y contraseña."), `HTTP ${login.status}`);
check("…sin «¿No tienes cuenta? Regístrate como estudiante»", !login.texto.includes("Regístrate como estudiante") && !login.texto.includes("¿No tienes cuenta?") && !/href="\/registro"/.test(login.texto));
check("…sin «¿Primera vez? Mira los tutoriales»", !login.texto.includes("Mira los tutoriales") && !login.texto.includes("¿Primera vez?") && !/href="\/ayuda"/.test(login.texto));

if (CERRADO) {
  // ── Registro público cerrado (servidor sin REGISTRO_PUBLICO) ───────────────
  console.log("\n · Registro público cerrado (sin REGISTRO_PUBLICO)");
  const portada = await html(null, "/");
  check("la portada ya no ofrece «Crear cuenta de estudiante»", portada.status === 200 && !/href="\/registro"/.test(portada.texto) && !portada.texto.includes("Crear cuenta de estudiante"), `HTTP ${portada.status}`);
  check("…y dice que las cuentas las crea el colegio", portada.texto.includes("Las cuentas las crea la administración de tu colegio"));
  const registro = await html(null, "/registro");
  check("/registro por URL directa muestra «Registro cerrado», sin formulario", registro.status === 200 && registro.texto.includes('data-testid="registro-cerrado"') && !/type="password"/.test(registro.texto), `HTTP ${registro.status}`);
  const email = `qa.r7.cerrado.${Date.now().toString(36)}@mentoriamath.local`;
  const alta = await json(null, "/api/registro", "POST", { nombre: "No Debe Existir", email, password: "Alumno-2026", ciclo: "Secundaria", grado: "1" });
  check("POST /api/registro con datos válidos: 403", alta.status === 403 && /registro público está cerrado/.test(alta.cuerpo.error ?? ""), `HTTP ${alta.status} ${JSON.stringify(alta.cuerpo)}`);
  check("…y no crea la cuenta", (await prisma.usuario.count({ where: { email } })) === 0);
} else {
  // ── Con REGISTRO_PUBLICO="true" el alta sigue funcionando (local / QA) ────
  console.log('\n · Registro con REGISTRO_PUBLICO="true" (local)');
  const portada = await html(null, "/");
  check("la portada ofrece «Crear cuenta de estudiante»", /href="\/registro"/.test(portada.texto));
  check("/registro muestra el formulario", /type="password"/.test((await html(null, "/registro")).texto));

  // ── La semilla de cada despliegue ya no recrea lo borrado ──────────────────
  console.log("\n · La semilla del despliegue (--despliegue) respeta lo que borra el administrador");
  const admin = await iniciarSesion(BASE, process.env.SEED_ADMIN_EMAIL || "admin@mentoriamath.local", process.env.SEED_ADMIN_PASSWORD || "Admin-2026");
  const aBorrar = await prisma.nodoConocimiento.findUnique({ where: { clave: "factorizacion.cuadrados" }, select: { id: true } });
  const aArchivar = await prisma.nodoConocimiento.findUnique({ where: { clave: "derivadas.polinomio" }, select: { id: true } });
  check("(preparación) los subtemas base de prueba existen", Boolean(aBorrar && aArchivar));
  let restaurado = false;
  try {
    let x = await json(admin, `/api/docente/temas/${aBorrar?.id}`, "DELETE");
    check("el administrador borra el subtema «Diferencia de cuadrados»", x.status === 200, `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
    x = await json(admin, "/api/docente/archivo", "POST", { tipo: "tema", id: aArchivar?.id, accion: "archivar" });
    check("…y archiva «Polinomios término a término»", x.status === 200 && x.cuerpo.estado === "ARCHIVADO", `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);

    const salida = semilla("--despliegue");
    check("la semilla --despliegue detecta la instalación en uso", salida.includes("Instalación en uso"), salida.slice(-300));
    check("…sigue sincronizando el banco del diagnóstico", salida.includes("✓ Diagnóstico"));
    check("…no vuelve a crear el subtema borrado", (await prisma.nodoConocimiento.count({ where: { clave: "factorizacion.cuadrados" } })) === 0);
    const archivado = await prisma.nodoConocimiento.findUnique({ where: { clave: "derivadas.polinomio" }, select: { estado: true } });
    check("…ni devuelve a «publicado» el archivado", archivado?.estado === "ARCHIVADO", archivado?.estado);
    const pkg = JSON.parse(execFileSync(process.execPath, ["-e", "process.stdout.write(require('fs').readFileSync('package.json','utf8'))"], { cwd: RAIZ, encoding: "utf8" }));
    check("vercel-build corre la semilla con --despliegue", /prisma\/seed\.ts --despliegue/.test(pkg.scripts["vercel-build"]), pkg.scripts["vercel-build"]);
  } finally {
    // Se deja la base como estaba: se restaura lo archivado y la semilla
    // completa (npm run db:seed, sin --despliegue) recrea lo borrado.
    await json(admin, "/api/docente/archivo", "POST", { tipo: "tema", id: aArchivar?.id, accion: "restaurar" });
    const completa = semilla();
    restaurado = completa.includes("Árbol de conocimiento");
  }
  const vuelto = await prisma.nodoConocimiento.findUnique({ where: { clave: "factorizacion.cuadrados" }, select: { estado: true } });
  const polinomio = await prisma.nodoConocimiento.findUnique({ where: { clave: "derivadas.polinomio" }, select: { estado: true } });
  check("sin --despliegue (npm run db:seed) siembra todo, como siempre", restaurado && vuelto?.estado === "PUBLICADO" && polinomio?.estado === "PUBLICADO", `${vuelto?.estado} · ${polinomio?.estado}`);

  // ── La lección sólo ofrece temas activos en la base ────────────────────────
  console.log("\n · /estudiante/leccion: sólo los temas activos en la base");
  const sufijo = Date.now().toString(36);
  const emailAlumno = `qa.r7.${sufijo}@mentoriamath.local`;
  const al = await registrarAlumno(BASE, { email: emailAlumno, password: "Alumno-2026", nombre: "Alumno Ronda 7", ciclo: "Secundaria", grado: "1" });
  const alumnoId = (await prisma.usuario.findUnique({ where: { email: emailAlumno }, select: { id: true } }))?.id;
  check("(preparación) alumno de Secundaria · 1.er año", al.ok && Boolean(alumnoId), `HTTP ${al.estado}`);
  await prisma.perfilEstudiante.update({ where: { usuarioId: alumnoId }, data: { etapa: "SECUNDARIA", curso: 1, nivelActual: "BASICO" } });
  const alumno = await iniciarSesion(BASE, emailAlumno, "Alumno-2026");
  const TARJETA = {
    aritmetica: "Las cuatro operaciones y su jerarquía.",
    fracciones: "Operar y simplificar.",
    "ecuaciones-lineales": "Despejar la incógnita.",
    factorizacion: "Diferencia de cuadrados y factor común.",
    derivadas: "Regla de la potencia.",
  };
  const tarjetas = (texto) => Object.entries(TARJETA).filter(([, d]) => texto.includes(d)).map(([c]) => c).join(",");

  let p = await html(alumno, "/estudiante/leccion");
  check("con el temario base publicado ve Aritmética, Fracciones y Ecuaciones lineales (lo de su curso)", tarjetas(p.texto) === "aritmetica,fracciones,ecuaciones-lineales", tarjetas(p.texto));

  const raices = await prisma.nodoConocimiento.findMany({ where: { clave: { in: ["aritmetica", "fracciones", "ecuaciones-lineales"] } }, select: { id: true, clave: true } });
  try {
    const aritmetica = raices.find((r) => r.clave === "aritmetica");
    await json(admin, "/api/docente/archivo", "POST", { tipo: "tema", id: aritmetica?.id, accion: "archivar" });
    p = await html(alumno, "/estudiante/leccion");
    check("archivado «Aritmética básica» (con sus subtemas), su tarjeta desaparece", tarjetas(p.texto) === "fracciones,ecuaciones-lineales", tarjetas(p.texto));

    for (const r of raices) if (r.clave !== "aritmetica") await json(admin, "/api/docente/archivo", "POST", { tipo: "tema", id: r.id, accion: "archivar" });
    p = await html(alumno, "/estudiante/leccion");
    check("sin ningún tema activo para su curso, ninguna tarjeta", tarjetas(p.texto) === "" && p.texto.includes('data-testid="leccion-sin-temas"'), tarjetas(p.texto));
    check("…y un aviso para el alumno, sin «ejecuta la semilla»", p.texto.includes("Todavía no hay temas para tu curso") && !p.texto.includes("db:seed"));
  } finally {
    for (const r of raices) await json(admin, "/api/docente/archivo", "POST", { tipo: "tema", id: r.id, accion: "restaurar" });
  }
  p = await html(alumno, "/estudiante/leccion");
  check("restaurados, vuelven las tres tarjetas", tarjetas(p.texto) === "aritmetica,fracciones,ecuaciones-lineales", tarjetas(p.texto));
  await prisma.usuario.deleteMany({ where: { email: emailAlumno } });
}

await prisma.$disconnect();
console.log("\n═══════════════════════════════════════════════════════════");
console.log(` ${ok} comprobaciones superadas · ${fallos.length} fallidas`);
for (const f of fallos) console.log(`   · ${f}`);
console.log("═══════════════════════════════════════════════════════════\n");
process.exit(fallos.length > 0 ? 1 : 0);
