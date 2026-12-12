/**
 * T6 — Tipos del importador curricular v2.2.
 *
 * El importador habla con la base de datos SÓLO a través de `AlmacenImportacion`
 * (un «puerto»). Hay dos implementaciones:
 *
 *   · `almacen-prisma.ts`: la real, sobre una transacción interactiva de Prisma.
 *     Requiere el esquema del borrador (ingesta/bd_t5) ya migrado.
 *   · `qa/ingesta-almacen-memoria.mjs`: la de pruebas, en memoria, que imita las
 *     restricciones únicas y la atomicidad. NO es una base de datos real.
 *
 * Los tipos de datos (`Datos*`) NO llevan `institucionId` ni `ambito`: la
 * propiedad del contenido la fija el almacén (siempre catálogo maestro, sin
 * colegio), así que ningún dato del paquete ni de quien llama puede cambiarla.
 */

import type { EstadoContenido, EtapaEducativa, NivelAcademico, Tema, TipoProcedimiento } from "@prisma/client";

import type { AjustesValidacion, ModoValidacion, ResultadoValidacion, SolicitudValidacion } from "./tipos.ts";

/** Política de lote de T3 (D6 pendiente). */
export type PoliticaLote = NonNullable<AjustesValidacion["politicaLote"]>;

// ── Resultado ───────────────────────────────────────────────────────────────

export type EstadoImportacion =
  /**
   * Transacción confirmada: hay una versión nueva. Es la vigente, salvo si
   * corrige una unidad PUBLICADA (S2): entonces queda pendiente de publicar
   * (`pendientePublicacion`).
   */
  | "importado"
  /** El archivo exacto (mismo sha256) ya estaba importado: no se hizo nada. */
  | "duplicado"
  /** El paquete o el contexto no son admisibles: no se escribió contenido. */
  | "rechazado"
  /** Fallo de ejecución o de base de datos: se revirtió todo. */
  | "fallido";

export type CodigoImportacion =
  // Contexto y entrada
  | "no_autorizado"
  | "contexto_invalido"
  | "configuracion_invalida"
  | "entrada_demasiado_grande"
  // Validación T1–T3 (puente T4)
  | "validacion_no_disponible"
  | "entrada_invalida"
  | "validacion_con_errores"
  | "sha256_discrepante"
  | "estructura_invalida"
  // Identidad (D2, D4)
  | "institucion_no_admitida"
  | "capitulo_id_ausente"
  | "capitulo_id_discrepante"
  | "capitulo_no_verificado"
  | "catalogo_desconocido"
  | "capitulo_no_derivable"
  | "unidad_con_clave_derivada"
  | "competencia_no_identificada"
  // Motor (N1)
  | "motor_sin_correspondencia"
  | "motor_incoherente"
  // Correspondencia con los modelos de la app
  | "excede_limite_app"
  | "ejercicio_no_valido_app"
  | "motor_no_reproduce"
  | "enunciado_repetido"
  | "svg_no_soportado"
  | "svg_inseguro"
  | "etapa_no_admitida"
  | "grado_no_admitido"
  // Duplicados, versiones y base de datos
  | "paquete_ya_importado"
  | "colision_clave_tema"
  | "colision_ejercicio_maestro"
  | "ejercicio_archivado_fuera_de_ingesta"
  | "omision_en_correccion"
  | "estado_inconsistente"
  | "conflicto_concurrente"
  // S2 · correcciones de una unidad PUBLICADA (quedan en borrador)
  | "correccion_pendiente"
  | "sin_correccion_pendiente"
  | "correccion_desactualizada"
  | "error_base_datos";

export interface HallazgoImportacion {
  codigo: string;
  /** JSONPath dentro del paquete (`$.ejercicios[2].enunciado_katex`) o `$`. */
  ruta: string;
  mensaje: string;
  /** T1–T3: hallazgo del validador; T6: del importador. */
  componente: "T1" | "T2" | "T3" | "T6";
}

export interface IdentidadUnidad {
  capituloId: string;
  competenciaId: string;
  /** `NodoConocimiento.clave`: `cneb:<capituloId>:<competenciaId>`. */
  clave: string;
  /** D2: `CATALOGO` = id oficial verificado; `DERIVADA` = clave `der.…` (no oficial). */
  origen: OrigenCapitulo;
  /** `metadata_catalogo.capitulo_id` del paquete, sólo informativo en modo derivado. */
  capituloDeclarado: string | null;
  /** La clave derivada de esta unidad (en modo catálogo, para detectar una re-clave pendiente). */
  claveDerivada: string | null;
}

/** D2: de dónde sale `capituloId` (columna `origenCapitulo` del borrador). */
export type OrigenCapitulo = "CATALOGO" | "DERIVADA";

export interface ConteosImportacion {
  metodos: number;
  procedimientos: number;
  ejercicios: number;
  /** Ítems excluidos por la política `omitir_items` (0 con `revertir`). */
  omitidos: number;
}

/**
 * T6.1 (B6): qué pasó con los ejercicios de la unidad. Un ejercicio sin cambios
 * respecto a la versión anterior se REUTILIZA (la misma fila), no se duplica.
 */
export interface CambiosEjercicios {
  creados: number;
  reutilizados: number;
  actualizados: number;
  reactivados: number;
  /** De la versión anterior y ausentes en ésta: se ARCHIVAN (no se borran). */
  archivados: number;
}

export interface ResultadoImportacion {
  estado: EstadoImportacion;
  /** Código principal cuando no es `importado`. */
  codigo: CodigoImportacion | null;
  mensaje: string;
  /**
   * Fila de `paquetes_curriculares`: la versión creada (importado), la ya
   * existente (duplicado) o el intento registrado (rechazado/fallido). `null` si
   * no se registró nada (p. ej. sin autorización).
   */
  paqueteId: string | null;
  sha256: string | null;
  identidad: IdentidadUnidad | null;
  /** Número de versión creada dentro de la unidad (1, 2, 3…). */
  version: number | null;
  /** Versión que deja de ser vigente al importar una corrección (N2). */
  versionAnteriorId: string | null;
  motor: Tema | null;
  conteos: ConteosImportacion;
  /** `null` salvo en `importado`. */
  cambiosEjercicios: CambiosEjercicios | null;
  /**
   * S2 · `true` si es la corrección de una unidad PUBLICADA: la versión quedó
   * importada como BORRADOR pendiente (no vigente) y lo que ven los alumnos no
   * cambió. Entonces `cambiosEjercicios` es lo que hará la publicación.
   */
  pendientePublicacion: boolean;
  errores: HallazgoImportacion[];
  advertencias: HallazgoImportacion[];
  /** ¿Tiene sentido reintentar el MISMO archivo más tarde? */
  reintentable: boolean;
}

/** S2 · Unidad y versión pendiente sobre la que se actúa (explícita: nada se elige solo). */
export interface UnidadCorreccion {
  capituloId: string;
  competenciaId: string;
  /** La corrección pendiente que se quiere publicar o descartar. */
  paqueteId: string;
}

/** S2 · Resultado de publicar o descartar una corrección pendiente. */
export interface ResultadoCorreccion {
  estado: "publicado" | "descartado" | "rechazado" | "fallido";
  codigo: CodigoImportacion | null;
  mensaje: string;
  paqueteId: string | null;
  version: number | null;
  /** Al publicar: la versión que deja de ser vigente. */
  versionAnteriorId: string | null;
  cambiosEjercicios: CambiosEjercicios | null;
  reintentable: boolean;
}

// ── Previsualización (T7) ───────────────────────────────────────────────────

/**
 * Qué haría la importación con la unidad, leído SIN escribir.
 *   · `nueva_unidad` / `nueva_version`: crearía la versión `versionSiguiente`.
 *   · `identico`: el mismo archivo ya está importado (la importación no hará nada).
 *   · `bloqueado_clave_derivada`: la unidad existe con clave derivada (D2).
 *   · S2 · `correccion_en_borrador`: corrige una unidad PUBLICADA; la versión
 *     quedará pendiente de publicar y los alumnos seguirán viendo la vigente.
 *   · S2 · `bloqueado_correccion_pendiente`: la unidad ya tiene una corrección
 *     pendiente; hay que publicarla o descartarla antes.
 *   · `desconocido`: no se pudo leer (p. ej. persistencia no disponible).
 */
export interface EfectoPrevisualizacion {
  tipo:
    | "nueva_unidad"
    | "nueva_version"
    | "correccion_en_borrador"
    | "bloqueado_correccion_pendiente"
    | "identico"
    | "bloqueado_clave_derivada"
    | "desconocido";
  versionVigente: number | null;
  versionSiguiente: number | null;
}

export interface ResultadoPrevisualizacion {
  /** `importable`: pasa T1–T6 sin escribir; los demás, como en `ResultadoImportacion`. */
  estado: "importable" | "duplicado" | "rechazado" | "fallido";
  codigo: CodigoImportacion | null;
  mensaje: string;
  sha256: string | null;
  reintentable: boolean;
  identidad: IdentidadUnidad | null;
  unidad: {
    codigoPaquete: string | null;
    etapa: string | null;
    grado: string | null;
    ciclo: string | null;
    rama: string | null;
    tema: string | null;
  } | null;
  motor: { tieneMotor: boolean; motorId: string | null; motor: Tema | null } | null;
  conteos: ConteosImportacion;
  validacion: { ejecutada: boolean; ok: boolean | null; importable: boolean | null; errores: number; advertencias: number };
  efecto: EfectoPrevisualizacion;
  errores: HallazgoImportacion[];
  advertencias: HallazgoImportacion[];
}

// ── Contexto ────────────────────────────────────────────────────────────────

/**
 * Quién importa. Lo construye el servidor a partir de la sesión (T7:
 * `exigirSuperadmin()`); nunca sale del cuerpo de una petición.
 */
export interface ContextoImportacion {
  usuarioId: string;
  rol: string;
  /** Un SUPERADMIN no pertenece a ningún colegio: debe ser `null`. */
  institucionId: string | null;
}

export interface OpcionesImportacion {
  /** D6 pendiente: `revertir` (por defecto, el más seguro) u `omitir_items`. */
  politicaLote: PoliticaLote;
  modo: ModoValidacion;
  /** Tope de bytes del paquete (≤ 2 MiB, el del motor T4). */
  maxBytes: number;
  /** N3 pendiente: estado del contenido de una unidad NUEVA. */
  estadoInicial: Extract<EstadoContenido, "BORRADOR" | "PUBLICADO">;
  /** Código de la materia a la que cuelgan los temas importados. */
  codigoMateria: string;
}

// ── Datos que se escriben ───────────────────────────────────────────────────

export interface DatosPaquete {
  sha256: string;
  codigoPaquete: string;
  versionContrato: string;
  marcoCurricular: string;
  capituloId: string;
  /** D2: ver `IdentidadUnidad.origen`. */
  origenCapitulo: OrigenCapitulo;
  competenciaId: string;
  version: number;
  tema: string;
  etapa: EtapaEducativa;
  grado: number;
  ciclo: string | null;
  rama: string;
  competencia: string;
  capacidades: string[];
  desempeno: string;
  motorId: string | null;
  motor: Tema | null;
  resumen: Record<string, unknown>;
  informe: Record<string, unknown>;
  importadoPorId: string;
}

export interface DatosIntento {
  sha256: string;
  estado: "RECHAZADO" | "FALLIDO";
  codigoPaquete: string | null;
  capituloId: string | null;
  competenciaId: string | null;
  resumen: Record<string, unknown>;
  informe: Record<string, unknown>;
  importadoPorId: string;
}

export interface DatosNodo {
  clave: string;
  titulo: string;
  materiaId: string | null;
  motor: Tema | null;
  etapa: EtapaEducativa;
  cursoMin: number;
  estado: EstadoContenido;
  paqueteId: string;
  autorId: string;
}

export interface PasoGuardado {
  explica: string;
  escribe: string;
  tipo: "transformacion" | "definicion" | "resultado";
}

export interface PreguntaGuardada {
  enunciado: string;
  respuesta: string | null;
  pistas: string[];
}

export interface DatosProcedimiento {
  /** Ruta del ítem en el paquete, para informar un error de base de datos. */
  ruta: string;
  nodoId: string;
  paqueteId: string;
  tipo: Extract<TipoProcedimiento, "METODO" | "PROCEDIMIENTO">;
  titulo: string;
  descripcion: string | null;
  motor: Tema | null;
  ejemplo: string;
  pasos: PasoGuardado[];
  preguntas: PreguntaGuardada[];
  capacidadCneb: string | null;
  estado: EstadoContenido;
  informeVerificacion: Record<string, unknown>;
  metadatos: Record<string, unknown>;
  autorId: string;
}

export interface DatosEjercicio {
  ruta: string;
  nodoId: string;
  paqueteId: string;
  motor: Tema | null;
  nivel: NivelAcademico;
  enunciado: string;
  respuestaCorrecta: string;
  plantilla: boolean;
  parametros: Array<{ nombre: string; valores: number[] }>;
  respuestaFormula: string | null;
  /** Pasos del motor determinista, igual que el editor (`pasosDeterministas`). */
  pasos: Array<{ explica: string; escribe: string }>;
  pistas: string[];
  capacidadCneb: string;
  estado: EstadoContenido;
  informeValidacion: Record<string, unknown>;
  metadatos: Record<string, unknown>;
  autorId: string;
}

/** Ejercicio importado que ya existe en la unidad (de cualquier versión). */
export interface EjercicioExistente {
  id: string;
  paqueteId: string;
  motor: Tema | null;
  nivel: NivelAcademico;
  enunciado: string;
  respuestaCorrecta: string;
  plantilla: boolean;
  parametros: unknown;
  respuestaFormula: string | null;
  pasos: unknown;
  pistas: string[];
  capacidadCneb: string | null;
  imagenUrl: string | null;
  estado: EstadoContenido;
  version: number;
  metadatos: unknown;
}

/** Edición de un ejercicio importado por una versión nueva (como el editor). */
export interface DatosActualizacionEjercicio {
  /** Contenido nuevo (sin vínculos de nodo/paquete: la fila conserva los suyos). */
  datos: Omit<DatosEjercicio, "nodoId" | "paqueteId" | "autorId">;
  /**
   * Si cambia el contenido (respuesta o pistas, `cambioDeContenido`), la versión
   * anterior se guarda en `ejercicio_versiones` y `version` sube.
   */
  anterior: Pick<EjercicioExistente, "version" | "enunciado" | "respuestaCorrecta" | "pasos" | "pistas" | "imagenUrl"> | null;
  /** `version` actual de la fila (la que queda si no sube). */
  versionActual: number;
  autorId: string;
}

export type AccionEjercicioPaquete = "CREADO" | "REUTILIZADO" | "ACTUALIZADO" | "REACTIVADO";

export interface DatosMiembro {
  paqueteId: string;
  ejercicioId: string;
  ruta: string;
  accion: AccionEjercicioPaquete;
  versionEjercicio: number;
  /** Copia exacta de lo importado por esta versión (historia inmutable). */
  contenido: Record<string, unknown>;
}

export interface DatosAuditoria {
  usuarioId: string;
  accion: "importar_paquete" | "publicar_correccion" | "descartar_correccion";
  paqueteId: string;
  datos: Record<string, unknown>;
}

// ── Puerto de almacenamiento ────────────────────────────────────────────────

export interface NodoExistente {
  id: string;
  institucionId: string | null;
  /** `null` = el tema NO lo creó el importador (semilla, docente, colegio…). */
  paqueteId: string | null;
  estado: EstadoContenido;
}

export interface VersionVigente {
  id: string;
  version: number;
}

/**
 * S2 · Corrección PENDIENTE de una unidad: versión IMPORTADA que no es la
 * vigente ni ha sido reemplazada (estado que sólo deja una corrección de una
 * unidad publicada). A lo sumo una por unidad.
 */
export interface CorreccionPendiente {
  id: string;
  version: number;
  sha256: string;
  /** Título de la unidad en esta versión (se aplica al publicar). */
  tema: string;
}

/** S2 · Lo que una versión registró de cada ejercicio (`paquete_curricular_ejercicios`). */
export interface MiembroPaquete {
  ejercicioId: string | null;
  ruta: string;
  accion: AccionEjercicioPaquete;
  versionEjercicio: number;
  contenido: Record<string, unknown>;
}

/** Restricciones únicas que el importador sabe interpretar. */
export type RestriccionUnica =
  | "sha256_importado"
  | "vigente_unico"
  | "version_unica"
  | "clave_tema"
  | "ejercicio_maestro"
  | "otra";

/** Error de base de datos ya traducido por el almacén (nunca lleva contenido). */
export class ErrorAlmacen extends Error {
  readonly tipo: "unicidad" | "otro";
  readonly restriccion: RestriccionUnica | null;
  constructor(tipo: "unicidad" | "otro", restriccion: RestriccionUnica | null, mensaje = "error de base de datos") {
    super(mensaje);
    this.name = "ErrorAlmacen";
    this.tipo = tipo;
    this.restriccion = restriccion;
  }
}

/** Operaciones dentro de UNA transacción. Todo o nada. */
export interface OperacionesTransaccion {
  /** Serializa las importaciones de la misma unidad (bloqueo hasta el final de la transacción). */
  bloquearUnidad(clave: string): Promise<void>;
  paqueteVigente(capituloId: string, competenciaId: string): Promise<VersionVigente | null>;
  /** Mayor `version` IMPORTADA de la unidad; 0 si no hay ninguna. */
  ultimaVersion(capituloId: string, competenciaId: string): Promise<number>;
  buscarNodoPorClave(clave: string): Promise<NodoExistente | null>;
  materiaPorCodigo(codigo: string): Promise<string | null>;
  crearPaquete(datos: DatosPaquete): Promise<string>;
  crearNodo(datos: DatosNodo): Promise<string>;
  actualizarTituloNodo(nodoId: string, titulo: string): Promise<void>;
  crearProcedimiento(datos: DatosProcedimiento): Promise<string>;
  crearEjercicio(datos: DatosEjercicio): Promise<string>;
  /**
   * T6.1 (B6): ejercicios IMPORTADOS de la unidad (cualquier versión, también
   * archivados): del catálogo maestro, en ese tema y creados por un paquete de
   * esa misma unidad. Nunca devuelve contenido de la semilla ni de un colegio.
   */
  ejerciciosDeUnidad(nodoId: string, capituloId: string, competenciaId: string): Promise<EjercicioExistente[]>;
  /** Edita un ejercicio importado de la unidad; devuelve su `version` resultante. */
  actualizarEjercicio(ejercicioId: string, cambio: DatosActualizacionEjercicio): Promise<number>;
  /**
   * Archiva (no borra) estos ejercicios importados de la unidad (tal como los
   * devolvió `ejerciciosDeUnidad` en esta transacción), guardando su estado previo.
   */
  archivarEjercicios(filas: ReadonlyArray<Pick<EjercicioExistente, "id" | "estado" | "metadatos">>, cuando: Date): Promise<number>;
  registrarMiembro(datos: DatosMiembro): Promise<void>;
  /**
   * Archiva (no borra) los procedimientos de una versión anterior: sólo filas con
   * ese `paqueteId`, del catálogo maestro (`institucionId = null`, `ambito = MAESTRO`).
   */
  archivarProcedimientosDePaquete(paqueteId: string, cuando: Date): Promise<number>;
  retirarVigencia(paqueteId: string, cuando: Date): Promise<void>;
  marcarVigente(paqueteId: string): Promise<void>;
  auditar(datos: DatosAuditoria): Promise<void>;
  /** S2 · La corrección pendiente de la unidad, si la hay. */
  correccionPendiente(capituloId: string, competenciaId: string): Promise<CorreccionPendiente | null>;
  /** S2 · Los ejercicios que registró una versión, con su copia exacta. */
  miembrosDePaquete(paqueteId: string): Promise<MiembroPaquete[]>;
  /**
   * S2 · Pasa a `estado` los procedimientos en BORRADOR de esa versión (sólo
   * filas del catálogo maestro con ese `paqueteId`). Devuelve cuántos.
   */
  publicarProcedimientosDePaquete(paqueteId: string, estado: EstadoContenido): Promise<number>;
  /**
   * S2 · Descarta una corrección pendiente: la versión pasa de IMPORTADO a
   * RECHAZADO (sin vigencia ni reemplazo). Su historia (miembros, filas) se
   * conserva; su número de versión y su sha256 quedan libres.
   */
  descartarPaquete(paqueteId: string): Promise<void>;
}

export interface AlmacenImportacion {
  buscarImportadoPorSha(sha256: string): Promise<{ id: string } | null>;
  /** Registra un intento RECHAZADO/FALLIDO, FUERA de la transacción del contenido. */
  registrarIntento(datos: DatosIntento): Promise<string>;
  transaccion<T>(fn: (tx: OperacionesTransaccion) => Promise<T>): Promise<T>;
}

// ── Dependencias del importador ─────────────────────────────────────────────

export type ValidadorPaquetes = (solicitud: SolicitudValidacion) => Promise<ResultadoValidacion>;

export interface DependenciasImportador {
  validar: ValidadorPaquetes;
  almacen: AlmacenImportacion;
  ahora?: () => Date;
  /** Registro operativo: sólo metadatos (nunca contenido del paquete). */
  registrar?: (evento: { evento: string; codigo: string; sha256?: string | null }) => void;
}
