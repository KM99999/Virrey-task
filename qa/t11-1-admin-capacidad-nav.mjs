// T11.1 — Administración del tope de alumnos en /admin/colegios, EN NAVEGADOR,
// contra el servidor levantado (base local desechable).
//
//   node qa/t11-1-admin-capacidad-nav.mjs        (QA_CHROME si Chrome no está en la ruta habitual)
//
// Comprueba: la línea de capacidad (sin límite / con límite / plazas libres),
// editar y guardar, mensajes de validación, aviso y confirmación al bajar por
// debajo del uso (aceptar y cancelar), que no se borra ninguna matrícula, que
// las matrículas nuevas quedan bloqueadas, volver a «sin límite», la línea del
// gestor y que un gestor no entra en /admin/colegios ni cambia el tope.

import { existsSync } from "node:fs";
import { createRequire } from "node:module";

import { BASE_URL as BASE, exigirServidor } from "./base-url.mjs";
import { iniciarSesion } from "./sesion.mjs";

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
function salir() {
  console.log(`\n ${ok} comprobaciones superadas · ${fallos.length} fallidas`);
  process.exit(fallos.length > 0 ? 1 : 0);
}

await exigirServidor();
const CHROME =
  process.env.QA_CHROME ||
  ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((r) => existsSync(r));
if (!CHROME) {
  check("hay un Chrome para la prueba (QA_CHROME)", false, "no se encontró");
  salir();
}
const { chromium } = createRequire(import.meta.url)("playwright-core");

const sufijo = Date.now().toString(36);
const api = (sesion) => async (ruta, metodo = "GET", cuerpo) => {
  const r = await fetch(`${BASE}${ruta}`, { method: metodo, headers: { "Content-Type": "application/json", ...(sesion ? { cookie: sesion } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const cookiesDe = (sesion) => sesion.split("; ").map((c) => ({ name: c.slice(0, c.indexOf("=")), value: c.slice(c.indexOf("=") + 1), url: BASE }));

// ── Preparación por API (vías autorizadas) ──────────────────────────────────
const sesionAdmin = await iniciarSesion(BASE, process.env.SEED_ADMIN_EMAIL || "admin@mentoriamath.local", process.env.SEED_ADMIN_PASSWORD || "Admin-2026");
const admin = api(sesionAdmin);
const NOMBRE = `Colegio T11 Nav ${sufijo}`;
const colegio = (await admin("/api/admin/instituciones", "POST", { nombre: NOMBRE })).json.institucion;
const emailG = `qa.t111.g.${sufijo}@mentoriamath.local`;
const g = (await admin("/api/admin/usuarios", "POST", { nombre: "Gestor T11 Nav", email: emailG, password: "Gestor-T11-2026", rol: "GESTOR" })).json.usuario;
await admin(`/api/admin/usuarios/${g?.id}`, "PATCH", { institucionId: colegio?.id });
const sesionG = await iniciarSesion(BASE, emailG, "Gestor-T11-2026");
const gestor = api(sesionG);
const aula = (await gestor("/api/gestor/aulas", "POST", { nombre: `Aula T11 ${sufijo}`, etapa: "SECUNDARIA", grado: 3, seccion: "N" })).json.aula;
for (const i of [1, 2]) await gestor("/api/gestor/estudiantes", "POST", { nombre: `Alumno T11 ${i}`, email: `qa.t111.a${i}.${sufijo}@mentoriamath.local`, password: "Alumno-T11-2026", aulaId: aula?.id });
check("(preparación) colegio, gestor, aula y 2 alumnos matriculados", Boolean(colegio?.id && sesionG && aula?.id));

const nav = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  const ctx = await nav.newContext();
  await ctx.addCookies(cookiesDe(sesionAdmin));
  const p = await ctx.newPage();
  const dialogos = [];
  let respuestaDialogo = true;
  p.on("dialog", async (d) => {
    dialogos.push(d.message());
    if (respuestaDialogo) await d.accept();
    else await d.dismiss();
  });
  await p.goto(`${BASE}/admin/colegios`);
  const fila = p.locator('[data-testid="colegio"]', { hasText: NOMBRE });
  const linea = fila.locator('[data-testid="capacidad-colegio"]');
  await linea.waitFor({ timeout: 60_000 });
  check("sin límite: «Alumnos: 2 · sin límite de plazas»", (await linea.innerText()).trim() === "Alumnos: 2 · sin límite de plazas", await linea.innerText());

  const abrirEditor = async () => {
    await fila.locator('[data-testid="editar-capacidad"]').click();
    await fila.locator('[data-testid="editor-capacidad"]').waitFor();
  };
  const tope = fila.locator('[data-testid="tope-alumnos"]');
  const guardar = fila.locator('[data-testid="guardar-capacidad"]');
  const errorUI = fila.locator('[data-testid="error-capacidad"]');

  await abrirEditor();
  await fila.locator('[data-testid="sin-limite"]').uncheck();
  for (const [malo, patron] of [["abc", /número entero/], ["-1", /número entero/], ["2.5", /número entero/], ["100001", /Como máximo 100000/]]) {
    await tope.fill(malo);
    await guardar.click();
    check(`validación en pantalla: «${malo}» no se envía y explica por qué`, patron.test(await errorUI.innerText().catch(() => "")), await errorUI.innerText().catch(() => "sin mensaje"));
  }
  await tope.fill("5");
  await guardar.click();
  await p.waitForFunction((n) => [...document.querySelectorAll('[data-testid="colegio"]')].some((li) => li.textContent.includes(n) && /de 5 plazas/.test(li.textContent)), NOMBRE, { timeout: 30_000 });
  check("guardar 5: «Alumnos: 2 de 5 plazas · quedan 3»", (await linea.innerText()).trim() === "Alumnos: 2 de 5 plazas · quedan 3", await linea.innerText());
  check("…con aviso de guardado", /Tope guardado/.test(await p.locator("body").innerText()));

  // Bajar por debajo del uso: aviso, confirmación CANCELADA → no cambia.
  await abrirEditor();
  await tope.fill("1");
  check("al escribir 1 (< 2 alumnos) aparece el aviso de reducción", await fila.locator('[data-testid="aviso-reduccion"]').isVisible());
  respuestaDialogo = false;
  await guardar.click();
  await p.waitForTimeout(800);
  check("se pide confirmación y, si se cancela, no se guarda", dialogos.length === 1 && /2 alumno\(s\) matriculado\(s\)/.test(dialogos[0]) && (await linea.innerText()).includes("de 5 plazas"), dialogos[0]?.slice(0, 80));
  respuestaDialogo = true;
  await guardar.click();
  await p.waitForFunction((n) => [...document.querySelectorAll('[data-testid="colegio"]')].some((li) => li.textContent.includes(n) && /de 1 plazas/.test(li.textContent)), NOMBRE, { timeout: 30_000 });
  const textoExcedido = (await linea.innerText()).trim();
  check("confirmada: «Alumnos: 2 de 1 plazas · quedan 0 · por encima del tope…»", /^Alumnos: 2 de 1 plazas · quedan 0 · por encima del tope/.test(textoExcedido), textoExcedido);
  check("…y un aviso claro de que no se admitirán matrículas nuevas", /no se admitirán matrículas nuevas/.test(await p.locator("body").innerText()));

  const resumen = (await gestor("/api/gestor/resumen")).json;
  check("no se borró ninguna matrícula: el gestor sigue viendo 2 alumnos", resumen.estudiantes?.length === 2 && resumen.capacidad?.alumnos === 2);
  const bloqueada = await gestor("/api/gestor/estudiantes", "POST", { nombre: "Alumno T11 3", email: `qa.t111.a3.${sufijo}@mentoriamath.local`, password: "Alumno-T11-2026", aulaId: aula?.id });
  check("una matrícula nueva queda bloqueada (409 capacidad_excedida)", bloqueada.status === 409 && bloqueada.json?.codigo === "capacidad_excedida");

  // La línea del gestor.
  const pg = await (await nav.newContext()).newPage();
  await pg.context().addCookies(cookiesDe(sesionG));
  await pg.goto(`${BASE}/gestor`);
  const lineaG = pg.locator('[data-testid="capacidad-gestor"]');
  await lineaG.waitFor({ timeout: 60_000 });
  check("el gestor ve sus plazas y el bloqueo", /Alumnos matriculados: 2 de 1 plazas · quedan 0/.test(await lineaG.innerText()) && /no se admiten matrículas de alumnos nuevos/.test(await lineaG.innerText()), await lineaG.innerText());
  // …pero no la administración de colegios.
  await pg.goto(`${BASE}/admin/colegios`);
  await pg.waitForLoadState("networkidle");
  check("un gestor que abre /admin/colegios acaba fuera de /admin", !new URL(pg.url()).pathname.startsWith("/admin"), pg.url());
  const intento = await gestor(`/api/admin/instituciones/${colegio?.id}/capacidad`, "PUT", { maxAlumnos: null });
  check("y la API le niega cambiar el tope (403)", intento.status === 403);

  // Volver a «sin límite».
  await abrirEditor();
  await fila.locator('[data-testid="sin-limite"]').check();
  await guardar.click();
  await p.waitForFunction((n) => [...document.querySelectorAll('[data-testid="colegio"]')].some((li) => li.textContent.includes(n) && /sin límite de plazas/.test(li.textContent)), NOMBRE, { timeout: 30_000 });
  check("«Sin límite» restaura NULL: «Alumnos: 2 · sin límite de plazas»", (await linea.innerText()).trim() === "Alumnos: 2 · sin límite de plazas");
  const libre = await gestor("/api/gestor/estudiantes", "POST", { nombre: "Alumno T11 3", email: `qa.t111.a3.${sufijo}@mentoriamath.local`, password: "Alumno-T11-2026", aulaId: aula?.id });
  check("…y las matrículas nuevas vuelven a admitirse (201)", libre.status === 201);
  if (process.env.QA_CAPTURAS) await p.screenshot({ path: `${process.env.QA_CAPTURAS}/t111-colegios.png` }).catch(() => {});
} finally {
  await nav.close();
}
salir();
