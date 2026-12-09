// Marca de Next.js: si un componente de cliente importa este módulo, la
// compilación falla.
import "server-only";

import { crearAlmacenPrisma, type ClientePrismaImportacion } from "./almacen-prisma.ts";
import type { ContextoImportacion, OpcionesImportacion, ResultadoImportacion } from "./importacion-tipos.ts";
import { importarPaqueteCurricular } from "./importador.ts";
import { validarPaqueteCurricular } from "./servidor.ts";

/**
 * PUNTO DE ENTRADA DEL SERVIDOR PARA IMPORTAR UN PAQUETE CURRICULAR (T6).
 *
 *   const r = await importarPaqueteCurricularServidor(textoJson, contexto, prisma);
 *
 * NO está conectado a ninguna ruta, acción ni botón (eso es T7), y NO usa el
 * cliente global `@/lib/prisma`: quien llama pasa el cliente, que debe ser el
 * generado DESPUÉS de aplicar la migración del borrador (ingesta/bd_t5). El
 * cliente actual no encaja en `ClientePrismaImportacion` (lo comprueba
 * `qa/ingesta-tipos-prisma.mjs`), así que esto no compila contra él por error.
 *
 * `contexto` sale de la sesión del servidor (T7: `exigirSuperadmin()`), nunca
 * del cuerpo de la petición.
 */
export function importarPaqueteCurricularServidor(
  entrada: string | Uint8Array,
  contexto: ContextoImportacion,
  cliente: ClientePrismaImportacion,
  opciones: Partial<OpcionesImportacion> = {},
): Promise<ResultadoImportacion> {
  return importarPaqueteCurricular(
    entrada,
    contexto,
    {
      validar: validarPaqueteCurricular,
      almacen: crearAlmacenPrisma(cliente),
      // Registro operativo: sólo evento, código y hash (nunca contenido).
      registrar: (e) => console.info("[ingesta-t6]", e.evento, e.codigo, e.sha256 ?? "-"),
    },
    opciones,
  );
}

export type * from "./importacion-tipos.ts";
