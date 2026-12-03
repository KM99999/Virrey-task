// CAPACITACIÓN — /ayuda: los seis videotutoriales y el manual, incrustados en la plataforma.
//
//   node qa/pmv3-ayuda.mjs
//
// Comprueba que la página carga para cada rol (y sin sesión), que enlaza los seis
// videos con su póster y sus subtítulos, que cada archivo se sirve con su tipo
// (y los MP4 admiten rangos, para poder saltar dentro del video) y que el enlace
// «Ayuda» está en la cabecera.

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
const pagina = async (cookie) => (await fetch(`${BASE}/ayuda`, { headers: cookie ? { cookie } : {} })).text();

console.log("\n · La página /ayuda");
const anonima = await pagina(null);
const videos = [...anonima.matchAll(/<source src="(\/tutoriales\/[^"]+\.mp4)"/g)].map((m) => m[1]);
const pistas = [...anonima.matchAll(/<track[^>]*src="(\/tutoriales\/[^"]+\.vtt)"/g)].map((m) => m[1]);
const posters = [...anonima.matchAll(/poster="(\/tutoriales\/[^"]+\.jpg)"/g)].map((m) => m[1]);
check("sin sesión se ven los seis videotutoriales", videos.length === 6, String(videos.length));
check("…cada uno con sus subtítulos en español y su póster", pistas.length === 6 && posters.length === 6 && /srcLang="es"|srclang="es"/i.test(anonima));
check("…con los subtítulos apagados al empezar (se activan con CC)", ![...anonima.matchAll(/<track[^>]*>/g)].some((m) => /\sdefault(=|\s|\/|>)/.test(m[0])));
check("…y los enlaces al manual en PDF y en Word", anonima.includes("/tutoriales/manual-usuario-mentoria-math.pdf") && anonima.includes("/tutoriales/manual-usuario-mentoria-math.docx"));

console.log("\n · Los archivos");
for (const v of videos) {
  const r = await fetch(`${BASE}${v}`, { headers: { Range: "bytes=0-1023" } });
  check(`${v}: MP4 servido por rangos (206)`, r.status === 206 && /video\/mp4/.test(r.headers.get("content-type") ?? ""), `${r.status} ${r.headers.get("content-type")}`);
}
for (const p of pistas) {
  const t = await (await fetch(`${BASE}${p}`)).text();
  check(`${p}: WebVTT válido`, t.startsWith("WEBVTT") && t.includes("-->"));
}
for (const p of posters) check(`${p}: póster`, (await fetch(`${BASE}${p}`)).status === 200);
for (const m of ["pdf", "docx"]) {
  const r = await fetch(`${BASE}/tutoriales/manual-usuario-mentoria-math.${m}`);
  const b = Buffer.from(await r.arrayBuffer());
  check(`manual .${m}: se descarga`, r.status === 200 && b.length > 100_000 && (m === "pdf" ? b.subarray(0, 4).toString() === "%PDF" : b.subarray(0, 2).toString() === "PK"));
}

console.log("\n · Por rol");
const ROLES = [
  ["SUPERADMIN", process.env.SEED_ADMIN_EMAIL || "admin@mentoriamath.local", process.env.SEED_ADMIN_PASSWORD || "Admin-2026", "Video 1"],
  ["DIRECTOR", process.env.SEED_DIRECTOR_EMAIL || "director@mentoriamath.local", process.env.SEED_DIRECTOR_PASSWORD || "Director-2026", "Video 2"],
  ["DOCENTE", process.env.SEED_DOCENTE_EMAIL || "docente@mentoriamath.local", process.env.SEED_DOCENTE_PASSWORD || "Docente-2026", "Video 3"],
];
for (const [rol, email, password, primero] of ROLES) {
  const sesion = await iniciarSesion(BASE, email, password);
  const html = await pagina(sesion);
  const panel = await (await fetch(`${BASE}${rol === "SUPERADMIN" ? "/admin" : rol === "DIRECTOR" ? "/director" : "/docente"}`, { headers: { cookie: sesion } })).text();
  check(`${rol}: la cabecera tiene el enlace «Ayuda»`, /href="\/ayuda"/.test(panel));
  check(`${rol}: en /ayuda ve primero sus videos («Para ti»), y también los de los demás roles`, html.includes("Para ti") && html.indexOf(primero) < html.indexOf("Los demás roles") && (html.match(/<source /g) ?? []).length === 6);
}
const sufijo = Date.now().toString(36);
const al = await registrarAlumno(BASE, { email: `qa.ayuda.${sufijo}@mentoriamath.local`, password: "Alumno-2026", nombre: "Alumno Ayuda", ciclo: "Secundaria", grado: "3" });
const htmlAl = await pagina(al.sesion);
check("ESTUDIANTE: ve primero los videos 5 y 6", htmlAl.indexOf("Video 5") < htmlAl.indexOf("Los demás roles") && htmlAl.indexOf("Video 6") < htmlAl.indexOf("Los demás roles"));
check("el inicio de sesión enlaza a los tutoriales", (await (await fetch(`${BASE}/login`)).text()).includes('href="/ayuda"'));

console.log("\n═══════════════════════════════════════════════════════════");
console.log(` ${ok} comprobaciones superadas · ${fallos.length} fallidas`);
for (const f of fallos) console.log(`   · ${f}`);
console.log("═══════════════════════════════════════════════════════════\n");
process.exit(fallos.length > 0 ? 1 : 0);
