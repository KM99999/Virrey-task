// Marca de Next.js: si un componente de cliente importa este módulo (directa o
// indirectamente), la compilación falla. Next resuelve "server-only" por sí
// mismo (alias interno), sin dependencia adicional.
import "server-only";

import { leerConfiguracion } from "./configuracion.ts";
import { crearValidadorCurricular, type ValidadorCurricular } from "./puente.ts";
import type { ResultadoValidacion, SolicitudValidacion } from "./tipos.ts";

/**
 * PUNTO DE ENTRADA DEL SERVIDOR PARA VALIDAR PAQUETES CURRICULARES (T4).
 *
 *   import { validarPaqueteCurricular } from "@/lib/ingesta/servidor";
 *   const r = await validarPaqueteCurricular({ paquete: textoJson, modo: "predeterminada" });
 *   if (r.estado === "validado" && r.ok) { … }
 *
 * Sólo valida: no guarda nada ni importa (eso es T6). Usar únicamente desde
 * código de servidor (rutas API, server actions, scripts) y siempre tras
 * comprobar la autorización de quien lo pide.
 *
 * La configuración se lee del entorno del servidor la primera vez (ver
 * `configuracion.ts`); la instancia comparte el límite de concurrencia.
 */

let instancia: ValidadorCurricular | null = null;

export function validarPaqueteCurricular(solicitud: SolicitudValidacion): Promise<ResultadoValidacion> {
  instancia ??= crearValidadorCurricular(leerConfiguracion(process.env, process.cwd()));
  return instancia(solicitud);
}

export type * from "./tipos.ts";
