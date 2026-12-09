/**
 * T6 — Núcleo del importador curricular v2.2 (servidor).
 *
 *   importarPaqueteCurricular(entrada, contexto, deps, opciones?) → ResultadoImportacion
 *
 * Secuencia (ingesta/T6_IMPORTADOR.md §2):
 *
 *   1. contexto: sólo SUPERADMIN, sin colegio, con id de usuario válido
 *   2. bytes ≤ maxBytes · sha256 de los bytes EXACTOS
 *   3. ¿ya IMPORTADO ese sha256? → «duplicado» (sin tocar nada)
 *   4. validación T1–T3 por el puente T4 (FUERA de la transacción)
 *   5. el sha256 del informe debe ser el de los bytes
 *   6. lectura estructural de esos mismos bytes
 *   7. identidad (D2: capitulo_id oficial verificado o clave derivada
 *      determinista, según el catálogo + competencia_id) y motor (N1)
 *   8. correspondencia con los modelos de la app (pura, sin BD)
 *   9. UNA transacción: bloqueo de la unidad → versión nueva → contenido
 *      (ejercicios REconciliados con los de la unidad, T6.1 · B6) → archivar
 *      lo que la versión anterior tenía y ésta no → marcar vigente → auditoría
 *  10. fuera de la transacción: registro RECHAZADO/FALLIDO si no se importó
 *
 * No depende de Next, Prisma ni `server-only`: recibe sus dependencias
 * (validador y almacén) para poder probarse sin base de datos. El cableado de
 * servidor está en `importador-servidor.ts`.
 */

import { createHash } from "node:crypto";

import { MAX_ENTRADA_MOTOR } from "./configuracion.ts";
import { claveDeUnidad, resolverIdentidad } from "./identidad.ts";
import {
  ErrorAlmacen,
  type CambiosEjercicios,
  type CodigoImportacion,
  type ConteosImportacion,
  type ContextoImportacion,
  type DatosIntento,
  type DependenciasImportador,
  type HallazgoImportacion,
  type IdentidadUnidad,
  type AlmacenImportacion,
  type OpcionesImportacion,
  type ResultadoImportacion,
  type ResultadoPrevisualizacion,
} from "./importacion-tipos.ts";
import { leerPaquete } from "./lectura.ts";
import { mapearPaquete, type PlanImportacion } from "./mapeo.ts";
import { resolverMotor } from "./motores.ts";
import { reconciliarEjercicios } from "./reconciliacion.ts";
import type { ResultadoValidado } from "./tipos.ts";
import type { Tema } from "@prisma/client";

export const OPCIONES_POR_DEFECTO: Readonly<OpcionesImportacion> = Object.freeze({
  politicaLote: "revertir", // D6 pendiente: lo más seguro
  modo: "predeterminada",
  maxBytes: MAX_ENTRADA_MOTOR,
  estadoInicial: "BORRADOR", // N3 pendiente: revisión del SUPERADMIN antes de publicar
  codigoMateria: "MAT",
});

const PATRON_USUARIO = /^[A-Za-z0-9_-]{1,64}$/;
const SIN_CONTEOS: ConteosImportacion = { metodos: 0, procedimientos: 0, ejercicios: 0, omitidos: 0 };

/** Error interno que aborta la transacción con un código ya decidido. */
class AbortoImportacion extends Error {
  readonly codigo: CodigoImportacion;
  readonly ruta: string;
  readonly reintentable: boolean;
  constructor(codigo: CodigoImportacion, ruta: string, mensaje: string, reintentable = false) {
    super(mensaje);
    this.codigo = codigo;
    this.ruta = ruta;
    this.reintentable = reintentable;
  }
}

function validarOpciones(o: OpcionesImportacion): string | null {
  if (o.politicaLote !== "revertir" && o.politicaLote !== "omitir_items") return "politicaLote";
  if (o.modo !== "predeterminada" && o.modo !== "estricta") return "modo";
  if (!Number.isInteger(o.maxBytes) || o.maxBytes < 1024 || o.maxBytes > MAX_ENTRADA_MOTOR) return "maxBytes";
  if (o.estadoInicial !== "BORRADOR" && o.estadoInicial !== "PUBLICADO") return "estadoInicial";
  if (!/^[A-Za-z0-9_-]{2,24}$/.test(o.codigoMateria)) return "codigoMateria";
  return null;
}

function aBytes(entrada: unknown): Uint8Array | null {
  if (typeof entrada === "string") return new TextEncoder().encode(entrada);
  if (entrada instanceof Uint8Array) return entrada;
  return null; // un objeto ya decodificado no sirve: el sha256 es de los BYTES del archivo
}

function hallazgosT3(r: ResultadoValidado, cuales: "errores" | "advertencias"): HallazgoImportacion[] {
  return r[cuales].map((h) => ({ codigo: h.codigo, ruta: h.ruta, mensaje: h.mensaje, componente: h.componente }));
}

/** Lo que deja listo `preparar` (pasos 1–8) para persistir o para previsualizar. */
interface Preparado {
  sha256: string;
  identidad: IdentidadUnidad;
  motor: Tema | null;
  motorFuente: string | null;
  plan: PlanImportacion;
  informe: ResultadoValidado;
  codigoPaquete: string;
  tema: string;
  tieneMotor: boolean;
  motorId: string | null;
}

/** Estado compartido por los pasos y su forma de cerrar con un resultado. */
interface Ejecucion {
  sha256: string | null;
  identidad: IdentidadUnidad | null;
  motor: Tema | null;
  advertencias: HallazgoImportacion[];
  informe: ResultadoValidado | null;
  resultado: (
    estado: ResultadoImportacion["estado"],
    codigo: CodigoImportacion | null,
    mensaje: string,
    extra?: Partial<ResultadoImportacion>,
  ) => ResultadoImportacion;
  registrar: (
    estado: DatosIntento["estado"],
    codigo: CodigoImportacion,
    errores: HallazgoImportacion[],
    extra?: { codigoPaquete?: string | null; resumen?: Record<string, unknown> },
  ) => Promise<string | null>;
}

/**
 * Pasos 1–8 (sin transacción). `persistirIntentos = false` (previsualización):
 * no registra NADA en la base —ni intentos RECHAZADO/FALLIDO— y, sin almacén,
 * se salta el atajo del duplicado.
 */
async function preparar(
  entrada: string | Uint8Array,
  contexto: ContextoImportacion,
  deps: { validar: DependenciasImportador["validar"]; almacen: AlmacenImportacion | null; registrar?: DependenciasImportador["registrar"] },
  opcionesParciales: Partial<OpcionesImportacion>,
  persistirIntentos: boolean,
): Promise<{ ex: Ejecucion; opciones: OpcionesImportacion } & ({ fin: ResultadoImportacion } | { fin: null; listo: Preparado })> {
  const opciones: OpcionesImportacion = { ...OPCIONES_POR_DEFECTO, ...opcionesParciales };
  const ex: Ejecucion = {
    sha256: null,
    identidad: null,
    motor: null,
    advertencias: [],
    informe: null,
    resultado: (estado, codigo, mensaje, extra = {}) => ({
      estado,
      codigo,
      mensaje,
      paqueteId: null,
      sha256: ex.sha256,
      identidad: ex.identidad,
      version: null,
      versionAnteriorId: null,
      motor: ex.motor,
      conteos: SIN_CONTEOS,
      cambiosEjercicios: null,
      errores: [],
      advertencias: ex.advertencias,
      reintentable: false,
      ...extra,
    }),
    /** Registra el intento fuera de la transacción; si eso también falla, no se oculta el motivo original. */
    registrar: async (estado, codigo, errores, extra = {}) => {
      deps.registrar?.({ evento: estado === "RECHAZADO" ? "importacion_rechazada" : "importacion_fallida", codigo, sha256: ex.sha256 });
      if (ex.sha256 === null || !persistirIntentos || deps.almacen === null) return null;
      try {
        return await deps.almacen.registrarIntento({
          sha256: ex.sha256,
          estado,
          codigoPaquete: extra.codigoPaquete ?? null,
          capituloId: ex.identidad?.capituloId ?? null,
          competenciaId: ex.identidad?.competenciaId ?? null,
          resumen: { codigo, origenCapitulo: ex.identidad?.origen ?? null, ...(extra.resumen ?? {}) },
          informe: { errores, advertencias: ex.advertencias },
          importadoPorId: contexto.usuarioId,
        });
      } catch {
        deps.registrar?.({ evento: "registro_intento_fallido", codigo, sha256: ex.sha256 });
        return null;
      }
    },
  };
  const fin = (r: ResultadoImportacion) => ({ ex, opciones, fin: r });
  const rechazar = async (codigo: CodigoImportacion, errores: HallazgoImportacion[], codigoPaquete: string | null = null) => {
    const paqueteId = await ex.registrar("RECHAZADO", codigo, errores, { codigoPaquete });
    return fin(ex.resultado("rechazado", codigo, errores[0]?.mensaje ?? "paquete rechazado", { paqueteId, errores }));
  };

  // ── 1. Configuración y contexto (sin registrar: no hay a quién atribuirlo) ──
  const opcionMala = validarOpciones(opciones);
  if (opcionMala) return fin(ex.resultado("rechazado", "configuracion_invalida", `opción de importación no válida: ${opcionMala}`));
  if (!contexto || typeof contexto.usuarioId !== "string" || !PATRON_USUARIO.test(contexto.usuarioId)) {
    return fin(ex.resultado("rechazado", "contexto_invalido", "falta un usuario válido en el contexto de importación"));
  }
  if (contexto.rol !== "SUPERADMIN") {
    return fin(ex.resultado("rechazado", "no_autorizado", "sólo el administrador de la plataforma importa al catálogo maestro"));
  }
  if (contexto.institucionId !== null) {
    // El catálogo maestro no pertenece a ningún colegio: un contexto con colegio es un error de cableado.
    return fin(ex.resultado("rechazado", "no_autorizado", "la importación al catálogo maestro no admite un colegio en el contexto"));
  }

  // ── 2. Bytes y hash ──
  const bytes = aBytes(entrada);
  if (!bytes) return fin(ex.resultado("rechazado", "entrada_invalida", "el paquete debe llegar como texto o bytes del archivo"));
  if (bytes.byteLength > opciones.maxBytes) {
    return fin(ex.resultado("rechazado", "entrada_demasiado_grande", "el paquete supera el tamaño máximo"));
  }
  ex.sha256 = createHash("sha256").update(bytes).digest("hex");

  // ── 3. Duplicado exacto (atajo; la garantía es el índice único parcial) ──
  const previo = deps.almacen ? await deps.almacen.buscarImportadoPorSha(ex.sha256) : null;
  if (previo) {
    return fin(ex.resultado("duplicado", "paquete_ya_importado", "este archivo exacto ya está importado", { paqueteId: previo.id }));
  }

  // ── 4–5. Validación T1–T3 (puente T4), fuera de cualquier transacción ──
  const v = await deps.validar({ paquete: bytes, modo: opciones.modo, ajustes: { politicaLote: opciones.politicaLote } });
  if (v.estado === "fallo_ejecucion") {
    const errores = [{ codigo: v.fallo.tipo, ruta: "$", mensaje: v.fallo.mensaje, componente: "T6" as const }];
    // Un fallo reintentable (ocupado, tiempo) no se registra: no dice nada del paquete.
    const paqueteId = v.fallo.reintentable ? null : await ex.registrar("FALLIDO", "validacion_no_disponible", errores);
    return fin(ex.resultado("fallido", "validacion_no_disponible", v.fallo.mensaje, { paqueteId, errores, reintentable: v.fallo.reintentable }));
  }
  if (v.estado === "entrada_invalida") {
    return rechazar("entrada_invalida", v.errores.map((h) => ({ codigo: h.codigo, ruta: h.ruta, mensaje: h.mensaje, componente: h.componente })));
  }
  ex.informe = v;
  ex.advertencias = hallazgosT3(v, "advertencias");
  if (v.sha256 !== ex.sha256) {
    const errores = [{ codigo: "sha256_discrepante", ruta: "$", mensaje: "el informe no corresponde a estos bytes", componente: "T6" as const }];
    const paqueteId = await ex.registrar("FALLIDO", "sha256_discrepante", errores);
    return fin(ex.resultado("fallido", "sha256_discrepante", errores[0].mensaje, { paqueteId, errores }));
  }
  if (!v.importable || (opciones.politicaLote === "revertir" && !v.ok)) {
    return rechazar("validacion_con_errores", hallazgosT3(v, "errores"), v.identificacion.codigoPaquete);
  }

  // ── 6. Lectura estructural de los MISMOS bytes ──
  const lectura = leerPaquete(bytes);
  if (!lectura.ok) {
    return rechazar("estructura_invalida", lectura.errores.map((e) => ({ codigo: "estructura_invalida", ruta: e.ruta, mensaje: e.mensaje, componente: "T6" as const })));
  }
  const paquete = lectura.paquete;
  const codigoPaquete = paquete.metadata_catalogo.codigo_paquete;
  // Catálogo maestro (R5): T3 ya lo exige; aquí se comprueba otra vez.
  if (paquete.metadata_catalogo.es_catalogo_maestro !== true || paquete.metadata_catalogo.institucion_id !== null) {
    return rechazar("institucion_no_admitida", [{ codigo: "institucion_no_admitida", ruta: "$.metadata_catalogo", mensaje: "sólo se importa al catálogo maestro", componente: "T6" }], codigoPaquete);
  }

  // ── 7. Identidad (D2/D4) y motor (N1) ──
  const ident = resolverIdentidad(
    {
      capituloId: paquete.metadata_catalogo.capitulo_id,
      etapa: paquete.unidad.etapa,
      grado: paquete.unidad.grado_minimo,
      rama: paquete.unidad.rama_disciplinaria,
      tema: paquete.unidad.tema,
    },
    v,
  );
  if (!ident.ok) {
    return rechazar(ident.codigo, [{ codigo: ident.codigo, ruta: ident.ruta, mensaje: ident.mensaje, componente: "T6" }], codigoPaquete);
  }
  ex.identidad = ident.identidad;
  const resolucion = resolverMotor(paquete.unidad.tiene_motor, paquete.unidad.motor_id);
  if (!resolucion.ok) {
    return rechazar(resolucion.codigo, [{ codigo: resolucion.codigo, ruta: "$.unidad.motor_id", mensaje: resolucion.mensaje, componente: "T6" }], codigoPaquete);
  }
  ex.motor = resolucion.motor;

  // ── 8. Correspondencia con los modelos (pura) ──
  const omitidos = opciones.politicaLote === "omitir_items" ? new Set(v.itemsInvalidos) : new Set<string>();
  const mapeo = mapearPaquete({ paquete, identificacion: v.identificacion, motor: ex.motor, omitidos });
  if (!mapeo.ok) {
    return rechazar(mapeo.errores[0].codigo as CodigoImportacion, mapeo.errores, codigoPaquete);
  }

  return {
    ex,
    opciones,
    fin: null,
    listo: {
      sha256: ex.sha256,
      identidad: ex.identidad,
      motor: ex.motor,
      motorFuente: resolucion.fuente,
      plan: mapeo.plan,
      informe: v,
      codigoPaquete,
      tema: paquete.unidad.tema,
      tieneMotor: paquete.unidad.tiene_motor,
      motorId: paquete.unidad.motor_id,
    },
  };
}

const conteosDe = (plan: PlanImportacion): ConteosImportacion => ({
  metodos: plan.metodos.length,
  procedimientos: plan.procedimientos.length,
  ejercicios: plan.ejercicios.length,
  omitidos: plan.omitidos,
});

export async function importarPaqueteCurricular(
  entrada: string | Uint8Array,
  contexto: ContextoImportacion,
  deps: DependenciasImportador,
  opcionesParciales: Partial<OpcionesImportacion> = {},
): Promise<ResultadoImportacion> {
  const ahora = deps.ahora ?? (() => new Date());
  const p = await preparar(entrada, contexto, deps, opcionesParciales, true);
  if (p.fin) return p.fin;
  const { ex, opciones } = p;
  const { sha256, plan } = p.listo;

  // ── 9. Transacción ──
  try {
    const hecho = await deps.almacen.transaccion((tx) =>
      persistir(tx, plan, {
        sha256,
        identidad: p.listo.identidad,
        motor: p.listo.motor,
        motorFuente: p.listo.motorFuente,
        contexto,
        opciones,
        cuando: ahora(),
        informe: p.listo.informe,
      }),
    );
    deps.registrar?.({ evento: "importacion_confirmada", codigo: "importado", sha256 });
    return ex.resultado("importado", null, "paquete importado", {
      paqueteId: hecho.paqueteId,
      version: hecho.version,
      versionAnteriorId: hecho.versionAnteriorId,
      conteos: conteosDe(plan),
      cambiosEjercicios: hecho.cambios,
    });
  } catch (e) {
    const { codigo, ruta, mensaje, reintentable } = traducirError(e);
    if (codigo === "paquete_ya_importado") {
      // Otra importación del MISMO archivo ganó la carrera: no es un fallo.
      const ganador = await deps.almacen.buscarImportadoPorSha(sha256);
      return ex.resultado("duplicado", codigo, "este archivo exacto ya está importado", { paqueteId: ganador?.id ?? null });
    }
    const errores = [{ codigo, ruta, mensaje, componente: "T6" as const }];
    const paqueteId = await ex.registrar("FALLIDO", codigo, errores, { codigoPaquete: p.listo.codigoPaquete });
    return ex.resultado("fallido", codigo, mensaje, { paqueteId, errores, reintentable });
  }
}

// ── Previsualización (T7) ───────────────────────────────────────────────────

/**
 * T7 · Los pasos 1–8 del importador SIN escribir nada: ni contenido, ni
 * versión, ni intento RECHAZADO/FALLIDO, ni auditoría. Con almacén, además,
 * lee (sin bloquear ni escribir) qué haría la importación con la unidad.
 * Sin almacén (persistencia aún no disponible), el efecto es «desconocido».
 *
 * Es una vista previa: la importación vuelve a validar los bytes de cero.
 */
export async function previsualizarPaqueteCurricular(
  entrada: string | Uint8Array,
  contexto: ContextoImportacion,
  deps: { validar: DependenciasImportador["validar"]; almacen: AlmacenImportacion | null; registrar?: DependenciasImportador["registrar"] },
  opcionesParciales: Partial<OpcionesImportacion> = {},
): Promise<ResultadoPrevisualizacion> {
  const p = await preparar(entrada, contexto, deps, opcionesParciales, false);
  const v = p.ex.informe;
  const base = (r: ResultadoImportacion): ResultadoPrevisualizacion => ({
    estado: r.estado === "importado" ? "importable" : r.estado,
    codigo: r.codigo,
    mensaje: r.mensaje,
    sha256: r.sha256,
    reintentable: r.reintentable,
    identidad: r.identidad,
    unidad: v
      ? {
          codigoPaquete: v.identificacion.codigoPaquete,
          etapa: v.identificacion.etapa,
          grado: v.identificacion.grado,
          ciclo: v.identificacion.ciclo,
          rama: v.identificacion.rama,
          tema: p.fin ? null : p.listo.tema,
        }
      : null,
    motor: p.fin ? null : { tieneMotor: p.listo.tieneMotor, motorId: p.listo.motorId, motor: p.listo.motor },
    conteos: p.fin ? SIN_CONTEOS : conteosDe(p.listo.plan),
    validacion: v
      ? { ejecutada: true, ok: v.ok, importable: v.importable, errores: v.errores.length, advertencias: v.advertencias.length }
      : { ejecutada: false, ok: null, importable: null, errores: 0, advertencias: 0 },
    efecto: r.estado === "duplicado" ? { tipo: "identico", versionVigente: null, versionSiguiente: null } : { tipo: "desconocido", versionVigente: null, versionSiguiente: null },
    errores: r.errores,
    advertencias: r.advertencias,
  });
  if (p.fin) return base(p.fin);

  const previa = base(p.ex.resultado("importado", null, "el paquete se puede importar"));
  if (deps.almacen === null) return previa;
  const { capituloId, competenciaId, origen, claveDerivada } = p.listo.identidad;
  try {
    // Sólo lecturas: ni bloqueo de la unidad ni escrituras.
    const efecto = await deps.almacen.transaccion(async (tx) => {
      if (origen === "CATALOGO" && claveDerivada !== null && (await tx.ultimaVersion(claveDerivada, competenciaId)) > 0) {
        return { tipo: "bloqueado_clave_derivada" as const, versionVigente: null, versionSiguiente: null };
      }
      const vigente = await tx.paqueteVigente(capituloId, competenciaId);
      const siguiente = (await tx.ultimaVersion(capituloId, competenciaId)) + 1;
      return vigente
        ? { tipo: "nueva_version" as const, versionVigente: vigente.version, versionSiguiente: siguiente }
        : { tipo: "nueva_unidad" as const, versionVigente: null, versionSiguiente: siguiente };
    });
    return { ...previa, efecto };
  } catch {
    return previa; // sin lectura del estado, el efecto queda «desconocido»
  }
}

// ── Transacción ─────────────────────────────────────────────────────────────

interface Contexto9 {
  sha256: string;
  identidad: IdentidadUnidad;
  motor: Tema | null;
  motorFuente: string | null;
  contexto: ContextoImportacion;
  opciones: OpcionesImportacion;
  cuando: Date;
  informe: ResultadoValidado;
}

async function persistir(
  tx: Parameters<Parameters<DependenciasImportador["almacen"]["transaccion"]>[0]>[0],
  plan: PlanImportacion,
  c: Contexto9,
): Promise<{ paqueteId: string; version: number; versionAnteriorId: string | null; cambios: CambiosEjercicios }> {
  const { capituloId, competenciaId, clave, origen, claveDerivada } = c.identidad;
  const autorId = c.contexto.usuarioId;

  // Serializa dos importaciones de la MISMA unidad: la segunda espera a que la
  // primera confirme o revierta, y entonces ve su versión vigente.
  await tx.bloquearUnidad(clave);

  // D2: si esta unidad ya se importó con clave DERIVADA (catálogo sin
  // capitulos[]) y ahora llega con id oficial, importarla aparte la duplicaría.
  // La re-clave es una operación explícita (pendiente), no un efecto lateral.
  if (origen === "CATALOGO" && claveDerivada !== null) {
    await tx.bloquearUnidad(claveDeUnidad(claveDerivada, competenciaId));
    if ((await tx.ultimaVersion(claveDerivada, competenciaId)) > 0) {
      throw new AbortoImportacion(
        "unidad_con_clave_derivada",
        "$.metadata_catalogo.capitulo_id",
        "esta unidad ya existe con clave derivada: hace falta re-clavarla a su id oficial antes de importar",
      );
    }
  }

  const vigente = await tx.paqueteVigente(capituloId, competenciaId);
  const nodo = await tx.buscarNodoPorClave(clave);

  // Propiedad: sólo se reutiliza un tema que CREÓ el importador para el
  // catálogo maestro. Un tema de la semilla, de un docente o de un colegio con
  // esa clave NUNCA se adopta (a diferencia del hallazgo de prisma/seed.ts:338).
  if (nodo && (nodo.institucionId !== null || nodo.paqueteId === null)) {
    throw new AbortoImportacion("colision_clave_tema", "$.metadata_catalogo.capitulo_id", "ya existe un tema con esa clave que no es del catálogo importado");
  }
  if (Boolean(nodo) !== Boolean(vigente)) {
    throw new AbortoImportacion("estado_inconsistente", "$", "la unidad tiene tema sin versión vigente o al revés");
  }

  // T6.1: con `omitir_items`, un ítem inválido de una CORRECCIÓN no tiene
  // contrapartida en el plan y su versión anterior (válida) se archivaría sin
  // que nadie lo decidiera. Una corrección debe llegar completa.
  if (vigente && plan.omitidos > 0) {
    throw new AbortoImportacion("omision_en_correccion", "$", "una versión corregida no puede omitir ítems: corrige o retira los inválidos");
  }

  const version = (await tx.ultimaVersion(capituloId, competenciaId)) + 1;
  const paqueteId = await tx.crearPaquete({
    ...plan.paquete,
    sha256: c.sha256,
    capituloId,
    origenCapitulo: origen,
    competenciaId,
    version,
    motor: c.motor,
    resumen: {
      metodos: plan.metodos.length,
      procedimientos: plan.procedimientos.length,
      ejercicios: plan.ejercicios.length,
      omitidos: plan.omitidos,
      politicaLote: c.opciones.politicaLote,
      motorFuente: c.motorFuente,
      validacion: c.informe.resumen,
    },
    informe: {
      errores: c.informe.errores,
      advertencias: c.informe.advertencias,
      itemsInvalidos: c.informe.itemsInvalidos,
    },
    importadoPorId: autorId,
  });

  let nodoId: string;
  let estado = c.opciones.estadoInicial;
  if (nodo) {
    nodoId = nodo.id;
    // Una corrección hereda la visibilidad de la unidad: si estaba publicada,
    // la versión nueva sustituye a la anterior sin dejar un hueco.
    if (nodo.estado !== "ARCHIVADO") estado = nodo.estado;
    await tx.actualizarTituloNodo(nodoId, plan.nodo.titulo);
  } else {
    const materiaId = await tx.materiaPorCodigo(c.opciones.codigoMateria);
    nodoId = await tx.crearNodo({
      clave,
      titulo: plan.nodo.titulo,
      materiaId,
      motor: c.motor,
      etapa: plan.nodo.etapa,
      cursoMin: plan.nodo.cursoMin,
      estado,
      paqueteId,
      autorId,
    });
  }

  for (const p of [...plan.metodos, ...plan.procedimientos]) {
    await conRuta(p.ruta, () => tx.crearProcedimiento({ ...p, nodoId, paqueteId, estado, autorId }));
  }
  // ── Ejercicios (T6.1 · B6): la MISMA fila en todas las versiones de la unidad ──
  const existentes = nodo ? await tx.ejerciciosDeUnidad(nodoId, capituloId, competenciaId) : [];
  const rec = reconciliarEjercicios(plan.ejercicios, existentes);
  if (!rec.ok) throw new AbortoImportacion(rec.codigo, rec.ruta, rec.mensaje);
  const cambios: CambiosEjercicios = { creados: 0, reutilizados: 0, actualizados: 0, reactivados: 0, archivados: 0 };
  for (const d of rec.decisiones) {
    const e = d.plan;
    const informeValidacion = { ...e.informeValidacion, ingesta: { ...(e.informeValidacion.ingesta as object), sha256: c.sha256 } };
    let ejercicioId: string;
    let versionEjercicio: number;
    if (d.accion === "CREADO") {
      ejercicioId = await conRuta(e.ruta, () => tx.crearEjercicio({ ...e, nodoId, paqueteId, estado, autorId, informeValidacion }));
      versionEjercicio = 1;
      cambios.creados++;
    } else {
      const x = d.existente!;
      ejercicioId = x.id;
      if (d.accion === "REUTILIZADO") {
        versionEjercicio = x.version;
        cambios.reutilizados++;
      } else {
        // Como el editor: la fila conserva su tema, su paquete de origen y, si
        // sigue activa, su estado; reactivada, toma el de la unidad.
        versionEjercicio = await conRuta(e.ruta, () =>
          tx.actualizarEjercicio(x.id, {
            datos: { ...e, estado: d.accion === "REACTIVADO" ? estado : x.estado, informeValidacion },
            anterior: d.subeVersion ? x : null,
            versionActual: x.version,
            autorId,
          }),
        );
        if (d.accion === "REACTIVADO") cambios.reactivados++;
        else cambios.actualizados++;
      }
    }
    const { ruta, ...contenido } = e;
    await tx.registrarMiembro({ paqueteId, ejercicioId, ruta, accion: d.accion, versionEjercicio, contenido });
  }
  // Lo que la unidad tenía y esta versión ya no trae se ARCHIVA (no se borra).
  cambios.archivados = await tx.archivarEjercicios(rec.archivar, c.cuando);

  // N2: la versión anterior se conserva entera; deja de ser vigente y sus
  // procedimientos se ARCHIVAN (no se borran ni se reescriben).
  if (vigente) {
    await tx.archivarProcedimientosDePaquete(vigente.id, c.cuando);
    await tx.retirarVigencia(vigente.id, c.cuando);
  }
  await tx.marcarVigente(paqueteId);
  await tx.auditar({
    usuarioId: autorId,
    accion: "importar_paquete",
    paqueteId,
    datos: { sha256: c.sha256, capituloId, origenCapitulo: origen, capituloDeclarado: c.identidad.capituloDeclarado, competenciaId, version, versionAnteriorId: vigente?.id ?? null, ejercicios: { ...cambios } },
  });
  return { paqueteId, version, versionAnteriorId: vigente?.id ?? null, cambios };
}

async function conRuta<T>(ruta: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ErrorAlmacen && e.restriccion === "ejercicio_maestro") {
      throw new AbortoImportacion("colision_ejercicio_maestro", ruta, "el ejercicio choca con otro del catálogo maestro (índice ejercicios_maestro_unico)");
    }
    throw e;
  }
}

function traducirError(e: unknown): { codigo: CodigoImportacion; ruta: string; mensaje: string; reintentable: boolean } {
  if (e instanceof AbortoImportacion) return { codigo: e.codigo, ruta: e.ruta, mensaje: e.message, reintentable: e.reintentable };
  if (e instanceof ErrorAlmacen && e.tipo === "unicidad") {
    switch (e.restriccion) {
      case "sha256_importado":
        return { codigo: "paquete_ya_importado", ruta: "$", mensaje: "este archivo exacto ya está importado", reintentable: false };
      case "vigente_unico":
      case "version_unica":
        return { codigo: "conflicto_concurrente", ruta: "$", mensaje: "otra importación de la misma unidad terminó antes; reintenta", reintentable: true };
      case "clave_tema":
        return { codigo: "colision_clave_tema", ruta: "$.metadata_catalogo.capitulo_id", mensaje: "ya existe un tema con esa clave", reintentable: false };
      case "ejercicio_maestro":
        return { codigo: "colision_ejercicio_maestro", ruta: "$.ejercicios", mensaje: "un ejercicio choca con otro del catálogo maestro", reintentable: false };
      default:
        break;
    }
  }
  // Nunca se propaga el mensaje original: podría citar datos de otras filas.
  return { codigo: "error_base_datos", ruta: "$", mensaje: "error de base de datos; no se importó nada", reintentable: false };
}
