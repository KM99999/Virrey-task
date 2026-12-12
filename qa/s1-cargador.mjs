// S1 — Ganchos de carga para ejecutar los MANEJADORES REALES de las rutas
// (`app/api/.../route.ts`) fuera de Next.js, desde `qa/s1-autorizacion.mjs`.
//
// Sólo hace tres cosas:
//   · resuelve el alias `@/…` y las importaciones relativas sin extensión de
//     los `.ts` (lo que en Next.js resuelve el empaquetador);
//   · sustituye `@/auth` por `qa/s1-sesion-falsa.mjs` (la sesión la fija la
//     prueba; NextAuth, bcrypt y la base de usuarios quedan fuera);
//   · expone con exportaciones nombradas dos módulos CommonJS cuyo nombre no
//     detecta Node (`@prisma/client`, `next/server`). Es el MISMO módulo
//     (mismo `require`), no una imitación.
// Todo lo demás —rutas, autorización, Prisma, zod— es el código real.

import { existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAQUETE = path.join(RAIZ, "package.json");
const SESION = new URL("./s1-sesion-falsa.mjs", import.meta.url).href;
const CJS = new Set(["@prisma/client", "next/server"]);
const PREFIJO_CJS = "s1-cjs:";

function archivo(base) {
  for (const sufijo of ["", ".ts", "/index.ts"]) {
    const p = base + sufijo;
    if (existsSync(p) && statSync(p).isFile()) return pathToFileURL(p).href;
  }
  return null;
}

export async function resolve(especificador, contexto, siguiente) {
  if (especificador === "@/auth") return { url: SESION, shortCircuit: true };
  if (especificador.startsWith("@/")) {
    const url = archivo(path.join(RAIZ, especificador.slice(2)));
    if (url) return { url, shortCircuit: true };
  }
  if (CJS.has(especificador)) return { url: PREFIJO_CJS + especificador, shortCircuit: true };
  const padre = contexto.parentURL ?? "";
  if (/^\.\.?\//.test(especificador) && padre.startsWith("file:") && padre.endsWith(".ts")) {
    const url = archivo(fileURLToPath(new URL(especificador, padre)));
    if (url) return { url, shortCircuit: true };
  }
  return siguiente(especificador, contexto);
}

export async function load(url, contexto, siguiente) {
  if (url.startsWith(PREFIJO_CJS)) {
    const especificador = url.slice(PREFIJO_CJS.length);
    const claves = Object.keys(createRequire(PAQUETE)(especificador)).filter(
      (k) => k !== "default" && /^[A-Za-z_$][\w$]*$/.test(k),
    );
    const fuente = [
      `import { createRequire } from "node:module";`,
      `const m = createRequire(${JSON.stringify(PAQUETE)})(${JSON.stringify(especificador)});`,
      `export default m;`,
      ...claves.map((k) => `export const ${k} = m[${JSON.stringify(k)}];`),
    ].join("\n");
    return { format: "module", source: fuente, shortCircuit: true };
  }
  return siguiente(url, contexto);
}
