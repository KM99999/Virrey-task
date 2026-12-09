/**
 * T6 — `AlmacenImportacion` sobre Prisma (transacción interactiva).
 *
 * ⚠ REQUIERE EL ESQUEMA DEL BORRADOR (`ingesta/bd_t5/`) YA MIGRADO.
 * `prisma/schema.prisma` NO se ha cambiado en T6 a propósito: `vercel-build`
 * genera el cliente y aplica `prisma/migrations` en cada despliegue, y un
 * esquema con columnas que la base no tiene rompería las consultas de la app.
 * Por eso este adaptador se tipa contra `ClientePrismaImportacion` (la parte
 * del cliente que usa), y `qa/ingesta-tipos-prisma.mjs` comprueba, sin base de
 * datos, que el cliente GENERADO a partir del esquema del borrador encaja en
 * esa interfaz. Al adoptar la migración (T7), se le pasa el `prisma` de la app.
 *
 * Propiedad del contenido: TODO lo que se escribe aquí es catálogo maestro
 * (`institucionId: null`, `ambito: "MAESTRO"`), fijado en este archivo; los
 * `Datos*` no traen esos campos. Las actualizaciones (archivar, vigencia,
 * título) filtran SIEMPRE por `institucionId: null` y por paquete o clave.
 */

import type { EstadoContenido, Prisma } from "@prisma/client";

import {
  ErrorAlmacen,
  type AlmacenImportacion,
  type DatosAuditoria,
  type DatosEjercicio,
  type DatosIntento,
  type DatosNodo,
  type DatosPaquete,
  type DatosProcedimiento,
  type NodoExistente,
  type OperacionesTransaccion,
  type RestriccionUnica,
} from "./importacion-tipos.ts";

type Json = Prisma.InputJsonValue;
type Promesa<T> = PromiseLike<T>;

// Datos EXACTOS que se escriben (no `Record<string, unknown>`): así `tsc`
// compara campo a campo con el cliente generado del borrador.
type SinJson<T, K extends keyof T> = Omit<T, K> & { [P in K]: Json };
export type CrearPaquete = SinJson<DatosPaquete, "resumen" | "informe"> & { estado: "IMPORTADO"; vigente: false };
export type CrearIntento = SinJson<DatosIntento, "resumen" | "informe"> & { vigente: false };
export type CrearNodo = DatosNodo & { institucionId: null };
type ContenidoMaestro = { institucionId: null; ambito: "MAESTRO"; origen: "DETERMINISTA"; metadatos: Json };
export type CrearProcedimiento = Omit<DatosProcedimiento, "ruta" | "pasos" | "preguntas" | "informeVerificacion" | "metadatos"> &
  ContenidoMaestro & { pasos: Json; preguntas: Json; verificado: true; verificadoEn: Date; informeVerificacion: Json };
export type CrearEjercicio = Omit<DatosEjercicio, "ruta" | "parametros" | "informeValidacion" | "metadatos"> &
  ContenidoMaestro & { parametros: Json; validado: true; validadoEn: Date; informeValidacion: Json };

/** Lo que el adaptador usa del cliente de Prisma (con el esquema del borrador). */
export interface TransaccionPrismaImportacion {
  $executeRaw(consulta: TemplateStringsArray, ...valores: unknown[]): Promesa<number>;
  paqueteCurricular: {
    findFirst(args: {
      where: { capituloId: string; competenciaId: string; vigente: true };
      select: { id: true; version: true };
    }): Promesa<{ id: string; version: number | null } | null>;
    aggregate(args: {
      where: { capituloId: string; competenciaId: string; estado: "IMPORTADO" };
      _max: { version: true };
    }): Promesa<{ _max: { version: number | null } }>;
    create(args: { data: CrearPaquete; select: { id: true } }): Promesa<{ id: string }>;
    update(args: { where: { id: string }; data: { vigente: boolean; reemplazadoEn?: Date } }): Promesa<unknown>;
  };
  nodoConocimiento: {
    findUnique(args: {
      where: { clave: string };
      select: { id: true; institucionId: true; paqueteId: true; estado: true };
    }): Promesa<{ id: string; institucionId: string | null; paqueteId: string | null; estado: EstadoContenido } | null>;
    create(args: { data: CrearNodo; select: { id: true } }): Promesa<{ id: string }>;
    updateMany(args: { where: { id: string; institucionId: null; paqueteId: { not: null } }; data: { titulo: string } }): Promesa<{ count: number }>;
  };
  materia: {
    findUnique(args: { where: { codigo: string }; select: { id: true } }): Promesa<{ id: string } | null>;
  };
  procedimiento: {
    create(args: { data: CrearProcedimiento; select: { id: true } }): Promesa<{ id: string }>;
    updateMany(args: {
      where: { paqueteId: string; institucionId: null; ambito: "MAESTRO"; estado: EstadoContenido };
      data: { estado: "ARCHIVADO"; estadoAntesDeArchivar: EstadoContenido; archivadoEn: Date };
    }): Promesa<{ count: number }>;
  };
  ejercicio: {
    create(args: { data: CrearEjercicio; select: { id: true } }): Promesa<{ id: string }>;
    findMany(args: {
      where: { paqueteId: string; institucionId: null; ambito: "MAESTRO"; estado: { not: "ARCHIVADO" } };
      select: { id: true; estado: true; metadatos: true };
    }): Promesa<Array<{ id: string; estado: EstadoContenido; metadatos: Prisma.JsonValue }>>;
    update(args: { where: { id: string }; data: { estado: "ARCHIVADO"; metadatos: Json } }): Promesa<unknown>;
  };
  logAuditoria: {
    create(args: { data: { usuarioId: string; accion: string; entidad: string; entidadId: string; datosNuevos: Json } }): Promesa<unknown>;
  };
}

export interface ClientePrismaImportacion {
  paqueteCurricular: {
    findFirst(args: { where: { sha256: string; estado: "IMPORTADO" }; select: { id: true } }): Promesa<{ id: string } | null>;
    create(args: { data: CrearIntento; select: { id: true } }): Promesa<{ id: string }>;
  };
  $transaction<R>(fn: (tx: TransaccionPrismaImportacion) => Promise<R>, opciones: { maxWait: number; timeout: number }): Promise<R>;
}

/** Mismo margen que el precedente de `app/api/docente/archivo/route.ts`. */
export const OPCIONES_TRANSACCION = { maxWait: 10_000, timeout: 30_000 } as const;

/** Índices y restricciones conocidos → restricción del importador. */
export function restriccionDeP2002(target: unknown): RestriccionUnica {
  const t = (Array.isArray(target) ? target.join(",") : String(target ?? "")).toLowerCase();
  if (t.includes("sha256")) return "sha256_importado";
  if (t.includes("vigente_unico")) return "vigente_unico";
  if (t.includes("version")) return "version_unica";
  if (t.includes("capituloid")) return "vigente_unico";
  if (t.includes("clave")) return "clave_tema";
  if (t.includes("maestro_unico") || (t.includes("motor") && t.includes("enunciado"))) return "ejercicio_maestro";
  return "otra";
}

/** Traduce un error de Prisma sin propagar su mensaje (puede citar datos de otras filas). */
export function traducirErrorPrisma(e: unknown): unknown {
  if (e instanceof ErrorAlmacen) return e;
  const conocido = e as { code?: unknown; meta?: { target?: unknown } } | null;
  if (conocido && conocido.code === "P2002") return new ErrorAlmacen("unicidad", restriccionDeP2002(conocido.meta?.target));
  if (conocido && typeof conocido.code === "string" && /^P\d{4}$/.test(conocido.code)) return new ErrorAlmacen("otro", null);
  return e;
}

async function traducido<T>(fn: () => PromiseLike<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw traducirErrorPrisma(e);
  }
}

const MAESTRO = { institucionId: null, ambito: "MAESTRO" } as const;

function operaciones(tx: TransaccionPrismaImportacion): OperacionesTransaccion {
  return {
    async bloquearUnidad(clave) {
      // Bloqueo de aviso de TRANSACCIÓN: se libera solo al confirmar o revertir,
      // así que es compatible con el pooler de Supabase en modo transacción.
      // `$executeRaw` (y no `$queryRaw`): la función devuelve `void`.
      await traducido(() => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${clave}, 0))`);
    },
    async paqueteVigente(capituloId, competenciaId) {
      const p = await traducido(() =>
        tx.paqueteCurricular.findFirst({ where: { capituloId, competenciaId, vigente: true }, select: { id: true, version: true } }),
      );
      return p && p.version !== null ? { id: p.id, version: p.version } : p ? { id: p.id, version: 0 } : null;
    },
    async ultimaVersion(capituloId, competenciaId) {
      const r = await traducido(() =>
        tx.paqueteCurricular.aggregate({ where: { capituloId, competenciaId, estado: "IMPORTADO" }, _max: { version: true } }),
      );
      return r._max.version ?? 0;
    },
    async buscarNodoPorClave(clave): Promise<NodoExistente | null> {
      return traducido(() =>
        tx.nodoConocimiento.findUnique({ where: { clave }, select: { id: true, institucionId: true, paqueteId: true, estado: true } }),
      );
    },
    async materiaPorCodigo(codigo) {
      const m = await traducido(() => tx.materia.findUnique({ where: { codigo }, select: { id: true } }));
      return m?.id ?? null;
    },
    async crearPaquete(d: DatosPaquete) {
      const r = await traducido(() =>
        tx.paqueteCurricular.create({
          data: {
            ...d,
            resumen: d.resumen as Json,
            informe: d.informe as Json,
            estado: "IMPORTADO",
            vigente: false, // se marca al final, tras crear todo el contenido
          },
          select: { id: true },
        }),
      );
      return r.id;
    },
    async crearNodo(d: DatosNodo) {
      const r = await traducido(() =>
        tx.nodoConocimiento.create({ data: { ...d, institucionId: null }, select: { id: true } }),
      );
      return r.id;
    },
    async actualizarTituloNodo(nodoId, titulo) {
      await traducido(() =>
        tx.nodoConocimiento.updateMany({ where: { id: nodoId, institucionId: null, paqueteId: { not: null } }, data: { titulo } }),
      );
    },
    async crearProcedimiento(d: DatosProcedimiento) {
      const { ruta: _ruta, pasos, preguntas, informeVerificacion, metadatos, ...resto } = d;
      const r = await traducido(() =>
        tx.procedimiento.create({
          data: {
            ...resto,
            ...MAESTRO,
            origen: "DETERMINISTA",
            pasos: pasos as unknown as Json,
            preguntas: preguntas as unknown as Json,
            verificado: true,
            verificadoEn: new Date(),
            informeVerificacion: informeVerificacion as Json,
            metadatos: metadatos as Json,
          },
          select: { id: true },
        }),
      );
      return r.id;
    },
    async crearEjercicio(d: DatosEjercicio) {
      const { ruta: _ruta, parametros, informeValidacion, metadatos, ...resto } = d;
      const r = await traducido(() =>
        tx.ejercicio.create({
          data: {
            ...resto,
            ...MAESTRO,
            origen: "DETERMINISTA",
            parametros: parametros as unknown as Json,
            validado: true, // verificado por T1 (SymPy) al importar (R8)
            validadoEn: new Date(),
            informeValidacion: informeValidacion as Json,
            metadatos: metadatos as Json,
          },
          select: { id: true },
        }),
      );
      return r.id;
    },
    async archivarContenidoDePaquete(paqueteId, cuando) {
      let procedimientos = 0;
      for (const estado of ["BORRADOR", "PUBLICADO"] as const) {
        const r = await traducido(() =>
          tx.procedimiento.updateMany({
            where: { paqueteId, ...MAESTRO, estado },
            data: { estado: "ARCHIVADO", estadoAntesDeArchivar: estado, archivadoEn: cuando },
          }),
        );
        procedimientos += r.count;
      }
      // `Ejercicio` no tiene `estadoAntesDeArchivar`: se guarda en `metadatos`.
      const filas = await traducido(() =>
        tx.ejercicio.findMany({
          where: { paqueteId, ...MAESTRO, estado: { not: "ARCHIVADO" } },
          select: { id: true, estado: true, metadatos: true },
        }),
      );
      for (const f of filas) {
        const previos = f.metadatos && typeof f.metadatos === "object" && !Array.isArray(f.metadatos) ? f.metadatos : {};
        await traducido(() =>
          tx.ejercicio.update({
            where: { id: f.id },
            data: {
              estado: "ARCHIVADO",
              metadatos: { ...previos, ingestaArchivo: { estadoAntesDeArchivar: f.estado, archivadoEn: cuando.toISOString() } } as Json,
            },
          }),
        );
      }
      return { procedimientos, ejercicios: filas.length };
    },
    async retirarVigencia(paqueteId, cuando) {
      await traducido(() => tx.paqueteCurricular.update({ where: { id: paqueteId }, data: { vigente: false, reemplazadoEn: cuando } }));
    },
    async marcarVigente(paqueteId) {
      await traducido(() => tx.paqueteCurricular.update({ where: { id: paqueteId }, data: { vigente: true } }));
    },
    async auditar(d: DatosAuditoria) {
      await traducido(() =>
        tx.logAuditoria.create({
          data: { usuarioId: d.usuarioId, accion: d.accion, entidad: "PaqueteCurricular", entidadId: d.paqueteId, datosNuevos: d.datos as Json },
        }),
      );
    },
  };
}

export function crearAlmacenPrisma(cliente: ClientePrismaImportacion): AlmacenImportacion {
  return {
    async buscarImportadoPorSha(sha256) {
      return traducido(() => cliente.paqueteCurricular.findFirst({ where: { sha256, estado: "IMPORTADO" }, select: { id: true } }));
    },
    async registrarIntento(d: DatosIntento) {
      const r = await traducido(() =>
        cliente.paqueteCurricular.create({
          data: { ...d, resumen: d.resumen as Json, informe: d.informe as Json, vigente: false },
          select: { id: true },
        }),
      );
      return r.id;
    },
    async transaccion(fn) {
      try {
        return await cliente.$transaction((tx) => fn(operaciones(tx)), OPCIONES_TRANSACCION);
      } catch (e) {
        throw traducirErrorPrisma(e);
      }
    },
  };
}
