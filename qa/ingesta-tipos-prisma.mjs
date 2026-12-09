/**
 * T6 — ¿El adaptador Prisma del importador encaja con el esquema del BORRADOR?
 *
 * Sin base de datos y sin tocar `prisma/schema.prisma` ni el cliente de la app:
 *
 *   1. copia `prisma/schema.prisma` a una carpeta temporal y le aplica
 *      `ingesta/bd_t5/A_schema_prisma.diff` (con `git apply`, fuera del repo);
 *   2. genera un cliente de Prisma a partir de ESE esquema en
 *      `node_modules/.cache/ingesta-t6-prisma/cliente` (ignorado por git), con
 *      una URL de marcador que nunca se contacta;
 *   3. comprueba con `tsc` que ese cliente es asignable a
 *      `ClientePrismaImportacion` (lib/ingesta/almacen-prisma.ts), y que el
 *      cliente ACTUAL de la app NO lo es (control negativo: la comprobación no
 *      es trivial y el esquema sin migrar no basta).
 *
 *   node qa/ingesta-tipos-prisma.mjs
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SALIDA = path.join(RAIZ, "node_modules", ".cache", "ingesta-t6-prisma");
const barra = (p) => p.split(path.sep).join("/");
const MARCADOR = "postgresql://marcador:marcador@127.0.0.1:1/marcador";

let ok = 0;
let fallos = 0;
function check(nombre, condicion, detalle = "") {
  if (condicion) {
    ok++;
    console.log(`  ✓ ${nombre}`);
  } else {
    fallos++;
    console.log(`  ✗ ${nombre}${detalle ? `\n${detalle}` : ""}`);
  }
}

function ejecutar(orden, argumentos, opciones = {}) {
  const r = spawnSync(orden, argumentos, {
    encoding: "utf8",
    shell: false,
    env: { ...process.env, DATABASE_URL: MARCADOR, DIRECT_URL: MARCADOR, PRISMA_HIDE_UPDATE_MESSAGE: "1" },
    ...opciones,
  });
  return { codigo: r.status, salida: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

const temporal = mkdtempSync(path.join(tmpdir(), "ingesta-t6-esquema-"));
try {
  rmSync(SALIDA, { recursive: true, force: true });
  mkdirSync(SALIDA, { recursive: true });

  // 1. Esquema del borrador (fuera del repositorio).
  mkdirSync(path.join(temporal, "prisma"));
  const esquema = path.join(temporal, "prisma", "schema.prisma");
  copyFileSync(path.join(RAIZ, "prisma", "schema.prisma"), esquema);
  const parche = ejecutar("git", ["apply", "--unsafe-paths", path.join(RAIZ, "ingesta", "bd_t5", "A_schema_prisma.diff")], { cwd: temporal });
  check("el diff del borrador se aplica sobre una copia del esquema", parche.codigo === 0, parche.salida);
  const texto = readFileSync(esquema, "utf8");
  check("la copia declara PaqueteCurricular con vigente y versión", /model PaqueteCurricular[\s\S]*vigente[\s\S]*version/.test(texto));
  const cliente = path.join(SALIDA, "cliente");
  writeFileSync(
    esquema,
    texto.replace(/(generator client \{\s*\n\s*provider\s*=\s*"prisma-client-js")/, `$1\n  output = "${barra(cliente)}"`),
    "utf8",
  );

  // 2. Cliente generado a partir del borrador (sin conexión).
  const prisma = path.join(RAIZ, "node_modules", "prisma", "build", "index.js");
  const gen = ejecutar(process.execPath, [prisma, "generate", "--schema", esquema], { cwd: temporal });
  check("prisma generate del esquema del borrador (sin base de datos)", gen.codigo === 0, gen.salida);

  // 3. Asignabilidad con tsc.
  const relativo = (destino) => {
    const r = barra(path.relative(SALIDA, destino));
    return r.startsWith(".") ? r : `./${r}`;
  };
  writeFileSync(
    path.join(SALIDA, "verificar.ts"),
    [
      `import type { PrismaClient as ClienteBorrador } from "./cliente/index.js";`,
      `import type { PrismaClient as ClienteActual } from "@prisma/client";`,
      `import type { ClientePrismaImportacion } from "${relativo(path.join(RAIZ, "lib", "ingesta", "almacen-prisma.ts"))}";`,
      `declare const borrador: ClienteBorrador;`,
      `declare const actual: ClienteActual;`,
      `export const conBorrador: ClientePrismaImportacion = borrador;`,
      `// @ts-expect-error — sin la migración el cliente actual no tiene paqueteCurricular.`,
      `export const sinMigrar: ClientePrismaImportacion = actual;`,
      ``,
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    path.join(SALIDA, "tsconfig.json"),
    JSON.stringify(
      {
        extends: relativo(path.join(RAIZ, "tsconfig.json")),
        compilerOptions: { noEmit: true, incremental: false, plugins: [] },
        files: ["verificar.ts"],
        include: [],
      },
      null,
      2,
    ),
    "utf8",
  );
  const tsc = ejecutar(process.execPath, [path.join(RAIZ, "node_modules", "typescript", "bin", "tsc"), "-p", path.join(SALIDA, "tsconfig.json")], { cwd: RAIZ });
  check("el cliente del borrador encaja en ClientePrismaImportacion; el actual no", tsc.codigo === 0, tsc.salida);
} finally {
  rmSync(temporal, { recursive: true, force: true });
}

console.log(`\nTipos Prisma del importador: ${ok} correctas, ${fallos} fallidas`);
process.exit(fallos === 0 ? 0 : 1);
