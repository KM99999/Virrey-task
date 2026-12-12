// RONDA 6 — Gestor académico, borrar/archivar contenidos e imágenes de apoyo.
//
//   node --experimental-strip-types qa/pmv3-ronda6.mjs
//
// Comprueba:
//   · GESTOR ACADÉMICO: el administrador lo crea y lo vincula a un colegio; el
//     gestor crea aulas, asigna docente, registra docentes, crea/matricula
//     alumnos e importa un CSV; suspende y reactiva cuentas de SU colegio. Y la
//     restricción crítica: NO llega a calificaciones, progreso ni libretas
//     (paneles y API de director y docente, exportaciones), ni a otro colegio.
//   · LIBRETA OFICIAL DEL DIRECTOR: por aula y de todo el colegio (PDF); un aula
//     ajena da 404.
//   · BORRAR O ARCHIVAR: sin actividad de alumnos se elimina; con actividad
//     (un alumno abrió el procedimiento, una tarea usa el tema) la API se niega
//     a eliminar y pide archivar; archivar lo oculta al alumno, restaurar lo
//     devuelve como estaba; archivar un tema arrastra subtemas y procedimientos.
//   · IMÁGENES: subida PNG/JPG/WebP ≤ 2 MB validada por contenido; 2 en un
//     procedimiento (visibles en la pizarra del alumno), 1 en un ejercicio
//     (congelada en la tarea); reemplazar/quitar borra la que nadie usa.
//
// Deja la base como estaba: borra todo lo que crea.

import { PrismaClient } from "@prisma/client";

import { BASE_URL as BASE, exigirServidor } from "./base-url.mjs";
import { iniciarSesion } from "./sesion.mjs";
import { contrasenaInicial, leerCsvAlumnos } from "../lib/gestor/esquemas.ts";
import { detectarTipoImagen, esImagenPropia, validarImagen } from "../lib/imagenes/validar.ts";

const prisma = new PrismaClient();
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

const json = async (sesion, ruta, metodo = "GET", cuerpo) => {
  const r = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: { ...(sesion ? { cookie: sesion } : {}), ...(cuerpo ? { "Content-Type": "application/json" } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    redirect: "manual",
  });
  return { status: r.status, cuerpo: await r.json().catch(() => ({})), r };
};
const pagina = async (sesion, ruta) => {
  const r = await fetch(`${BASE}${ruta}`, { headers: { cookie: sesion }, redirect: "manual" });
  return { status: r.status, destino: r.headers.get("location") ?? "", texto: r.status === 200 ? await r.text() : "" };
};
const subirImagen = async (sesion, bytes, nombre = "img.png", tipo = "image/png") => {
  const datos = new FormData();
  datos.append("imagen", new Blob([bytes], { type: tipo }), nombre);
  const r = await fetch(`${BASE}/api/docente/imagenes`, { method: "POST", body: datos, headers: sesion ? { cookie: sesion } : {} });
  const cuerpo = await r.json().catch(() => ({}));
  if (cuerpo.url?.startsWith("/api/imagenes/")) imagenesSubidas.push(cuerpo.url.slice("/api/imagenes/".length));
  return { status: r.status, cuerpo };
};
const imagenesSubidas = [];

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([26, 0, 0, 0]), Buffer.from("WEBPVP8L"), Buffer.from([13, 0, 0, 0, 0x2f, 0, 0, 0, 0x10, 7, 0x10, 0x11, 0x11, 0x88, 0x88, 0xfe, 0x07, 0])]);
const PNG_GRANDE = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 + 10)]);

// ── Sin servidor ─────────────────────────────────────────────────────────────
console.log("\n · Lectura del CSV de alumnos (puro)");
let csv = leerCsvAlumnos("nombre;correo;contraseña;aula\nAna Pérez;ana@x.pe;;3B\nLuis Rojas;luis@x.pe;Clave-2026;\n");
check("cabecera en español con «;»: 2 filas, sin errores", csv.filas.length === 2 && csv.errores.length === 0, JSON.stringify(csv));
check("…contraseña vacía = se generará (null) y el aula se lee", csv.filas[0].password === null && csv.filas[0].aula === "3B" && csv.filas[1].password === "Clave-2026");
csv = leerCsvAlumnos("Ana,ana@x.pe\n\"Rojas, Luis\",LUIS@X.PE\nMal,correo-malo\nOtra,ana@x.pe\n");
check("sin cabecera, con «,» y comillas: «Rojas, Luis» es UN nombre y el correo va a minúsculas", csv.filas[1]?.nombre === "Rojas, Luis" && csv.filas[1]?.email === "luis@x.pe", JSON.stringify(csv.filas));
check("un correo inválido y uno repetido en el archivo son errores con su línea", csv.errores.length === 2 && csv.errores.some((e) => e.linea === 3) && csv.errores.some((e) => e.linea === 4), JSON.stringify(csv.errores));
check("contraseña inicial generada: «Mate-NNNN-xx», 12 caracteres", /^Mate-\d{4}-[a-z]{2}$/.test(contrasenaInicial()), contrasenaInicial());

console.log("\n · Validación de imágenes (puro)");
check("PNG, JPG y WebP se reconocen por su contenido", detectarTipoImagen(PNG) === "image/png" && detectarTipoImagen(JPG) === "image/jpeg" && detectarTipoImagen(WEBP) === "image/webp");
check("un HTML con extensión .png no es una imagen", detectarTipoImagen(Buffer.from("<html><script>alert(1)</script></html>")) === null);
check("más de 2 MB se rechaza con un mensaje claro", !validarImagen(PNG_GRANDE).ok && /2 MB/.test(validarImagen(PNG_GRANDE).error));
check("sólo se aceptan URLs del almacén propio", esImagenPropia("/api/imagenes/clx0123456789abcdef", null) && !esImagenPropia("https://evil.example/x.png", null) && !esImagenPropia("/api/imagenes/../../etc", null));
check("…y las de Supabase de ESTE bucket", esImagenPropia("https://p.supabase.co/storage/v1/object/public/imagenes/u1/1-ab.webp", "https://p.supabase.co/storage/v1/object/public/imagenes/") && !esImagenPropia("https://p.supabase.co/storage/v1/object/public/otro/u1/1.png", "https://p.supabase.co/storage/v1/object/public/imagenes/"));

// ── Con servidor ─────────────────────────────────────────────────────────────
await exigirServidor();
const admin = await iniciarSesion(BASE, process.env.SEED_ADMIN_EMAIL || "admin@mentoriamath.local", process.env.SEED_ADMIN_PASSWORD || "Admin-2026");
const docente = await iniciarSesion(BASE, process.env.SEED_DOCENTE_EMAIL || "docente@mentoriamath.local", process.env.SEED_DOCENTE_PASSWORD || "Docente-2026");
const director = await iniciarSesion(BASE, process.env.SEED_DIRECTOR_EMAIL || "director@mentoriamath.local", process.env.SEED_DIRECTOR_PASSWORD || "Director-2026");
check("inician sesión el administrador, el docente y el director de la semilla", Boolean(admin && docente && director));

const sufijo = Date.now().toString(36);
const creados = { usuarios: [], aulas: [], temas: [], procedimientos: [], ejercicios: [], tareas: [], instituciones: [] };
const docenteSemilla = await prisma.usuario.findUnique({ where: { email: process.env.SEED_DOCENTE_EMAIL || "docente@mentoriamath.local" }, select: { id: true, institucionId: true } });
const directorSemilla = await prisma.usuario.findUnique({ where: { email: process.env.SEED_DIRECTOR_EMAIL || "director@mentoriamath.local" }, select: { id: true, institucionId: true } });
const colegio = directorSemilla?.institucionId;
check("el director y el docente de la semilla comparten colegio", Boolean(colegio) && docenteSemilla?.institucionId === colegio);

try {
  // ══ GESTOR ACADÉMICO ══════════════════════════════════════════════════════
  console.log("\n · Alta del gestor académico (administrador)");
  const emailGestor = `qa.gestor.${sufijo}@colegio.pe`;
  let x = await json(admin, "/api/admin/usuarios", "POST", { nombre: "QA Gestor", email: emailGestor, password: "Gestor-2026", rol: "GESTOR" });
  const gestorId = x.cuerpo.usuario?.id ?? (await prisma.usuario.findUnique({ where: { email: emailGestor }, select: { id: true } }))?.id;
  if (gestorId) creados.usuarios.push(gestorId);
  check("el administrador crea un GESTOR: 201", x.status === 201, `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
  const sinColegio = await iniciarSesion(BASE, emailGestor, "Gestor-2026");
  check("sin colegio, su API responde 409 (no hay nada que gestionar)", (await json(sinColegio, "/api/gestor/resumen")).status === 409);
  x = await json(admin, `/api/admin/usuarios/${gestorId}`, "PATCH", { institucionId: colegio });
  check("…y lo vincula al colegio desde la tabla de usuarios", x.status === 200, `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
  const gestor = await iniciarSesion(BASE, emailGestor, "Gestor-2026");

  console.log("\n · Su panel y sus fronteras");
  let p = await pagina(gestor, "/gestor");
  check("/gestor abre su panel (Aulas, Docentes, Alumnos)", p.status === 200 && p.texto.includes("Gestión académica") && p.texto.includes("Docentes"), `HTTP ${p.status}`);
  for (const ruta of ["/director", "/docente", "/admin", "/estudiante/leccion"]) {
    p = await pagina(gestor, ruta);
    check(`${ruta}: lo devuelve a /gestor`, (p.status === 307 || p.status === 302) && p.destino.endsWith("/gestor"), `HTTP ${p.status} → ${p.destino}`);
  }
  p = await pagina(docente, "/gestor");
  check("un docente no entra en /gestor", p.status !== 200 && !p.destino.endsWith("/gestor"), `HTTP ${p.status} → ${p.destino}`);
  const prohibidas = [
    "/api/director/resumen",
    "/api/director/exportar/pdf",
    "/api/director/exportar/excel",
    "/api/director/exportar/libreta",
    "/api/docente/exportar/pdf",
    "/api/docente/exportar/excel",
    "/api/docente/aulas",
    "/api/docente/tareas",
    "/api/admin/usuarios",
  ];
  for (const ruta of prohibidas) {
    x = await json(gestor, ruta);
    check(`sin acceso a ${ruta} (403)`, x.status === 403, `HTTP ${x.status}`);
  }
  for (const s of [["docente", docente], ["director", director]]) {
    check(`un ${s[0]} no usa la API del gestor (403)`, (await json(s[1], "/api/gestor/resumen")).status === 403);
  }

  console.log("\n · Aulas");
  x = await json(gestor, "/api/gestor/aulas", "POST", { nombre: `QA Aula ${sufijo}`, etapa: "SECUNDARIA", grado: 3, seccion: "Q" });
  const aula = x.cuerpo.aula;
  if (aula?.id) creados.aulas.push(aula.id);
  const filaAula = aula?.id ? await prisma.aula.findUnique({ where: { id: aula.id }, select: { institucionId: true, etapa: true, grado: true } }) : null;
  check("crea un aula en SU colegio, con código de acceso: 201", x.status === 201 && filaAula?.institucionId === colegio && filaAula?.etapa === "SECUNDARIA" && /^[A-Z0-9-]{4,}$/.test(aula?.codigoAcceso ?? ""), `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
  x = await json(gestor, "/api/gestor/aulas", "POST", { nombre: "Mal", etapa: "PRIMARIA", grado: 9, seccion: "A" });
  check("un grado que no existe en la etapa (9.º de Primaria): 400", x.status === 400, `HTTP ${x.status}`);
  x = await json(gestor, `/api/gestor/aulas/${aula?.id}`, "PATCH", { docenteId: docenteSemilla.id });
  check("asigna el docente del colegio al aula", x.status === 200, `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
  x = await json(gestor, `/api/gestor/aulas/${aula?.id}`, "PATCH", { docenteId: directorSemilla.id });
  check("no acepta como docente a quien no es DOCENTE", x.status >= 400 && x.status < 500, `HTTP ${x.status}`);

  // Un colegio ajeno, con su aula y su docente.
  x = await json(admin, "/api/admin/instituciones", "POST", { nombre: `QA Otro colegio ${sufijo}` });
  const otro = x.cuerpo.institucion;
  if (otro?.id) creados.instituciones.push(otro.id);
  const aulaAjena = await prisma.aula.create({ data: { nombre: "QA ajena", grado: 1, seccion: "Z", codigoAcceso: `QZ${sufijo}`.slice(0, 12).toUpperCase(), institucionId: otro.id } });
  creados.aulas.push(aulaAjena.id);
  const docenteAjeno = await prisma.usuario.create({ data: { nombre: "QA Docente ajeno", email: `qa.ajeno.${sufijo}@otro.pe`, passwordHash: "x", rol: "DOCENTE", institucionId: otro.id } });
  creados.usuarios.push(docenteAjeno.id);
  check("no toca un aula de otro colegio (404)", (await json(gestor, `/api/gestor/aulas/${aulaAjena.id}`, "PATCH", { activa: false })).status === 404);
  check("no asigna un docente de otro colegio", (await json(gestor, `/api/gestor/aulas/${aula?.id}`, "PATCH", { docenteId: docenteAjeno.id })).status >= 400);
  check("no suspende a un docente de otro colegio (404)", (await json(gestor, `/api/gestor/usuarios/${docenteAjeno.id}/estado`, "POST", { activo: false })).status === 404);
  check("no suspende al director (404)", (await json(gestor, `/api/gestor/usuarios/${directorSemilla.id}/estado`, "POST", { activo: false })).status === 404);

  console.log("\n · Docentes");
  const emailDoc = `qa.doc.${sufijo}@colegio.pe`;
  x = await json(gestor, "/api/gestor/docentes", "POST", { nombre: "QA Docente nuevo", email: emailDoc, password: "Docente-QA-1" });
  const docNuevo = x.cuerpo.docente ?? x.cuerpo.usuario;
  const docNuevoId = docNuevo?.id ?? (await prisma.usuario.findUnique({ where: { email: emailDoc }, select: { id: true } }))?.id;
  if (docNuevoId) creados.usuarios.push(docNuevoId);
  const filaDoc = docNuevoId ? await prisma.usuario.findUnique({ where: { id: docNuevoId }, select: { rol: true, institucionId: true } }) : null;
  check("registra un docente: 201, rol DOCENTE y de SU colegio", x.status === 201 && filaDoc?.rol === "DOCENTE" && filaDoc?.institucionId === colegio, `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
  check("el mismo correo otra vez: 409", (await json(gestor, "/api/gestor/docentes", "POST", { nombre: "Otro", email: emailDoc, password: "Docente-QA-1" })).status === 409);
  check("el docente nuevo inicia sesión", Boolean(await iniciarSesion(BASE, emailDoc, "Docente-QA-1")));
  x = await json(gestor, `/api/gestor/usuarios/${docNuevoId}/estado`, "POST", { activo: false });
  check("lo suspende…", x.status === 200);
  check("…y ya no puede iniciar sesión", !(await iniciarSesion(BASE, emailDoc, "Docente-QA-1")));
  check("…y lo reactiva", (await json(gestor, `/api/gestor/usuarios/${docNuevoId}/estado`, "POST", { activo: true })).status === 200);

  console.log("\n · Alumnos: alta, matrícula e importación");
  const emailAlu = `qa.alu.${sufijo}@colegio.pe`;
  x = await json(gestor, "/api/gestor/estudiantes", "POST", { nombre: "QA Alumna", email: emailAlu, password: "Alumna-QA-1", aulaId: aula?.id });
  const alumnaId = (await prisma.usuario.findUnique({ where: { email: emailAlu }, select: { id: true } }))?.id;
  if (alumnaId) creados.usuarios.push(alumnaId);
  const matAlumna = alumnaId ? await prisma.matricula.findFirst({ where: { estudianteId: alumnaId, aulaId: aula?.id } }) : null;
  const perfil = alumnaId ? await prisma.perfilEstudiante.findUnique({ where: { usuarioId: alumnaId }, select: { etapa: true, curso: true } }) : null;
  check("crea la alumna y la matricula en el aula (origen GESTOR)", x.status === 201 && matAlumna?.origen === "GESTOR", `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
  check("…con la etapa y el curso del aula (Secundaria 3)", perfil?.etapa === "SECUNDARIA" && perfil?.curso === 3, JSON.stringify(perfil));
  check("matricular otra vez a la misma alumna: 409", (await json(gestor, "/api/gestor/matriculas", "POST", { email: emailAlu, aulaId: aula?.id })).status === 409);
  check("matricular un correo que no es de alumno (el docente): 409", (await json(gestor, "/api/gestor/matriculas", "POST", { email: emailDoc, aulaId: aula?.id })).status === 409);
  check("matricular en un aula de otro colegio: 404", (await json(gestor, "/api/gestor/matriculas", "POST", { email: emailAlu, aulaId: aulaAjena.id })).status === 404);

  const emailCsv1 = `qa.csv1.${sufijo}@colegio.pe`;
  const emailCsv2 = `qa.csv2.${sufijo}@colegio.pe`;
  const texto = [
    "nombre;correo;contraseña;aula",
    `CSV Uno;${emailCsv1};;`,
    `CSV Dos;${emailCsv2};Clave-QA-22;${aula?.codigoAcceso}`,
    `QA Alumna;${emailAlu};;`,
    `Docente;${emailDoc};;`,
    "Mal;no-es-correo;;",
    `Sin aula;qa.sinaula.${sufijo}@colegio.pe;;AULA-QUE-NO-EXISTE`,
  ].join("\n");
  x = await json(gestor, "/api/gestor/importar", "POST", { csv: texto, aulaId: aula?.id });
  for (const e of [emailCsv1, emailCsv2]) {
    const u = await prisma.usuario.findUnique({ where: { email: e }, select: { id: true } });
    if (u) creados.usuarios.push(u.id);
  }
  const res = x.cuerpo.resumen ?? {};
  check("importación: 2 creados, 1 ya matriculado, 3 errores", x.status === 200 && res.creados === 2 && res.yaMatriculados === 1 && res.errores === 3, `HTTP ${x.status} ${JSON.stringify(res)}`);
  const fila1 = x.cuerpo.resultados?.find((r) => r.email === emailCsv1);
  check("…la contraseña generada vuelve UNA vez para las credenciales", fila1?.estado === "creado" && fila1?.generada === true && /^Mate-/.test(fila1?.password ?? ""));
  check("…y el alumno importado inicia sesión con ella", Boolean(fila1 && (await iniciarSesion(BASE, emailCsv1, fila1.password))));
  check("…el correo de un docente se rechaza sin tocar su cuenta", x.cuerpo.resultados?.some((r) => r.email === emailDoc && r.estado === "error"));

  console.log("\n · Sin notas en el panel del gestor");
  x = await json(gestor, "/api/gestor/resumen");
  const crudo = JSON.stringify(x.cuerpo);
  check("el resumen trae aulas, docentes y alumnos del colegio", x.status === 200 && x.cuerpo.aulas?.some((a) => a.id === aula?.id) && x.cuerpo.estudiantes?.some((e) => e.email === emailAlu));
  check("…y ningún dato académico (notas, puntajes, progreso, intentos)", !/puntaje|nota|calificaci|progreso|intento|aciert|tasa/i.test(crudo), crudo.match(/puntaje|nota|calificaci|progreso|intento|aciert|tasa/i)?.[0]);
  check("…ni alumnos ni aulas de otro colegio", !x.cuerpo.aulas?.some((a) => a.id === aulaAjena.id) && !x.cuerpo.docentes?.some((d) => d.id === docenteAjeno.id));

  // ══ LIBRETA OFICIAL DEL DIRECTOR ═════════════════════════════════════════
  console.log("\n · Libreta oficial del director");
  let r = await fetch(`${BASE}/api/director/exportar/libreta?aulaId=${aula?.id}`, { headers: { cookie: director } });
  let buf = Buffer.from(await r.arrayBuffer());
  check("libreta de un aula del colegio: PDF", r.status === 200 && r.headers.get("content-type") === "application/pdf" && buf.subarray(0, 4).toString() === "%PDF", `HTTP ${r.status}`);
  r = await fetch(`${BASE}/api/director/exportar/libreta`, { headers: { cookie: director } });
  buf = Buffer.from(await r.arrayBuffer());
  check("libretas de todas las aulas del colegio: PDF", r.status === 200 && buf.subarray(0, 4).toString() === "%PDF", `HTTP ${r.status}`);
  check("el aula de otro colegio: 404", (await json(director, `/api/director/exportar/libreta?aulaId=${aulaAjena.id}`)).status === 404);
  p = await pagina(director, "/director");
  check("el panel del director enlaza las libretas por aula", p.status === 200 && p.texto.includes("/api/director/exportar/libreta"));

  // ══ IMÁGENES ═════════════════════════════════════════════════════════════
  console.log("\n · Subida de imágenes");
  x = await subirImagen(docente, PNG);
  const url1 = x.cuerpo.url;
  check("PNG: 201 con su URL", x.status === 201 && typeof url1 === "string", `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
  r = await fetch(`${BASE}${url1}`);
  check("…se sirve con su tipo, nosniff y caché larga", r.status === 200 && r.headers.get("content-type") === "image/png" && r.headers.get("x-content-type-options") === "nosniff" && /immutable/.test(r.headers.get("cache-control") ?? ""));
  const url2 = (await subirImagen(docente, JPG, "foto.jpg", "image/jpeg")).cuerpo.url;
  const url3 = (await subirImagen(docente, WEBP, "dibujo.webp", "image/webp")).cuerpo.url;
  check("JPG y WebP también", Boolean(url2 && url3));
  check("un archivo que no es imagen: 422", (await subirImagen(docente, Buffer.from("<html></html>"), "x.png")).status === 422);
  x = await subirImagen(docente, PNG_GRANDE, "grande.png");
  check("más de 2 MB: rechazado", x.status === 413 || x.status === 422, `HTTP ${x.status}`);
  check("un alumno no sube imágenes (403)", (await subirImagen(await iniciarSesion(BASE, emailAlu, "Alumna-QA-1"), PNG)).status === 403);
  check("sin sesión: 401", (await subirImagen(null, PNG)).status === 401);
  check("el gestor tampoco (403)", (await subirImagen(gestor, PNG)).status === 403);

  console.log("\n · Imágenes en un procedimiento y en la pizarra del alumno");
  x = await json(docente, "/api/docente/temas", "POST", { titulo: `QA Tema ronda 6 ${sufijo}`, motor: "ECUACIONES_LINEALES", estado: "PUBLICADO" });
  const tema = x.cuerpo.tema;
  if (tema?.id) creados.temas.push(tema.id);
  check("tema de prueba creado", x.status === 201, `HTTP ${x.status} ${JSON.stringify(x.cuerpo).slice(0, 200)}`);
  const procBase = { nodoId: tema?.id, titulo: `QA Clase con imágenes ${sufijo}`, ejemplo: "2x + 3 = 7", pasos: [{ explica: "Restamos 3", escribe: "2x = 4", tipo: "transformacion" }, { explica: "Dividimos entre 2", escribe: "x = 2", tipo: "transformacion" }] };
  check("3 imágenes en un procedimiento: 400", (await json(docente, "/api/docente/procedimientos", "POST", { ...procBase, imagenes: [url1, url2, url3] })).status === 400);
  check("una URL externa: 400", (await json(docente, "/api/docente/procedimientos", "POST", { ...procBase, imagenes: ["https://example.com/x.png"] })).status === 400);
  x = await json(docente, "/api/docente/procedimientos", "POST", { ...procBase, imagenes: [url1, url2] });
  const proc = x.cuerpo.procedimiento;
  if (proc?.id) creados.procedimientos.push(proc.id);
  check("con 2 imágenes: 201 y se guardan en orden", x.status === 201 && JSON.stringify(proc?.imagenes) === JSON.stringify([url1, url2]), `HTTP ${x.status} ${JSON.stringify(x.cuerpo).slice(0, 300)}`);
  // Se publica directamente en la base: lo que se prueba aquí es la vista, no la verificación.
  await prisma.procedimiento.update({ where: { id: proc.id }, data: { estado: "PUBLICADO" } });
  const alumna = await iniciarSesion(BASE, emailAlu, "Alumna-QA-1");
  x = await json(alumna, `/api/estudiante/procedimientos/${proc.id}`);
  check("la alumna (aula del docente) recibe las 2 imágenes con la clase", x.status === 200 && x.cuerpo.procedimiento?.imagenes?.length === 2, `HTTP ${x.status} ${JSON.stringify(x.cuerpo).slice(0, 200)}`);
  p = await pagina(alumna, `/estudiante/pizarra/${proc.id}`);
  check("…y la pizarra las muestra junto a la explicación («Apoyo visual»)", p.status === 200 && p.texto.includes("Apoyo visual") && p.texto.includes(url1), `HTTP ${p.status}`);
  p = await pagina(docente, `/docente/procedimientos/${proc.id}/previa`);
  check("la vista previa del docente también", p.status === 200 && p.texto.includes(url2));
  x = await json(docente, `/api/docente/procedimientos/${proc.id}`, "PATCH", { imagenes: [url1, url3] });
  check("reemplazar la segunda imagen: 200", x.status === 200 && JSON.stringify(x.cuerpo.procedimiento?.imagenes) === JSON.stringify([url1, url3]), `HTTP ${x.status} ${JSON.stringify(x.cuerpo).slice(0, 200)}`);
  check("…la reemplazada, que nadie usa, se borra del almacén (404)", (await fetch(`${BASE}${url2}`)).status === 404);

  // ══ BORRAR O ARCHIVAR ════════════════════════════════════════════════════
  console.log("\n · Procedimiento con actividad de alumnos");
  const uso = await prisma.actividadContenido.findFirst({ where: { tipo: "PROCEDIMIENTO", contenidoId: proc.id, estudianteId: alumnaId } });
  check("abrir la clase deja constancia de la actividad de la alumna", Boolean(uso) && uso.veces >= 1);
  const adminId = (await prisma.usuario.findUnique({ where: { email: process.env.SEED_ADMIN_EMAIL || "admin@mentoriamath.local" }, select: { id: true } }))?.id;
  await json(admin, `/api/estudiante/procedimientos/${proc.id}`);
  check("…pero no la de un superadmin que la prueba", !(await prisma.actividadContenido.findFirst({ where: { contenidoId: proc.id, estudianteId: adminId } })));
  x = await json(docente, `/api/docente/procedimientos/${proc.id}`, "DELETE");
  check("con actividad, ELIMINAR se niega (409) y propone archivar", x.status === 409 && /arch[ií]valo/i.test(x.cuerpo.error ?? ""), `HTTP ${x.status} ${x.cuerpo.error}`);
  p = await pagina(docente, "/docente/procedimientos");
  check("la pantalla muestra «Con historial» en vez de «Eliminar»", p.status === 200 && p.texto.includes("Con historial"));
  x = await json(docente, "/api/docente/archivo", "POST", { tipo: "procedimiento", id: proc.id, accion: "archivar" });
  check("archivar: 200, ARCHIVADO", x.status === 200 && x.cuerpo.estado === "ARCHIVADO", `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
  check("…la alumna ya no lo ve (404)", (await json(alumna, `/api/estudiante/procedimientos/${proc.id}`)).status === 404);
  check("…y su historial sigue ahí", Boolean(await prisma.actividadContenido.findFirst({ where: { contenidoId: proc.id } })));
  x = await json(docente, "/api/docente/archivo", "POST", { tipo: "procedimiento", id: proc.id, accion: "restaurar" });
  check("restaurar: vuelve a PUBLICADO, como estaba", x.status === 200 && x.cuerpo.estado === "PUBLICADO", `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
  check("…y la alumna lo vuelve a ver", (await json(alumna, `/api/estudiante/procedimientos/${proc.id}`)).status === 200);
  check("el gestor no archiva contenidos (403)", (await json(gestor, "/api/docente/archivo", "POST", { tipo: "procedimiento", id: proc.id, accion: "archivar" })).status === 403);

  console.log("\n · Tema: archivar arrastra subtemas y procedimientos");
  x = await json(docente, "/api/docente/temas", "POST", { titulo: `QA Subtema ${sufijo}`, padreId: tema.id, estado: "PUBLICADO" });
  const subtema = x.cuerpo.tema;
  if (subtema?.id) creados.temas.unshift(subtema.id);
  x = await json(docente, "/api/docente/temas/" + tema.id, "DELETE");
  check("un tema con subtemas no se elimina (409)", x.status === 409);
  x = await json(docente, "/api/docente/archivo", "POST", { tipo: "tema", id: tema.id, accion: "archivar" });
  const [tA, sA, pA] = await Promise.all([
    prisma.nodoConocimiento.findUnique({ where: { id: tema.id }, select: { estado: true, archivadoEn: true } }),
    prisma.nodoConocimiento.findUnique({ where: { id: subtema.id }, select: { estado: true, archivadoEn: true } }),
    prisma.procedimiento.findUnique({ where: { id: proc.id }, select: { estado: true, archivadoEn: true } }),
  ]);
  check("archivar el tema: él, su subtema y su procedimiento quedan ARCHIVADOS a la vez", x.status === 200 && tA.estado === "ARCHIVADO" && sA.estado === "ARCHIVADO" && pA.estado === "ARCHIVADO" && tA.archivadoEn?.getTime() === pA.archivadoEn?.getTime(), JSON.stringify({ x: x.cuerpo, tA, sA, pA }));
  check("…la alumna deja de ver la clase", (await json(alumna, `/api/estudiante/procedimientos/${proc.id}`)).status === 404);
  p = await pagina(docente, "/docente/curriculo");
  check("el currículo no mezcla lo archivado con lo activo (sale filtrando «Archivado»)", p.status === 200 && p.texto.includes(">Activos</option>"));
  x = await json(docente, "/api/docente/archivo", "POST", { tipo: "tema", id: tema.id, accion: "restaurar" });
  const [tR, sR, pR] = await Promise.all([
    prisma.nodoConocimiento.findUnique({ where: { id: tema.id }, select: { estado: true } }),
    prisma.nodoConocimiento.findUnique({ where: { id: subtema.id }, select: { estado: true } }),
    prisma.procedimiento.findUnique({ where: { id: proc.id }, select: { estado: true } }),
  ]);
  check("restaurar el tema devuelve los tres a PUBLICADO", x.status === 200 && tR.estado === "PUBLICADO" && sR.estado === "PUBLICADO" && pR.estado === "PUBLICADO", JSON.stringify({ tR, sR, pR }));

  console.log("\n · Ejercicio con imagen, congelado en la tarea; tema con tarea");
  x = await json(docente, "/api/docente/ejercicios", "POST", { nodoId: subtema.id, nivel: "BASICO", enunciado: "Observa el gráfico: ¿cuánto vale x?", respuestaCorrecta: "2", imagenUrl: url1 });
  const ej = x.cuerpo.ejercicio;
  if (ej?.id) creados.ejercicios.push(ej.id);
  check("ejercicio con imagen en el enunciado: 201", x.status === 201 && ej?.imagenUrl === url1, `HTTP ${x.status} ${JSON.stringify(x.cuerpo).slice(0, 300)}`);
  check("una imagen externa en el enunciado: 400", (await json(docente, "/api/docente/ejercicios", "POST", { nodoId: subtema.id, nivel: "BASICO", enunciado: "Otro", respuestaCorrecta: "1", imagenUrl: "https://example.com/a.png" })).status === 400);
  await prisma.ejercicio.update({ where: { id: ej.id }, data: { estado: "PUBLICADO", validado: true } });
  const hoy = new Date().toISOString().slice(0, 10);
  x = await json(docente, "/api/docente/tareas", "POST", { aulaId: aula.id, titulo: `QA Tarea con gráfico ${sufijo}`, fechaInicio: hoy, fechaVencimiento: hoy, origenEjercicios: "banco", nodoId: subtema.id, ejercicioIds: [ej.id] });
  const tareaId = x.cuerpo.tarea?.id;
  if (tareaId) creados.tareas.push(tareaId);
  const congelado = tareaId ? await prisma.tareaEjercicio.findFirst({ where: { tareaId } }) : null;
  check("la tarea congela la imagen del enunciado", x.status === 201 && congelado?.imagenUrl === url1, `HTTP ${x.status} ${JSON.stringify(x.cuerpo).slice(0, 200)}`);
  // Un alumno nuevo hace antes el diagnóstico; aquí se le da por hecho.
  await prisma.perfilEstudiante.update({ where: { usuarioId: alumnaId }, data: { nivelActual: "BASICO" } });
  p = await pagina(await iniciarSesion(BASE, emailAlu, "Alumna-QA-1"), `/estudiante/leccion?tareaId=${tareaId}`);
  check("la alumna ve el gráfico dentro del enunciado de la tarea", p.status === 200 && p.texto.includes(url1), `HTTP ${p.status}`);
  x = await json(docente, `/api/docente/ejercicios/${ej.id}`, "PATCH", { imagenUrl: url3 });
  const ver = await prisma.ejercicioVersion.findFirst({ where: { ejercicioId: ej.id }, orderBy: { version: "desc" } });
  check("cambiar la imagen del ejercicio sube la versión y guarda la anterior en el historial", x.status === 200 && x.cuerpo.ejercicio?.imagenUrl === url3 && ver?.imagenUrl === url1, `HTTP ${x.status} ${JSON.stringify(x.cuerpo).slice(0, 200)}`);
  check("…la imagen anterior NO se borra: la tarea asignada la sigue usando", (await fetch(`${BASE}${url1}`)).status === 200);
  x = await json(docente, `/api/docente/temas/${subtema.id}`, "DELETE");
  check("un tema con tareas vinculadas no se elimina (409, «archívalo»)", x.status === 409 && /tarea/i.test(x.cuerpo.error ?? ""), `HTTP ${x.status} ${x.cuerpo.error}`);

  console.log("\n · Eliminar de verdad lo que no tiene actividad");
  x = await json(docente, "/api/docente/temas", "POST", { titulo: `QA Tema sin uso ${sufijo}` });
  const libre = x.cuerpo.tema;
  x = await json(docente, `/api/docente/temas/${libre?.id}`, "DELETE");
  check("un tema sin actividad se elimina por completo", x.status === 200 && !(await prisma.nodoConocimiento.findUnique({ where: { id: libre.id } })), `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
  const urlLibre = (await subirImagen(docente, PNG)).cuerpo.url;
  x = await json(docente, "/api/docente/procedimientos", "POST", { ...procBase, nodoId: tema.id, titulo: `QA Proc sin uso ${sufijo}`, imagenes: [urlLibre] });
  const procLibre = x.cuerpo.procedimiento;
  x = await json(docente, `/api/docente/procedimientos/${procLibre?.id}`, "DELETE");
  check("un procedimiento sin actividad se elimina", x.status === 200 && !(await prisma.procedimiento.findUnique({ where: { id: procLibre.id } })), `HTTP ${x.status} ${JSON.stringify(x.cuerpo)}`);
  check("…y su imagen sale del almacén", (await fetch(`${BASE}${urlLibre}`)).status === 404);
} finally {
  // ── Limpieza ───────────────────────────────────────────────────────────────
  const ids = creados;
  await prisma.tarea.deleteMany({ where: { id: { in: ids.tareas } } });
  await prisma.actividadContenido.deleteMany({ where: { contenidoId: { in: ids.procedimientos } } });
  await prisma.procedimiento.deleteMany({ where: { id: { in: ids.procedimientos } } });
  await prisma.ejercicioVersion.deleteMany({ where: { ejercicioId: { in: ids.ejercicios } } });
  await prisma.ejercicio.deleteMany({ where: { id: { in: ids.ejercicios } } });
  for (const id of ids.temas) await prisma.nodoConocimiento.deleteMany({ where: { id } });
  await prisma.aula.deleteMany({ where: { id: { in: ids.aulas } } });
  await prisma.usuario.deleteMany({ where: { id: { in: ids.usuarios } } });
  await prisma.institucion.deleteMany({ where: { id: { in: ids.instituciones } } });
  await prisma.imagenContenido.deleteMany({ where: { id: { in: imagenesSubidas } } });
  await prisma.$disconnect();
}

console.log(`\n${ok} comprobaciones correctas, ${fallos.length} fallos.`);
if (fallos.length) {
  for (const f of fallos) console.log(`  ✗ ${f}`);
  process.exit(1);
}
