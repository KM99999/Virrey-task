// REVISIÓN CURRICULAR (`/admin/revision`) — pruebas sin servidor.
//
//   INGESTA_PGLITE_DIR=<carpeta FUERA del proyecto con @electric-sql/{pglite,pglite-socket}> \
//   node --experimental-transform-types --no-warnings qa/revision-curricular.mjs
//
// Qué se prueba:
//   M · modelo de vista (puro): metadatos con «falta» explícito, pistas ≠ 3,
//       estados «sin validar» sin validación, rutas de hallazgos.
//   V · manejador de POST /api/admin/revision/validar con dependencias
//       inyectadas: 401/403 sin llamar al validador, 415/413/400, sólo
//       capítulos de demostración, la petición no elige catálogo ni opciones,
//       un fallo del validador se devuelve tal cual (nunca como «validado»).
//   P · validador REAL (Python T1–T3) sobre los capítulos de demostración,
//       si hay intérprete: el correcto pasa; el de errores da los errores
//       esperados. Sin intérprete, se OMITE y lo dice.
//   U · paquete SUBIDO (vista previa, sin importar): comprobación del archivo
//       en el navegador, manejador de POST /api/admin/revision/validar-paquete
//       (roles, 415/413/400, la petición no elige nada), identidad T6.1, y el
//       validador REAL con un catálogo sintético temporal: paquete correcto,
//       respuesta incorrecta, LaTeX, narración con LaTeX, combinaciones,
//       versión no admitida, «verificado_sympy» ignorado, catálogo ausente o
//       inválido, Python ausente, y nada del paquete en los registros.
//   E · pizarra y voz por ejercicio: el aviso agregado `voz_ejercicio_ausente`
//       ($.ejercicios) se desglosa en cada ejercicio afectado con el mismo
//       criterio que el validador; «falta» ≠ «inválido»; el aviso del
//       capítulo y los recuentos no cambian (modelo puro y validador real).
//   C · lista de correcciones: detalle del validador conservado (esperado,
//       encontrado, decisión), ubicaciones legibles, grupos, estado del ciclo
//       (validado ≠ importable ≠ importado ≠ publicado), informe Markdown,
//       `?modo=estricta` (sólo los dos modos del puente) y reproducibilidad.
//   B · capítulos de la base de datos (PGlite, si hay INGESTA_PGLITE_DIR):
//       sólo catálogo base importado; nunca el banco privado ni el catálogo
//       de un colegio que cuelguen del mismo tema; sólo lectura.

import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire, register } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
register("./s1-cargador.mjs", import.meta.url);
const imp = (f) => import(pathToFileURL(path.join(RAIZ, f)).href);

let ok = 0;
const fallos = [];
const omitidas = [];
function check(nombre, condicion, detalle = "") {
  if (condicion) {
    ok++;
    console.log(`  ✓ ${nombre}`);
  } else {
    fallos.push(nombre);
    console.log(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ""}`);
  }
}

// La base (si la hay) se prepara ANTES de importar `fuentes.ts`: `lib/prisma.ts`
// reutiliza `globalThis.prisma`, y así las consultas van SÓLO a esta base local.
async function prepararBase() {
  const DIR = process.env.INGESTA_PGLITE_DIR;
  if (!DIR) return null;
  const reqPg = createRequire(path.join(path.resolve(DIR), "package.json"));
  const { PGlite } = reqPg("@electric-sql/pglite");
  const { PGLiteSocketServer } = reqPg("@electric-sql/pglite-socket");
  const db = new PGlite();
  const dirMig = path.join(RAIZ, "prisma", "migrations");
  for (const m of readdirSync(dirMig).filter((d) => /^\d/.test(d)).sort()) await db.exec(readFileSync(path.join(dirMig, m, "migration.sql"), "utf8"));
  const servidor = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1" });
  await servidor.start();
  const URL_LOCAL = `postgresql://postgres:local@127.0.0.1:${servidor.server.address().port}/postgres?sslmode=disable&connection_limit=1`;
  const { PrismaClient } = createRequire(path.join(RAIZ, "package.json"))("@prisma/client");
  const prisma = new PrismaClient({ datasources: { db: { url: URL_LOCAL } } });
  globalThis.prisma = prisma;
  return { prisma, servidor, db };
}
const base = await prepararBase();

const modelo = await imp("lib/revision/modelo.ts");
const correccionesMod = await imp("lib/revision/correcciones.ts");
const { PAQUETES_DEMOSTRACION } = await imp("lib/revision/demostracion.ts");
const { manejarValidacionRevision, manejarValidacionPaquete } = await imp("lib/revision/validar.ts");
const fuentes = await imp("lib/revision/fuentes.ts");
const correcto = PAQUETES_DEMOSTRACION.find((p) => p.id === "demo-ecuaciones").paquete;
const conErrores = PAQUETES_DEMOSTRACION.find((p) => p.id === "demo-con-errores").paquete;

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · M. Modelo de vista");
{
  const m = modelo.metadatosCneb(correcto, null);
  const v = (e) => m.find((x) => x.etiqueta === e);
  check("metadatos: competencia, grado y etapa salen del paquete", v("Competencia").valor === correcto.unidad.competencia_minedu && v("Grado").valor === "1.º Grado" && v("Etapa").valor === "Secundaria");
  check("metadatos: sin validar, el CICLO no se inventa (null, con nota)", v("Ciclo CNEB").valor === null && /Validar/.test(v("Ciclo CNEB").nota));
  check("metadatos: con la identificación del validador, el ciclo es el suyo", modelo.metadatosCneb(correcto, { ciclo: "Ciclo VI", capitulo: 90 }).find((x) => x.etiqueta === "Ciclo CNEB").valor === "Ciclo VI");
  check("metadatos: lo que falta queda como null (identificador de capítulo)", v("Identificador de capítulo").valor === null);
  const vacio = modelo.metadatosCneb({}, null);
  check("metadatos de un paquete vacío: todo null, sin excepciones", vacio.every((x) => x.valor === null));

  const r = modelo.recuentos(conErrores);
  check("recuentos: 5 ejercicios, 1 plantilla, 2 sin exactamente 3 pistas", r.ejercicios === 5 && r.plantillas === 1 && r.pistasDistintasDeTres === 2, JSON.stringify(r));
  check("recuentos del capítulo correcto: todos con 3 pistas", modelo.recuentos(correcto).pistasDistintasDeTres === 0);

  const sinValidar = modelo.comprobacionesEjercicio(correcto.ejercicios[0], "$.ejercicios[0]", false, []);
  check("sin validación: LaTeX, respuesta y contrato «sin_validar» (nunca «ok»)", sinValidar.latex === "sin_validar" && sinValidar.respuesta === "sin_validar" && sinValidar.contrato === "sin_validar");
  check("…y en un ejercicio normal las combinaciones «no_aplica»", sinValidar.combinaciones === "no_aplica");
  const plantilla = modelo.comprobacionesEjercicio(correcto.ejercicios[3], "$.ejercicios[3]", true, []);
  check("plantilla validada sin hallazgos: combinaciones ok, respuesta no aplica", plantilla.combinaciones === "ok" && plantilla.respuesta === "no_aplica");
  const hs = [
    { severidad: "error", componente: "T1", codigo: "respuesta_incorrecta", ruta: "$.ejercicios[1].respuesta_correcta", mensaje: "x" },
    { severidad: "advertencia", componente: "T3", codigo: "conteo_insuficiente", ruta: "$.ejercicios[10].pistas", mensaje: "y" },
  ];
  const c1 = modelo.comprobacionesEjercicio(correcto.ejercicios[1], "$.ejercicios[1]", true, hs);
  check("un error T1 del ejercicio 2 marca su respuesta como error", c1.respuesta === "error" && c1.latex === "ok");
  check("…y el hallazgo de $.ejercicios[10] NO se atribuye a $.ejercicios[1]", c1.contrato === "ok" && !modelo.dentroDe("$.ejercicios[10].pistas", "$.ejercicios[1]"));
  check("hallazgos generales del capítulo (no de un elemento)", modelo.delCapitulo([{ ruta: "$.ejercicios" }, { ruta: "$.unidad.tema" }, { ruta: "$.metodos[0].x" }]).length === 2);
  check("huella: el orden de las claves no importa; el contenido sí", modelo.huellaContenido({ a: 1, b: 2 }) === modelo.huellaContenido({ b: 2, a: 1 }) && modelo.huellaContenido({ a: 1 }) !== modelo.huellaContenido({ a: 2 }));
  check("un resultado de fallo de ejecución no produce hallazgos (ni «ok»)", modelo.hallazgos({ estado: "fallo_ejecucion", ok: false, fallo: {}, ejecucion: {} }).length === 0);
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · V. POST /api/admin/revision/validar (manejador)");
{
  const llamadas = [];
  const validarFalso = async (s) => {
    llamadas.push(s);
    return { estado: "validado", ok: true, errores: [], advertencias: [], resumen: {}, identificacion: {} };
  };
  const deps = (sobre = {}) => ({
    usuario: { usuarioId: "sa", rol: "SUPERADMIN" },
    demostracionActiva: true,
    esIdDemostracion: fuentes.esIdDemostracion,
    validar: validarFalso,
    ...sobre,
  });
  const peticion = (cuerpo, cabeceras = {}) =>
    new Request("http://local.invalid/api/admin/revision/validar", {
      method: "POST",
      headers: { "content-type": "application/json", ...cabeceras },
      body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
    });
  const valido = { capituloId: "demo:demo-ecuaciones", paquete: correcto };
  const r = async (cuerpo, d = deps(), cab) => {
    const res = await manejarValidacionRevision(peticion(cuerpo, cab), d);
    return { status: res.status, json: await res.json().catch(() => null) };
  };

  check("sin sesión → 401", (await r(valido, deps({ usuario: null }))).status === 401);
  check("DOCENTE → 403", (await r(valido, deps({ usuario: { usuarioId: "d", rol: "DOCENTE" } }))).status === 403);
  check("DIRECTOR → 403", (await r(valido, deps({ usuario: { usuarioId: "x", rol: "DIRECTOR" } }))).status === 403);
  check("…y en ninguno de los tres se llegó a ejecutar el validador", llamadas.length === 0);
  check("tipo distinto de JSON → 415", (await r(valido, deps(), { "content-type": "text/plain" })).status === 415);
  check("Content-Length por encima del máximo → 413", (await r(valido, deps(), { "content-length": String(10 * 1024 * 1024) })).status === 413);
  check("cuerpo real por encima del máximo (sin fiarse de Content-Length) → 413", (await r({ capituloId: "demo:demo-ecuaciones", paquete: { x: "a".repeat(3 * 1024 * 1024) } })).status === 413);
  check("JSON roto → 400", (await r("{no es json")).status === 400);
  check("sin paquete → 400", (await r({ capituloId: "demo:demo-ecuaciones" })).status === 400);
  check("un id que no es de demostración (p. ej. un tema real) → 404", (await r({ capituloId: "ckxyz-tema-real", paquete: correcto })).status === 404);
  check("un id «demo:» inventado → 404", (await r({ capituloId: "demo:../../etc", paquete: correcto })).status === 404);
  check("con la demostración desactivada → 404", (await r(valido, deps({ demostracionActiva: false }))).status === 404);
  check("…ninguno de esos rechazos ejecutó el validador", llamadas.length === 0);

  const ok1 = await r({ ...valido, catalogo: "/etc/passwd", modo: "estricta", ajustes: { conteosEstrictos: true }, lanzador: "x.py" });
  check("SUPERADMIN + demostración → 200 con el resultado del validador", ok1.status === 200 && ok1.json?.estado === "validado");
  const s = llamadas.at(-1);
  check("la petición NO elige catálogo, modo, ajustes ni lanzador (sólo viaja el paquete)", s && Object.keys(s).sort().join() === "modo,paquete" && s.modo === "predeterminada");
  check("…y el paquete viaja tal cual (texto JSON)", s && JSON.parse(s.paquete).unidad.tema === correcto.unidad.tema);

  const fallo = { estado: "fallo_ejecucion", ok: false, fallo: { tipo: "interprete_no_encontrado", mensaje: "El validador no está disponible.", reintentable: false }, ejecucion: {} };
  const f = await r(valido, deps({ validar: async () => fallo }));
  check("validador no disponible → se devuelve como fallo_ejecucion (no como validado)", f.status === 200 && f.json?.estado === "fallo_ejecucion" && f.json?.ok === false);
  const largo = { estado: "validado", ok: false, errores: Array.from({ length: 500 }, (_, i) => ({ severidad: "error", componente: "T1", codigo: "c", ruta: `$.ejercicios[${i}]`, mensaje: "m".repeat(1000) })), advertencias: [], resumen: {}, identificacion: {} };
  const l = await r(valido, deps({ validar: async () => largo }));
  check("respuesta acotada: ≤ 200 hallazgos y mensajes ≤ 300 caracteres", l.json.errores.length === 200 && l.json.errores.every((h) => h.mensaje.length <= 300));

  check("demostración: activa fuera de producción", fuentes.demostracionActiva({ NODE_ENV: "development" }) === true);
  check("demostración: DESACTIVADA en producción por defecto", fuentes.demostracionActiva({ NODE_ENV: "production" }) === false);
  check("demostración: en producción sólo con REVISION_CURRICULAR_DEMO=1 puesto a mano", fuentes.demostracionActiva({ NODE_ENV: "production", REVISION_CURRICULAR_DEMO: "1" }) === true);
  check("los paquetes de demostración se entregan como copia (editarlos no altera el original)", (() => {
    const p = fuentes.paqueteDemostracion("demo:demo-ecuaciones");
    p.unidad.tema = "cambiado";
    return fuentes.paqueteDemostracion("demo:demo-ecuaciones").unidad.tema !== "cambiado";
  })());
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · P. Validador REAL (Python T1–T3) sobre la demostración");
{
  const { leerConfiguracion } = await imp("lib/ingesta/configuracion.ts");
  const { crearValidadorCurricular } = await imp("lib/ingesta/puente.ts");
  const conf = leerConfiguracion({ INGESTA_CATALOGO_CNEB: "ingesta/demo-catalogo-sintetico.json" }, RAIZ);
  if (!conf.ok || !existsSync(conf.configuracion.python)) {
    omitidas.push("P (no hay intérprete de Python en este equipo)");
    console.log("  · OMITIDA: no hay intérprete de Python (.venv) en este equipo.");
  } else {
    const validar = crearValidadorCurricular(conf);
    const a = await validar({ paquete: JSON.stringify(correcto) });
    check("capítulo correcto: validado, sin errores", a.estado === "validado" && a.ok && a.resumen.errores === 0, JSON.stringify(a.resumen ?? a.fallo));
    check("…con verificaciones SymPy y combinaciones de plantilla reales", a.resumen?.verificacionesMatematicas > 0 && a.resumen?.combinacionesVerificadas > 0);
    check("…y el ciclo lo deduce el catálogo (Ciclo VI)", a.identificacion?.ciclo === "Ciclo VI");
    const b = await validar({ paquete: JSON.stringify(conErrores) });
    const hay = (codigo, ruta) => b.errores?.some((h) => h.codigo === codigo && h.ruta === ruta);
    check("capítulo con errores: no superado", b.estado === "validado" && !b.ok);
    check("…respuesta incorrecta en el ejercicio 1 (T1)", hay("respuesta_incorrecta", "$.ejercicios[0].respuesta_correcta"));
    check("…LaTeX mal formado en el ejercicio 2 (T2)", hay("latex_mal_formado", "$.ejercicios[1].enunciado_katex"));
    check("…combinaciones de plantilla fallidas en el ejercicio 5 (T1)", hay("combinaciones_fallidas", "$.ejercicios[4].formula_respuesta"));
    check("…implicación inválida en el ejemplo del método (T2)", hay("implicacion_invalida", "$.metodos[0].ejemplo_katex"));
    check("…y las pistas ≠ 3 aparecen en sus ejercicios (2 y 4 pistas)", ["$.ejercicios[2].pistas", "$.ejercicios[3].pistas"].every((ruta) => b.advertencias?.some((h) => h.ruta === ruta)));
    const texto = JSON.stringify([a, b]);
    check("los informes no contienen rutas del sistema ni del intérprete", !/[A-Za-z]:\\|\/Users\/|\.venv|validar_paquete|catalogo-sintetico/.test(texto));
  }
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · U1. Archivo del paquete (comprobación en el navegador)");
{
  const c = (nombre, texto, bytes = Buffer.byteLength(texto)) => modelo.comprobarArchivoPaquete(nombre, bytes, texto);
  const bien = JSON.stringify(correcto);
  check("un paquete válido se acepta", c("paquete.json", bien).ok === true);
  check("extensión distinta de .json → rechazado", /\.json/.test(c("paquete.txt", bien).mensaje ?? ""));
  check("archivo vacío → «vacío»", /vacío/.test(c("p.json", "").mensaje ?? "") && /vacío/.test(c("p.json", "   \n").mensaje ?? ""));
  check("más de 2 MiB → «tamaño máximo»", /tamaño máximo/.test(c("p.json", bien, 2 * 1024 * 1024 + 1).mensaje ?? ""));
  check("JSON mal formado → «no es un JSON válido»", /JSON válido/.test(c("p.json", "{no es json").mensaje ?? ""));
  check("raíz que no es objeto (lista, número) → rechazado", /raíz/.test(c("p.json", "[1,2]").mensaje ?? "") && /raíz/.test(c("p.json", "42").mensaje ?? ""));
  check("objeto sin ninguna sección de paquete → rechazado", /paquete curricular/.test(c("p.json", '{"hola":1}').mensaje ?? ""));
  const cap = modelo.capituloDePaqueteSubido("mi-paquete.json", JSON.parse(bien));
  check("capítulo subido: fuente propia, sin edición, validación con el servidor", cap.fuente === "paquete_subido" && cap.edicion.disponible === false && cap.validacion.disponible === true);
  check("…título del tema y versión del paquete, sin inventar", cap.titulo === correcto.unidad.tema && cap.publicacion.version === "2.2");
  check("…sin evidencia de importación (no está en la base)", Object.keys(cap.evidencia).length === 0 && /No está en la base/.test(cap.publicacion.nota));
}

console.log("\n · U2. POST /api/admin/revision/validar-paquete (manejador)");
const peticionPaquete = (cuerpo, cabeceras = {}) =>
  new Request("http://local.invalid/api/admin/revision/validar-paquete", {
    method: "POST",
    headers: { "content-type": "application/json", ...cabeceras },
    body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
  });
const SA = { usuarioId: "sa", rol: "SUPERADMIN" };
const rp = async (cuerpo, deps, cab) => {
  const res = await manejarValidacionPaquete(peticionPaquete(cuerpo, cab), deps);
  return { status: res.status, json: await res.json().catch(() => null) };
};
{
  const llamadas = [];
  const informe = (extra = {}) => ({
    estado: "validado", ok: true, errores: [], advertencias: [], resumen: {},
    identificacion: { ciclo: "Ciclo VI", competenciaId: "C-SINT", capituloId: null, capituloVerificado: false, ...extra.identificacion },
    catalogoConCapitulos: false, ...extra.raiz,
  });
  const deps = (sobre = {}) => ({ usuario: SA, validar: async (s) => (llamadas.push(s), informe()), ...sobre });
  const texto = JSON.stringify(correcto, null, 2);

  check("sin sesión → 401", (await rp(texto, deps({ usuario: null }))).status === 401);
  check("DOCENTE → 403", (await rp(texto, deps({ usuario: { usuarioId: "d", rol: "DOCENTE" } }))).status === 403);
  check("DIRECTOR → 403", (await rp(texto, deps({ usuario: { usuarioId: "x", rol: "DIRECTOR" } }))).status === 403);
  check("tipo distinto de JSON → 415", (await rp(texto, deps(), { "content-type": "text/plain" })).status === 415);
  check("Content-Length por encima de 2 MiB → 413", (await rp(texto, deps(), { "content-length": String(3 * 1024 * 1024) })).status === 413);
  const enorme = await rp(JSON.stringify({ unidad: { tema: "a".repeat(2 * 1024 * 1024 + 10) } }), deps());
  check("cuerpo real por encima de 2 MiB → 413 «entrada_demasiado_grande»", enorme.status === 413 && enorme.json?.codigo === "entrada_demasiado_grande", JSON.stringify(enorme.json));
  const vacio = await rp("", deps());
  check("cuerpo vacío → 400 «cuerpo_vacio»", vacio.status === 400 && vacio.json?.codigo === "cuerpo_vacio", JSON.stringify(vacio.json));
  const roto = await rp("{no es json", deps());
  check("JSON roto → 400 «json_invalido»", roto.status === 400 && roto.json?.codigo === "json_invalido");
  const lista = await rp("[1,2,3]", deps());
  check("raíz que no es objeto → 400 «estructura_no_admitida»", lista.status === 400 && lista.json?.codigo === "estructura_no_admitida");
  check("…ninguno de esos rechazos (ni los de rol) ejecutó el validador", llamadas.length === 0);

  const okr = await rp(texto, deps(), { "x-catalogo": "/etc/passwd" });
  const s = llamadas.at(-1);
  check("SUPERADMIN + paquete → 200 con {resultado, identidad}", okr.status === 200 && okr.json?.resultado?.estado === "validado" && okr.json?.identidad);
  check("se valida el archivo EXACTO (mismos bytes) y sólo eso: ni catálogo ni opciones", s && s.paquete === texto && Object.keys(s).sort().join() === "modo,paquete" && s.modo === "predeterminada");
  const cuerpoConOpciones = await rp({ ...correcto, catalogo: "/etc/passwd", ajustes: { conteosEstrictos: true } }, deps());
  check("…campos extra en el JSON no cambian el catálogo ni el modo", cuerpoConOpciones.status === 200 && llamadas.at(-1).modo === "predeterminada" && Object.keys(llamadas.at(-1)).length === 2);

  // Identidad T6.1 ────────────────────────────────────────────────────────
  const id = okr.json.identidad;
  check("catálogo SIN capítulos → identidad DERIVADA «der.…» (no oficial)", id.ok === true && id.origen === "DERIVADA" && id.capituloId.startsWith("der.") && id.clave === `cneb:${id.capituloId}:C-SINT`, JSON.stringify(id));
  const paqCat = { ...correcto, metadata_catalogo: { ...correcto.metadata_catalogo, capitulo_id: "CAP-SINT-07" } };
  const conCat = await rp(paqCat, deps({ validar: async () => informe({ identificacion: { capituloId: "CAP-SINT-07", capituloVerificado: true }, raiz: { catalogoConCapitulos: true } }) }));
  check("catálogo CON capítulos y capítulo verificado → identidad del CATÁLOGO", conCat.json?.identidad?.origen === "CATALOGO" && conCat.json.identidad.capituloId === "CAP-SINT-07");
  const noVer = await rp(paqCat, deps({ validar: async () => informe({ identificacion: { capituloId: "CAP-SINT-07", capituloVerificado: false }, raiz: { catalogoConCapitulos: true } }) }));
  check("…capítulo no verificado contra el catálogo → sin identidad (no se inventa)", noVer.json?.identidad?.ok === false && noVer.json.identidad.codigo === "capitulo_no_verificado");
  const sinCap = await rp(correcto, deps({ validar: async () => informe({ raiz: { catalogoConCapitulos: true } }) }));
  check("…catálogo con capítulos y paquete sin capitulo_id → «capitulo_id_ausente»", sinCap.json?.identidad?.ok === false && sinCap.json.identidad.codigo === "capitulo_id_ausente");
  const falloEj = await rp(texto, deps({ validar: async () => ({ estado: "fallo_ejecucion", ok: false, fallo: { tipo: "catalogo_no_configurado", mensaje: "m", reintentable: false }, ejecucion: {} }) }));
  check("un fallo del validador se devuelve tal cual y SIN identidad", falloEj.status === 200 && falloEj.json?.resultado?.estado === "fallo_ejecucion" && falloEj.json.identidad === null);
  const entInv = await rp(texto, deps({ validar: async () => ({ estado: "entrada_invalida", ok: false, errores: [{ severidad: "error", componente: "T3", codigo: "x", ruta: "$", mensaje: "m" }], ejecucion: {} }) }));
  check("entrada inválida → sin identidad", entInv.json?.resultado?.estado === "entrada_invalida" && entInv.json.identidad === null);
}

console.log("\n · U3. Validador REAL (Python T1–T3) con el paquete subido");
{
  const { leerConfiguracion } = await imp("lib/ingesta/configuracion.ts");
  const { crearValidadorCurricular } = await imp("lib/ingesta/puente.ts");
  const tmp = mkdtempSync(path.join(tmpdir(), "revision-subido-"));
  const catalogo = path.join(tmp, "catalogo.json");
  const roto = path.join(tmp, "catalogo-roto.json");
  writeFileSync(catalogo, readFileSync(path.join(RAIZ, "ingesta", "demo-catalogo-sintetico.json")));
  writeFileSync(roto, '{"esto": "no es un catálogo"');
  const conf = (env) => leerConfiguracion(env, RAIZ);
  const python = conf({}).ok ? conf({}).configuracion.python : "";
  const validadorCon = (env) => crearValidadorCurricular(conf(env));
  const subir = async (paquete, env = { INGESTA_CATALOGO_CNEB: catalogo }) => (await rp(JSON.stringify(paquete), { usuario: SA, validar: validadorCon(env) })).json;

  // Registro de todo lo que se escribe en consola mientras se valida.
  const registro = [];
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info, write: process.stderr.write.bind(process.stderr) };
  const capturar = () => {
    for (const k of ["error", "warn", "info"]) console[k] = (...a) => registro.push(a.map(String).join(" "));
    process.stderr.write = (c, ...r) => (registro.push(String(c)), true);
  };
  const soltar = () => {
    Object.assign(console, { error: orig.error, warn: orig.warn, info: orig.info });
    process.stderr.write = orig.write;
  };
  const MARCA = "MARCA-PRIVADA-5c1e9a";

  try {
    if (!existsSync(python)) {
      omitidas.push("U3 (no hay intérprete de Python en este equipo)");
      console.log("  · OMITIDA: no hay intérprete de Python (.venv) en este equipo.");
    } else {
      const copia = () => structuredClone(correcto);
      capturar();
      const a = await subir(copia());
      const malResp = copia(); malResp.ejercicios[0].respuesta_correcta = "8"; malResp.ejercicios[0].verificado_sympy = true;
      const b = await subir(malResp);
      const malLatex = copia(); malLatex.ejercicios[1].enunciado_katex = "\\frac{x}{2 = 4";
      const c = await subir(malLatex);
      const malVoz = copia(); malVoz.ejercicios[0].locucion_avatar = `Resuelve $x^2 = 4$ ${MARCA}`;
      const d = await subir(malVoz);
      const malPlantilla = structuredClone(PAQUETES_DEMOSTRACION.find((p) => p.id === "demo-con-errores").paquete);
      const e = await subir(malPlantilla);
      const version = copia(); version.metadata_catalogo.version = "2.1";
      const v = await subir(version);
      const sinCatalogo = await subir(copia(), {});
      const catalogoRoto = await subir(copia(), { INGESTA_CATALOGO_CNEB: roto });
      const catalogoInexistente = await subir(copia(), { INGESTA_CATALOGO_CNEB: path.join(tmp, "no-existe.json") });
      const sinPython = await subir(copia(), { INGESTA_CATALOGO_CNEB: catalogo, INGESTA_PYTHON: path.join(tmp, "no-hay-python.exe") });
      soltar();

      const err = (r, codigo, ruta) => r?.resultado?.errores?.some((h) => h.codigo === codigo && (!ruta || h.ruta === ruta));
      check("paquete correcto: validado, sin errores, con SymPy y combinaciones reales", a?.resultado?.estado === "validado" && a.resultado.ok && a.resultado.resumen.verificacionesMatematicas > 0 && a.resultado.resumen.combinacionesVerificadas > 0, JSON.stringify(a?.resultado?.resumen ?? a?.resultado?.fallo));
      check("…identidad DERIVADA (el catálogo sintético no trae capítulos)", a?.identidad?.ok === true && a.identidad.origen === "DERIVADA" && a.identidad.capituloId.startsWith("der."), JSON.stringify(a?.identidad));
      check("respuesta incorrecta → error T1, aunque el paquete diga «verificado_sympy: true»", b?.resultado?.ok === false && err(b, "respuesta_incorrecta", "$.ejercicios[0].respuesta_correcta"));
      check("LaTeX mal formado → error T2", c?.resultado?.ok === false && err(c, "latex_mal_formado", "$.ejercicios[1].enunciado_katex"));
      check("narración con LaTeX → error T2 «latex_en_locucion»", d?.resultado?.ok === false && err(d, "latex_en_locucion"), JSON.stringify(d?.resultado?.errores?.map((h) => h.codigo)));
      check("combinaciones de plantilla fallidas → error T1", e?.resultado?.ok === false && err(e, "combinaciones_fallidas", "$.ejercicios[4].formula_respuesta"));
      check("versión de contrato no admitida («2.1») → no superado", v?.resultado?.ok === false && (v.resultado.errores ?? []).some((h) => /version/.test(h.ruta)), JSON.stringify(v?.resultado?.errores?.slice(0, 2) ?? v?.resultado?.estado));
      check("sin catálogo configurado → «catalogo_no_configurado», nunca validado", sinCatalogo?.resultado?.estado === "fallo_ejecucion" && sinCatalogo.resultado.fallo.tipo === "catalogo_no_configurado" && sinCatalogo.identidad === null);
      check("catálogo inválido → «catalogo_invalido» (no se sustituye por otro)", catalogoRoto?.resultado?.estado === "fallo_ejecucion" && catalogoRoto.resultado.fallo.tipo === "catalogo_invalido", JSON.stringify(catalogoRoto?.resultado?.fallo));
      check("catálogo inexistente → fallo de catálogo, nunca validado", catalogoInexistente?.resultado?.estado === "fallo_ejecucion" && /catalogo/.test(catalogoInexistente.resultado.fallo.tipo), JSON.stringify(catalogoInexistente?.resultado?.fallo));
      check("Python no disponible → «interprete_no_encontrado», nunca validado", sinPython?.resultado?.estado === "fallo_ejecucion" && sinPython.resultado.fallo.tipo === "interprete_no_encontrado");
      const todo = JSON.stringify([a, b, c, d, e, v, sinCatalogo, catalogoRoto, catalogoInexistente, sinPython]);
      check("las respuestas no traen rutas del sistema, del intérprete ni del catálogo", !/[A-Za-z]:\\|\/Users\/|\.venv|validar_paquete|revision-subido-|catalogo\.json/.test(todo));
      check("las respuestas no copian el contenido del paquete en los mensajes", !todo.includes(MARCA));
      check("nada del paquete aparece en los registros (consola / stderr)", !registro.join("\n").includes(MARCA) && !registro.join("\n").includes(correcto.ejercicios[1].enunciado_katex), `${registro.length} línea(s) registradas`);
    }
  } finally {
    soltar();
    rmSync(tmp, { recursive: true, force: true });
  }
}

console.log("\n · U4. Seguridad de datos (estático)");
{
  const fuente = (f) => readFileSync(path.join(RAIZ, f), "utf8");
  const ruta = fuente("app/api/admin/revision/validar-paquete/route.ts");
  const manejador = fuente("lib/revision/validar.ts");
  const prohibido = /@\/lib\/prisma|lib\/ingesta\/(importador|almacen|publica)|INGESTA_IMPORTACION|writeFile|localStorage|sessionStorage|console\.(log|info|warn|error)/;
  check("la ruta nueva no toca la base, el importador, la publicación ni el disco", !prohibido.test(ruta));
  check("…ni su manejador", !prohibido.test(manejador));
  check("la ruta usa el validador del servidor (catálogo del entorno), no el de demostración", /validarPaqueteCurricular/.test(ruta) && !/validarDemostracion|demo-catalogo/.test(ruta));
  check("la ruta exige SUPERADMIN", /exigirSuperadmin\(\)/.test(ruta));
  const ui = fuente("components/admin/revision/revision-curricular.tsx");
  const cargar = ui.slice(ui.indexOf("function CargarPaquete"), ui.indexOf("const VACIO") > 0 ? ui.indexOf("const VACIO") : ui.indexOf("function Selector"));
  check("la carga del archivo en el navegador no usa localStorage ni sessionStorage", cargar.length > 100 && !/localStorage|sessionStorage|indexedDB/.test(cargar));
  check("los paquetes de demostración siguen intactos", JSON.stringify(PAQUETES_DEMOSTRACION.find((p) => p.id === "demo-ecuaciones").paquete) === JSON.stringify(fuentes.paqueteDemostracion("demo:demo-ecuaciones")) && correcto.ejercicios[0].respuesta_correcta === "7");
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · E. Pizarra y voz por ejercicio (desglose del aviso agregado)");
{
  const AGREGADO = { severidad: "advertencia", componente: "T3", codigo: "voz_ejercicio_ausente", ruta: "$.ejercicios", mensaje: "1 ejercicio(s) sin `formula_katex`/`locucion_avatar`" };
  const sinNada = { enunciado_katex: "x+1=2", respuesta_correcta: "1", pistas: ["a", "b", "c"] };
  const completo = { ...sinNada, formula_katex: "x = 1", locucion_avatar: "Equis vale uno." };
  const r0 = "$.ejercicios[0]";

  const d = modelo.hallazgosEjercicio([AGREGADO], sinNada, r0);
  check("sin pizarra ni locución + aviso agregado → 2 avisos en el ejercicio (uno por campo)", d.length === 2 && d.map((h) => h.ruta).sort().join() === `${r0}.formula_katex,${r0}.locucion_avatar` && d.every((h) => h.severidad === "advertencia" && h.codigo === "voz_ejercicio_ausente"));
  check("…cada desglose dice qué campo falta y que viene del aviso del capítulo", d.some((h) => /formula_katex/.test(h.mensaje)) && d.some((h) => /locucion_avatar/.test(h.mensaje)) && d.every((h) => /Desglose del aviso del capítulo/.test(h.mensaje)));
  const c0 = modelo.comprobacionesEjercicio(sinNada, r0, true, [AGREGADO]);
  check("…insignias «Pizarra: falta» y «Locución: falta» (nunca «correcto»)", c0.pizarra === "falta" && c0.locucion === "falta");
  check("…el contrato (T3) del ejercicio ya no es «correcto»: «con avisos»", c0.contrato === "advertencia");
  check("…y el enunciado/pistas (T2) sigue correcto: lo ausente no se confunde con lo inválido", c0.latex === "ok");

  const c1 = modelo.comprobacionesEjercicio(completo, "$.ejercicios[1]", true, [AGREGADO]);
  check("ejercicio con pizarra y locución válidas → ambas «correcto», sin desglose", c1.pizarra === "ok" && c1.locucion === "ok" && c1.contrato === "ok" && modelo.hallazgosEjercicio([AGREGADO], completo, "$.ejercicios[1]").length === 0);

  const malLatex = { severidad: "error", componente: "T2", codigo: "latex_mal_formado", ruta: `${r0}.formula_katex`, mensaje: "m" };
  const cL = modelo.comprobacionesEjercicio({ ...completo, formula_katex: "\\frac{x}{2" }, r0, true, [malLatex]);
  check("pizarra con LaTeX inválido → «con errores» (distinto de «falta»)", cL.pizarra === "error" && cL.locucion === "ok" && cL.latex === "ok");
  const malVoz = { severidad: "error", componente: "T2", codigo: "latex_en_locucion", ruta: `${r0}.locucion_avatar`, mensaje: "m" };
  const cV = modelo.comprobacionesEjercicio({ ...completo, locucion_avatar: "Resuelve $x$" }, r0, true, [malVoz]);
  check("locución inválida → «con errores» (distinto de «falta»)", cV.locucion === "error" && cV.pizarra === "ok" && cV.latex === "ok");
  check("campo con null → «falta» (mismo criterio que el validador)", modelo.comprobacionesEjercicio({ ...completo, locucion_avatar: null }, r0, true, []).locucion === "falta");

  const soloPizarra = { ...sinNada, locucion_avatar: "Hola." };
  check("sin pizarra pero con locución → «Pizarra: falta», sin desglose (el validador no lo cuenta)", modelo.comprobacionesEjercicio(soloPizarra, r0, true, [AGREGADO]).pizarra === "falta" && modelo.hallazgosEjercicio([AGREGADO], soloPizarra, r0).length === 0);
  check("sin aviso agregado no se inventa ningún hallazgo", modelo.hallazgosEjercicio([], sinNada, r0).length === 0);
  check("sin validar: la ausencia se ve («falta»), el resto sigue «sin validar»", (() => {
    const s = modelo.comprobacionesEjercicio(completo, r0, false, []);
    const f = modelo.comprobacionesEjercicio(sinNada, r0, false, []);
    return s.pizarra === "sin_validar" && s.locucion === "sin_validar" && f.pizarra === "falta" && f.latex === "sin_validar";
  })());
  const estricto = [
    { severidad: "error", componente: "T3", codigo: "campo_requerido_ausente", ruta: `${r0}.formula_katex`, mensaje: "m" },
    { severidad: "error", componente: "T3", codigo: "campo_requerido_ausente", ruta: `${r0}.locucion_avatar`, mensaje: "m" },
  ];
  const e = modelo.hallazgosEjercicio([...estricto, AGREGADO], sinNada, r0);
  check("modo estricto (errores con ruta propia) → no se duplican con el desglose", e.length === 2 && e.every((h) => h.codigo === "campo_requerido_ausente"));
  const capitulo = modelo.delCapitulo([AGREGADO, ...d]);
  check("el aviso agregado sigue una sola vez entre los del capítulo (el desglose no se cuenta allí)", capitulo.length === 1 && capitulo[0] === AGREGADO);

  // Validador REAL: los cuatro casos en un mismo paquete sintético.
  const { leerConfiguracion } = await imp("lib/ingesta/configuracion.ts");
  const { crearValidadorCurricular } = await imp("lib/ingesta/puente.ts");
  const conf = leerConfiguracion({ INGESTA_CATALOGO_CNEB: "ingesta/demo-catalogo-sintetico.json" }, RAIZ);
  if (!conf.ok || !existsSync(conf.configuracion.python)) {
    omitidas.push("E-real (no hay intérprete de Python en este equipo)");
    console.log("  · OMITIDA (parte real): no hay intérprete de Python (.venv).");
  } else {
    const p = structuredClone(correcto);
    for (const ej of p.ejercicios) {
      delete ej.formula_katex;
      delete ej.locucion_avatar;
    }
    // [0] sin pizarra ni locución · [1] ambas válidas · [2] pizarra con LaTeX roto · [3] (plantilla) locución con LaTeX
    Object.assign(p.ejercicios[1], { formula_katex: "2x = 14", locucion_avatar: "Sumamos tres a los dos lados." });
    Object.assign(p.ejercicios[2], { formula_katex: "\\frac{x}{3 = 5", locucion_avatar: "Multiplicamos por tres." });
    Object.assign(p.ejercicios[3], { formula_katex: "x = b", locucion_avatar: "Despeja $x$ dividiendo." });
    const r = await crearValidadorCurricular(conf)({ paquete: JSON.stringify(p) });
    const hs = modelo.hallazgos(r);
    const est = (i) => modelo.comprobacionesEjercicio(p.ejercicios[i], `$.ejercicios[${i}]`, true, hs);
    const agregados = hs.filter((h) => h.codigo === "voz_ejercicio_ausente");
    check("real: el validador da UN aviso agregado en $.ejercicios (sin cambios)", agregados.length === 1 && agregados[0].ruta === "$.ejercicios", JSON.stringify(agregados));
    check("real: ejercicio 1 sin ambos campos → «falta» y «falta», con 2 avisos propios", est(0).pizarra === "falta" && est(0).locucion === "falta" && modelo.hallazgosEjercicio(hs, p.ejercicios[0], "$.ejercicios[0]").length === 2);
    check("real: ejercicio 2 con ambos válidos → «correcto» y «correcto»", est(1).pizarra === "ok" && est(1).locucion === "ok", JSON.stringify(est(1)));
    check("real: ejercicio 3 con pizarra LaTeX inválida → pizarra «con errores», no «falta»", est(2).pizarra === "error" && est(2).locucion === "ok", JSON.stringify(est(2)));
    check("real: ejercicio 4 con LaTeX en la locución → locución «con errores», no «falta»", est(3).locucion === "error" && est(3).pizarra === "ok", JSON.stringify(est(3)));
    const n = Number(/^(\d+) ejercicio/.exec(agregados[0]?.mensaje ?? "")?.[1]);
    const conDesglose = p.ejercicios.filter((ej, i) => modelo.hallazgosEjercicio(hs, ej, `$.ejercicios[${i}]`).some((h) => h.codigo === "voz_ejercicio_ausente")).length;
    check("real: nº de ejercicios con desglose = N del aviso agregado", n === 1 && conDesglose === n, `N=${n}, desglose=${conDesglose}`);
    check("real: el resumen del capítulo no cambia (advertencias = las del validador)", r.resumen.advertencias === r.advertencias.length && hs.length === r.errores.length + r.advertencias.length);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · C. Lista de correcciones");
{
  const { listaCorrecciones, ubicacion, estadoCiclo, informeMarkdown, porDecision, DECISIONES } = correccionesMod;
  const informe = {
    estado: "validado", ok: false, importable: false, versionContrato: "2.2", politicaLote: "revertir", sha256: "ab".repeat(32),
    identificacion: {}, catalogoConCapitulos: false, itemsInvalidos: [],
    resumen: { errores: 1, advertencias: 3, metodos: 1, procedimientos: 1, ejercicios: 2, plantillas: 0, verificacionesMatematicas: 1, combinacionesVerificadas: 0 },
    errores: [{ severidad: "error", componente: "T1", categoria: "contenido", codigo: "respuesta_incorrecta", ruta: "$.ejercicios[1].respuesta_correcta", mensaje: "no coincide", esperado: "7", encontrado: "8" }],
    advertencias: [
      { severidad: "advertencia", componente: "T3", categoria: "curricular", codigo: "desempeno_no_coincide_catalogo", ruta: "$.unidad.desempeno_minedu", mensaje: "m1", decision: "PENDING_CLIENT_DECISION:D3" },
      { severidad: "advertencia", componente: "T3", categoria: "calidad", codigo: "voz_ejercicio_ausente", ruta: "$.ejercicios", mensaje: "1 ejercicio(s) sin …", decision: "PENDING_CLIENT_DECISION:D1" },
      { severidad: "advertencia", componente: "T3", categoria: "contrato", codigo: "campo_desconocido", ruta: "$.metodos[0].extra", mensaje: "m3" },
    ],
    ejecucion: { duracionMs: 1, bytesEntrada: 1, modo: "predeterminada", versionInforme: 1 },
  };
  const hs = modelo.hallazgos(informe);
  check("el detalle del validador se conserva (esperado, encontrado, categoría, decisión)", hs[0].esperado === "7" && hs[0].encontrado === "8" && hs[0].categoria === "contenido" && hs[1].decision === "PENDING_CLIENT_DECISION:D3");
  check("…sin añadir nada a lo que no lo trae", !("esperado" in hs[3]) && !("decision" in hs[3]));

  const u = (r) => ubicacion(r);
  check("ubicación: ejercicio y campo, con número humano y destino al ejercicio", u("$.ejercicios[1].formula_katex").texto === "Ejercicio 2 · pizarra (formula_katex)" && u("$.ejercicios[1].formula_katex").destino.ejercicio === 1 && u("$.ejercicios[1].formula_katex").destino.pestana === "ejercicios");
  check("ubicación: pistas numeradas", u("$.ejercicios[0].pistas[2]").texto === "Ejercicio 1 · pistas 3");
  check("ubicación: paso de procedimiento → pestaña Métodos", u("$.procedimientos[0].pasos[1].locucion_avatar").texto === "Procedimiento 1 · paso 2 · locución (locucion_avatar)" && u("$.procedimientos[0].pasos[1].locucion_avatar").destino.pestana === "metodos");
  check("ubicación: unidad y lista entera", u("$.unidad.desempeno_minedu").texto === "Unidad · desempeño (desempeno_minedu)" && u("$.ejercicios").texto === "Ejercicios (todo el capítulo)" && u("$").texto === "Todo el paquete");

  const paq = { ejercicios: [{ enunciado_katex: "ENUNCIADO-PRIVADO-71", respuesta_correcta: "1" }, { enunciado_katex: "ENUNCIADO-PRIVADO-72", respuesta_correcta: "2", formula_katex: "PIZARRA-PRIVADA-72", locucion_avatar: "LOCUCION-PRIVADA-72" }] };
  const cs = listaCorrecciones(hs, paq);
  check("grupos en orden: corregir → revisar → decisión", cs.map((c) => c.grupo).join() === "corregir,revisar,decision,decision", cs.map((c) => c.grupo).join());
  check("un error es «corregir» con explicación llana y esperado/encontrado", cs[0].codigo === "respuesta_incorrecta" && /SymPy/.test(cs[0].explicacion) && cs[0].esperado === "7" && cs[0].encontrado === "8");
  check("un aviso con decisión lleva su Dn (D3, D1)", cs.filter((c) => c.grupo === "decision").map((c) => c.decision).join() === "D3,D1");
  const voz = cs.find((c) => c.codigo === "voz_ejercicio_ausente");
  check("el aviso agregado de voz dice a qué ejercicios afecta (mismo criterio que el validador)", voz.afectados?.length === 1 && /^Ejercicio 1: falta pizarra .* y locución/.test(voz.afectados[0]), JSON.stringify(voz.afectados));
  const sinExp = listaCorrecciones([{ severidad: "advertencia", componente: "T3", codigo: "orden_no_consecutivo", ruta: "$.metodos", mensaje: "MENSAJE-DEL-VALIDADOR" }], {})[0];
  check("un código sin explicación propia muestra el mensaje del validador (no se inventa)", sinExp.explicacion === null && sinExp.mensaje === "MENSAJE-DEL-VALIDADOR");
  check("un error con decisión (modo estricto) sigue siendo «corregir»", listaCorrecciones([{ severidad: "error", componente: "T3", codigo: "conteo_insuficiente", ruta: "$.ejercicios", mensaje: "m", decision: "PENDING_CLIENT_DECISION:D5" }], {})[0].grupo === "corregir");
  check("recuento por decisión", JSON.stringify(porDecision(cs)) === JSON.stringify([{ decision: "D1", cuantos: 1 }, { decision: "D3", cuantos: 1 }]));
  check("cada decisión citada tiene su pregunta", ["D1", "D3", "D5", "D7"].every((d) => typeof DECISIONES[d] === "string"));

  const e = estadoCiclo(informe);
  check("estado: validado ≠ importable ≠ importado ≠ publicado", e.validado === false && e.importable === false && e.importado === false && e.publicado === false && e.sha256 === informe.sha256);
  const eOk = estadoCiclo({ ...informe, ok: true, importable: true });
  check("…superado e importable, pero NUNCA importado ni publicado desde esta pantalla", eOk.validado && eOk.importable && !eOk.importado && !eOk.publicado);
  const eFallo = estadoCiclo({ estado: "fallo_ejecucion", ok: false, fallo: {}, ejecucion: {} });
  check("…un fallo de ejecución no es «validado» ni «importable»", eFallo.validado === false && eFallo.importable === null && eFallo.sha256 === null);

  const md = informeMarkdown({ titulo: "Cap", archivo: "p.json", cuando: "hoy", r: informe, correcciones: cs });
  check("informe Markdown: huella, resultado, importable/importado/publicado y los tres grupos", md.includes(informe.sha256) && /no superada — 1 error\(es\), 3 aviso\(s\)/.test(md) && /Importado: no · Publicado: no/.test(md) && /## Debe corregirse \(errores\) \(1\)/.test(md) && /## Pendiente de una decisión del cliente \(2\)/.test(md));
  check("…con la ubicación, la decisión y su pregunta", md.includes("**Ejercicio 2 · respuesta (respuesta_correcta)**") && md.includes(`Decisión D3: ${DECISIONES.D3}`));
  check("…sin copiar el contenido del paquete (sólo lo que el validador acota)", !/PRIVAD[OA]-7\d/.test(md));
}

console.log("\n · C2. ?modo=estricta en validar-paquete");
{
  const llamadas = [];
  const deps = { usuario: SA, validar: async (s) => (llamadas.push(s), { estado: "validado", ok: true, errores: [], advertencias: [], resumen: {}, identificacion: {}, catalogoConCapitulos: false }) };
  const pedir = (q, d = deps) => manejarValidacionPaquete(new Request(`http://local.invalid/api/admin/revision/validar-paquete${q}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(correcto) }), d);
  const a = await pedir("");
  check("sin ?modo → predeterminada (como antes) y la respuesta lo dice", llamadas.at(-1).modo === "predeterminada" && (await a.json()).modo === "predeterminada");
  const b = await pedir("?modo=estricta");
  check("?modo=estricta → el validador recibe «estricta» y nada más", llamadas.at(-1).modo === "estricta" && Object.keys(llamadas.at(-1)).sort().join() === "modo,paquete" && (await b.json()).modo === "estricta");
  const antes = llamadas.length;
  const c = await pedir("?modo=laxa");
  const d = await pedir("?modo=estricta&modo=predeterminada");
  check("un modo desconocido o repetido → 400 «modo_no_admitido», sin validar", c.status === 400 && (await c.json()).codigo === "modo_no_admitido" && d.status === 400 && llamadas.length === antes);
  check("…y el modo no salta la puerta: DOCENTE con ?modo=estricta → 403", (await pedir("?modo=estricta", { ...deps, usuario: { usuarioId: "d", rol: "DOCENTE" } })).status === 403 && llamadas.length === antes);
  check("…ni elige catálogo: ?catalogo= se ignora (sólo modo y paquete llegan)", (await pedir("?modo=estricta&catalogo=/etc/passwd")).status === 200 && Object.keys(llamadas.at(-1)).sort().join() === "modo,paquete");
}

console.log("\n · C3. Validador REAL: reproducibilidad y simulación estricta");
{
  const { leerConfiguracion } = await imp("lib/ingesta/configuracion.ts");
  const { crearValidadorCurricular } = await imp("lib/ingesta/puente.ts");
  const conf = leerConfiguracion({ INGESTA_CATALOGO_CNEB: "ingesta/demo-catalogo-sintetico.json" }, RAIZ);
  if (!conf.ok || !existsSync(conf.configuracion.python)) {
    omitidas.push("C3 (no hay intérprete de Python en este equipo)");
    console.log("  · OMITIDA: no hay intérprete de Python (.venv).");
  } else {
    const validar = crearValidadorCurricular(conf);
    const texto = JSON.stringify(correcto, null, 2);
    const sub = async (q) => (await (await manejarValidacionPaquete(new Request(`http://local.invalid/x${q}`, { method: "POST", headers: { "content-type": "application/json" }, body: texto }), { usuario: SA, validar })).json()).resultado;
    const [r1, r2, rs] = [await sub(""), await sub(""), await sub("?modo=estricta")];
    const firma = (r) => JSON.stringify(correccionesMod.listaCorrecciones(modelo.hallazgos(r), correcto));
    check("mismo archivo dos veces → misma huella SHA-256 y misma lista de correcciones", r1.sha256 && r1.sha256 === r2.sha256 && firma(r1) === firma(r2));
    check("la huella es la del archivo exacto", r1.sha256 === (await import("node:crypto")).createHash("sha256").update(texto).digest("hex"));
    check("política vigente: el capítulo de demostración se supera e importable", r1.ok === true && r1.importable === true && r1.ejecucion.modo === "predeterminada");
    const errEstrictos = correccionesMod.listaCorrecciones(modelo.hallazgos(rs), correcto).filter((c) => c.severidad === "error");
    check("simulación estricta: los avisos con decisión pasan a error, todos con su Dn", rs.ejecucion.modo === "estricta" && rs.ok === false && rs.importable === false && errEstrictos.length > 0 && errEstrictos.every((c) => c.decision), JSON.stringify(correccionesMod.porDecision(errEstrictos)));
    check("…la vigente no cambió por simular (tercera validación normal = primera)", firma(await sub("")) === firma(r1));
  }
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n · B. Capítulos guardados en la base de datos (sólo lectura)");
if (!base) {
  omitidas.push("B (falta INGESTA_PGLITE_DIR)");
  console.log("  · OMITIDA: falta INGESTA_PGLITE_DIR.");
} else {
  const { prisma, servidor, db } = base;
  try {
    check("sin capítulos importados: la lista real está vacía (sólo demostración)", (await fuentes.listarCapitulos()).every((o) => o.fuente === "demostracion"));
    await prisma.institucion.create({ data: { id: "col-a", nombre: "Colegio A (sintético)" } });
    await prisma.usuario.createMany({ data: ["sa", "d1"].map((id) => ({ id, email: `${id}@ejemplo.invalid`, passwordHash: "x", nombre: id, rol: id === "sa" ? "SUPERADMIN" : "DOCENTE", institucionId: id === "sa" ? null : "col-a" })) });
    await prisma.nodoConocimiento.createMany({
      data: [
        { id: "t-imp", clave: "cneb:SINT-CAP-07:COMP_SINT_ALG", titulo: "Unidad importada", motor: "ECUACIONES_LINEALES", etapa: "SECUNDARIA", cursoMin: 1, estado: "PUBLICADO" },
        { id: "t-cole", clave: "tema-del-colegio", titulo: "Tema del colegio", institucionId: "col-a", estado: "PUBLICADO" },
        { id: "t-falso", clave: "cneb:FALSO:X", titulo: "Clave cneb en un colegio", institucionId: "col-a", estado: "PUBLICADO" },
      ],
    });
    const marca = (i) => ({ ingesta: { ordenPaquete: i, ruta: `$.ejercicios[${i - 1}]` } });
    const E = (id, extra) => ({ id, nodoId: "t-imp", nivel: "BASICO", motor: "ECUACIONES_LINEALES", enunciado: `ENUNCIADO-${id}`, respuestaCorrecta: `R-${id}`, ...extra });
    await prisma.ejercicio.createMany({
      data: [
        E("e-imp-2", { ambito: "MAESTRO", institucionId: null, autorId: "sa", estado: "PUBLICADO", metadatos: { ...marca(2), locucionAvatar: "Narración importada" }, pistas: ["p1", "p2"], validado: true, informeValidacion: { ingesta: { verificadoPor: ["T1", "T2", "T3"] } } }),
        E("e-imp-1", { ambito: "MAESTRO", institucionId: null, autorId: "sa", estado: "PUBLICADO", metadatos: marca(1), pistas: ["p1", "p2", "p3"] }),
        E("e-privado", { ambito: "DOCENTE", institucionId: "col-a", autorId: "d1", estado: "BORRADOR", metadatos: marca(3) }),
        E("e-colegio", { ambito: "MAESTRO", institucionId: "col-a", autorId: "d1", estado: "PUBLICADO", metadatos: marca(4) }),
        E("e-manual", { ambito: "MAESTRO", institucionId: null, autorId: "sa", estado: "PUBLICADO", metadatos: {} }),
      ],
    });
    await prisma.procedimiento.createMany({
      data: [
        { id: "p-imp", nodoId: "t-imp", tipo: "PROCEDIMIENTO", ambito: "MAESTRO", institucionId: null, autorId: "sa", titulo: "Procedimiento importado", ejemplo: "3(x-1)=9", motor: "ECUACIONES_LINEALES", pasos: [{ explica: "Quitamos el paréntesis", escribe: "3x-3=9", tipo: "transformacion" }], metadatos: { ingesta: { ordenPaquete: 1, ruta: "$.procedimientos[0]", titulosPasos: ["Quitar paréntesis"] } } },
        { id: "m-imp", nodoId: "t-imp", tipo: "METODO", ambito: "MAESTRO", institucionId: null, autorId: "sa", titulo: "Método importado", ejemplo: "x+4=10", motor: "ECUACIONES_LINEALES", metadatos: { ingesta: { ordenPaquete: 1, ruta: "$.metodos[0]" } } },
        { id: "p-privado", nodoId: "t-imp", tipo: "PROCEDIMIENTO", ambito: "DOCENTE", institucionId: "col-a", autorId: "d1", titulo: "PRIVADO de d1", ejemplo: "1+1", motor: "ECUACIONES_LINEALES", metadatos: { ingesta: { ordenPaquete: 2 } } },
      ],
    });
    const opciones = await fuentes.listarCapitulos();
    const reales = opciones.filter((o) => o.fuente === "base_de_datos");
    check("la lista real trae SÓLO el tema importado del catálogo base", reales.length === 1 && reales[0].id === "t-imp", JSON.stringify(reales));
    const c = await fuentes.cargarCapitulo("t-imp");
    const texto = JSON.stringify(c);
    check("el capítulo real carga, de sólo lectura y sin revalidación", c?.fuente === "base_de_datos" && c.edicion.disponible === false && c.validacion.disponible === false);
    check("…con los ejercicios importados del catálogo base, en el orden del paquete", c.paquete.ejercicios.length === 2 && c.paquete.ejercicios[0].enunciado_katex === "ENUNCIADO-e-imp-1");
    check("…NUNCA el banco privado de un docente ni el catálogo del colegio", !texto.includes("e-privado") && !texto.includes("ENUNCIADO-e-privado") && !texto.includes("ENUNCIADO-e-colegio") && !texto.includes("PRIVADO de d1"));
    check("…ni lo que no trae la marca del importador", !texto.includes("ENUNCIADO-e-manual"));
    check("…métodos y procedimientos separados, con pasos y títulos", c.paquete.metodos.length === 1 && c.paquete.procedimientos[0].pasos[0].titulo === "Quitar paréntesis" && c.paquete.procedimientos[0].pasos[0].formula_katex === "3x-3=9");
    check("…narración del ejercicio y pistas tal como están (2: discrepancia visible)", c.paquete.ejercicios[1].locucion_avatar === "Narración importada" && modelo.recuentos(c.paquete).pistasDistintasDeTres === 1);
    check("…evidencia guardada al importar, sin reinterpretar", c.evidencia["$.ejercicios[1]"].validado === true && c.evidencia["$.ejercicios[1]"].verificadoPor.join() === "T1,T2,T3" && c.evidencia["$.ejercicios[0]"].validado === false);
    check("…metadatos: grado y etapa del tema; competencia sólo como identificador; ciclo sin inventar", c.paquete.unidad.grado_minimo === "1.º Grado" && c.paquete.unidad.etapa === "Secundaria" && /COMP_SINT_ALG/.test(c.paquete.unidad.competencia_minedu) && modelo.metadatosCneb(c.paquete, null).find((x) => x.etiqueta === "Ciclo CNEB").valor === null);
    check("…versión: no disponible (no se inventa)", c.publicacion.version === null);
    check("un tema de colegio (aunque su clave empiece por cneb:) no se carga", (await fuentes.cargarCapitulo("t-falso")) === null && (await fuentes.cargarCapitulo("t-cole")) === null);
    check("un id inexistente → null", (await fuentes.cargarCapitulo("no-existe")) === null);

    // Validar un paquete subido NO escribe en la base (recuento de todas las tablas, antes y después).
    const tablas = async () =>
      JSON.stringify(
        (await db.query("SELECT relname, n_tup_ins + n_tup_upd + n_tup_del AS cambios FROM pg_stat_user_tables ORDER BY relname")).rows,
      );
    const recuento = async () => {
      const filas = {};
      for (const { tablename } of (await db.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")).rows)
        filas[tablename] = Number((await db.query(`SELECT count(*)::int AS n FROM "${tablename}"`)).rows[0].n);
      return JSON.stringify(filas);
    };
    const antes = await recuento();
    const antesStats = await tablas();
    const sub = await rp(JSON.stringify(correcto), {
      usuario: SA,
      validar: async () => ({ estado: "validado", ok: true, errores: [], advertencias: [], resumen: {}, identificacion: { competenciaId: "C-SINT", capituloId: null }, catalogoConCapitulos: false }),
    });
    check("validar un paquete subido no escribe en la base (filas de todas las tablas iguales)", sub.status === 200 && antes === (await recuento()), antes);
    check("…ni registra inserciones, cambios o borrados", antesStats === (await tablas()));
    check("…y la lista de capítulos reales no cambia (el subido no aparece)", (await fuentes.listarCapitulos()).filter((o) => o.fuente !== "demostracion").map((o) => o.id).join() === "t-imp");
  } catch (e) {
    check("la parte B se ejecuta sin errores", false, e?.message?.split("\n").slice(-3).join(" | "));
  } finally {
    await prisma.$disconnect();
    await servidor.stop();
    await db.close();
  }
}

console.log(`\nRevisión curricular: ${ok} correctas, ${fallos.length} fallidas${omitidas.length ? `, omitidas: ${omitidas.join("; ")}` : ""}`);
process.exit(fallos.length ? 1 : 0);
