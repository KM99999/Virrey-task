// T10 — LOGIN CERRADO: nadie se crea una cuenta; sólo quien tiene permiso la da.
//
//   node qa/t10-registro-cerrado.mjs        (con el servidor levantado)
//
// Requisito del cliente (IC §D, «Login cerrado / cero autocreación»): sólo se
// entra con cuentas asignadas. Esta batería comprueba las cuatro cosas que
// eso implica, todas por HTTP contra el servidor de verdad:
//
//   A. Registro público: la API y la pantalla están cerradas para TODOS, con o
//      sin sesión, y ningún intento deja una cuenta creada.
//   B. Alta no autorizada: anónimo, alumno, docente y director no pueden crear
//      cuentas por ninguna vía de alta (admin ni gestor). Se verifica que la
//      cuenta NO existe intentando iniciar sesión con ella.
//   C. Alta autorizada: el SUPERADMIN sigue creando alumnos, docentes,
//      directores y gestores (y no SUPERADMIN, como antes); el GESTOR de un
//      colegio sigue creando docentes y alumnos matriculados en SU aula. Las
//      cuentas creadas inician sesión y su sesión lleva el rol correcto.
//   D. Las cuentas existentes (semilla) siguen entrando con su rol.
//
// Sin Prisma: con la base desechable PGlite (una sola conexión) la batería no
// puede abrir otra conexión mientras el servidor corre, y además así prueba lo
// mismo que vería un cliente. Limpieza: no hay borrado de usuarios por HTTP;
// las cuentas que crea (prefijo qa.t10.) se SUSPENDEN al final y el aula se
// desactiva. Pensada sólo para bases desechables o de desarrollo.

import { BASE_URL as BASE, exigirServidor } from "./base-url.mjs";
import { iniciarSesion, registrarAlumno, sesionAdmin } from "./sesion.mjs";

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

const sufijo = Date.now().toString(36);
const correo = (etiqueta) => `qa.t10.${etiqueta}.${sufijo}@mentoriamath.local`;

// El bloqueo de login del HITO 4 (5 fallos por IP) se reparte con IPs de
// mentira: cada comprobación «esta cuenta NO existe» falla un login a propósito.
// El prefijo es aleatorio por ejecución: con IPs fijas, ejecuciones repetidas
// acabarían bloqueadas y «no inicia sesión» pasaría por el bloqueo, no porque
// la cuenta no exista.
const prefijoIp = `10.${1 + Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
let ipFalsa = 0;
const otraIp = () => ({ "x-forwarded-for": `${prefijoIp}.${1 + (++ipFalsa % 250)}` });
async function noExiste(email, password) {
  return (await iniciarSesion(BASE, email, password, otraIp())) === null;
}

async function pedir(sesion, ruta, metodo = "GET", cuerpo) {
  const r = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: { "Content-Type": "application/json", ...(sesion ? { cookie: sesion } : {}) },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    redirect: "manual",
  });
  const texto = await r.text();
  let json = null;
  try { json = JSON.parse(texto); } catch { /* no JSON */ }
  return { status: r.status, json, texto };
}

async function rolDeSesion(sesion) {
  const r = await pedir(sesion, "/api/auth/session");
  return r.json?.user?.rol ?? null;
}

const creados = { usuarios: [], aulas: [] };

// ── D. Las cuentas de la semilla siguen entrando ────────────────────────────
console.log("\n · Las cuentas existentes siguen iniciando sesión");
const admin = await sesionAdmin(BASE);
const docente = await iniciarSesion(
  BASE,
  process.env.SEED_DOCENTE_EMAIL ?? "docente@mentoriamath.local",
  process.env.SEED_DOCENTE_PASSWORD ?? "Docente-2026",
);
const director = await iniciarSesion(
  BASE,
  process.env.SEED_DIRECTOR_EMAIL ?? "director@mentoriamath.local",
  process.env.SEED_DIRECTOR_PASSWORD ?? "Director-2026",
);
check("SUPERADMIN de la semilla inicia sesión con su rol", admin && (await rolDeSesion(admin)) === "SUPERADMIN");
check("DOCENTE de la semilla inicia sesión con su rol", docente && (await rolDeSesion(docente)) === "DOCENTE");
check("DIRECTOR de la semilla inicia sesión con su rol", director && (await rolDeSesion(director)) === "DIRECTOR");
// Control: la comprobación «no existe» usa la misma vía con IP de mentira; si
// esa vía estuviera bloqueada, todo «no existe» pasaría sin probar nada.
check(
  "control: con IP de mentira, una cuenta válida SÍ entra",
  (await iniciarSesion(BASE, process.env.SEED_DOCENTE_EMAIL ?? "docente@mentoriamath.local", process.env.SEED_DOCENTE_PASSWORD ?? "Docente-2026", otraIp())) !== null,
);
check("una contraseña incorrecta sigue sin entrar", (await iniciarSesion(BASE, "admin@mentoriamath.local", "no-es-la-clave", otraIp())) === null);
if (!admin) {
  console.log("\n  Sin sesión de SUPERADMIN no se puede seguir (¿semilla cargada? ¿SEED_ADMIN_*?).");
  process.exit(1);
}

// ── A. Registro público cerrado, también con sesión ─────────────────────────
console.log("\n · El registro público está cerrado para todos");
const alumno = await registrarAlumno(BASE, {
  email: correo("alumno"),
  password: "Alumno-T10-2026",
  nombre: "QA T10 Alumno",
  etapa: "SECUNDARIA",
  curso: 3,
});
check("(fixture) el admin da de alta un alumno por la vía autorizada", alumno.ok, `estado=${alumno.estado}`);
const alumnoSesion = alumno.sesion;

for (const [quien, sesion] of [["anónimo", null], ["alumno", alumnoSesion], ["docente", docente], ["director", director], ["SUPERADMIN", admin]]) {
  const email = correo(`reg-${quien.toLowerCase()}`);
  const r = await pedir(sesion, "/api/registro", "POST", { nombre: "Intruso", email, password: "Intruso-2026" });
  check(`${quien}: POST /api/registro → 410`, r.status === 410 && r.json?.error === "registro_cerrado", `status=${r.status}`);
  check(`${quien}: la cuenta no se creó`, await noExiste(email, "Intruso-2026"));
  const p = await pedir(sesion, "/registro");
  const destino = p.status >= 300 && p.status < 400 ? "redirige" : `status ${p.status}`;
  check(`${quien}: /registro no muestra ningún formulario (${destino})`, p.status >= 300 && p.status < 400 && !/name="password"/.test(p.texto));
}

// ── B. Alta no autorizada por cualquier vía ─────────────────────────────────
console.log("\n · Quien no tiene permiso no crea cuentas");
// Las vías de alta que existen (auditoría T10): admin/usuarios (SUPERADMIN) y
// gestor/{docentes,estudiantes,importar} (GESTOR o SUPERADMIN con colegio).
const intentosDeAlta = (email) => [
  ["/api/admin/usuarios", { nombre: "Intruso", email, password: "Intruso-2026", rol: "ESTUDIANTE" }],
  ["/api/admin/usuarios", { nombre: "Intruso", email, password: "Intruso-2026", rol: "DOCENTE" }],
  ["/api/gestor/docentes", { nombre: "Intruso", email, password: "Intruso-2026" }],
  ["/api/gestor/estudiantes", { nombre: "Intruso", email, password: "Intruso-2026", aulaId: "cualquiera" }],
  ["/api/gestor/importar", { csv: `nombre,email,password\nIntruso,${email},Intruso-2026\n`, aulaId: null }],
];
for (const [quien, sesion, esperado] of [
  ["anónimo", null, 401],
  ["alumno", alumnoSesion, 403],
  ["docente", docente, 403],
  ["director", director, 403],
]) {
  const email = correo(`alta-${quien.toLowerCase()}`);
  let todos = true;
  const detalle = [];
  for (const [ruta, cuerpo] of intentosDeAlta(email)) {
    const r = await pedir(sesion, ruta, "POST", cuerpo);
    detalle.push(`${ruta}=${r.status}`);
    if (r.status !== esperado) todos = false;
  }
  check(`${quien}: todas las vías de alta responden ${esperado}`, todos, detalle.join(" "));
  check(`${quien}: y la cuenta no existe`, await noExiste(email, "Intruso-2026"));
}

// ── C. Alta autorizada: SUPERADMIN ──────────────────────────────────────────
console.log("\n · El SUPERADMIN sigue dando de alta");
const altas = {};
for (const rol of ["ESTUDIANTE", "DOCENTE", "DIRECTOR", "GESTOR"]) {
  const email = correo(`admin-${rol.toLowerCase()}`);
  const cuerpo = { nombre: `QA T10 ${rol}`, email, password: "Asignada-T10-2026", rol };
  if (rol === "ESTUDIANTE") Object.assign(cuerpo, { etapa: "PRIMARIA", curso: 5 });
  const r = await pedir(admin, "/api/admin/usuarios", "POST", cuerpo);
  check(`SUPERADMIN crea un ${rol} → 201`, r.status === 201 && r.json?.usuario?.rol === rol, `status=${r.status}`);
  if (r.json?.usuario?.id) creados.usuarios.push(r.json.usuario.id);
  const sesion = await iniciarSesion(BASE, email, "Asignada-T10-2026");
  check(`  …y ese ${rol} inicia sesión con su rol`, sesion && (await rolDeSesion(sesion)) === rol);
  altas[rol] = { id: r.json?.usuario?.id, email, sesion };
}
{
  const email = correo("admin-superadmin");
  const r = await pedir(admin, "/api/admin/usuarios", "POST", { nombre: "QA T10 SA", email, password: "Asignada-T10-2026", rol: "SUPERADMIN" });
  check("SUPERADMIN NO crea otro SUPERADMIN (sin cambios: 400)", r.status === 400, `status=${r.status}`);
  check("  …y no existe", await noExiste(email, "Asignada-T10-2026"));
}
{
  const r = await pedir(admin, "/api/admin/usuarios", "POST", { nombre: "Repetido", email: altas.DOCENTE.email, password: "Asignada-T10-2026", rol: "DOCENTE" });
  check("un correo ya usado → 409, sin detalles internos", r.status === 409 && !/prisma|P2002|stack/i.test(r.texto), `status=${r.status}`);
}
// Las cuentas creadas por el admin tampoco pueden crear cuentas.
for (const rol of ["ESTUDIANTE", "DOCENTE", "DIRECTOR"]) {
  const r = await pedir(altas[rol].sesion, "/api/admin/usuarios", "POST", { nombre: "Intruso", email: correo(`desde-${rol}`), password: "Intruso-2026", rol: "ESTUDIANTE" });
  check(`un ${rol} recién creado no puede dar altas (403)`, r.status === 403, `status=${r.status}`);
}

// ── C. Alta autorizada: GESTOR de un colegio ────────────────────────────────
console.log("\n · El GESTOR sigue dando de alta en SU colegio");
const gestor = altas.GESTOR;
{
  const sinColegio = await pedir(gestor.sesion, "/api/gestor/docentes", "POST", { nombre: "QA", email: correo("gestor-sin-colegio"), password: "Asignada-T10-2026" });
  check("un GESTOR sin colegio no da altas (409, sin cambios)", sinColegio.status === 409, `status=${sinColegio.status}`);

  const inst = await pedir(admin, "/api/admin/instituciones");
  const demo = (inst.json?.instituciones ?? []).find((i) => i.codigoModular === "DEMO-001");
  check("(fixture) existe el colegio de demostración de la semilla", Boolean(demo));
  const vinculo = await pedir(admin, `/api/admin/usuarios/${gestor.id}`, "PATCH", { institucionId: demo?.id });
  check("(fixture) el SUPERADMIN vincula el gestor al colegio", vinculo.status === 200, `status=${vinculo.status}`);

  const aula = await pedir(gestor.sesion, "/api/gestor/aulas", "POST", { nombre: `QA T10 ${sufijo}`, etapa: "SECUNDARIA", grado: 3, seccion: "T" });
  check("(fixture) el gestor crea un aula", aula.status === 201, `status=${aula.status}`);
  const aulaId = aula.json?.aula?.id;
  if (aulaId) creados.aulas.push(aulaId);

  const emailDoc = correo("gestor-docente");
  const d = await pedir(gestor.sesion, "/api/gestor/docentes", "POST", { nombre: "QA T10 Docente G", email: emailDoc, password: "Asignada-T10-2026" });
  check("GESTOR crea un docente de su colegio → 201", d.status === 201, `status=${d.status}`);
  if (d.json?.docente?.id) creados.usuarios.push(d.json.docente.id);
  const sDoc = await iniciarSesion(BASE, emailDoc, "Asignada-T10-2026");
  check("  …que inicia sesión como DOCENTE", sDoc && (await rolDeSesion(sDoc)) === "DOCENTE");

  const emailAlu = correo("gestor-alumno");
  const a = await pedir(gestor.sesion, "/api/gestor/estudiantes", "POST", { nombre: "QA T10 Alumno G", email: emailAlu, password: "Asignada-T10-2026", aulaId });
  check("GESTOR crea un alumno matriculado en su aula → 201", a.status === 201, `status=${a.status}`);
  if (a.json?.alumno?.id) creados.usuarios.push(a.json.alumno.id);
  const sAlu = await iniciarSesion(BASE, emailAlu, "Asignada-T10-2026");
  check("  …que inicia sesión como ESTUDIANTE", sAlu && (await rolDeSesion(sAlu)) === "ESTUDIANTE");
  const r = await pedir(sAlu, "/api/gestor/estudiantes", "POST", { nombre: "Intruso", email: correo("desde-alumno-g"), password: "Intruso-2026", aulaId });
  check("  …y ese alumno no puede dar altas (403)", r.status === 403, `status=${r.status}`);
}

// ── Limpieza: suspender lo creado (no hay borrado de usuarios por HTTP) ─────
console.log("\n · Limpieza");
let suspendidos = 0;
for (const id of creados.usuarios) {
  const r = await pedir(admin, `/api/admin/usuarios/${id}`, "PATCH", { activo: false });
  if (r.status === 200) suspendidos++;
}
for (const id of creados.aulas) await pedir(gestor.sesion, `/api/gestor/aulas/${id}`, "PATCH", { activa: false });
check(`las ${creados.usuarios.length} cuentas creadas quedan suspendidas`, suspendidos === creados.usuarios.length, `${suspendidos}/${creados.usuarios.length}`);
check("una cuenta suspendida ya no inicia sesión", (await iniciarSesion(BASE, altas.DOCENTE.email, "Asignada-T10-2026", otraIp())) === null);

console.log("\n═══════════════════════════════════════════════════════════");
console.log(` ${ok} comprobaciones superadas · ${fallos.length} fallidas`);
if (fallos.length > 0) {
  console.log("\n Fallos:");
  for (const f of fallos) console.log(`   · ${f}`);
  process.exit(1);
}
