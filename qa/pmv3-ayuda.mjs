// CAPACITACIÓN — /ayuda: los seis videotutoriales y el manual, incrustados en la plataforma.
//
//   node qa/pmv3-ayuda.mjs
//
// Comprueba que la página carga para cada rol (y sin sesión), que enlaza los seis
// videos con su póster y sus subtítulos —cada tarjeta, los archivos de su propio
// número—, que van siempre en orden del 1 al 6 y que a cada rol se le destacan los
// suyos («Recomendado para tu rol»), que cada archivo se sirve con su tipo (y los
// MP4 admiten rangos, para poder saltar dentro del video) y que el enlace «Ayuda»
// está en la cabecera.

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
const MEDIO = (ext) => String.raw`(\/tutoriales\/[^"?]+\.${ext}(?:\?v=[^"]*)?)"`;
const videos = [...anonima.matchAll(new RegExp(`<source src="${MEDIO("mp4")}`, "g"))].map((m) => m[1]);
const pistas = [...anonima.matchAll(new RegExp(`<track[^>]*src="${MEDIO("vtt")}`, "g"))].map((m) => m[1]);
const posters = [...anonima.matchAll(new RegExp(`poster="${MEDIO("jpg")}`, "g"))].map((m) => m[1]);

/** Las tarjetas en el orden en que salen: número, archivos y si va destacada. */
function tarjetas(html) {
  return html.split('data-testid="tutorial"').slice(1).map((trozo) => {
    const cab = trozo.slice(0, trozo.indexOf(">"));
    const archivo = (re) => (trozo.match(re) ?? [])[1] ?? "";
    return {
      numero: Number((cab.match(/data-numero="(\d+)"/) ?? [])[1]),
      insignia: Number((trozo.match(/>Video (?:<!-- -->)?(\d+)</) ?? [])[1]),
      mp4: archivo(/<source src="\/tutoriales\/(video-\d)-/),
      vtt: archivo(/<track[^>]*src="\/tutoriales\/(video-\d)-/),
      jpg: archivo(/poster="\/tutoriales\/(video-\d)-/),
      recomendado: /data-recomendado="si"/.test(cab) && trozo.includes("Recomendado para tu rol"),
    };
  });
}
const enOrden = (ts) => ts.length === 6 && ts.every((t, i) => t.numero === i + 1);
const destacados = (ts) => ts.filter((t) => t.recomendado).map((t) => t.numero).join(",");
check("sin sesión se ven los seis videotutoriales", videos.length === 6, String(videos.length));
check("…cada uno con sus subtítulos en español y su póster", pistas.length === 6 && posters.length === 6 && /srcLang="es"|srclang="es"/i.test(anonima));
check("…con los subtítulos apagados al empezar (se activan con CC)", ![...anonima.matchAll(/<track[^>]*>/g)].some((m) => /\sdefault(=|\s|\/|>)/.test(m[0])));
const tsAnon = tarjetas(anonima);
check("…en orden, del 1 al 6, en una sola cuadrícula", enOrden(tsAnon) && !anonima.includes("Los demás roles"), tsAnon.map((t) => t.numero).join(","));
check("…cada tarjeta carga el video, el póster y los subtítulos de su propio número", tsAnon.every((t) => [t.insignia, t.mp4, t.vtt, t.jpg].join() === [t.numero, `video-${t.numero}`, `video-${t.numero}`, `video-${t.numero}`].join()), JSON.stringify(tsAnon.find((t) => t.mp4 !== `video-${t.numero}`) ?? tsAnon[0]));
check("…sin sesión, ninguna destacada", destacados(tsAnon) === "");
check("…con la versión de los archivos en la URL (nada de copias viejas en caché)", [...videos, ...pistas, ...posters].every((u) => /\?v=/.test(u)));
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
  ["SUPERADMIN", process.env.SEED_ADMIN_EMAIL || "admin@mentoriamath.local", process.env.SEED_ADMIN_PASSWORD || "Admin-2026", "1"],
  ["DIRECTOR", process.env.SEED_DIRECTOR_EMAIL || "director@mentoriamath.local", process.env.SEED_DIRECTOR_PASSWORD || "Director-2026", "2"],
  ["DOCENTE", process.env.SEED_DOCENTE_EMAIL || "docente@mentoriamath.local", process.env.SEED_DOCENTE_PASSWORD || "Docente-2026", "3,4"],
];
for (const [rol, email, password, suyos] of ROLES) {
  const sesion = await iniciarSesion(BASE, email, password);
  const html = await pagina(sesion);
  const panel = await (await fetch(`${BASE}${rol === "SUPERADMIN" ? "/admin" : rol === "DIRECTOR" ? "/director" : "/docente"}`, { headers: { cookie: sesion } })).text();
  check(`${rol}: la cabecera tiene el enlace «Ayuda»`, /href="\/ayuda"/.test(panel));
  const ts = tarjetas(html);
  check(`${rol}: en /ayuda ve los seis videos en orden del 1 al 6, con los suyos (${suyos}) marcados «Recomendado para tu rol»`, enOrden(ts) && destacados(ts) === suyos, `${ts.map((t) => t.numero).join(",")} · destacados ${destacados(ts)}`);
}
const sufijo = Date.now().toString(36);
const al = await registrarAlumno(BASE, { email: `qa.ayuda.${sufijo}@mentoriamath.local`, password: "Alumno-2026", nombre: "Alumno Ayuda", ciclo: "Secundaria", grado: "3" });
const htmlAl = await pagina(al.sesion);
const tsAl = tarjetas(htmlAl);
check("ESTUDIANTE: los seis en orden, con el 5 y el 6 marcados «Recomendado para tu rol»", enOrden(tsAl) && destacados(tsAl) === "5,6", `${tsAl.map((t) => t.numero).join(",")} · destacados ${destacados(tsAl)}`);
check("el inicio de sesión enlaza a los tutoriales", (await (await fetch(`${BASE}/login`)).text()).includes('href="/ayuda"'));

console.log("\n═══════════════════════════════════════════════════════════");
console.log(` ${ok} comprobaciones superadas · ${fallos.length} fallidas`);
for (const f of fallos) console.log(`   · ${f}`);
console.log("═══════════════════════════════════════════════════════════\n");
process.exit(fallos.length > 0 ? 1 : 0);
