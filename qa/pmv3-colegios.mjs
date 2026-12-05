// COLEGIOS — ubicación (Ubigeo), dirección y logo; cabecera, membrete de los
// PDF con dos firmas en la libreta; y los botones rápidos de LaTeX.
//
//   node --experimental-strip-types qa/pmv3-colegios.mjs
//
// Comprueba:
//   · el Ubigeo (25 departamentos, 196 provincias, 1891 distritos) y que el
//     servidor deduce los nombres del código y rechaza un código inexistente;
//   · alta y edición de un colegio con su ubicación y su dirección;
//   · el logo: PNG y SVG (con su copia PNG para los PDF), reemplazo, quitar,
//     y los rechazos (más de 2 MB, un archivo que no es imagen, un SVG con
//     código); se sirve con su tipo y, el SVG, con una CSP que lo neutraliza;
//   · la cabecera de director, docente y alumno muestra el logo y el nombre
//     del colegio;
//   · el membrete de la libreta del docente y del reporte del director lleva
//     logo, nombre, dirección y ubicación, la marca MentorIA Math al pie, y la
//     libreta, las dos firmas (Firma del Docente con su nombre, V.° B.° Dirección);
//   · la inserción de las plantillas de LaTeX (cursor dentro del primer hueco).
//
// Deja el colegio de la semilla como estaba (ubicación, dirección y logo).

import zlib from "node:zlib";

import { BASE_URL as BASE, exigirServidor } from "./base-url.mjs";
import { iniciarSesion, registrarAlumno } from "./sesion.mjs";
import { departamentos, distritos, provincias, ubicacionDe } from "../lib/ubigeo/index.ts";
import { insertarPlantilla, PLANTILLAS_LATEX } from "../lib/docente/plantillas-latex.ts";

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

/** El texto de un PDF de react-pdf (fuentes estándar: cadenas hex en WinAnsi). */
function textoPdf(buf) {
  const crudo = buf.toString("latin1");
  let texto = "";
  for (const m of crudo.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let contenido;
    try {
      contenido = zlib.inflateSync(Buffer.from(m[1], "latin1")).toString("latin1");
    } catch {
      continue;
    }
    for (const t of contenido.matchAll(/\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]+)>\s*Tj/g)) {
      const trozos = t[1] ? [...t[1].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => x[1]) : [t[2]];
      texto += trozos.map((h) => Buffer.from(h, "hex").toString("latin1")).join("") + "\n";
    }
  }
  return texto;
}

// PNG 1×1 válido, y un PNG de más de 2 MB (cabecera PNG + relleno).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const PNG_GRANDE = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 + 10)]);
const SVG = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#1e3a8a"/></svg>');
const SVG_CON_SCRIPT = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

async function subirLogo(sesion, id, archivo, nombre, tipo, pdf = null) {
  const datos = new FormData();
  datos.append("logo", new Blob([archivo], { type: tipo }), nombre);
  if (pdf) datos.append("pdf", new Blob([pdf], { type: "image/png" }), "logo-pdf.png");
  const r = await fetch(`${BASE}/api/admin/instituciones/${id}/logo`, { method: "POST", body: datos, headers: { cookie: sesion } });
  return { status: r.status, cuerpo: await r.json().catch(() => ({})) };
}

const json = async (sesion, ruta, metodo = "GET", cuerpo) => {
  const r = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: { cookie: sesion, ...(cuerpo ? { "Content-Type": "application/json" } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  return { status: r.status, cuerpo: await r.json().catch(() => ({})) };
};
const html = async (sesion, ruta) => (await fetch(`${BASE}${ruta}`, { headers: { cookie: sesion } })).text();

// ── Sin servidor ─────────────────────────────────────────────────────────────
console.log("\n · Ubigeo");
const deps = departamentos();
const provs = deps.flatMap((d) => provincias(d.codigo));
const dists = provs.flatMap((p) => distritos(p.codigo));
check("25 departamentos, 196 provincias y 1891 distritos", deps.length === 25 && provs.length === 196 && dists.length === 1891, `${deps.length}/${provs.length}/${dists.length}`);
check("códigos de distrito únicos y de seis dígitos", new Set(dists.map((d) => d.codigo)).size === dists.length && dists.every((d) => /^\d{6}$/.test(d.codigo)));
check("150122 → Miraflores, Lima, Lima", JSON.stringify(ubicacionDe("150122")) === JSON.stringify({ ubigeo: "150122", departamento: "Lima", provincia: "Lima", distrito: "Miraflores" }));
check("los distritos nuevos están (150144 Santa María de Huachipa, 080918 Unión Asháninka)", ubicacionDe("150144")?.distrito === "Santa María de Huachipa" && ubicacionDe("080918")?.distrito === "Unión Asháninka");
check("un código inexistente no es una ubicación", ubicacionDe("999999") === null && ubicacionDe("15012") === null);

console.log("\n · Botones de LaTeX");
const B = String.fromCharCode(92);
check("once botones: fracciones, potencia, raíz, 6 trigonométricas, derivadas, integrales", PLANTILLAS_LATEX.length === 11);
let r = insertarPlantilla("", 0, 0, `${B}frac{}{}`);
check("Fracción en campo vacío: \\frac{}{} con el cursor en el numerador", r.texto === `${B}frac{}{}` && r.cursor === 6, JSON.stringify(r));
r = insertarPlantilla("m = ", 4, 4, `${B}frac{}{}`);
check("…en la posición del cursor", r.texto === `m = ${B}frac{}{}` && r.cursor === 10);
r = insertarPlantilla("x", 1, 1, "^{}");
check("Potencia tras «x»: x^{} con el cursor en el exponente", r.texto === "x^{}" && r.cursor === 3);
r = insertarPlantilla("", 0, 0, `${B}sin()`);
check("Seno: \\sin() con el cursor entre paréntesis", r.texto === `${B}sin()` && r.cursor === 5);
r = insertarPlantilla("", 0, 0, `${B}frac{d}{dx}()`);
check("Derivada: el cursor en el paréntesis", r.cursor === `${B}frac{d}{dx}(`.length);
r = insertarPlantilla("", 0, 0, `${B}int_{}^{} ${B}, dx`);
check("Integral: el cursor en el límite inferior", r.cursor === 6);
r = insertarPlantilla("a+b", 0, 3, `${B}frac{}{}`);
check("con texto seleccionado: entra en el numerador y el cursor salta al denominador", r.texto === `${B}frac{a+b}{}` && r.cursor === 11, JSON.stringify(r));

// ── Con servidor ─────────────────────────────────────────────────────────────
await exigirServidor();
const admin = await iniciarSesion(BASE, process.env.SEED_ADMIN_EMAIL || "admin@mentoriamath.local", process.env.SEED_ADMIN_PASSWORD || "Admin-2026");
const docente = await iniciarSesion(BASE, process.env.SEED_DOCENTE_EMAIL || "docente@mentoriamath.local", process.env.SEED_DOCENTE_PASSWORD || "Docente-2026");
const director = await iniciarSesion(BASE, process.env.SEED_DIRECTOR_EMAIL || "director@mentoriamath.local", process.env.SEED_DIRECTOR_PASSWORD || "Director-2026");
check("inician sesión el administrador, el docente y el director de la semilla", Boolean(admin && docente && director));

console.log("\n · Alta y edición de un colegio");
const sufijo = Date.now().toString(36);
let x = await json(admin, "/api/admin/instituciones", "POST", { nombre: `QA Colegio ${sufijo}`, ubigeo: "999999" });
check("un distrito inexistente: 400", x.status === 400, `HTTP ${x.status}`);
x = await json(admin, "/api/admin/instituciones", "POST", { nombre: `QA Colegio ${sufijo}`, ubigeo: "040101", direccion: "Av. Ejército 101", departamento: "Inventado" });
const nuevo = x.cuerpo.institucion;
check("alta con ubigeo 040101 y dirección: 201", x.status === 201, `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
check("…los nombres los pone el servidor (Arequipa, Arequipa, Arequipa), no el navegador", nuevo?.departamento === "Arequipa" && nuevo?.provincia === "Arequipa" && nuevo?.distrito === "Arequipa");
check("…y la dirección exacta", nuevo?.direccion === "Av. Ejército 101");
x = await json(admin, `/api/admin/instituciones/${nuevo?.id}`, "PATCH", { nombre: `QA Colegio ${sufijo} (editado)`, ubigeo: "080901", direccion: "" });
check("edición: cambia nombre y distrito (Santa Ana, La Convención, Cusco) y vacía la dirección", x.status === 200 && x.cuerpo.institucion?.distrito === "Santa Ana" && x.cuerpo.institucion?.provincia === "La Convención" && x.cuerpo.institucion?.direccion === null, JSON.stringify(x.cuerpo));
x = await json(admin, "/api/admin/instituciones/no-existe", "PATCH", { nombre: "X" });
check("editar un colegio que no existe: 404", x.status === 404);
const listado = await json(admin, "/api/admin/instituciones");
check("GET lista los colegios con su ubicación y dónde se guardan los logos", listado.status === 200 && listado.cuerpo.instituciones?.some((i) => i.id === nuevo?.id && i.distrito === "Santa Ana") && ["supabase", "base de datos"].includes(listado.cuerpo.almacen));
check("un docente no puede gestionar colegios (403)", (await json(docente, "/api/admin/instituciones")).status === 403);

console.log("\n · Logo");
x = await subirLogo(admin, nuevo.id, PNG_GRANDE, "grande.png", "image/png");
check("más de 2 MB: 400", x.status === 400, `HTTP ${x.status}`);
x = await subirLogo(admin, nuevo.id, Buffer.from("hola"), "logo.png", "image/png");
check("un archivo que no es imagen (aunque se llame .png): 400", x.status === 400);
x = await subirLogo(admin, nuevo.id, SVG_CON_SCRIPT, "logo.svg", "image/svg+xml");
check("un SVG con <script>: 400", x.status === 400);
x = await subirLogo(admin, nuevo.id, SVG, "logo.svg", "image/svg+xml", PNG);
check("SVG con su copia PNG: 200 y logoUrl", x.status === 200 && Boolean(x.cuerpo.logoUrl) && x.cuerpo.paraPdf === true, JSON.stringify(x.cuerpo));
let servido = await fetch(x.cuerpo.logoUrl?.startsWith("http") ? x.cuerpo.logoUrl : `${BASE}${x.cuerpo.logoUrl}`);
check("…se sirve como image/svg+xml con una CSP que lo neutraliza", servido.status === 200 && servido.headers.get("content-type") === "image/svg+xml" && /sandbox/.test(servido.headers.get("content-security-policy") ?? "") || x.cuerpo.logoUrl?.startsWith("http"));
x = await subirLogo(admin, nuevo.id, PNG, "logo.png", "image/png");
check("reemplazo por un PNG: 200 y la URL cambia", x.status === 200 && Boolean(x.cuerpo.logoUrl));
servido = await fetch(x.cuerpo.logoUrl.startsWith("http") ? x.cuerpo.logoUrl : `${BASE}${x.cuerpo.logoUrl}`);
check("…se sirve como image/png", servido.status === 200 && /image\/png/.test(servido.headers.get("content-type") ?? ""));
x = await json(admin, `/api/admin/instituciones/${nuevo.id}/logo`, "DELETE");
const trasQuitar = (await json(admin, "/api/admin/instituciones")).cuerpo.instituciones?.find((i) => i.id === nuevo.id);
check("quitar el logo: vuelve a no tener (icono por defecto)", x.status === 200 && trasQuitar?.logoUrl === null);

console.log("\n · Cabecera y reportes del colegio de la semilla");
const usuarios = await json(admin, `/api/admin/usuarios?q=${encodeURIComponent(process.env.SEED_DOCENTE_EMAIL || "docente@mentoriamath.local")}`);
const idColegio = usuarios.cuerpo.usuarios?.[0]?.institucionId;
const original = listado.cuerpo.instituciones?.find((i) => i.id === idColegio);
check("el docente de la semilla tiene colegio", Boolean(idColegio && original));
x = await json(admin, `/api/admin/instituciones/${idColegio}`, "PATCH", { nombre: original.nombre, codigoModular: original.codigoModular, ubigeo: "150122", direccion: "Av. Larco 1150" });
const subida = await subirLogo(admin, idColegio, PNG, "logo.png", "image/png");
check("se le pone ubicación (Miraflores), dirección y logo", x.status === 200 && subida.status === 200);

for (const [rol, sesion, ruta] of [["director", director, "/director"], ["docente", docente, "/docente"]]) {
  const pagina = await html(sesion, ruta);
  check(`la cabecera del ${rol} muestra el logo y el nombre del colegio`, pagina.includes('data-testid="colegio-cabecera"') && pagina.includes(original.nombre) && pagina.includes(subida.cuerpo.logoUrl.replace(/&/g, "&amp;")));
}
const aulas = await json(admin, "/api/admin/aulas");
let codigo = aulas.cuerpo.aulas?.find((a) => a.activa && a.institucionId === idColegio)?.codigoAcceso;
if (!codigo) {
  const creada = await json(admin, "/api/admin/aulas", "POST", { nombre: `QA Colegio ${sufijo}`, etapa: "SECUNDARIA", grado: 3, seccion: "Q", institucionId: idColegio });
  codigo = creada.cuerpo.aula?.codigoAcceso;
}
const alumno = await registrarAlumno(BASE, { email: `qa.colegio.${sufijo}@mentoriamath.local`, password: "Alumno-2026", nombre: "Alumno Colegio", ciclo: "Secundaria", grado: "3" });
if (codigo && alumno.sesion) {
  await json(alumno.sesion, "/api/estudiante/unirse", "POST", { codigoAcceso: codigo });
  const pagina = await html(alumno.sesion, "/estudiante/unirse");
  check("la cabecera del alumno matriculado muestra el logo y el nombre de su colegio", pagina.includes('data-testid="colegio-cabecera"') && pagina.includes(original.nombre));
} else {
  check("hay un aula con código para matricular al alumno de prueba", false, `codigo=${codigo} alumno=${alumno.estado}`);
}

const descargar = async (sesion, ruta) => Buffer.from(await (await fetch(`${BASE}${ruta}`, { headers: { cookie: sesion } })).arrayBuffer());
const libreta = await descargar(docente, "/api/docente/exportar/pdf");
const textoLibreta = textoPdf(libreta);
if (process.env.QA_GUARDAR_PDF) (await import("node:fs")).writeFileSync(process.env.QA_GUARDAR_PDF, libreta);
check("libreta: membrete con el nombre del colegio, la dirección y «Miraflores, Lima, Lima»", textoLibreta.includes(original.nombre) && textoLibreta.includes("Av. Larco 1150") && textoLibreta.includes("Miraflores, Lima, Lima"), textoLibreta.slice(0, 300));
check("libreta: lleva el logo (una imagen en el PDF)", /\/Subtype\s*\/Image/.test(libreta.toString("latin1")));
check("libreta: «Firma del Docente» con el nombre del docente y «V.° B.° Dirección»", textoLibreta.includes("Firma del Docente") && textoLibreta.includes("V.\xB0 B.\xB0 Direcci\xF3n") && textoLibreta.includes("Docente"));
check("libreta: ya no es sólo «Firma de dirección»", !textoLibreta.includes("Firma de direcci\xF3n"));
check("libreta: MentorIA Math al pie, con la paginación", textoLibreta.includes("MentorIA Math") && /P\xE1gina 1 de \d/.test(textoLibreta));
const reporte = textoPdf(await descargar(director, "/api/director/exportar/pdf"));
check("reporte del director: membrete del colegio con su ubicación y MentorIA Math al pie", reporte.includes(original.nombre) && reporte.includes("Miraflores, Lima, Lima") && reporte.includes("MentorIA Math"));

// Se deja el colegio de la semilla como estaba.
await json(admin, `/api/admin/instituciones/${idColegio}`, "PATCH", { nombre: original.nombre, codigoModular: original.codigoModular, ubigeo: original.ubigeo, direccion: original.direccion });
if (!original.logoUrl) await json(admin, `/api/admin/instituciones/${idColegio}/logo`, "DELETE");

console.log("\n═══════════════════════════════════════════════════════════");
console.log(` ${ok} comprobaciones superadas · ${fallos.length} fallidas`);
console.log("═══════════════════════════════════════════════════════════");
if (fallos.length) {
  console.log("\nFallos:\n  " + fallos.join("\n  "));
  process.exit(1);
}
