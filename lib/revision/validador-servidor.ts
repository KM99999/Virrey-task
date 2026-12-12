import "server-only";

import { leerConfiguracion } from "@/lib/ingesta/configuracion";
import { crearValidadorCurricular, type ValidadorCurricular } from "@/lib/ingesta/puente";
import type { ResultadoValidacion, SolicitudValidacion } from "@/lib/ingesta/tipos";

/**
 * El validador real (puente T4 → Python T1–T3) con el catálogo SINTÉTICO de
 * demostración, fijado aquí en el código: ninguna petición elige catálogo,
 * intérprete ni archivo. El resto de la configuración (intérprete, límites)
 * es la del servidor. Sin Python disponible, el puente devuelve
 * `fallo_ejecucion` y la pantalla lo muestra como «no disponible».
 *
 * Siempre LOCAL: el servicio remoto (T14, `INGESTA_VALIDADOR_URL`) valida con
 * el catálogo real del cliente, no con el sintético, así que la demostración
 * no lo usa.
 */
export const CATALOGO_DEMOSTRACION = "ingesta/demo-catalogo-sintetico.json";

let instancia: ValidadorCurricular | null = null;

export function validarDemostracion(s: SolicitudValidacion): Promise<ResultadoValidacion> {
  instancia ??= crearValidadorCurricular(
    leerConfiguracion(
      { ...process.env, INGESTA_CATALOGO_CNEB: CATALOGO_DEMOSTRACION, INGESTA_VALIDADOR_URL: undefined, INGESTA_VALIDADOR_TOKEN: undefined },
      process.cwd(),
    ),
  );
  return instancia(s);
}
