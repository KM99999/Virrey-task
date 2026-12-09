// REVISIÓN CURRICULAR (`/admin/revision`) — pruebas HTTP contra un servidor
// LOCAL ya arrancado (`npm run dev`, base desechable con la semilla).
//
//   BASE_URL=http://localhost:3000 node qa/revision-curricular-http.mjs
//
// El paquete subido se valida con el catálogo que tenga el SERVIDOR
// (`INGESTA_CATALOGO_CNEB`). Si se arrancó sin él, se espera el estado
// «catálogo no disponible»; con REVISION_HTTP_CATALOGO=ausente|configurado
// se exige uno de los dos.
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

console.log("\n · POST /api/admin/revision/validar-paquete (paquete subido)");
const subir = (cookie, cuerpo, cab = {}, q = "") =>
  fetch(`${BASE}/api/admin/revision/validar-paquete${q}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...cab },
    body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
  });
const texto = JSON.stringify(paquete);
check("anónimo → 401", (await subir(null, texto)).status === 401);
check("DOCENTE → 403", (await subir(docente, texto)).status === 403);
check("DIRECTOR → 403", (await subir(director, texto)).status === 403);
check("JSON roto → 400", (await subir(sa, "{roto")).status === 400);
check("cuerpo vacío → 400", (await subir(sa, "")).status === 400);
check("raíz que no es objeto → 400", (await subir(sa, "[]")).status === 400);
check("más de 2 MiB → 413", (await subir(sa, JSON.stringify({ unidad: { tema: "a".repeat(2 * 1024 * 1024 + 10) } }))).status === 413);
check("tipo distinto de JSON → 415", (await subir(sa, texto, { "content-type": "text/plain" })).status === 415);
const s = await subir(sa, texto);
const sj = await s.json();
const espera = process.env.REVISION_HTTP_CATALOGO;
if (sj.resultado?.estado === "fallo_ejecucion") {
  check(
    "SUPERADMIN sin catálogo utilizable en el servidor → fallo explícito, nunca «validado» ni identidad",
    s.status === 200 && sj.resultado.ok === false && sj.identidad === null && espera !== "configurado",
    JSON.stringify(sj.resultado.fallo),
  );
  console.log(`    (fallo: ${sj.resultado.fallo?.tipo})`);
} else {
  check("SUPERADMIN con catálogo en el servidor → validación real con identidad", s.status === 200 && sj.resultado?.estado === "validado" && sj.identidad != null && espera !== "ausente", JSON.stringify(sj).slice(0, 300));
  const m = await (await subir(sa, JSON.stringify(PAQUETES_DEMOSTRACION[1].paquete))).json();
  check("…un paquete con errores no supera la validación", m.resultado?.estado === "validado" && m.resultado.ok === false && m.resultado.errores.length >= 4);
}
check("las respuestas del paquete subido no exponen rutas del sistema", !RUTA_SISTEMA.test(JSON.stringify(sj)));
check("?modo=estricta: anónimo → 401, DOCENTE → 403, DIRECTOR → 403", (await subir(null, texto, {}, "?modo=estricta")).status === 401 && (await subir(docente, texto, {}, "?modo=estricta")).status === 403 && (await subir(director, texto, {}, "?modo=estricta")).status === 403);
check("?modo desconocido → 400", (await subir(sa, texto, {}, "?modo=laxa")).status === 400);
const est = await (await subir(sa, texto, {}, "?modo=estricta")).json();
check("?modo=estricta (SUPERADMIN) → la respuesta declara el modo y nunca da por validado un fallo", est.modo === "estricta" && (est.resultado?.estado !== "fallo_ejecucion" || est.resultado.ok === false));

console.log(`\nRevisión curricular (HTTP): ${ok} correctas, ${fallos.length} fallidas`);
process.exit(fallos.length ? 1 : 0);
