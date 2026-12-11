"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  capituloDePaqueteSubido,
  comprobarArchivoPaquete,
  comprobacionesEjercicio,
  hallazgosEjercicio,
  delCapitulo,
  dentroDe,
  deRuta,
  estadoComprobacion,
  hallazgos as hallazgosDe,
  huellaContenido,
  lista,
  metadatosCneb,
  recuentos,
  texto,
  textos,
  type CapituloRevision,
  type Hallazgo,
  type IdentidadVista,
  type Json,
  type OpcionCapitulo,
  type ResultadoValidacion,
} from "@/lib/revision/modelo";

import {
  DECISIONES,
  estadoCiclo,
  informeMarkdown,
  listaCorrecciones,
  porDecision,
  type Correccion,
  type Destino,
  type GrupoCorreccion,
} from "@/lib/revision/correcciones";

import { Campo, Dato, Insignia, InsigniaKatexLocal, InsigniaPistas, ListaHallazgos, VistaLatex } from "./piezas";

type Pestana = "metadatos" | "metodos" | "ejercicios" | "correcciones";
const PESTANAS: { id: Pestana; titulo: string }[] = [
  { id: "metadatos", titulo: "Metadatos CNEB" },
  { id: "metodos", titulo: "Métodos / Procedimientos" },
  { id: "ejercicios", titulo: "Ejercicios" },
  { id: "correcciones", titulo: "Correcciones" },
];

const claveBorrador = (id: string) => `mentoria:revision-borrador:${id}`;

/** Copia profunda con un valor cambiado en `ruta` (claves e índices). */
function conValor(obj: Json, ruta: (string | number)[], valor: unknown): Json {
  const copia = structuredClone(obj) as Json;
  let cursor: Record<string | number, unknown> = copia;
  for (const paso of ruta.slice(0, -1)) cursor = cursor[paso] as Record<string | number, unknown>;
  cursor[ruta[ruta.length - 1]] = valor;
  return copia;
}

export function RevisionCurricular({
  opciones,
  capitulo,
  pedido,
}: {
  opciones: OpcionCapitulo[];
  capitulo: CapituloRevision | null;
  pedido: string | null;
}) {
  const router = useRouter();
  // Paquete subido: SÓLO en memoria de esta página (ni localStorage, ni sessionStorage, ni servidor).
  const [subido, setSubido] = useState<PaqueteSubido | null>(null);
  const [cargas, setCargas] = useState(0);
  const irA = (id: string) => {
    setSubido(null);
    router.push(`/admin/revision?capitulo=${encodeURIComponent(id)}`);
  };
  const cargador = (
    <CargarPaquete
      subido={subido}
      onCargar={(p) => {
        setSubido(p);
        setCargas((n) => n + 1);
      }}
      onDescartar={() => setSubido(null)}
    />
  );

  if (subido) {
    return (
      <div className="space-y-6">
        {cargador}
        <Revision key={`subido-${cargas}`} capitulo={subido.capitulo} textoOriginal={subido.texto} nombreArchivo={subido.nombre} opciones={opciones} onCambiar={irA} />
      </div>
    );
  }

  if (!capitulo) {
    return (
      <div className="space-y-4">
        {cargador}
        <Selector opciones={opciones} actual={null} onCambiar={irA} />
        <Alert>
          <AlertTitle>{pedido ? "Ese capítulo no existe o no se puede revisar aquí" : "No hay capítulos para revisar"}</AlertTitle>
          <AlertDescription>
            Todavía no hay capítulos importados en la base de datos (la importación curricular no está conectada a la base en
            este entorno). {opciones.length ? "Elige uno de la lista." : "La demostración está desactivada en este entorno."}
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      {cargador}
      <Revision capitulo={capitulo} opciones={opciones} onCambiar={irA} />
    </div>
  );
}

interface PaqueteSubido {
  nombre: string;
  bytes: number;
  /** El texto EXACTO del archivo: es lo que se valida. */
  texto: string;
  capitulo: CapituloRevision;
}

/** Selección de un paquete JSON del equipo de quien revisa. Nada se guarda. */
function CargarPaquete({
  subido,
  onCargar,
  onDescartar,
}: {
  subido: PaqueteSubido | null;
  onCargar: (p: PaqueteSubido) => void;
  onDescartar: () => void;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const [estado, setEstado] = useState<{ tipo: "libre" } | { tipo: "leyendo" } | { tipo: "error"; mensaje: string }>({ tipo: "libre" });

  async function elegir(archivo: File | undefined) {
    if (!archivo) return;
    setEstado({ tipo: "leyendo" });
    try {
      // Se comprueba el tamaño ANTES de leerlo entero.
      const texto = archivo.size > 0 && archivo.size <= 2 * 1024 * 1024 ? await archivo.text() : "";
      const r = comprobarArchivoPaquete(archivo.name, archivo.size, archivo.size > 2 * 1024 * 1024 ? "x" : texto);
      if (!r.ok) {
        setEstado({ tipo: "error", mensaje: r.mensaje });
        return;
      }
      onCargar({ nombre: archivo.name, bytes: archivo.size, texto, capitulo: capituloDePaqueteSubido(archivo.name, r.paquete) });
      setEstado({ tipo: "libre" });
    } catch {
      setEstado({ tipo: "error", mensaje: "No se pudo leer el archivo." });
    } finally {
      if (entrada.current) entrada.current.value = "";
    }
  }

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-3 pt-6">
        <div className="flex-1 space-y-1">
          <div className="text-sm font-medium">Revisar un paquete curricular (JSON) de tu equipo</div>
          <p className="text-xs text-muted-foreground">
            Vista previa y validación: el paquete NO se importa, no se guarda en la base de datos ni en el navegador, y se
            descarta al cerrar la página. Máximo 2 MiB.
          </p>
          {subido ? (
            <p className="text-xs">
              Cargado: <span className="font-mono">{subido.nombre}</span> ({(subido.bytes / 1024).toFixed(1)} KiB)
            </p>
          ) : null}
          {estado.tipo === "error" ? <p className="text-xs text-destructive">{estado.mensaje}</p> : null}
        </div>
        <input
          ref={entrada}
          type="file"
          accept=".json,application/json"
          className="hidden"
          aria-label="Archivo del paquete curricular"
          onChange={(e) => void elegir(e.target.files?.[0])}
        />
        <Button variant={subido ? "outline" : "default"} onClick={() => entrada.current?.click()} disabled={estado.tipo === "leyendo"}>
          {estado.tipo === "leyendo" ? "Leyendo…" : subido ? "Elegir otro paquete" : "Elegir paquete JSON"}
        </Button>
        {subido ? (
          <Button variant="ghost" onClick={onDescartar}>
            Descartar paquete
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Selector({ opciones, actual, onCambiar }: { opciones: OpcionCapitulo[]; actual: string | null; onCambiar: (id: string) => void }) {
  if (!opciones.length) return null;
  return (
    <label className="flex flex-wrap items-center gap-3 text-sm">
      <span className="font-medium">Capítulo</span>
      <select
        className="h-10 min-w-[18rem] rounded-md border border-input bg-background px-3 text-sm"
        value={actual ?? ""}
        onChange={(e) => onCambiar(e.target.value)}
      >
        {actual === null ? <option value="">Elige un capítulo…</option> : null}
        {actual !== null && !opciones.some((o) => o.id === actual) ? (
          <option value={actual} disabled>
            [PAQUETE SUBIDO] (elige un capítulo para salir)
          </option>
        ) : null}
        {opciones.map((o) => (
          <option key={o.id} value={o.id}>
            {o.fuente === "demostracion" ? "[DEMOSTRACIÓN] " : ""}
            {o.titulo}
          </option>
        ))}
      </select>
    </label>
  );
}

type EstadoValidacion =
  | { tipo: "inicial" }
  | { tipo: "validando" }
  | { tipo: "resultado"; resultado: ResultadoValidacion; huella: string; cuando: string; identidad: IdentidadVista | null }
  | { tipo: "error_red"; mensaje: string };

function Revision({
  capitulo,
  opciones,
  onCambiar,
  textoOriginal,
  nombreArchivo,
}: {
  capitulo: CapituloRevision;
  opciones: OpcionCapitulo[];
  onCambiar: (id: string) => void;
  /** Sólo paquete subido: los bytes exactos del archivo, que es lo que se valida. */
  textoOriginal?: string;
  nombreArchivo?: string;
}) {
  const editable = capitulo.edicion.disponible;
  const [guardado, setGuardado] = useState<Json>(capitulo.paquete);
  const [trabajo, setTrabajo] = useState<Json>(capitulo.paquete);
  const [hayBorradorLocal, setHayBorradorLocal] = useState(false);
  const [pestana, setPestana] = useState<Pestana>("ejercicios");
  const [validacion, setValidacion] = useState<EstadoValidacion>({ tipo: "inicial" });
  // «Ver» desde Correcciones: qué ejercicio abrir (el contador fuerza a reabrirlo).
  const [foco, setFoco] = useState<{ ejercicio: number; n: number } | null>(null);
  const ver = (d: Destino) => {
    setPestana(d.pestana);
    if (d.ejercicio !== undefined) setFoco((f) => ({ ejercicio: d.ejercicio as number, n: (f?.n ?? 0) + 1 }));
  };

  // Borrador LOCAL (sólo demostración): se recupera de este navegador.
  useEffect(() => {
    if (!editable) return;
    try {
      const crudo = window.localStorage.getItem(claveBorrador(capitulo.id));
      if (crudo) {
        const p = JSON.parse(crudo) as Json;
        setGuardado(p);
        setTrabajo(p);
        setHayBorradorLocal(true);
      }
    } catch {
      /* borrador ilegible: se ignora y se parte del original */
    }
  }, [capitulo.id, editable]);

  const huellaTrabajo = useMemo(() => huellaContenido(trabajo), [trabajo]);
  const huellaGuardado = useMemo(() => huellaContenido(guardado), [guardado]);
  const sinGuardar = huellaTrabajo !== huellaGuardado;

  const resultado = validacion.tipo === "resultado" ? validacion.resultado : null;
  const vigente = validacion.tipo === "resultado" && validacion.huella === huellaTrabajo;
  const validado = vigente && resultado?.estado === "validado";
  const hs: Hallazgo[] = vigente ? hallazgosDe(resultado) : [];
  const identificacion = validado && resultado?.estado === "validado" ? resultado.identificacion : null;
  const identidad = vigente && validacion.tipo === "resultado" ? validacion.identidad : null;
  const subido = capitulo.fuente === "paquete_subido";

  const cambiar = (ruta: (string | number)[], valor: unknown) => (editable ? setTrabajo((t) => conValor(t, ruta, valor)) : undefined);
  const editor = (ruta: (string | number)[]) => (editable ? (v: string) => cambiar(ruta, v) : undefined);

  function guardar() {
    window.localStorage.setItem(claveBorrador(capitulo.id), JSON.stringify(trabajo));
    setGuardado(trabajo);
    setHayBorradorLocal(true);
  }
  function descartar() {
    window.localStorage.removeItem(claveBorrador(capitulo.id));
    setGuardado(capitulo.paquete);
    setTrabajo(capitulo.paquete);
    setHayBorradorLocal(false);
  }
  async function validar() {
    const huella = huellaGuardado;
    setValidacion({ tipo: "validando" });
    try {
      const r = subido
        ? await fetch("/api/admin/revision/validar-paquete", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: textoOriginal ?? JSON.stringify(guardado),
          })
        : await fetch("/api/admin/revision/validar", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ capituloId: capitulo.id, paquete: guardado }),
          });
      const cuerpo = await r.json().catch(() => null);
      const resultado = subido ? cuerpo?.resultado : cuerpo;
      if (!r.ok || !resultado || typeof resultado.estado !== "string") {
        setValidacion({ tipo: "error_red", mensaje: (cuerpo && typeof cuerpo.error === "string" && cuerpo.error) || `HTTP ${r.status}` });
        return;
      }
      setValidacion({
        tipo: "resultado",
        resultado: resultado as ResultadoValidacion,
        huella,
        cuando: new Date().toLocaleTimeString(),
        identidad: subido ? ((cuerpo.identidad ?? null) as IdentidadVista | null) : null,
      });
    } catch {
      setValidacion({ tipo: "error_red", mensaje: "No se pudo contactar con el servidor." });
    }
  }

  const n = recuentos(trabajo);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Selector opciones={opciones} actual={capitulo.id} onCambiar={onCambiar} />
        {capitulo.fuente === "demostracion" ? (
          <Badge variant="aviso" className="text-sm">DEMOSTRACIÓN · contenido sintético, no es material del cliente</Badge>
        ) : subido ? (
          <Badge variant="aviso" className="text-sm">PAQUETE SUBIDO · temporal, no está en la base de datos</Badge>
        ) : (
          <Badge variant="contorno" className="text-sm">Datos reales · sólo lectura</Badge>
        )}
      </div>

      <Resumen capitulo={capitulo} paquete={trabajo} identificacion={identificacion} identidad={identidad} recuento={n} validacion={validacion} vigente={vigente} />

      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 pt-6">
          {editable ? (
            <>
              <Button onClick={guardar} disabled={!sinGuardar}>
                Guardar borrador
              </Button>
              <Button variant="outline" onClick={descartar} disabled={!hayBorradorLocal && !sinGuardar}>
                Descartar borrador
              </Button>
            </>
          ) : null}
          <Button variant="secondary" onClick={validar} disabled={!capitulo.validacion.disponible || sinGuardar || validacion.tipo === "validando"}>
            {validacion.tipo === "validando" ? "Validando…" : subido ? "Validar paquete" : "Validar capítulo"}
          </Button>
          <div className="basis-full space-y-1 text-xs text-muted-foreground">
            <p>Edición: {capitulo.edicion.motivo}</p>
            <p>Validación: {capitulo.validacion.motivo}</p>
            {sinGuardar ? <p className="text-amber-700 dark:text-amber-500">Hay cambios sin guardar: guarda el borrador antes de validar.</p> : null}
            <p>Publicación: no disponible en esta versión. Guardar nunca publica.</p>
          </div>
        </CardContent>
      </Card>

      <div className="border-b">
        <div className="flex gap-1 overflow-x-auto" role="tablist">
          {PESTANAS.filter((p) => p.id !== "correcciones" || capitulo.validacion.disponible).map((p) => (
            <button
              key={p.id}
              role="tab"
              aria-selected={pestana === p.id}
              onClick={() => setPestana(p.id)}
              className={cn(
                "-mb-px whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium",
                pestana === p.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {p.titulo}
              {p.id === "correcciones" && validado ? ` (${hs.length})` : ""}
            </button>
          ))}
        </div>
      </div>

      {pestana === "metadatos" ? <PestanaMetadatos paquete={trabajo} identificacion={identificacion} identidad={identidad} hs={hs} validado={validado} /> : null}
      {pestana === "metodos" ? <PestanaMetodos paquete={trabajo} hs={hs} validado={validado} editor={editor} /> : null}
      {pestana === "ejercicios" ? (
        <PestanaEjercicios
          key={foco ? `foco-${foco.n}` : "ejercicios"}
          inicial={foco?.ejercicio}
          paquete={trabajo}
          hs={hs}
          validado={validado}
          editor={editor}
          cambiar={editable ? cambiar : undefined}
          evidencia={capitulo.evidencia}
        />
      ) : null}
      {pestana === "correcciones" ? (
        <PestanaCorrecciones
          capitulo={capitulo}
          paquete={trabajo}
          validacion={validacion}
          vigente={vigente}
          hs={hs}
          nombreArchivo={nombreArchivo ?? null}
          textoOriginal={textoOriginal ?? null}
          onVer={ver}
        />
      ) : null}
    </div>
  );
}

function Resumen({
  capitulo,
  paquete,
  identificacion,
  identidad,
  recuento,
  validacion,
  vigente,
}: {
  capitulo: CapituloRevision;
  paquete: Json;
  identificacion: { ciclo: string | null; capitulo: number | null } | null;
  identidad: IdentidadVista | null;
  recuento: ReturnType<typeof recuentos>;
  validacion: EstadoValidacion;
  vigente: boolean;
}) {
  const m = metadatosCneb(paquete, identificacion);
  const valor = (etiqueta: string) => m.find((x) => x.etiqueta === etiqueta)?.valor ?? null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{capitulo.titulo}</CardTitle>
        <CardDescription>
          {valor("Código del paquete") ?? "Sin código de paquete"} · capítulo {valor("Identificador de capítulo") ?? "sin identificador"}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Dato etiqueta="Etapa y grado" falta={!valor("Etapa") && !valor("Grado")}>
          {[valor("Etapa"), valor("Grado")].filter(Boolean).join(" · ")}
        </Dato>
        <Dato etiqueta="Ciclo CNEB">{valor("Ciclo CNEB") ?? <span className="text-muted-foreground">se conoce al validar</span>}</Dato>
        <Dato etiqueta="Competencia" falta={!valor("Competencia")}>
          {valor("Competencia")}
        </Dato>
        <Dato etiqueta="Capacidades" falta={!valor("Capacidades")}>
          {valor("Capacidades")}
        </Dato>
        <Dato etiqueta="Publicación">
          {capitulo.publicacion.estado}
          {capitulo.publicacion.version ? ` · versión ${capitulo.publicacion.version}` : " · versión no disponible"}
          <p className="text-xs text-muted-foreground">{capitulo.publicacion.nota}</p>
        </Dato>
        <Dato etiqueta="Contenido">
          {recuento.metodos} método(s) · {recuento.procedimientos} procedimiento(s) · {recuento.ejercicios} ejercicio(s) ({recuento.plantillas} plantilla(s))
        </Dato>
        <Dato etiqueta="Pistas (Virrey: exactamente 3)">
          {recuento.pistasDistintasDeTres ? (
            <Badge variant="error">{recuento.pistasDistintasDeTres} ejercicio(s) sin 3 pistas</Badge>
          ) : (
            <Badge variant="exito">todos con 3</Badge>
          )}
        </Dato>
        <Dato etiqueta="Validación del capítulo">
          <EstadoCapitulo validacion={validacion} vigente={vigente} capitulo={capitulo} />
        </Dato>
        {capitulo.fuente === "paquete_subido" ? (
          <Dato etiqueta="Identidad del capítulo (T6.1)">
            <VistaIdentidad identidad={identidad} />
          </Dato>
        ) : null}
      </CardContent>
    </Card>
  );
}

function EstadoCapitulo({ validacion, vigente, capitulo }: { validacion: EstadoValidacion; vigente: boolean; capitulo: CapituloRevision }) {
  if (!capitulo.validacion.disponible) {
    const filas = Object.values(capitulo.evidencia);
    const conEvidencia = filas.filter((e) => e.validado).length;
    return (
      <span className="space-y-1">
        <Badge variant="contorno">revalidación no disponible</Badge>
        <span className="block text-xs text-muted-foreground">
          Evidencia guardada al importar: {conEvidencia} de {filas.length} ejercicio(s) marcados como validados.
        </span>
      </span>
    );
  }
  if (validacion.tipo === "inicial") return <Badge variant="contorno">sin validar</Badge>;
  if (validacion.tipo === "validando") return <Badge variant="neutro">validando…</Badge>;
  if (validacion.tipo === "error_red") return <Badge variant="error">no se pudo validar: {validacion.mensaje}</Badge>;
  const r = validacion.resultado;
  if (r.estado === "fallo_ejecucion") {
    if (r.fallo.tipo === "catalogo_no_configurado" || r.fallo.tipo === "catalogo_invalido") {
      return (
        <span className="space-y-1">
          <Badge variant="aviso">catálogo CNEB no disponible</Badge>
          <span className="block text-xs text-muted-foreground">
            {r.fallo.tipo === "catalogo_no_configurado"
              ? "El servidor no tiene configurado el catálogo CNEB del cliente."
              : "El catálogo CNEB configurado en el servidor no es válido."}{" "}
            No se usa un catálogo de sustitución: el paquete NO se ha validado.
          </span>
        </span>
      );
    }
    return (
      <span className="space-y-1">
        <Badge variant="aviso">validador no disponible</Badge>
        <span className="block text-xs text-muted-foreground">{r.fallo.mensaje}</span>
      </span>
    );
  }
  if (r.estado === "entrada_invalida") return <Badge variant="error">el capítulo no es un JSON aceptable</Badge>;
  return (
    <span className="space-y-1">
      {!vigente ? <Badge variant="aviso">desactualizada: el borrador cambió</Badge> : null}
      <Badge variant={r.ok ? "exito" : "error"}>{r.ok ? "superada" : "no superada"}</Badge>
      <span className="block text-xs text-muted-foreground">
        {r.resumen.errores} error(es) · {r.resumen.advertencias} aviso(s) · {r.resumen.verificacionesMatematicas} verificaciones SymPy ·{" "}
        {r.resumen.combinacionesVerificadas} combinaciones · {validacion.cuando}
      </span>
    </span>
  );
}

// ── Pestaña: Metadatos CNEB ─────────────────────────────────────────────────

function PestanaMetadatos({
  paquete,
  identificacion,
  identidad,
  hs,
  validado,
}: {
  paquete: Json;
  identificacion: { ciclo: string | null; capitulo: number | null } | null;
  identidad: IdentidadVista | null;
  hs: Hallazgo[];
  validado: boolean;
}) {
  const campos = metadatosCneb(paquete, identificacion);
  const generales = delCapitulo(hs);
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Metadatos CNEB</CardTitle>
          <CardDescription>
            Lo que trae el capítulo. Un campo marcado «falta» no está en los datos: no se rellena con suposiciones. La edición de
            metadatos no está disponible en esta versión.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="divide-y">
            {campos.map((c) => (
              <div key={c.etiqueta} className="grid gap-1 py-3 sm:grid-cols-[14rem_1fr]">
                <dt className="text-sm font-medium">
                  {c.etiqueta}
                  <span className="block font-mono text-xs font-normal text-muted-foreground">{c.ruta}</span>
                </dt>
                <dd className="text-sm">
                  {c.valor ?? <Badge variant="aviso">falta</Badge>}
                  {!c.valor && c.nota ? <span className="ml-2 text-xs text-muted-foreground">{c.nota}</span> : null}
                </dd>
              </div>
            ))}
            {identidad ? (
              <div className="grid gap-1 py-3 sm:grid-cols-[14rem_1fr]">
                <dt className="text-sm font-medium">Identidad del capítulo (T6.1)</dt>
                <dd className="text-sm">
                  <VistaIdentidad identidad={identidad} />
                </dd>
              </div>
            ) : null}
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Hallazgos del capítulo</CardTitle>
          <CardDescription>Los que no son de un método, procedimiento o ejercicio concreto (contrato, catálogo, recuentos).</CardDescription>
        </CardHeader>
        <CardContent>
          {validado ? <ListaHallazgos hallazgos={generales} vacio="Sin hallazgos generales." /> : <p className="text-sm text-muted-foreground">Valida el capítulo para verlos.</p>}
        </CardContent>
      </Card>
    </div>
  );
}

/** Identidad resuelta por el servidor tras validar. Una clave DERIVADA no es un id oficial del MINEDU. */
function VistaIdentidad({ identidad }: { identidad: IdentidadVista | null }) {
  if (!identidad) return <span className="text-muted-foreground">se conoce al validar</span>;
  if (!identidad.ok) {
    return (
      <span className="space-y-1">
        <Badge variant="error">sin identidad</Badge>
        <span className="block text-xs text-muted-foreground">{identidad.mensaje}</span>
      </span>
    );
  }
  return (
    <span className="space-y-1">
      {identidad.origen === "CATALOGO" ? (
        <Badge variant="exito">del catálogo</Badge>
      ) : (
        <Badge variant="aviso">derivada, no oficial</Badge>
      )}
      <span className="block font-mono text-xs">{identidad.capituloId}</span>
      <span className="block text-xs text-muted-foreground">
        Competencia {identidad.competenciaId}
        {identidad.origen === "DERIVADA"
          ? " · El catálogo no trae capítulos: la clave se deriva del paquete y no es un identificador oficial."
          : ""}
      </span>
    </span>
  );
}

// ── Pestaña: Métodos / Procedimientos ───────────────────────────────────────

type Editor = (ruta: (string | number)[]) => ((v: string) => void) | undefined;

function PestanaMetodos({ paquete, hs, validado, editor }: { paquete: Json; hs: Hallazgo[]; validado: boolean; editor: Editor }) {
  const metodos = lista(paquete.metodos);
  const procedimientos = lista(paquete.procedimientos);
  if (!metodos.length && !procedimientos.length) return <p className="text-sm text-muted-foreground">Este capítulo no trae métodos ni procedimientos.</p>;
  const estado = (ruta: string) => estadoComprobacion(validado, deRuta(hs, ruta), () => true);
  return (
    <div className="space-y-6">
      {metodos.map((m, i) => {
        const ruta = `$.metodos[${i}]`;
        return (
          <Card key={ruta}>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="neutro">Método {i + 1}</Badge>
                <Insignia etiqueta="Validación" estado={estado(ruta)} />
                <InsigniaKatexLocal expresiones={[texto(m.formula_katex), texto(m.ejemplo_katex)]} />
              </div>
              <CardTitle className="text-lg">{texto(m.titulo) ?? "(sin título)"}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 lg:grid-cols-2">
              <Campo etiqueta="Explicación del avatar" valor={texto(m.explicacion_avatar)} onChange={editor(["metodos", i, "explicacion_avatar"])} multilinea />
              <Campo etiqueta="Locución del avatar" valor={texto(m.locucion_avatar)} onChange={editor(["metodos", i, "locucion_avatar"])} multilinea />
              <Campo etiqueta="Fórmula (LaTeX)" valor={texto(m.formula_katex)} onChange={editor(["metodos", i, "formula_katex"])} latex />
              <Campo etiqueta="Ejemplo resuelto (LaTeX)" valor={texto(m.ejemplo_katex)} onChange={editor(["metodos", i, "ejemplo_katex"])} latex />
              <div className="lg:col-span-2">
                <ListaHallazgos hallazgos={deRuta(hs, ruta)} />
              </div>
            </CardContent>
          </Card>
        );
      })}
      {procedimientos.map((p, i) => {
        const ruta = `$.procedimientos[${i}]`;
        const pasos = lista(p.pasos);
        const ahora = (p.ahora_tu && typeof p.ahora_tu === "object" ? p.ahora_tu : null) as Json | null;
        return (
          <Card key={ruta}>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="neutro">Procedimiento {i + 1}</Badge>
                {texto(p.dificultad) ? <Badge variant="contorno">{texto(p.dificultad)}</Badge> : null}
                <Insignia etiqueta="Validación" estado={estado(ruta)} />
                <InsigniaKatexLocal expresiones={[texto(p.enunciado_katex), ...pasos.map((x) => texto(x.formula_katex))]} />
              </div>
              <CardTitle className="text-lg">{texto(p.titulo) ?? "(sin título)"}</CardTitle>
              {texto(p.capacidad_asociada) ? <CardDescription>Capacidad: {texto(p.capacidad_asociada)}</CardDescription> : null}
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-2">
                <Campo etiqueta="Introducción del avatar" valor={texto(p.introduccion_avatar)} onChange={editor(["procedimientos", i, "introduccion_avatar"])} multilinea />
                <Campo etiqueta="Ejercicio resuelto (LaTeX)" valor={texto(p.enunciado_katex)} onChange={editor(["procedimientos", i, "enunciado_katex"])} latex />
              </div>
              <ol className="space-y-3">
                {pasos.map((x, j) => (
                  <li key={j} className="rounded-md border p-3">
                    <div className="mb-2 text-sm font-medium">
                      Paso {j + 1}
                      {texto(x.titulo) ? ` · ${texto(x.titulo)}` : ""}
                    </div>
                    <div className="grid gap-3 lg:grid-cols-2">
                      <Campo etiqueta="Pizarra (LaTeX)" valor={texto(x.formula_katex)} onChange={editor(["procedimientos", i, "pasos", j, "formula_katex"])} latex />
                      <Campo etiqueta="Locución" valor={texto(x.locucion_avatar)} onChange={editor(["procedimientos", i, "pasos", j, "locucion_avatar"])} multilinea />
                    </div>
                  </li>
                ))}
              </ol>
              {ahora ? (
                <div className="rounded-md border border-dashed p-3">
                  <div className="mb-2 text-sm font-medium">Ahora tú</div>
                  <div className="grid gap-3 lg:grid-cols-3">
                    <Campo etiqueta="Enunciado" valor={texto(ahora.enunciado_katex)} latex />
                    <Campo etiqueta="Respuesta" valor={texto(ahora.respuesta_correcta)} latex />
                    <Campo etiqueta="Pista" valor={texto(ahora.pista)} />
                  </div>
                </div>
              ) : null}
              <ListaHallazgos hallazgos={deRuta(hs, ruta)} />
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

// ── Pestaña: Ejercicios ─────────────────────────────────────────────────────

function PestanaEjercicios({
  inicial,
  paquete,
  hs,
  validado,
  editor,
  cambiar,
  evidencia,
}: {
  inicial?: number;
  paquete: Json;
  hs: Hallazgo[];
  validado: boolean;
  editor: Editor;
  cambiar?: (ruta: (string | number)[], valor: unknown) => void;
  evidencia: CapituloRevision["evidencia"];
}) {
  const ejercicios = lista(paquete.ejercicios);
  const [abierto, setAbierto] = useState<number | null>(
    inicial !== undefined && inicial < ejercicios.length ? inicial : ejercicios.length ? 0 : null,
  );
  if (!ejercicios.length) return <p className="text-sm text-muted-foreground">Este capítulo no trae ejercicios.</p>;
  return (
    <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
      <ul className="space-y-2">
        {ejercicios.map((e, i) => {
          const ruta = `$.ejercicios[${i}]`;
          const c = comprobacionesEjercicio(e, ruta, validado, hs);
          const propios = hallazgosEjercicio(hs, e, ruta);
          const errores = propios.filter((h) => h.severidad === "error").length;
          const avisos = propios.length - errores;
          return (
            <li key={ruta}>
              <button
                onClick={() => setAbierto(i)}
                className={cn("w-full rounded-md border p-3 text-left transition-colors", abierto === i ? "border-primary bg-muted/40" : "hover:bg-muted/30")}
              >
                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-medium">Ejercicio {i + 1}</span>
                  {e.es_plantilla === true ? <Badge variant="neutro">plantilla</Badge> : null}
                  <InsigniaPistas cuantas={c.pistas.cuantas} />
                  {validado ? <Badge variant={errores ? "error" : "exito"}>{errores ? `${errores} error(es)` : "sin errores"}</Badge> : null}
                  {validado && avisos ? <Badge variant="aviso">{`${avisos} aviso(s)`}</Badge> : null}
                </div>
                <div className="truncate font-mono text-xs text-muted-foreground">{texto(e.enunciado_katex) ?? "(sin enunciado)"}</div>
              </button>
            </li>
          );
        })}
      </ul>
      {abierto !== null && ejercicios[abierto] ? (
        <DetalleEjercicio
          ejercicio={ejercicios[abierto]}
          indice={abierto}
          hs={hs}
          validado={validado}
          editor={editor}
          cambiar={cambiar}
          evidencia={evidencia[`$.ejercicios[${abierto}]`]}
        />
      ) : null}
    </div>
  );
}

function DetalleEjercicio({
  ejercicio: e,
  indice: i,
  hs,
  validado,
  editor,
  cambiar,
  evidencia,
}: {
  ejercicio: Json;
  indice: number;
  hs: Hallazgo[];
  validado: boolean;
  editor: Editor;
  cambiar?: (ruta: (string | number)[], valor: unknown) => void;
  evidencia?: CapituloRevision["evidencia"][string];
}) {
  const ruta = `$.ejercicios[${i}]`;
  const c = comprobacionesEjercicio(e, ruta, validado, hs);
  const plantilla = e.es_plantilla === true;
  const pistas = textos(e.pistas);
  const variables = e.variables && typeof e.variables === "object" ? (e.variables as Json) : null;
  const incisos = lista(e.subitems);
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-lg">Ejercicio {i + 1}</CardTitle>
          {texto(e.dificultad) ? <Badge variant="contorno">{texto(e.dificultad)}</Badge> : null}
          {texto(e.estado) ? <Badge variant="neutro">{texto(e.estado)}</Badge> : null}
        </div>
        {texto(e.capacidad_asociada) ? <CardDescription>Capacidad: {texto(e.capacidad_asociada)}</CardDescription> : null}
        <div className="flex flex-wrap gap-1.5 pt-2">
          <InsigniaKatexLocal expresiones={[texto(e.enunciado_katex), texto(e.formula_katex)]} />
          <Insignia etiqueta="Enunciado y pistas (T2)" estado={c.latex} />
          <Insignia etiqueta="Pizarra (formula_katex)" estado={c.pizarra} titulo="Pizarra del ejercicio: «falta» si no está; si está, su validación LaTeX (T2)" />
          <Insignia etiqueta="Locución (locucion_avatar)" estado={c.locucion} titulo="Locución del avatar: «falta» si no está; si está, su validación de narración (T2)" />
          <Insignia etiqueta="Respuesta SymPy (T1)" estado={c.respuesta} />
          <Insignia etiqueta="Combinaciones (T1)" estado={c.combinaciones} />
          <Insignia etiqueta="Contrato (T3)" estado={c.contrato} />
          <InsigniaPistas cuantas={c.pistas.cuantas} />
        </div>
        {evidencia ? (
          <p className="pt-2 text-xs text-muted-foreground">
            Evidencia guardada al importar:{" "}
            {evidencia.validado
              ? `validado${evidencia.verificadoPor.length ? ` por ${evidencia.verificadoPor.join(", ")}` : ""}${evidencia.validadoEn ? ` el ${new Date(evidencia.validadoEn).toLocaleString()}` : ""}`
              : "no consta como validado"}
            . No se ha revalidado en esta pantalla.
          </p>
        ) : null}
        {e.verificado_sympy === true ? (
          <p className="text-xs text-muted-foreground">El paquete declara «verificado_sympy»: es una declaración del autor; no cuenta como validación.</p>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-5">
        <Campo etiqueta="Enunciado (LaTeX)" valor={texto(e.enunciado_katex)} onChange={editor(["ejercicios", i, "enunciado_katex"])} latex />
        {plantilla ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <Campo etiqueta="Fórmula de la respuesta" valor={texto(e.formula_respuesta)} onChange={editor(["ejercicios", i, "formula_respuesta"])} latex />
            <div className="space-y-1.5">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Variables de la plantilla</div>
              {variables ? (
                <ul className="font-mono text-sm">
                  {Object.entries(variables).map(([k, v]) => (
                    <li key={k}>
                      {k}: {JSON.stringify(v)}
                    </li>
                  ))}
                </ul>
              ) : (
                <Badge variant="aviso">falta</Badge>
              )}
            </div>
          </div>
        ) : (
          <Campo etiqueta="Respuesta correcta" valor={texto(e.respuesta_correcta)} onChange={editor(["ejercicios", i, "respuesta_correcta"])} latex />
        )}
        {!plantilla && incisos.length ? (
          <div className="space-y-2" data-testid="incisos">
            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Incisos ({incisos.length}): cada uno se verifica por separado
            </div>
            {incisos.map((s, k) => {
              const rutaInciso = `${ruta}.subitems[${k}]`;
              return (
                <div key={k} className="space-y-3 rounded-md border p-3" data-inciso={texto(s.inciso) ?? ""}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{texto(s.inciso) ? `${texto(s.inciso)})` : `Inciso ${k + 1}`}</span>
                    <InsigniaKatexLocal expresiones={[texto(s.expresion_latex), texto(s.respuesta_latex)]} />
                    <Insignia
                      etiqueta="Inciso (T1/T2)"
                      estado={estadoComprobacion(validado, hs, (h) => dentroDe(h.ruta, rutaInciso))}
                    />
                  </div>
                  <div className="grid gap-4 lg:grid-cols-2">
                    <Campo etiqueta="Enunciado del inciso (LaTeX)" valor={texto(s.expresion_latex)} onChange={editor(["ejercicios", i, "subitems", k, "expresion_latex"])} latex />
                    <Campo etiqueta="Respuesta del inciso" valor={texto(s.respuesta_latex)} onChange={editor(["ejercicios", i, "subitems", k, "respuesta_latex"])} latex />
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
        <Campo etiqueta="Pizarra del ejercicio (LaTeX, opcional)" valor={texto(e.formula_katex)} onChange={editor(["ejercicios", i, "formula_katex"])} latex />
        <Campo etiqueta="Locución del avatar (opcional)" valor={texto(e.locucion_avatar)} onChange={editor(["ejercicios", i, "locucion_avatar"])} multilinea />

        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Pistas</div>
            <InsigniaPistas cuantas={pistas.length} />
            {pistas.length !== 3 ? <span className="text-xs text-destructive">Virrey exige exactamente 3. No se corrige sola: revísalo.</span> : null}
          </div>
          {pistas.map((p, j) => (
            <div key={j} className="flex items-start gap-2">
              <span className="pt-2 text-sm text-muted-foreground">{j + 1}.</span>
              <div className="flex-1">
                <Campo etiqueta={`Pista ${j + 1}`} valor={p} onChange={cambiar ? (v) => cambiar(["ejercicios", i, "pistas", j], v) : undefined} />
              </div>
              {cambiar ? (
                <Button variant="ghost" size="sm" onClick={() => cambiar(["ejercicios", i, "pistas"], pistas.filter((_, k) => k !== j))}>
                  Quitar
                </Button>
              ) : null}
            </div>
          ))}
          {cambiar ? (
            <Button variant="outline" size="sm" onClick={() => cambiar(["ejercicios", i, "pistas"], [...pistas, ""])}>
              Añadir pista
            </Button>
          ) : null}
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Vista del alumno</div>
          <VistaLatex expresion={texto(e.enunciado_katex)} />
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Hallazgos del validador</div>
          {validado ? (
            <ListaHallazgos hallazgos={hallazgosEjercicio(hs, e, ruta)} vacio="El validador no encontró problemas en este ejercicio." />
          ) : (
            <p className="text-sm text-muted-foreground">Sin validación vigente para este contenido.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ── Pestaña: Correcciones ───────────────────────────────────────────────────

const GRUPOS: { id: GrupoCorreccion; titulo: string; descripcion: string }[] = [
  { id: "corregir", titulo: "Debe corregirse", descripcion: "Errores: con ellos el paquete no supera la validación." },
  { id: "revisar", titulo: "Revisar", descripcion: "Avisos: no bloquean, pero conviene revisarlos." },
  {
    id: "decision",
    titulo: "Pendiente de una decisión del cliente",
    descripcion: "Avisos cuya gravedad depende de una regla que el cliente aún no ha decidido. Hoy no bloquean.",
  },
];

type EstadoSimulacion =
  | { tipo: "inicial" }
  | { tipo: "validando" }
  | { tipo: "resultado"; resultado: ResultadoValidacion }
  | { tipo: "error"; mensaje: string };

/**
 * Lo que hay que corregir, en lenguaje llano y con enlace a cada elemento.
 * Separa validado / importable / importado / publicado y, para un paquete
 * subido, permite SIMULAR la política estricta (decisiones pendientes como
 * obligatorias) sin cambiar la vigente.
 */
function PestanaCorrecciones({
  capitulo,
  paquete,
  validacion,
  vigente,
  hs,
  nombreArchivo,
  textoOriginal,
  onVer,
}: {
  capitulo: CapituloRevision;
  paquete: Json;
  validacion: EstadoValidacion;
  vigente: boolean;
  hs: Hallazgo[];
  nombreArchivo: string | null;
  textoOriginal: string | null;
  onVer: (d: Destino) => void;
}) {
  const [simulacion, setSimulacion] = useState<EstadoSimulacion>({ tipo: "inicial" });
  const resultado = validacion.tipo === "resultado" && vigente ? validacion.resultado : null;
  const correcciones = useMemo(() => listaCorrecciones(hs, paquete), [hs, paquete]);
  const ciclo = estadoCiclo(resultado);

  if (!resultado) {
    return (
      <Alert>
        <AlertTitle>{validacion.tipo === "resultado" ? "La validación ya no corresponde al contenido" : "Sin validar"}</AlertTitle>
        <AlertDescription>
          Pulse «{capitulo.fuente === "paquete_subido" ? "Validar paquete" : "Validar capítulo"}» para obtener la lista de correcciones.
        </AlertDescription>
      </Alert>
    );
  }

  function descargar() {
    if (!resultado) return;
    const md = informeMarkdown({ titulo: capitulo.titulo, archivo: nombreArchivo, cuando: new Date().toLocaleString(), r: resultado, correcciones });
    const url = URL.createObjectURL(new Blob([md], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `correcciones-${ciclo.sha256 ? ciclo.sha256.slice(0, 12) : "capitulo"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function simular() {
    if (!textoOriginal) return;
    setSimulacion({ tipo: "validando" });
    try {
      const r = await fetch("/api/admin/revision/validar-paquete?modo=estricta", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: textoOriginal,
      });
      const cuerpo = await r.json().catch(() => null);
      if (!r.ok || !cuerpo?.resultado || typeof cuerpo.resultado.estado !== "string") {
        setSimulacion({ tipo: "error", mensaje: (cuerpo && typeof cuerpo.error === "string" && cuerpo.error) || `HTTP ${r.status}` });
        return;
      }
      setSimulacion({ tipo: "resultado", resultado: cuerpo.resultado as ResultadoValidacion });
    } catch {
      setSimulacion({ tipo: "error", mensaje: "No se pudo contactar con el servidor." });
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Estado del paquete</CardTitle>
          <CardDescription>Validar, poder importarse, estar importado y estar publicado son cosas distintas.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Dato etiqueta="Validación">
            {resultado.estado === "validado" ? (
              <Badge variant={resultado.ok ? "exito" : "error"}>{resultado.ok ? "superada" : "no superada"}</Badge>
            ) : resultado.estado === "fallo_ejecucion" ? (
              <Badge variant="aviso">no se pudo validar</Badge>
            ) : (
              <Badge variant="error">JSON no aceptable</Badge>
            )}
          </Dato>
          <Dato etiqueta="Importable (política vigente)">
            {ciclo.importable === null ? (
              <span className="text-muted-foreground">no se sabe</span>
            ) : (
              <Badge variant={ciclo.importable ? "exito" : "error"}>{ciclo.importable ? "sí" : "no"}</Badge>
            )}
            <p className="text-xs text-muted-foreground">Sólo informa: la importación no está activada.</p>
          </Dato>
          <Dato etiqueta="Importado">
            <Badge variant="contorno">no</Badge>
          </Dato>
          <Dato etiqueta="Publicado">
            <Badge variant="contorno">no</Badge>
          </Dato>
          <Dato etiqueta="Huella del archivo (SHA-256)">
            {ciclo.sha256 ? (
              <span className="break-all font-mono text-xs" title={ciclo.sha256}>
                {ciclo.sha256}
              </span>
            ) : (
              <span className="text-muted-foreground">no disponible</span>
            )}
            <p className="text-xs text-muted-foreground">El mismo archivo da siempre la misma huella y el mismo resultado.</p>
          </Dato>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" onClick={descargar}>
          Descargar lista de correcciones (.md)
        </Button>
        {capitulo.fuente === "paquete_subido" && textoOriginal ? (
          <Button variant="outline" onClick={simular} disabled={simulacion.tipo === "validando"}>
            {simulacion.tipo === "validando" ? "Simulando…" : "Simular reglas estrictas"}
          </Button>
        ) : null}
      </div>

      {simulacion.tipo !== "inicial" ? <SimulacionEstricta simulacion={simulacion} /> : null}

      {resultado.estado === "fallo_ejecucion" ? (
        <Alert>
          <AlertTitle>El validador no pudo ejecutarse</AlertTitle>
          <AlertDescription>{resultado.fallo.mensaje} No hay lista de correcciones: el paquete no se ha comprobado.</AlertDescription>
        </Alert>
      ) : correcciones.length === 0 ? (
        <Alert>
          <AlertTitle>Sin correcciones</AlertTitle>
          <AlertDescription>El validador no encontró errores ni avisos.</AlertDescription>
        </Alert>
      ) : (
        GRUPOS.map((g) => {
          const cs = correcciones.filter((c) => c.grupo === g.id);
          if (!cs.length) return null;
          return (
            <Card key={g.id}>
              <CardHeader>
                <CardTitle>
                  {g.titulo} ({cs.length})
                </CardTitle>
                <CardDescription>{g.descripcion}</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="divide-y">
                  {cs.map((c, i) => (
                    <ItemCorreccion key={`${c.ruta}-${c.codigo}-${i}`} c={c} onVer={onVer} />
                  ))}
                </ul>
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}

function ItemCorreccion({ c, onVer }: { c: Correccion; onVer: (d: Destino) => void }) {
  return (
    <li className="flex flex-wrap items-start gap-3 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={c.severidad === "error" ? "error" : "aviso"}>{c.severidad}</Badge>
          <span className="text-sm font-medium">{c.ubicacion}</span>
          {c.decision ? <Badge variant="contorno">decisión {c.decision}</Badge> : null}
        </div>
        <p className="text-sm">{c.explicacion ?? c.mensaje}</p>
        {c.explicacion ? <p className="text-xs text-muted-foreground">Validador: {c.mensaje}</p> : null}
        {c.esperado !== undefined || c.encontrado !== undefined ? (
          <p className="text-xs text-muted-foreground">
            {c.esperado !== undefined ? <>Esperado: <span className="font-mono">{c.esperado}</span></> : null}
            {c.esperado !== undefined && c.encontrado !== undefined ? " · " : null}
            {c.encontrado !== undefined ? <>Encontrado: <span className="font-mono">{c.encontrado}</span></> : null}
          </p>
        ) : null}
        {c.afectados?.length ? (
          <ul className="list-disc pl-5 text-xs">
            {c.afectados.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        ) : null}
        {c.decision ? <p className="text-xs text-muted-foreground">Pregunta al cliente: {DECISIONES[c.decision] ?? "decisión pendiente"}</p> : null}
        <p className="font-mono text-[11px] text-muted-foreground">
          {c.componente} · {c.codigo} · {c.ruta}
        </p>
      </div>
      <Button size="sm" variant="ghost" onClick={() => onVer(c.destino)}>
        Ver
      </Button>
    </li>
  );
}

function SimulacionEstricta({ simulacion }: { simulacion: EstadoSimulacion }) {
  if (simulacion.tipo === "validando") return <p className="text-sm text-muted-foreground">Validando con reglas estrictas…</p>;
  if (simulacion.tipo === "error") return <p className="text-sm text-destructive">No se pudo simular: {simulacion.mensaje}</p>;
  if (simulacion.tipo !== "resultado") return null;
  const r = simulacion.resultado;
  if (r.estado !== "validado") {
    return (
      <Alert>
        <AlertTitle>Simulación no disponible</AlertTitle>
        <AlertDescription>{r.estado === "fallo_ejecucion" ? r.fallo.mensaje : "El archivo no es un JSON aceptable."}</AlertDescription>
      </Alert>
    );
  }
  const errores = listaCorrecciones(hallazgosDe(r), {}).filter((c) => c.severidad === "error");
  const decisiones = porDecision(errores);
  const sinDecision = errores.filter((c) => !c.decision).length;
  return (
    <Card className="border-dashed">
      <CardHeader>
        <CardTitle className="text-base">Simulación: reglas estrictas (no es la política vigente)</CardTitle>
        <CardDescription>
          Si el cliente decidiera que todas las reglas pendientes son obligatorias, este mismo archivo daría:
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p>
          <Badge variant={r.ok ? "exito" : "error"}>{r.ok ? "superada" : "no superada"}</Badge>{" "}
          {r.resumen.errores} error(es) · importable: {r.importable ? "sí" : "no"}
        </p>
        {decisiones.length ? (
          <ul className="list-disc pl-5">
            {decisiones.map((d) => (
              <li key={d.decision}>
                <span className="font-medium">{d.decision}</span> — {d.cuantos} error(es): {DECISIONES[d.decision] ?? "decisión pendiente"}
              </li>
            ))}
          </ul>
        ) : null}
        {sinDecision ? <p className="text-xs text-muted-foreground">{sinDecision} error(es) no dependen de ninguna decisión.</p> : null}
      </CardContent>
    </Card>
  );
}
