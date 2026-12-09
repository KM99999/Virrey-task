// Marca de Next.js: si un componente de cliente importa este módulo, la
// compilación falla.
import "server-only";

import { prisma } from "@/lib/prisma";

import {
  ingestaHabilitada,
  type DependenciasRutaIngesta,
  type EventoAuditoriaIngesta,
  type UsuarioSesion,
} from "./admin-importacion.ts";
import type { AlmacenImportacion } from "./importacion-tipos.ts";
import { validarPaqueteCurricular } from "./servidor.ts";

/**
 * CABLEADO DEL SERVIDOR PARA LAS RUTAS /api/admin/ingesta/* (T7).
 *
 * - La bandera se lee del entorno DEL SERVIDOR en cada petición
 *   (`INGESTA_CURRICULAR_HABILITADA`); el navegador no la ve ni la cambia.
 * - El validador es el puente T4 (`validarPaqueteCurricular`): no hay un
 *   segundo validador.
 * - ALMACÉN: `null` A PROPÓSITO. El importador necesita las tablas del
 *   borrador de esquema (`PaqueteCurricular`, `paqueteId`…), que todavía NO
 *   están en `prisma/schema.prisma` ni en el cliente generado. Mientras tanto
 *   la previsualización funciona (valida y describe, sin escribir) y la
 *   importación responde 503 `persistencia_no_disponible`. Cuando el esquema
 *   esté aprobado, migrado y verificado en staging, la activación es una
 *   línea (ver ingesta/T7_IMPORTACION_ADMIN.md §9):
 *
 *       almacen: crearAlmacenPrisma(prisma),
 *
 *   Hoy esa línea no compila (el cliente actual no encaja en
 *   `ClientePrismaImportacion`), y así debe ser: nada de `as any` ni SQL a mano.
 * - Auditoría: `LogAuditoria` (ya existe). Sólo metadatos; nunca el paquete.
 */

const ALMACEN: AlmacenImportacion | null = null;

const ACCIONES: Record<string, string> = {
  "previsualizar:importable": "INGESTA_PREVISUALIZADA",
  "previsualizar:duplicado": "INGESTA_PREVISUALIZADA",
  "importar:importado": "INGESTA_IMPORTADA",
  "importar:duplicado": "INGESTA_SIN_CAMBIOS",
};

export function accionAuditoria(e: Pick<EventoAuditoriaIngesta, "operacion" | "estado">): string {
  return ACCIONES[`${e.operacion}:${e.estado}`] ?? (e.estado === "rechazado" ? "INGESTA_RECHAZADA" : "INGESTA_FALLIDA");
}

async function auditar(e: EventoAuditoriaIngesta): Promise<void> {
  await prisma.logAuditoria.create({
    data: {
      usuarioId: e.usuarioId,
      accion: accionAuditoria(e),
      entidad: "PaqueteCurricular",
      // El hash identifica el archivo sin guardar su contenido.
      entidadId: e.sha256 ?? "sin_hash",
      datosNuevos: {
        operacion: e.operacion,
        estado: e.estado,
        codigo: e.codigo,
        sha256: e.sha256,
        codigoPaquete: e.codigoPaquete,
        capituloId: e.capituloId,
        competenciaId: e.competenciaId,
        origenCapitulo: e.origenCapitulo,
        version: e.version,
        cuando: e.cuando.toISOString(),
      },
    },
  });
}

export function dependenciasIngesta(usuario: UsuarioSesion | null): DependenciasRutaIngesta {
  return {
    usuario,
    habilitada: ingestaHabilitada(process.env),
    validar: validarPaqueteCurricular,
    almacen: ALMACEN,
    auditar,
    // Registro operativo: sólo evento, código y hash (nunca contenido).
    registrar: (e) => console.info("[ingesta-t7]", e.evento, e.codigo, e.sha256 ?? "-"),
  };
}
