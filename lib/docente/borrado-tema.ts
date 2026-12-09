import type { AmbitoContenido } from "@prisma/client";

import type { Autorizacion } from "./api";
import { puedeEscribirEjercicio } from "./bancos";
import { esContenidoImportado } from "./importado";

/**
 * R7 — QUÉ SE LLEVA POR DELANTE BORRAR UN TEMA.
 *
 * Borrar un tema borra también sus ejercicios (la relación es SetNull: sin
 * borrarlos quedarían huérfanos). Por eso el borrado del tema sólo procede si
 * quien borra podría borrar CADA UNO de esos ejercicios por separado, y nada
 * más se queda colgando:
 *
 *   · banco privado de OTRO docente → nunca (HITO 1);
 *   · contenido curricular IMPORTADO (en cualquier estado) → nunca: lo gestiona
 *     la importación (corrección o descarte), no un borrado en bloque;
 *   · catálogo que quien borra no puede escribir (catálogo base para un
 *     docente, catálogo de otro colegio) → nunca;
 *   · procedimientos y fichas de método del tema → no se borran ni se dejan
 *     sin tema (SetNull los dejaría huérfanos: ambos exigen tema al crearse).
 *     Hay que moverlos o borrarlos antes, o archivar el tema.
 *
 * Lo demás —el banco propio y el catálogo que quien borra puede escribir (el
 * de su colegio, HITO 4; todo, si es SUPERADMIN)— se borra como siempre.
 *
 * Los mensajes no nombran ni cuentan contenido ajeno: sólo dicen que existe.
 */

export interface EjercicioDelTema {
  id: string;
  ambito: AmbitoContenido;
  autorId: string | null;
  institucionId: string | null;
  metadatos: unknown;
  informeValidacion: unknown;
}

export function motivoParaNoBorrarTema(
  quien: Autorizacion,
  titulo: string,
  ejercicios: readonly EjercicioDelTema[],
  dependientes: { procedimientos: number; fichas: number },
): string | null {
  const archivalo = "Archívalo: se retira del temario y el contenido se conserva.";
  if (ejercicios.some((e) => e.ambito === "DOCENTE" && e.autorId !== quien.usuarioId)) {
    return `"${titulo}" contiene ejercicios del banco privado de otros docentes y no se puede borrar. Archívalo: se retira del temario y su trabajo se conserva.`;
  }
  if (ejercicios.some((e) => esContenidoImportado(e))) {
    return `"${titulo}" contiene ejercicios de la importación curricular y no se puede borrar con ellos: se gestionan desde la importación. ${archivalo}`;
  }
  if (ejercicios.some((e) => !puedeEscribirEjercicio(quien, e))) {
    return `"${titulo}" contiene ejercicios del catálogo que no puedes borrar. ${archivalo}`;
  }
  const { procedimientos, fichas } = dependientes;
  if (procedimientos > 0 || fichas > 0) {
    // Sin números: pueden incluir los privados de otros docentes.
    const partes = [procedimientos > 0 ? "procedimientos" : null, fichas > 0 ? "fichas de método" : null].filter(Boolean);
    return `"${titulo}" tiene ${partes.join(" y ")} asociados. Muévelos o bórralos antes, o archiva el tema.`;
  }
  return null;
}
