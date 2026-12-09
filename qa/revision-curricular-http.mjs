// REVISIÓN CURRICULAR (`/admin/revision`) — pruebas HTTP contra un servidor
// LOCAL ya arrancado (`npm run dev`, base desechable con la semilla).
//
//   BASE_URL=http://localhost:3000 node qa/revision-curricular-http.mjs
//
// Usa las cuentas de la semilla (SEED_*_EMAIL / SEED_*_PASSWORD o sus valores
// por defecto locales). No escribe nada en la base de datos.

import { BASE_URL as BASE, exigirServidor } from "./base-url.mjs";
import { iniciarSesion } from "./sesion.mjs";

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

await exigirServidor();
const cuenta = (rol, email, clave) => iniciarSesion(BASE, process.env[`SEED_${rol}_EMAIL`] || email, process.env[`SEED_${rol}_PASSWORD`] || clave);
const sa = await cuenta("ADMIN", "admin@mentoriamath.local", "Admin-2026");
const docente = await cuenta("DOCENTE", "docente@mentoriamath.local", "Docente-2026");
const director = await cuenta("DIRECTOR", "director@mentoriamath.local", "Director-2026");
check("sesiones de SUPERADMIN, DOCENTE y DIRECTOR", Boolean(sa && docente && director));

const pagina = (cookie, ruta = "/admin/revision") => fetch(`${BASE}${ruta}`, { headers: cookie ? { cookie } : {}, redirect: "manual" });
const validar = (cookie, cuerpo) =>
  fetch(`${BASE}/api/admin/revision/validar`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(cuerpo),
  });

console.log("\n · Página /admin/revision");
for (const [quien, cookie] of [["anónimo", null], ["DOCENTE", docente], ["DIRECTOR", director]]) {
  const r = await pagina(cookie);
  const texto = r.status === 200 ? await r.text() : "";
  check(`${quien}: no ve la página (redirección, sin contenido curricular)`, r.status >= 300 && r.status < 400 && !texto.includes("Revisión curricular"), `HTTP ${r.status}`);
}
const r = await pagina(sa);
const html = await r.text();
check("SUPERADMIN: 200 con las tres pestañas", r.status === 200 && ["Metadatos CNEB", "Métodos / Procedimientos", "Ejercicios"].every((t) => html.includes(t)), `HTTP ${r.status}`);
check("…la demostración está rotulada como tal", html.includes("DEMOSTRACIÓN"));
check("…la publicación se declara no disponible (no hay botón de publicar)", html.includes("Publicación: no disponible") && !/>\s*Publicar\s*</.test(html));
// (En desarrollo, Next incrusta su carga útil RSC con comillas escapadas —`e:\\"`—: se buscan rutas absolutas reales.)
const RUTA_SISTEMA = /[A-Za-z]:\\+(Users|Windows|Program)|StudnentArchitecture|\/Users\/|\/home\/|\.venv|validar_paquete|catalogo-sintetico/;
check("…el HTML no expone rutas del sistema", !RUTA_SISTEMA.test(html));
const otro = await pagina(sa, "/admin/revision?capitulo=demo:demo-con-errores");
check("selector: ?capitulo= abre el capítulo con errores", otro.status === 200 && (await otro.text()).includes("Capítulo con errores"));
const nada = await pagina(sa, "/admin/revision?capitulo=no-existe");
check("un capítulo inexistente: 200 con aviso, sin romper la página", nada.status === 200 && (await nada.text()).includes("no existe"));

console.log("\n · POST /api/admin/revision/validar");
const { PAQUETES_DEMOSTRACION } = await import("../lib/revision/demostracion.ts");
const paquete = PAQUETES_DEMOSTRACION[0].paquete;
const cuerpo = { capituloId: "demo:demo-ecuaciones", paquete };
check("anónimo → 401", (await validar(null, cuerpo)).status === 401);
check("DOCENTE → 403", (await validar(docente, cuerpo)).status === 403);
check("DIRECTOR → 403", (await validar(director, cuerpo)).status === 403);
const v = await validar(sa, cuerpo);
const vj = await v.json();
if (vj.estado === "fallo_ejecucion") {
  check("SUPERADMIN: el servidor no tiene validador → «fallo_ejecucion» explícito, nunca «validado»", vj.ok === false && typeof vj.fallo?.mensaje === "string");
} else {
  check("SUPERADMIN: validación real del capítulo de demostración", v.status === 200 && vj.estado === "validado" && vj.ok === true && vj.resumen.verificacionesMatematicas > 0, JSON.stringify(vj).slice(0, 200));
}
const e = await (await validar(sa, { capituloId: "demo:demo-con-errores", paquete: PAQUETES_DEMOSTRACION[1].paquete })).json();
if (e.estado === "validado") check("…el capítulo con errores no supera la validación", e.ok === false && e.errores.length >= 4);
check("un id que no es de demostración → 404", (await validar(sa, { capituloId: "cualquier-tema", paquete })).status === 404);
check("las respuestas no exponen rutas del sistema", !RUTA_SISTEMA.test(JSON.stringify([vj, e])));

console.log(`\nRevisión curricular (HTTP): ${ok} correctas, ${fallos.length} fallidas`);
process.exit(fallos.length ? 1 : 0);
