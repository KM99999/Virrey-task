import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { leerConfiguracion, type ConfiguracionPuente, type LecturaConfiguracion, type ValidadorRemoto } from "./configuracion.ts";
import type {
  AdvertenciaValidacion,
  AjustesValidacion,
  Categoria,
  Componente,
  ErrorValidacion,
  FalloEjecucion,
  Identificacion,
  MetadatosEjecucion,
  ModoValidacion,
  ResultadoValidacion,
  ResumenValidacion,
  SolicitudValidacion,
  TipoFalloEjecucion,
} from "./tipos.ts";

/**
 * PUENTE TypeScript → Python DEL VALIDADOR CURRICULAR (T4) — núcleo.
 *
 * No importar desde componentes: el punto de entrada para la aplicación es
 * `servidor.ts` (marcado `server-only`). Este archivo existe aparte para que
 * las pruebas de Node lo usen sin el empaquetador de Next.
 *
 * Seguridad del proceso:
 *  - `spawn` con lista de argumentos y `shell: false`: ningún texto de la
 *    solicitud llega a la línea de órdenes (el paquete va por stdin; las
 *    opciones son banderas fijas elegidas de una lista cerrada).
 *  - Python en modo aislado `-I` (ver `ingesta/validar_paquete.py`).
 *  - Entorno mínimo: el hijo no hereda secretos (DATABASE_URL, AUTH_SECRET…).
 *  - Límites: tamaño de entrada, de stdout y de stderr; tiempo; concurrencia
 *    con cola acotada. Al agotar el tiempo se mata el ÁRBOL de procesos
 *    (los hijos de multiprocessing incluidos).
 *  - Al consumidor sólo le llegan mensajes genéricos; los diagnósticos van al
 *    registro del servidor, sin rutas absolutas.
 *
 * MODO REMOTO (T14): con `INGESTA_VALIDADOR_URL` el paquete se envía por
 * HTTPS al servicio `ingesta/servicio.py`, que ejecuta la MISMA CLI. Se
 * aplican los mismos límites (entrada, tamaño del informe, tiempo,
 * concurrencia) y la misma lectura estricta del informe; sin redirecciones;
 * la clave viaja sólo en la cabecera `Authorization`.
 */

const VERSION_INFORME = 1;
const VERSION_CONTRATO = "2.2";
const MAX_STDERR = 16 * 1024;
const MAX_TEXTO = 1000;
const MAX_HALLAZGOS = 20_000;

/** Códigos de salida del modo `--formato-puente` (contrato/cli.py). */
const SALIDA_INFORME = 0;
const SALIDA_USO = 2;
const SALIDA_CATALOGO = 3;

const MENSAJES: Record<TipoFalloEjecucion, string> = {
  entorno_no_servidor: "La validación sólo puede ejecutarse en el servidor.",
  configuracion_invalida: "El validador no está bien configurado en el servidor.",
  solicitud_invalida: "La solicitud de validación no es válida.",
  catalogo_no_configurado: "Falta configurar el catálogo CNEB en el servidor.",
  catalogo_invalido: "El catálogo CNEB configurado no se puede leer o no es válido.",
  interprete_no_encontrado: "El motor de validación no está instalado en el servidor.",
  arranque_fallido: "No se pudo iniciar el motor de validación.",
  entrada_demasiado_grande: "El paquete supera el tamaño máximo admitido.",
  ocupado: "El validador está ocupado; inténtalo de nuevo en unos segundos.",
  tiempo_agotado: "La validación tardó demasiado y se canceló.",
  salida_excesiva: "El informe del validador superó el tamaño máximo.",
  salida_invalida: "El motor de validación devolvió un informe no válido.",
  salida_inesperada: "El motor de validación terminó de forma inesperada.",
};

const REINTENTABLES = new Set<TipoFalloEjecucion>(["ocupado", "tiempo_agotado"]);

// ── Dependencias inyectables (las pruebas las sustituyen) ───────────────────

export interface EventoRegistro {
  evento: "fallo_ejecucion" | "validacion";
  tipo?: TipoFalloEjecucion;
  duracionMs: number;
  codigoSalida?: number | null;
  senal?: string | null;
  /** stderr del motor, recortado y sin rutas absolutas. */
  diagnostico?: string;
  detalle?: string;
}

export interface DependenciasPuente {
  lanzar: (comando: string, argumentos: string[], opciones: SpawnOptions) => ChildProcess;
  terminar: (hijo: ChildProcess) => void;
  registrar: (evento: EventoRegistro) => void;
  existe: (ruta: string) => boolean;
  ahora: () => number;
  plataforma: NodeJS.Platform;
  entorno: Record<string, string | undefined>;
  /** Cliente HTTP del modo remoto (por defecto `fetch`). */
  pedir: (url: string, opciones: RequestInit) => Promise<Response>;
}

function terminarArbol(hijo: ChildProcess): void {
  if (hijo.pid === undefined || hijo.exitCode !== null || hijo.signalCode !== null) return;
  if (process.platform === "win32") {
    // taskkill /T mata también los procesos hijo (multiprocessing de SymPy).
    const sistema = process.env.SystemRoot ?? process.env.SYSTEMROOT;
    const taskkill = sistema ? path.join(sistema, "System32", "taskkill.exe") : "taskkill.exe";
    const k = spawn(taskkill, ["/pid", String(hijo.pid), "/T", "/F"], { shell: false, windowsHide: true, stdio: "ignore" });
    k.on("error", () => hijo.kill("SIGKILL"));
    return;
  }
  try {
    process.kill(-hijo.pid, "SIGKILL"); // grupo de procesos (lanzado con detached)
  } catch {
    hijo.kill("SIGKILL");
  }
}

function registrarEnConsola(evento: EventoRegistro): void {
  console.warn(`[ingesta] ${JSON.stringify(evento)}`);
}

const DEPENDENCIAS: DependenciasPuente = {
  lanzar: (comando, argumentos, opciones) => spawn(comando, argumentos, opciones),
  terminar: terminarArbol,
  registrar: registrarEnConsola,
  existe: existsSync,
  ahora: () => Date.now(),
  plataforma: process.platform,
  entorno: process.env,
  pedir: (url, opciones) => fetch(url, opciones),
};

// ── Utilidades ──────────────────────────────────────────────────────────────

/** Variables que el intérprete necesita para arrancar; nada más (ni secretos). */
const PERMITIDAS_WINDOWS = new Set(["SYSTEMROOT", "WINDIR", "TEMP", "TMP"]);
const PERMITIDAS_POSIX = new Set(["TMPDIR", "LANG", "LC_ALL"]);

export function entornoMinimo(entorno: Record<string, string | undefined>, plataforma: NodeJS.Platform): Record<string, string> {
  const permitidas = plataforma === "win32" ? PERMITIDAS_WINDOWS : PERMITIDAS_POSIX;
  const salida: Record<string, string> = {};
  for (const [clave, valor] of Object.entries(entorno)) {
    if (valor !== undefined && permitidas.has(clave.toUpperCase())) salida[clave] = valor;
  }
  return salida;
}

const RUTA_ABSOLUTA = /(?:[A-Za-z]:[\\/]|\\\\|\/(?:home|Users|usr|opt|tmp|var|srv|mnt|root|etc|app|workspace)\b)[^\s"'<>|]*/g;

/** Para el REGISTRO: recorta y oculta rutas absolutas. */
export function sanearDiagnostico(texto: string, maximo = 500): string {
  const limpio = texto.replace(RUTA_ABSOLUTA, "<ruta>").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").trim();
  return limpio.length > maximo ? `${limpio.slice(0, maximo)}…` : limpio;
}

class Semaforo {
  private activos = 0;
  private readonly cola: Array<() => void> = [];
  private readonly maximo: number;
  private readonly maxEnCola: number;
  // Sin «parameter properties»: Node las rechaza en modo strip-types (qa/).
  constructor(maximo: number, maxEnCola: number) {
    this.maximo = maximo;
    this.maxEnCola = maxEnCola;
  }

  /** `false` si no hay sitio ni en la cola. */
  adquirir(): Promise<boolean> {
    if (this.activos < this.maximo) {
      this.activos++;
      return Promise.resolve(true);
    }
    if (this.cola.length >= this.maxEnCola) return Promise.resolve(false);
    return new Promise((resolver) => this.cola.push(() => resolver(true)));
  }

  liberar(): void {
    const siguiente = this.cola.shift();
    if (siguiente) siguiente();
    else this.activos--;
  }

  get estado() {
    return { activos: this.activos, enCola: this.cola.length };
  }
}

// ── Banderas: SÓLO de una lista cerrada ─────────────────────────────────────

const ESTRICTO: Required<AjustesValidacion> = {
  camposDesconocidos: "rechazar",
  politicaLote: "revertir",
  desempenoEstricto: true,
  exigirVozEjercicios: true,
  locucionEstricta: true,
  conteosEstrictos: true,
};
const PREDETERMINADO: Required<AjustesValidacion> = {
  camposDesconocidos: "advertir",
  politicaLote: "revertir",
  desempenoEstricto: false,
  exigirVozEjercicios: false,
  locucionEstricta: false,
  conteosEstrictos: false,
};

/** Convierte modo + ajustes en banderas fijas; `null` si algún valor no es admitido. */
export function banderasDePolitica(modo: unknown, ajustes: unknown): string[] | null {
  if (modo !== undefined && modo !== "predeterminada" && modo !== "estricta") return null;
  const base = modo === "estricta" ? ESTRICTO : PREDETERMINADO;
  if (ajustes !== undefined && (ajustes === null || typeof ajustes !== "object" || Array.isArray(ajustes))) return null;
  const a = (ajustes ?? {}) as Record<string, unknown>;
  for (const clave of Object.keys(a)) if (!(clave in PREDETERMINADO)) return null;
  const r = { ...base };
  if (a.camposDesconocidos !== undefined) {
    if (a.camposDesconocidos !== "advertir" && a.camposDesconocidos !== "rechazar") return null;
    r.camposDesconocidos = a.camposDesconocidos;
  }
  if (a.politicaLote !== undefined) {
    if (a.politicaLote !== "revertir" && a.politicaLote !== "omitir_items") return null;
    r.politicaLote = a.politicaLote;
  }
  for (const clave of ["desempenoEstricto", "exigirVozEjercicios", "locucionEstricta", "conteosEstrictos"] as const) {
    if (a[clave] !== undefined) {
      if (typeof a[clave] !== "boolean") return null;
      r[clave] = a[clave] as boolean;
    }
  }
  const banderas = ["--campos-desconocidos", r.camposDesconocidos, "--politica-lote", r.politicaLote];
  if (r.desempenoEstricto) banderas.push("--desempeno-estricto");
  if (r.exigirVozEjercicios) banderas.push("--exigir-voz-ejercicios");
  if (r.locucionEstricta) banderas.push("--locucion-estricta");
  if (r.conteosEstrictos) banderas.push("--conteos-estrictos");
  return banderas;
}

// ── Lectura estricta del informe de Python ──────────────────────────────────

const CATEGORIAS = new Set<Categoria>(["contrato", "curricular", "contenido", "calidad"]);
const COMPONENTES = new Set<Componente>(["T1", "T2", "T3"]);

class InformeNoValido extends Error {}

function exigir(condicion: unknown, motivo: string): asserts condicion {
  if (!condicion) throw new InformeNoValido(motivo);
}

function texto(valor: unknown, campo: string): string {
  exigir(typeof valor === "string", `${campo} no es texto`);
  return valor.length > MAX_TEXTO ? `${valor.slice(0, MAX_TEXTO)}…` : valor;
}

function textoONulo(valor: unknown, campo: string): string | null {
  return valor === null || valor === undefined ? null : texto(valor, campo);
}

function entero(valor: unknown, campo: string): number {
  exigir(typeof valor === "number" && Number.isInteger(valor) && valor >= 0, `${campo} no es un entero`);
  return valor;
}

/** `catalogo.capitulos` del informe (D2). Ausente = desconocido; mal formado = fallo. */
function catalogoConCapitulos(valor: unknown): boolean | null {
  if (valor === undefined) return null;
  exigir(valor !== null && typeof valor === "object" && !Array.isArray(valor), "catalogo no válido");
  const c = (valor as Record<string, unknown>).capitulos;
  exigir(c === null || typeof c === "boolean", "catalogo.capitulos no válido");
  return c as boolean | null;
}

function booleano(valor: unknown, campo: string): boolean {
  exigir(typeof valor === "boolean", `${campo} no es booleano`);
  return valor;
}

function hallazgo(crudo: unknown): ErrorValidacion | AdvertenciaValidacion {
  exigir(crudo && typeof crudo === "object" && !Array.isArray(crudo), "hallazgo no es un objeto");
  const h = crudo as Record<string, unknown>;
  const codigo = texto(h.codigo, "codigo");
  exigir(/^[a-z][a-z0-9_]{0,63}$/.test(codigo), "codigo no válido");
  exigir(h.severidad === "error" || h.severidad === "advertencia", "severidad no válida");
  exigir(CATEGORIAS.has(h.categoria as Categoria), "categoria no válida");
  exigir(COMPONENTES.has(h.origen as Componente), "origen no válido");
  const ruta = texto(h.ruta, "ruta");
  exigir(ruta.startsWith("$"), "ruta no válida");
  const base = {
    codigo,
    categoria: h.categoria as Categoria,
    ruta,
    mensaje: texto(h.mensaje, "mensaje"),
    componente: h.origen as Componente,
    ...(h.esperado !== undefined ? { esperado: texto(h.esperado, "esperado") } : {}),
    ...(h.encontrado !== undefined ? { encontrado: texto(h.encontrado, "encontrado") } : {}),
    ...(h.decision !== undefined ? { decision: texto(h.decision, "decision") } : {}),
  };
  return h.severidad === "error" ? { ...base, severidad: "error" } : { ...base, severidad: "advertencia" };
}

const ERRORES_DE_ENTRADA = new Set(["json_invalido", "clave_duplicada"]);

/** Valida la forma del informe y lo traduce al tipo público. Lanza `InformeNoValido`. */
export function interpretarInforme(documento: unknown, ejecucion: MetadatosEjecucion): ResultadoValidacion {
  exigir(documento && typeof documento === "object" && !Array.isArray(documento), "el informe no es un objeto");
  const d = documento as Record<string, unknown>;
  exigir(d.version === VERSION_INFORME, "versión de informe no admitida");
  exigir(d.contrato === VERSION_CONTRATO, "versión de contrato no admitida");
  exigir(typeof d.ok === "boolean" && typeof d.importable === "boolean", "ok/importable no válidos");
  exigir(d.politica_lote === "revertir" || d.politica_lote === "omitir_items", "politica_lote no válida");
  exigir(d.sha256 === null || (typeof d.sha256 === "string" && /^[0-9a-f]{64}$/.test(d.sha256)), "sha256 no válido");
  exigir(Array.isArray(d.hallazgos) && d.hallazgos.length <= MAX_HALLAZGOS, "hallazgos no válidos");
  exigir(Array.isArray(d.items_invalidos), "items_invalidos no válido");
  const hallazgos = (d.hallazgos as unknown[]).map(hallazgo);
  const errores = hallazgos.filter((h): h is ErrorValidacion => h.severidad === "error");
  const advertencias = hallazgos.filter((h): h is AdvertenciaValidacion => h.severidad === "advertencia");
  // Falla cerrada ante un informe incoherente.
  exigir(d.ok === (errores.length === 0), "ok no coincide con los errores");
  exigir(!d.importable || d.ok || d.politica_lote === "omitir_items", "importable incoherente");
  const ejecucionFinal = { ...ejecucion, versionInforme: VERSION_INFORME };

  if (errores.length > 0 && errores.every((e) => e.ruta === "$" && ERRORES_DE_ENTRADA.has(e.codigo))) {
    return { estado: "entrada_invalida", ok: false, versionContrato: VERSION_CONTRATO, errores, ejecucion: ejecucionFinal };
  }

  exigir(d.identificacion && typeof d.identificacion === "object", "identificacion no válida");
  exigir(d.resumen && typeof d.resumen === "object", "resumen no válido");
  const i = d.identificacion as Record<string, unknown>;
  const r = d.resumen as Record<string, unknown>;
  const identificacion: Identificacion = {
    codigoPaquete: textoONulo(i.codigo_paquete, "codigo_paquete"),
    version: textoONulo(i.version, "version"),
    capitulo: i.capitulo === null || i.capitulo === undefined ? null : entero(i.capitulo, "capitulo"),
    etapa: textoONulo(i.etapa, "etapa"),
    grado: textoONulo(i.grado, "grado"),
    ciclo: textoONulo(i.ciclo, "ciclo"),
    rama: textoONulo(i.rama, "rama"),
    competenciaId: textoONulo(i.competencia_id, "competencia_id"),
    // Extensión D2 (T6): el motor sólo emite estas claves si el paquete trae
    // `capitulo_id`; su ausencia equivale a «sin capítulo, sin verificar».
    capituloId: i.capitulo_id === undefined ? null : textoONulo(i.capitulo_id, "capitulo_id"),
    capituloVerificado: i.capitulo_verificado === undefined ? false : booleano(i.capitulo_verificado, "capitulo_verificado"),
  };
  exigir(!identificacion.capituloVerificado || identificacion.capituloId !== null, "capitulo verificado sin identificador");
  const resumen: ResumenValidacion = {
    errores: entero(r.errores, "errores"),
    advertencias: entero(r.advertencias, "advertencias"),
    metodos: entero(r.metodos, "metodos"),
    procedimientos: entero(r.procedimientos, "procedimientos"),
    ejercicios: entero(r.ejercicios, "ejercicios"),
    plantillas: entero(r.plantillas, "plantillas"),
    verificacionesMatematicas: entero(r.verificaciones_matematicas, "verificaciones_matematicas"),
    combinacionesVerificadas: entero(r.combinaciones_verificadas, "combinaciones_verificadas"),
  };
  exigir(resumen.errores === errores.length && resumen.advertencias === advertencias.length, "resumen incoherente");
  return {
    estado: "validado",
    ok: d.ok as boolean,
    importable: d.importable as boolean,
    versionContrato: VERSION_CONTRATO,
    politicaLote: d.politica_lote as "revertir" | "omitir_items",
    sha256: (d.sha256 as string | null) ?? null,
    identificacion,
    catalogoConCapitulos: catalogoConCapitulos(d.catalogo),
    resumen,
    itemsInvalidos: (d.items_invalidos as unknown[]).map((x) => texto(x, "items_invalidos")),
    errores,
    advertencias,
    ejecucion: ejecucionFinal,
  };
}

// ── Ejecución del proceso ───────────────────────────────────────────────────

type Ejecucion =
  | { tipo: "terminado"; codigo: number | null; senal: string | null; stdout: Buffer; stderr: string }
  | { tipo: "error_arranque"; codigo: string | undefined }
  | { tipo: "tiempo" }
  | { tipo: "salida_excesiva" };

function ejecutar(config: ConfiguracionPuente, argumentos: string[], entrada: Buffer, deps: DependenciasPuente): Promise<Ejecucion> {
  return new Promise((resolver) => {
    let hijo: ChildProcess;
    try {
      hijo = deps.lanzar(config.python, argumentos, {
        cwd: path.dirname(config.lanzador),
        // Sin NODE_ENV ni ninguna otra variable de la aplicación: a propósito.
        env: entornoMinimo(deps.entorno, deps.plataforma) as NodeJS.ProcessEnv,
        shell: false,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        // En POSIX, grupo de procesos propio para poder matar el árbol completo.
        detached: deps.plataforma !== "win32",
      });
    } catch (error) {
      resolver({ tipo: "error_arranque", codigo: (error as NodeJS.ErrnoException)?.code });
      return;
    }

    let terminado = false;
    const trozos: Buffer[] = [];
    let bytesSalida = 0;
    let stderr = "";
    const finalizar = (resultado: Ejecucion) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(reloj);
      resolver(resultado);
    };
    const reloj = setTimeout(() => {
      deps.terminar(hijo);
      finalizar({ tipo: "tiempo" });
    }, config.tiempoMaximoMs);

    hijo.on("error", (error: NodeJS.ErrnoException) => finalizar({ tipo: "error_arranque", codigo: error.code }));
    hijo.stdout?.on("data", (trozo: Buffer) => {
      if (terminado) return;
      bytesSalida += trozo.length;
      if (bytesSalida > config.maxSalidaBytes) {
        deps.terminar(hijo);
        finalizar({ tipo: "salida_excesiva" });
        return;
      }
      trozos.push(trozo);
    });
    hijo.stderr?.on("data", (trozo: Buffer) => {
      if (stderr.length < MAX_STDERR) stderr += trozo.toString("utf8").slice(0, MAX_STDERR - stderr.length);
    });
    hijo.on("close", (codigo: number | null, senal: NodeJS.Signals | null) =>
      finalizar({ tipo: "terminado", codigo, senal, stdout: Buffer.concat(trozos), stderr }),
    );
    // El hijo puede cerrar stdin antes de leerlo todo (EPIPE): no es un fallo del servidor.
    hijo.stdin?.on("error", () => {});
    hijo.stdin?.end(entrada);
  });
}

// ── Ejecución remota (T14) ──────────────────────────────────────────────────

type EjecucionRemota =
  | Ejecucion
  | { tipo: "http"; estado: number; error: string | null }
  | { tipo: "red"; detalle: string };

/** Lee el cuerpo sin pasar de `maximo` bytes; `null` si lo supera. */
async function leerAcotado(respuesta: Response, maximo: number): Promise<Buffer | null> {
  if (!respuesta.body) return Buffer.alloc(0);
  const lector = respuesta.body.getReader();
  const trozos: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > maximo) {
      await lector.cancel().catch(() => {});
      return null;
    }
    trozos.push(Buffer.from(value));
  }
  return Buffer.concat(trozos);
}

async function ejecutarRemoto(
  config: ConfiguracionPuente,
  remoto: ValidadorRemoto,
  banderas: string[],
  entrada: Buffer,
  deps: DependenciasPuente,
): Promise<EjecucionRemota> {
  const consulta = new URLSearchParams(banderas.map((b) => ["b", b])).toString();
  const control = new AbortController();
  let agotado = false;
  const reloj = setTimeout(() => {
    agotado = true;
    control.abort();
  }, config.tiempoMaximoMs);
  try {
    const respuesta = await deps.pedir(`${remoto.url}?${consulta}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${remoto.token}`, "Content-Type": "application/json" },
      body: new Uint8Array(entrada),
      redirect: "error",
      cache: "no-store",
      signal: control.signal,
    });
    const cuerpo = await leerAcotado(respuesta, config.maxSalidaBytes);
    if (cuerpo === null) return { tipo: "salida_excesiva" };
    if (respuesta.status !== 200) {
      let error: string | null = null;
      try {
        const datos = JSON.parse(cuerpo.toString("utf8")) as { error?: unknown };
        if (typeof datos.error === "string" && /^[a-z_]{1,40}$/.test(datos.error)) error = datos.error;
      } catch {
        // cuerpo no JSON (proxy, página de error): sólo cuenta el estado
      }
      return { tipo: "http", estado: respuesta.status, error };
    }
    const crudo = respuesta.headers.get("x-ingesta-codigo") ?? "";
    if (!/^\d{1,3}$/.test(crudo)) return { tipo: "http", estado: 200, error: "sin_codigo" };
    return { tipo: "terminado", codigo: Number(crudo), senal: null, stdout: cuerpo, stderr: "" };
  } catch (error) {
    if (agotado) return { tipo: "tiempo" };
    const causa = (error as { cause?: { code?: unknown } })?.cause?.code;
    return { tipo: "red", detalle: typeof causa === "string" ? causa : (error as Error)?.name ?? "desconocido" };
  } finally {
    clearTimeout(reloj);
  }
}

/** Estado HTTP del servicio → tipo de fallo (sin exponer detalles). */
function falloHttp(estado: number, error: string | null): TipoFalloEjecucion {
  if (error === "catalogo_no_configurado") return "catalogo_no_configurado";
  if (estado === 401 || error === "sin_token" || estado === 400) return "configuracion_invalida";
  if (estado === 413) return "entrada_demasiado_grande";
  if (estado === 429) return "ocupado";
  if (estado === 200) return "salida_invalida";
  return "arranque_fallido";
}

// ── API ─────────────────────────────────────────────────────────────────────

export type ValidadorCurricular = (solicitud: SolicitudValidacion) => Promise<ResultadoValidacion>;

function serializarPaquete(paquete: unknown): Buffer | null {
  if (typeof paquete === "string") return Buffer.from(paquete, "utf8");
  if (paquete instanceof Uint8Array) return Buffer.from(paquete.buffer, paquete.byteOffset, paquete.byteLength);
  if (paquete !== null && typeof paquete === "object") {
    try {
      const texto = JSON.stringify(paquete);
      return typeof texto === "string" ? Buffer.from(texto, "utf8") : null;
    } catch {
      return null; // ciclos, BigInt…
    }
  }
  return null;
}

/**
 * Crea un validador con su propia configuración y su propio límite de
 * concurrencia. La aplicación usa la instancia única de `servidor.ts`.
 */
export function crearValidadorCurricular(
  configuracion: LecturaConfiguracion = leerConfiguracion(),
  dependencias: Partial<DependenciasPuente> = {},
): ValidadorCurricular & { estado: () => { activos: number; enCola: number } } {
  const deps: DependenciasPuente = { ...DEPENDENCIAS, ...dependencias };
  const semaforo = new Semaforo(
    configuracion.ok ? configuracion.configuracion.maxConcurrencia : 1,
    configuracion.ok ? configuracion.configuracion.maxEnCola : 0,
  );

  const validar = async (solicitud: SolicitudValidacion): Promise<ResultadoValidacion> => {
    const inicio = deps.ahora();
    const modo: ModoValidacion = solicitud?.modo === "estricta" ? "estricta" : "predeterminada";
    let bytesEntrada = 0;
    const metadatos = (): MetadatosEjecucion => ({ duracionMs: Math.max(0, deps.ahora() - inicio), bytesEntrada, modo, versionInforme: null });
    const fallo = (tipo: TipoFalloEjecucion, registro: Partial<EventoRegistro> = {}): ResultadoValidacion => {
      const ejecucion = metadatos();
      if (tipo !== "solicitud_invalida" && tipo !== "entrada_demasiado_grande") {
        deps.registrar({ evento: "fallo_ejecucion", tipo, duracionMs: ejecucion.duracionMs, ...registro });
      }
      const detalle: FalloEjecucion = { tipo, mensaje: MENSAJES[tipo], reintentable: REINTENTABLES.has(tipo) };
      return { estado: "fallo_ejecucion", ok: false, fallo: detalle, ejecucion };
    };

    if (typeof window !== "undefined") return fallo("entorno_no_servidor");
    if (!configuracion.ok) return fallo("configuracion_invalida", { detalle: configuracion.motivo });
    const config = configuracion.configuracion;
    const remoto = config.remoto;
    if (!remoto && !config.catalogo) return fallo("catalogo_no_configurado", { detalle: "INGESTA_CATALOGO_CNEB vacía" });

    if (!solicitud || typeof solicitud !== "object") return fallo("solicitud_invalida");
    const banderas = banderasDePolitica(solicitud.modo, solicitud.ajustes);
    if (!banderas) return fallo("solicitud_invalida");

    const entrada = serializarPaquete(solicitud.paquete);
    if (!entrada) {
      return {
        estado: "entrada_invalida",
        ok: false,
        versionContrato: VERSION_CONTRATO,
        errores: [{
          codigo: "json_invalido",
          severidad: "error",
          categoria: "contrato",
          ruta: "$",
          mensaje: "el paquete no se puede representar como JSON",
          componente: "T3",
        }],
        ejecucion: metadatos(),
      };
    }
    bytesEntrada = entrada.length;
    if (entrada.length > config.maxEntradaBytes) return fallo("entrada_demasiado_grande");
    if (!remoto) {
      if (!deps.existe(config.python)) return fallo("interprete_no_encontrado", { detalle: "intérprete inexistente" });
      if (!deps.existe(config.lanzador)) return fallo("arranque_fallido", { detalle: "lanzador inexistente" });
    }

    if (!(await semaforo.adquirir())) return fallo("ocupado");
    try {
      let r: EjecucionRemota;
      if (remoto) {
        r = await ejecutarRemoto(config, remoto, banderas, entrada, deps);
      } else {
        const argumentos = [
          "-I", // aislado: sin PYTHON*, sin site de usuario, sin directorio actual
          "-X",
          "utf8",
          config.lanzador,
          "--formato-puente",
          `--catalogo=${config.catalogo}`,
          ...banderas,
        ];
        r = await ejecutar(config, argumentos, entrada, deps);
      }
      if (r.tipo === "http") {
        return fallo(falloHttp(r.estado, r.error), { codigoSalida: r.estado, detalle: r.error ?? "sin detalle" });
      }
      if (r.tipo === "red") return fallo("arranque_fallido", { detalle: `servicio remoto: ${sanearDiagnostico(r.detalle, 80)}` });
      if (r.tipo === "error_arranque") {
        return fallo(r.codigo === "ENOENT" ? "interprete_no_encontrado" : "arranque_fallido", { detalle: r.codigo ?? "desconocido" });
      }
      if (r.tipo === "tiempo") return fallo("tiempo_agotado");
      if (r.tipo === "salida_excesiva") return fallo("salida_excesiva");

      const diagnostico = sanearDiagnostico(r.stderr);
      const registro = { codigoSalida: r.codigo, senal: r.senal, diagnostico };
      if (r.senal !== null || r.codigo === null) return fallo("salida_inesperada", registro);
      if (r.codigo === SALIDA_CATALOGO) return fallo("catalogo_invalido", registro);
      if (r.codigo === SALIDA_USO) return fallo("arranque_fallido", registro);
      if (r.codigo !== SALIDA_INFORME) return fallo("salida_inesperada", registro);

      let documento: unknown;
      try {
        const textoSalida = new TextDecoder("utf-8", { fatal: true }).decode(r.stdout).trim();
        exigir(textoSalida.length > 0 && !textoSalida.includes("\n"), "stdout no es una sola línea JSON");
        documento = JSON.parse(textoSalida);
      } catch (error) {
        return fallo("salida_invalida", { ...registro, detalle: error instanceof InformeNoValido ? error.message : "JSON no válido" });
      }
      try {
        return interpretarInforme(documento, metadatos());
      } catch (error) {
        return fallo("salida_invalida", { ...registro, detalle: error instanceof InformeNoValido ? error.message : "informe no válido" });
      }
    } finally {
      semaforo.liberar();
    }
  };
  return Object.assign(validar, { estado: () => semaforo.estado });
}
