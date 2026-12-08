import path from "node:path";

/**
 * CONFIGURACIÓN DEL PUENTE DE VALIDACIÓN (T4) — sólo desde el entorno del
 * servidor. Ninguna ruta llega de una solicitud.
 *
 *   INGESTA_PYTHON            intérprete (por defecto .venv del proyecto)
 *   INGESTA_LANZADOR          punto de entrada (por defecto ingesta/validar_paquete.py)
 *   INGESTA_CATALOGO_CNEB     catálogo CNEB (OBLIGATORIO; sin él no se valida)
 *   INGESTA_TIEMPO_MAXIMO_MS  límite por validación (1 000–600 000; 120 000)
 *   INGESTA_MAX_ENTRADA_BYTES tamaño máximo del paquete (1 KiB–2 MiB; 2 MiB)
 *   INGESTA_MAX_SALIDA_BYTES  tamaño máximo del informe (64 KiB–32 MiB; 8 MiB)
 *   INGESTA_MAX_CONCURRENCIA  validaciones simultáneas (1–8; 2)
 *   INGESTA_MAX_EN_COLA       solicitudes en espera (0–100; 8)
 *
 * Las rutas relativas se resuelven contra el directorio de trabajo del
 * servidor (la raíz del proyecto con `next start`).
 */

/** Límite del propio motor Python (T3): no se puede superar. */
export const MAX_ENTRADA_MOTOR = 2 * 1024 * 1024;

export interface ConfiguracionPuente {
  python: string;
  lanzador: string;
  catalogo: string | null;
  tiempoMaximoMs: number;
  maxEntradaBytes: number;
  maxSalidaBytes: number;
  maxConcurrencia: number;
  maxEnCola: number;
}

export type LecturaConfiguracion =
  | { ok: true; configuracion: ConfiguracionPuente }
  | { ok: false; variable: string; motivo: string };

type Entorno = Record<string, string | undefined>;

function entero(entorno: Entorno, variable: string, porDefecto: number, minimo: number, maximo: number): number | string {
  const crudo = entorno[variable]?.trim();
  if (!crudo) return porDefecto;
  if (!/^\d+$/.test(crudo)) return `${variable} debe ser un entero`;
  const valor = Number(crudo);
  if (valor < minimo || valor > maximo) return `${variable} debe estar entre ${minimo} y ${maximo}`;
  return valor;
}

export function leerConfiguracion(entorno: Entorno = process.env, directorioBase: string = process.cwd()): LecturaConfiguracion {
  const enWindows = process.platform === "win32";
  const pythonPorDefecto = enWindows ? path.join(".venv", "Scripts", "python.exe") : path.join(".venv", "bin", "python");
  const python = path.resolve(directorioBase, entorno.INGESTA_PYTHON?.trim() || pythonPorDefecto);
  const lanzador = path.resolve(directorioBase, entorno.INGESTA_LANZADOR?.trim() || path.join("ingesta", "validar_paquete.py"));
  if (!lanzador.endsWith(".py")) {
    return { ok: false, variable: "INGESTA_LANZADOR", motivo: "INGESTA_LANZADOR debe ser un archivo .py" };
  }
  const crudoCatalogo = entorno.INGESTA_CATALOGO_CNEB?.trim();
  const catalogo = crudoCatalogo ? path.resolve(directorioBase, crudoCatalogo) : null;

  const numeros = {
    tiempoMaximoMs: entero(entorno, "INGESTA_TIEMPO_MAXIMO_MS", 120_000, 1_000, 600_000),
    maxEntradaBytes: entero(entorno, "INGESTA_MAX_ENTRADA_BYTES", MAX_ENTRADA_MOTOR, 1_024, MAX_ENTRADA_MOTOR),
    maxSalidaBytes: entero(entorno, "INGESTA_MAX_SALIDA_BYTES", 8 * 1024 * 1024, 64 * 1024, 32 * 1024 * 1024),
    maxConcurrencia: entero(entorno, "INGESTA_MAX_CONCURRENCIA", 2, 1, 8),
    maxEnCola: entero(entorno, "INGESTA_MAX_EN_COLA", 8, 0, 100),
  };
  for (const valor of Object.values(numeros)) {
    if (typeof valor === "string") return { ok: false, variable: valor.split(" ")[0], motivo: valor };
  }
  return {
    ok: true,
    configuracion: {
      python,
      lanzador,
      catalogo,
      ...(numeros as { [K in keyof typeof numeros]: number }),
    },
  };
}
