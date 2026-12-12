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
  type DatosActualizacionEjercicio,
  type DatosAuditoria,
  type DatosEjercicio,
  type DatosMiembro,
  type DatosIntento,
  type DatosNodo,
  type DatosPaquete,
  type DatosProcedimiento,
  type EjercicioExistente,
  type MiembroPaquete,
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
export type CrearEjercicio = Omit<DatosEjercicio, "ruta" | "parametros" | "pasos" | "informeValidacion" | "metadatos"> &
  ContenidoMaestro & { parametros: Json; pasos: Json; validado: true; validadoEn: Date; informeValidacion: Json };
export type ActualizarEjercicio = Omit<DatosActualizacionEjercicio["datos"], "ruta" | "parametros" | "pasos" | "informeValidacion" | "metadatos"> & {
  parametros: Json;
  pasos: Json;
  validado: true;
  validadoEn: Date;
  informeValidacion: Json;
  metadatos: Json;
  version?: { increment: 1 };
};
export type CrearMiembro = Omit<DatosMiembro, "contenido"> & { contenido: Json };

const SELECCION_EXISTENTE = {
  id: true,
  paqueteId: true,
  motor: true,
  nivel: true,
  enunciado: true,
  respuestaCorrecta: true,
  plantilla: true,
  parametros: true,
  respuestaFormula: true,
  pasos: true,
  pistas: true,
  capacidadCneb: true,
  imagenUrl: true,
  estado: true,
  version: true,
  metadatos: true,
} as const;
type FilaExistente = Omit<EjercicioExistente, "paqueteId" | "parametros" | "pasos" | "metadatos"> & {
  paqueteId: string | null;
  parametros: Prisma.JsonValue;
  pasos: Prisma.JsonValue;
  metadatos: Prisma.JsonValue;
};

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
    // S2: la corrección pendiente (IMPORTADA, ni vigente ni reemplazada). `findMany`
    // y no un segundo `findFirst`: Prisma no encaja con firmas sobrecargadas.
    findMany(args: {
      where: { capituloId: string; competenciaId: string; estado: "IMPORTADO"; vigente: false; reemplazadoEn: null };
      select: { id: true; version: true; sha256: true; tema: true };
      orderBy: { version: "desc" };
      take: 1;
    }): Promesa<Array<{ id: string; version: number | null; sha256: string; tema: string | null }>>;
    create(args: { data: CrearPaquete; select: { id: true } }): Promesa<{ id: string }>;
    update(args: { where: { id: string }; data: { vigente: boolean; reemplazadoEn?: Date } }): Promesa<unknown>;
    // S2: descartar una corrección pendiente (sólo si sigue pendiente).
    updateMany(args: {
      where: { id: string; estado: "IMPORTADO"; vigente: false; reemplazadoEn: null };
      data: { estado: "RECHAZADO" };
    }): Promesa<{ count: number }>;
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
    // Archivar (con estado previo y fecha) o, S2, publicar los de una corrección.
    // Una sola firma: Prisma no encaja con firmas sobrecargadas.
    updateMany(args: {
      where: { paqueteId: string; institucionId: null; ambito: "MAESTRO"; estado: EstadoContenido };
      data: { estado: EstadoContenido; estadoAntesDeArchivar?: EstadoContenido; archivadoEn?: Date };
    }): Promesa<{ count: number }>;
  };
  ejercicio: {
    create(args: { data: CrearEjercicio; select: { id: true } }): Promesa<{ id: string }>;
    findMany(args: {
      where: {
        nodoId: string;
        institucionId: null;
        ambito: "MAESTRO";
        paqueteId: { not: null };
        paquete: { is: { capituloId: string; competenciaId: string } };
      };
      select: typeof SELECCION_EXISTENTE;
    }): Promesa<FilaExistente[]>;
    update(args: { where: { id: string }; data: { estado: "ARCHIVADO"; metadatos: Json } }): Promesa<unknown>;
    updateMany(args: {
      where: { id: string; institucionId: null; ambito: "MAESTRO"; paqueteId: { not: null } };
      data: ActualizarEjercicio;
    }): Promesa<{ count: number }>;
  };
  ejercicioVersion: {
    create(args: {
      data: {
        ejercicioId: string;
        version: number;
        enunciado: string;
        respuestaCorrecta: string;
        pasos: Json;
        pistas: string[];
        imagenUrl: string | null;
        creadoPorId: string;
      };
    }): Promesa<unknown>;
  };
  paqueteEjercicio: {
    create(args: { data: CrearMiembro; select: { id: true } }): Promesa<{ id: string }>;
    findMany(args: {
      where: { paqueteId: string };
      select: { ejercicioId: true; ruta: true; accion: true; versionEjercicio: true; contenido: true };
      orderBy: { ruta: "asc" };
    }): Promesa<Array<{ ejercicioId: string | null; ruta: string; accion: MiembroPaquete["accion"]; versionEjercicio: number; contenido: unknown }>>;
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
  // `ejercicio_versiones (ejercicioId, version)` y la pertenencia no son de la unidad.
  if (t.includes("ejercicioid") || t.includes("ruta")) return "otra";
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
      const { ruta: _ruta, parametros, pasos, informeValidacion, metadatos, ...resto } = d;
      const r = await traducido(() =>
        tx.ejercicio.create({
          data: {
            ...resto,
            ...MAESTRO,
            origen: "DETERMINISTA",
            parametros: parametros as unknown as Json,
            pasos: pasos as unknown as Json,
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
    async ejerciciosDeUnidad(nodoId, capituloId, competenciaId): Promise<EjercicioExistente[]> {
      // Sólo lo IMPORTADO por paquetes de ESTA unidad, en su tema y del catálogo
      // maestro: nunca la semilla (paqueteId null) ni un colegio.
      const filas = await traducido(() =>
        tx.ejercicio.findMany({
          where: { nodoId, ...MAESTRO, paqueteId: { not: null }, paquete: { is: { capituloId, competenciaId } } },
          select: SELECCION_EXISTENTE,
        }),
      );
      return filas.map((f) => ({ ...f, paqueteId: f.paqueteId as string }));
    },
    async actualizarEjercicio(ejercicioId, cambio: DatosActualizacionEjercicio) {
      const { ruta: _ruta, parametros, pasos, informeValidacion, metadatos, ...resto } = cambio.datos;
      if (cambio.anterior) {
        // Igual que PATCH /api/docente/ejercicios/[id]: la versión reemplazada
        // queda en el historial antes de editar.
        const a = cambio.anterior;
        await traducido(() =>
          tx.ejercicioVersion.create({
            data: {
              ejercicioId,
              version: a.version,
              enunciado: a.enunciado,
              respuestaCorrecta: a.respuestaCorrecta,
              pasos: (a.pasos ?? []) as Json,
              pistas: a.pistas,
              imagenUrl: a.imagenUrl,
              creadoPorId: cambio.autorId,
            },
          }),
        );
      }
      const r = await traducido(() =>
        tx.ejercicio.updateMany({
          // Defensa en profundidad: sólo una fila importada del catálogo maestro.
          where: { id: ejercicioId, ...MAESTRO, paqueteId: { not: null } },
          data: {
            ...resto,
            parametros: parametros as unknown as Json,
            pasos: pasos as unknown as Json,
            validado: true,
            validadoEn: new Date(),
            informeValidacion: informeValidacion as Json,
            metadatos: metadatos as Json,
            ...(cambio.anterior ? { version: { increment: 1 } } : {}),
          },
        }),
      );
      if (r.count !== 1) throw new ErrorAlmacen("otro", null, "el ejercicio a actualizar ya no es de la unidad");
      return cambio.anterior ? cambio.anterior.version + 1 : cambio.versionActual;
    },
    async archivarEjercicios(filas, cuando) {
      // Las filas salen de `ejerciciosDeUnidad` en ESTA transacción (ya filtradas
      // por unidad y catálogo maestro, bajo el bloqueo de la unidad).
      // `Ejercicio` no tiene `estadoAntesDeArchivar`: se guarda en `metadatos`.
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
      return filas.length;
    },
    async registrarMiembro(d: DatosMiembro) {
      await traducido(() =>
        tx.paqueteEjercicio.create({ data: { ...d, contenido: d.contenido as Json }, select: { id: true } }),
      );
    },
    async archivarProcedimientosDePaquete(paqueteId, cuando) {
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
      return procedimientos;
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
    async correccionPendiente(capituloId, competenciaId) {
      const [p] = await traducido(() =>
        tx.paqueteCurricular.findMany({
          where: { capituloId, competenciaId, estado: "IMPORTADO", vigente: false, reemplazadoEn: null },
          select: { id: true, version: true, sha256: true, tema: true },
          orderBy: { version: "desc" },
          take: 1,
        }),
      );
      return p ? { id: p.id, version: p.version ?? 0, sha256: p.sha256, tema: p.tema ?? "" } : null;
    },
    async miembrosDePaquete(paqueteId): Promise<MiembroPaquete[]> {
      const filas = await traducido(() =>
        tx.paqueteEjercicio.findMany({
          where: { paqueteId },
          select: { ejercicioId: true, ruta: true, accion: true, versionEjercicio: true, contenido: true },
          orderBy: { ruta: "asc" },
        }),
      );
      return filas.map((f) => ({ ...f, contenido: (f.contenido ?? {}) as Record<string, unknown> }));
    },
    async publicarProcedimientosDePaquete(paqueteId, estado) {
      const r = await traducido(() =>
        tx.procedimiento.updateMany({ where: { paqueteId, ...MAESTRO, estado: "BORRADOR" }, data: { estado } }),
      );
      return r.count;
    },
    async descartarPaquete(paqueteId) {
      const r = await traducido(() =>
        tx.paqueteCurricular.updateMany({
          where: { id: paqueteId, estado: "IMPORTADO", vigente: false, reemplazadoEn: null },
          data: { estado: "RECHAZADO" },
        }),
      );
      if (r.count !== 1) throw new ErrorAlmacen("otro", null, "la corrección ya no está pendiente");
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
