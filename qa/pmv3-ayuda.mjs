// CAPACITACIÓN — /ayuda: los seis videotutoriales y el manual, incrustados en la plataforma.
//
//   node qa/pmv3-ayuda.mjs
//
// Comprueba que la página carga para cada rol (y sin sesión) y que cada uno ve sólo
// los videos que le tocan (07/12/2026: el administrador, todos; director, docente y
// gestor académico, los de director, docente y alumnos; los alumnos —y quien no
// ha iniciado sesión—, sólo los de alumnos), siempre en orden y con los suyos
// destacados («Recomendado para tu rol»); que cada tarjeta carga el video, el
// póster y los subtítulos de su propio número; que cada archivo se sirve con su
// tipo (y los MP4 admiten rangos, para poder saltar dentro del video), y que el
// enlace «Ayuda» está en la cabecera, a la altura del nombre del usuario.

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
const pagina = async (cookie) => (await fetch(`${BASE}/ayuda`, { headers: cookie ? { cookie } : {} })).text();
const MEDIO = (ext) => String.raw`(\/tutoriales\/[^"?]+\.${ext}(?:\?v=[^"]*)?)"`;
const medios = (html) => ({
  videos: [...html.matchAll(new RegExp(`<source src="${MEDIO("mp4")}`, "g"))].map((m) => m[1]),
  pistas: [...html.matchAll(new RegExp(`<track[^>]*src="${MEDIO("vtt")}`, "g"))].map((m) => m[1]),
  posters: [...html.matchAll(new RegExp(`poster="${MEDIO("jpg")}`, "g"))].map((m) => m[1]),
});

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
const numeros = (ts) => ts.map((t) => t.numero).join(",");
const destacados = (ts) => ts.filter((t) => t.recomendado).map((t) => t.numero).join(",");
const propios = (ts) => ts.every((t) => [t.insignia, t.mp4, t.vtt, t.jpg].join() === [t.numero, `video-${t.numero}`, `video-${t.numero}`, `video-${t.numero}`].join());

console.log("\n · La página /ayuda sin sesión (URL directa)");
const anonima = await pagina(null);
const tsAnon = tarjetas(anonima);
const mAnon = medios(anonima);
check("sin sesión se ven sólo los videos de alumnos (5 y 6), en orden", numeros(tsAnon) === "5,6", numeros(tsAnon));
check("…cada uno con sus subtítulos en español y su póster", mAnon.videos.length === 2 && mAnon.pistas.length === 2 && mAnon.posters.length === 2 && /srcLang="es"|srclang="es"/i.test(anonima));
check("…con los subtítulos apagados al empezar (se activan con CC)", ![...anonima.matchAll(/<track[^>]*>/g)].some((m) => /\sdefault(=|\s|\/|>)/.test(m[0])));
check("…cada tarjeta carga el video, el póster y los subtítulos de su propio número", propios(tsAnon), JSON.stringify(tsAnon));
check("…ninguna destacada", destacados(tsAnon) === "");
check("…y los enlaces al manual en PDF y en Word", anonima.includes("/tutoriales/manual-usuario-mentoria-math.pdf") && anonima.includes("/tutoriales/manual-usuario-mentoria-math.docx"));

// El administrador ve los seis: con su página se revisan todos los archivos.
const sesionAdmin = await iniciarSesion(BASE, process.env.SEED_ADMIN_EMAIL || "admin@mentoriamath.local", process.env.SEED_ADMIN_PASSWORD || "Admin-2026");
const htmlAdmin = await pagina(sesionAdmin);
const tsAdmin = tarjetas(htmlAdmin);
const { videos, pistas, posters } = medios(htmlAdmin);
check("el administrador ve los seis, en orden del 1 al 6, en una sola cuadrícula", numeros(tsAdmin) === "1,2,3,4,5,6" && !htmlAdmin.includes("Los demás roles"), numeros(tsAdmin));
check("…cada tarjeta carga el video, el póster y los subtítulos de su propio número", propios(tsAdmin), JSON.stringify(tsAdmin.find((t) => t.mp4 !== `video-${t.numero}`) ?? tsAdmin[0]));
check("…con la versión de los archivos en la URL (nada de copias viejas en caché)", videos.length === 6 && [...videos, ...pistas, ...posters].every((u) => /\?v=/.test(u)));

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

console.log("\n · Por rol: qué videos ve cada uno");
const sufijo = Date.now().toString(36);
// Un gestor académico de prueba, creado por el administrador como en el panel.
const emailGestor = `qa.ayuda.gestor.${sufijo}@mentoriamath.local`;
const rGestor = await fetch(`${BASE}/api/admin/usuarios`, {
  method: "POST",
  headers: { cookie: sesionAdmin, "Content-Type": "application/json" },
  body: JSON.stringify({ nombre: "QA Gestor Ayuda", email: emailGestor, password: "Gestor-2026", rol: "GESTOR" }),
});
check("(preparación) el administrador crea un gestor académico de prueba", rGestor.status === 201, `HTTP ${rGestor.status}`);
const al = await registrarAlumno(BASE, { email: `qa.ayuda.${sufijo}@mentoriamath.local`, password: "Alumno-2026", nombre: "Alumno Ayuda", ciclo: "Secundaria", grado: "3" });

// [rol, sesión, su panel, videos que ve, videos destacados]
const ROLES = [
  ["SUPERADMIN", sesionAdmin, "/admin", "1,2,3,4,5,6", "1"],
  ["DIRECTOR", await iniciarSesion(BASE, process.env.SEED_DIRECTOR_EMAIL || "director@mentoriamath.local", process.env.SEED_DIRECTOR_PASSWORD || "Director-2026"), "/director", "2,3,4,5,6", "2"],
  ["DOCENTE", await iniciarSesion(BASE, process.env.SEED_DOCENTE_EMAIL || "docente@mentoriamath.local", process.env.SEED_DOCENTE_PASSWORD || "Docente-2026"), "/docente", "2,3,4,5,6", "3,4"],
  ["GESTOR", await iniciarSesion(BASE, emailGestor, "Gestor-2026"), "/gestor", "2,3,4,5,6", "2"],
  ["ESTUDIANTE", al.sesion, "/estudiante", "5,6", "5,6"],
];
for (const [rol, sesion, inicio, ve, suyos] of ROLES) {
  const ts = tarjetas(await pagina(sesion));
  check(`${rol}: en /ayuda ve los videos ${ve}, en orden, con ${suyos.includes(",") ? "los" : "el"} ${suyos} marcado${suyos.includes(",") ? "s" : ""} «Recomendado para tu rol»`, numeros(ts) === ve && destacados(ts) === suyos && propios(ts), `${numeros(ts)} · destacados ${destacados(ts)}`);
  const panel = await (await fetch(`${BASE}${inicio}`, { headers: { cookie: sesion } })).text();
  // «Ayuda» y el bloque nombre/rol van juntos en una fila alineada por la línea
  // base: así «Ayuda» queda a la altura del nombre, no entre el nombre y el rol.
  check(
    `${rol}: la cabecera tiene «Ayuda» a la altura del nombre del usuario`,
    /<div class="flex items-baseline gap-4"><a [^>]*data-testid="enlace-ayuda"[^>]*>Ayuda<\/a><div[^>]*data-testid="usuario-cabecera"/.test(panel),
  );
}
check("ningún rol fuera del administrador ve el video del administrador", ROLES.filter(([r]) => r !== "SUPERADMIN").every(([, , , ve]) => !ve.split(",").includes("1")));
// 10/12/2026: el inicio de sesión ya no enlaza a los tutoriales (ni al registro);
// /ayuda se abre desde la cabecera, con la sesión iniciada.
check("el inicio de sesión ya no enlaza a los tutoriales", !(await (await fetch(`${BASE}/login`)).text()).includes('href="/ayuda"'));
await prisma.usuario.deleteMany({ where: { email: { in: [emailGestor, `qa.ayuda.${sufijo}@mentoriamath.local`] } } });
await prisma.$disconnect();

console.log("\n═══════════════════════════════════════════════════════════");
console.log(` ${ok} comprobaciones superadas · ${fallos.length} fallidas`);
for (const f of fallos) console.log(`   · ${f}`);
console.log("═══════════════════════════════════════════════════════════\n");
process.exit(fallos.length > 0 ? 1 : 0);
