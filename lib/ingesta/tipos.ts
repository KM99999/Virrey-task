/**
 * TIPOS PÚBLICOS DEL PUENTE DE VALIDACIÓN CURRICULAR (T4).
 *
 * Sólo tipos: no hay código ejecutable, así que importarlos desde cualquier
 * parte no arrastra nada del servidor. La ejecución vive en `servidor.ts`.
 * Ninguno de estos tipos expone rutas, comandos ni detalles de Python.
 */

/** Versión del contrato de paquete que valida el motor (T3). */
export type VersionContrato = "2.2";

/**
 * Políticas con nombre. `predeterminada` = la de T3 por defecto; `estricta` =
 * todas las decisiones pendientes del cliente (D1, D3, D5, D7) como errores.
 */
export type ModoValidacion = "predeterminada" | "estricta";

/** Ajustes finos de T3; sólo valores cerrados, nunca texto libre ni rutas. */
export interface AjustesValidacion {
  camposDesconocidos?: "advertir" | "rechazar";
  politicaLote?: "revertir" | "omitir_items";
  desempenoEstricto?: boolean;
  exigirVozEjercicios?: boolean;
  locucionEstricta?: boolean;
  conteosEstrictos?: boolean;
}

/** Lo que pide quien valida. No admite rutas: el catálogo lo fija el servidor. */
export interface SolicitudValidacion {
  /** El paquete: texto JSON tal cual se recibió (preferido), bytes, o un objeto ya decodificado. */
  paquete: string | Uint8Array | object;
  /** Por defecto `predeterminada`. */
  modo?: ModoValidacion;
  /** Se aplican sobre el modo elegido. */
  ajustes?: AjustesValidacion;
}

export type Categoria = "contrato" | "curricular" | "contenido" | "calidad";

/** Componente del motor que detectó el problema: matemática, LaTeX/voz o contrato. */
export type Componente = "T1" | "T2" | "T3";

interface HallazgoBase {
  /** Código estable (ver `ingesta/CONTRATO_V2_2.md`). */
  codigo: string;
  categoria: Categoria;
  /** Ruta JSONPath del valor: `$.ejercicios[2].respuesta_correcta`. */
  ruta: string;
  /** Mensaje legible; nunca copia contenido del paquete. */
  mensaje: string;
  componente: Componente;
  esperado?: string;
  encontrado?: string;
  /** `PENDING_CLIENT_DECISION:Dn` si depende de una decisión pendiente. */
  decision?: string;
}

export interface ErrorValidacion extends HallazgoBase {
  severidad: "error";
}

export interface AdvertenciaValidacion extends HallazgoBase {
  severidad: "advertencia";
}

export interface Identificacion {
  codigoPaquete: string | null;
  version: string | null;
  capitulo: number | null;
  etapa: string | null;
  grado: string | null;
  ciclo: string | null;
  rama: string | null;
  competenciaId: string | null;
  /**
   * Extensión D2 (T6): `metadata_catalogo.capitulo_id` si el paquete lo trae
   * con formato válido; `null` si no. El motor sólo lo informa cuando existe.
   */
  capituloId: string | null;
  /** `true` sólo si el catálogo tiene `capitulos[]` y el capítulo corresponde. */
  capituloVerificado: boolean;
}

export interface ResumenValidacion {
  errores: number;
  advertencias: number;
  metodos: number;
  procedimientos: number;
  ejercicios: number;
  plantillas: number;
  verificacionesMatematicas: number;
  combinacionesVerificadas: number;
}

/** Metadatos de la ejecución: sin rutas, comandos ni variables de entorno. */
export interface MetadatosEjecucion {
  duracionMs: number;
  bytesEntrada: number;
  modo: ModoValidacion;
  /** Versión del formato del informe del motor. */
  versionInforme: number | null;
}

/** El motor se ejecutó y validó el paquete (con o sin errores). */
export interface ResultadoValidado {
  estado: "validado";
  /** Sin errores. */
  ok: boolean;
  /** Según la política de lote (sólo informativo: importar es T6). */
  importable: boolean;
  versionContrato: VersionContrato;
  politicaLote: "revertir" | "omitir_items";
  sha256: string | null;
  identificacion: Identificacion;
  /**
   * D2 (Virrey): ¿el catálogo con el que se validó trae `capitulos[]`?
   * `null` = desconocido (sin catálogo o informe anterior a la extensión).
   */
  catalogoConCapitulos: boolean | null;
  resumen: ResumenValidacion;
  itemsInvalidos: string[];
  errores: ErrorValidacion[];
  advertencias: AdvertenciaValidacion[];
  ejecucion: MetadatosEjecucion;
}

/** El paquete no es JSON aceptable (sintaxis, UTF-8, claves duplicadas, NaN…). */
export interface ResultadoEntradaInvalida {
  estado: "entrada_invalida";
  ok: false;
  versionContrato: VersionContrato;
  errores: ErrorValidacion[];
  ejecucion: MetadatosEjecucion;
}

export type TipoFalloEjecucion =
  | "entorno_no_servidor"
  | "configuracion_invalida"
  /** `modo` o `ajustes` con valores no admitidos. */
  | "solicitud_invalida"
  | "catalogo_no_configurado"
  | "catalogo_invalido"
  | "interprete_no_encontrado"
  | "arranque_fallido"
  | "entrada_demasiado_grande"
  | "ocupado"
  | "tiempo_agotado"
  | "salida_excesiva"
  | "salida_invalida"
  | "salida_inesperada";

/** No se pudo validar: el problema es de la ejecución, no del paquete. */
export interface FalloEjecucion {
  tipo: TipoFalloEjecucion;
  /** Mensaje genérico y seguro para mostrar; los detalles van al registro del servidor. */
  mensaje: string;
  /** Reintentar más tarde podría funcionar (ocupado, tiempo agotado). */
  reintentable: boolean;
}

export interface ResultadoFallo {
  estado: "fallo_ejecucion";
  ok: false;
  fallo: FalloEjecucion;
  ejecucion: MetadatosEjecucion;
}

export type ResultadoValidacion = ResultadoValidado | ResultadoEntradaInvalida | ResultadoFallo;
