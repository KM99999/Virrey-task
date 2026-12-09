/**
 * T6.1 — Comprobación ESTRICTA de `grafico_svg` (sin dependencias, sin DOM).
 *
 * Requisito del cliente (MentoriaMath_Esquema_e_Ingesta, «SVG y SymPy»):
 * «SVG de menos de 5 KB y sin contenido ejecutable».
 *
 * Política: LISTA BLANCA y RECHAZO. No se «limpia» ni se reescribe nada: un SVG
 * que no encaja entero en la lista blanca se rechaza con un motivo. Reescribir
 * SVG es donde suelen colarse los fallos de los saneadores (mXSS); rechazar es
 * verificable.
 *
 * Se rechaza: DOCTYPE/ENTITY/CDATA/comentarios (`<!`), instrucciones de
 * proceso salvo la declaración XML, cualquier elemento fuera de la lista
 * (`script`, `foreignObject`, `use`, `image`, `a`, `style`, `animate`, `set`…),
 * cualquier atributo fuera de la lista (`on*`, `href`, `xlink:*`, `style`…),
 * `url(` salvo `url(#id)`, `javascript:`/`data:` en cualquier valor, entidades
 * con nombre salvo las cinco de XML, texto fuera de `text`/`tspan`/`title`/`desc`
 * y etiquetas mal anidadas.
 *
 * Identidad: sha256 de los bytes UTF-8 exactos (direccionamiento por contenido).
 *
 * ESTO NO DECIDE DÓNDE SE GUARDA: hoy no hay destino aprobado para SVG
 * (ingesta/T6_1_INTEGRACION.md §2), así que el importador sigue rechazando un
 * SVG válido con `svg_no_soportado`; uno peligroso, con `svg_inseguro`.
 */

import { createHash } from "node:crypto";

/** «Menos de 5 KB» (cliente): estrictamente por debajo de 5 × 1024 bytes UTF-8. */
export const MAX_BYTES_SVG = 5 * 1024;
const MAX_ELEMENTOS = 500;
const MAX_PROFUNDIDAD = 32;
const SVG_NS = "http://www.w3.org/2000/svg";

const ELEMENTOS = new Set([
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "text", "tspan", "title", "desc", "defs", "marker", "linearGradient", "radialGradient", "stop",
]);
const CON_TEXTO = new Set(["text", "tspan", "title", "desc"]);

const ATRIBUTOS = new Set([
  "id", "viewBox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
  "d", "points", "transform", "fill", "fill-opacity", "fill-rule", "clip-rule", "stroke", "stroke-width",
  "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-opacity", "stroke-miterlimit", "opacity",
  "font-size", "font-family", "font-weight", "font-style", "text-anchor", "dominant-baseline", "dx", "dy",
  "offset", "stop-color", "stop-opacity", "gradientUnits", "x1", "fx", "fy", "markerWidth", "markerHeight",
  "refX", "refY", "orient", "markerUnits", "marker-start", "marker-mid", "marker-end", "preserveAspectRatio",
  "version", "xmlns",
]);

export type ResultadoSvg =
  | { ok: true; sha256: string; bytes: number }
  | { ok: false; motivo: string };

const NOMBRE = /^[A-Za-z][A-Za-z0-9_.-]*$/;
const ENTIDAD = /&(?:amp|lt|gt|quot|apos|#[0-9]{1,7}|#x[0-9A-Fa-f]{1,6});/g;

function valorSeguro(valor: string): string | null {
  if (/[<]/.test(valor)) return "«<» en un atributo";
  const sinEntidades = valor.replace(ENTIDAD, "");
  if (sinEntidades.includes("&")) return "entidad no admitida";
  // Las referencias numéricas podrían disfrazar `javascript:`: se decodifican antes de mirar.
  const plano = valor
    .replace(/&#x([0-9A-Fa-f]+);/g, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&#([0-9]+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/[\s\u0000-\u001f]+/g, "")
    .toLowerCase();
  if (plano.includes("javascript:") || plano.includes("data:") || plano.includes("vbscript:")) return "esquema de URL no admitido";
  const urls = plano.match(/url\(([^)]*)\)/g) ?? [];
  if (urls.some((u) => !/^url\(['"]?#[a-z0-9_.-]+['"]?\)$/.test(u))) return "`url()` externa";
  if (plano.includes("url(") && urls.length === 0) return "`url(` mal formada";
  if (plano.includes("expression(")) return "expresión CSS";
  return null;
}

export function comprobarSvg(svg: string): ResultadoSvg {
  if (typeof svg !== "string" || svg.trim() === "") return { ok: false, motivo: "SVG vacío" };
  const bytes = Buffer.byteLength(svg, "utf8");
  if (bytes >= MAX_BYTES_SVG) return { ok: false, motivo: `SVG de ${bytes} bytes (límite: menos de ${MAX_BYTES_SVG})` };

  let i = 0;
  const pila: string[] = [];
  let elementos = 0;
  let raizVista = false;
  let raizCerrada = false;
  const texto = (hasta: number) => svg.slice(i, hasta);

  // Declaración XML opcional, sólo al principio.
  const decl = svg.match(/^\uFEFF?\s*<\?xml\s+version="1\.[01]"(?:\s+encoding="(?:UTF-8|utf-8)")?(?:\s+standalone="(?:yes|no)")?\s*\?>/);
  if (decl) i = decl[0].length;

  while (i < svg.length) {
    const lt = svg.indexOf("<", i);
    const hasta = lt === -1 ? svg.length : lt;
    const t = texto(hasta);
    if (t.trim() !== "") {
      const actual = pila[pila.length - 1];
      if (!actual || !CON_TEXTO.has(actual)) return { ok: false, motivo: "texto fuera de un elemento de texto" };
      if (t.replace(ENTIDAD, "").includes("&")) return { ok: false, motivo: "entidad no admitida" };
      if (t.includes(">")) return { ok: false, motivo: "«>» suelto en el texto" };
    }
    if (lt === -1) break;
    i = lt;
    if (svg.startsWith("<!", i)) return { ok: false, motivo: "DOCTYPE, ENTITY, CDATA o comentarios no admitidos" };
    if (svg.startsWith("<?", i)) return { ok: false, motivo: "instrucción de proceso no admitida" };

    if (svg.startsWith("</", i)) {
      const m = svg.slice(i).match(/^<\/([A-Za-z][A-Za-z0-9_.:-]*)\s*>/);
      if (!m) return { ok: false, motivo: "etiqueta de cierre mal formada" };
      if (pila.pop() !== m[1]) return { ok: false, motivo: "etiquetas mal anidadas" };
      if (pila.length === 0) raizCerrada = true;
      i += m[0].length;
      continue;
    }

    const m = svg.slice(i).match(/^<([A-Za-z][A-Za-z0-9_.:-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/);
    if (!m) return { ok: false, motivo: "etiqueta mal formada" };
    const [entera, nombre, atributosCrudos, autocierre] = m;
    if (raizCerrada) return { ok: false, motivo: "contenido después del elemento raíz" };
    if (!ELEMENTOS.has(nombre)) return { ok: false, motivo: "elemento no admitido" };
    if (!raizVista) {
      if (nombre !== "svg") return { ok: false, motivo: "el elemento raíz debe ser <svg>" };
      raizVista = true;
    } else if (nombre === "svg") {
      return { ok: false, motivo: "<svg> anidado" };
    }
    if (++elementos > MAX_ELEMENTOS) return { ok: false, motivo: "demasiados elementos" };

    const vistos = new Set<string>();
    for (const a of atributosCrudos.matchAll(/\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const clave = a[1];
      const valor = a[2] ?? a[3] ?? "";
      if (!NOMBRE.test(clave) || !ATRIBUTOS.has(clave)) return { ok: false, motivo: "atributo no admitido" };
      if (vistos.has(clave)) return { ok: false, motivo: "atributo repetido" };
      vistos.add(clave);
      if (clave === "xmlns" && (nombre !== "svg" || valor !== SVG_NS)) return { ok: false, motivo: "espacio de nombres no admitido" };
      const malo = valorSeguro(valor);
      if (malo) return { ok: false, motivo: malo };
    }
    if (nombre === "svg" && pila.length === 0 && !vistos.has("xmlns")) return { ok: false, motivo: "falta xmlns del SVG" };

    if (!autocierre) {
      pila.push(nombre);
      if (pila.length > MAX_PROFUNDIDAD) return { ok: false, motivo: "anidamiento demasiado profundo" };
    } else if (pila.length === 0) {
      raizCerrada = true;
    }
    i += entera.length;
  }

  if (!raizVista) return { ok: false, motivo: "no hay elemento <svg>" };
  if (pila.length > 0) return { ok: false, motivo: "etiquetas sin cerrar" };
  return { ok: true, sha256: createHash("sha256").update(svg, "utf8").digest("hex"), bytes };
}
