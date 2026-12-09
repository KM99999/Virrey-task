"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  comprobacionesEjercicio,
  delCapitulo,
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
  type Json,
  type OpcionCapitulo,
  type ResultadoValidacion,
} from "@/lib/revision/modelo";

import { Campo, Dato, Insignia, InsigniaKatexLocal, InsigniaPistas, ListaHallazgos, VistaLatex } from "./piezas";

type Pestana = "metadatos" | "metodos" | "ejercicios";
const PESTANAS: { id: Pestana; titulo: string }[] = [
  { id: "metadatos", titulo: "Metadatos CNEB" },
  { id: "metodos", titulo: "Métodos / Procedimientos" },
  { id: "ejercicios", titulo: "Ejercicios" },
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

  if (!capitulo) {
    return (
      <div className="space-y-4">
        <Selector opciones={opciones} actual={null} onCambiar={(id) => router.push(`/admin/revision?capitulo=${encodeURIComponent(id)}`)} />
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
  return <Revision capitulo={capitulo} opciones={opciones} onCambiar={(id) => router.push(`/admin/revision?capitulo=${encodeURIComponent(id)}`)} />;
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
  | { tipo: "resultado"; resultado: ResultadoValidacion; huella: string; cuando: string }
  | { tipo: "error_red"; mensaje: string };

function Revision({ capitulo, opciones, onCambiar }: { capitulo: CapituloRevision; opciones: OpcionCapitulo[]; onCambiar: (id: string) => void }) {
  const editable = capitulo.edicion.disponible;
  const [guardado, setGuardado] = useState<Json>(capitulo.paquete);
  const [trabajo, setTrabajo] = useState<Json>(capitulo.paquete);
  const [hayBorradorLocal, setHayBorradorLocal] = useState(false);
  const [pestana, setPestana] = useState<Pestana>("ejercicios");
  const [validacion, setValidacion] = useState<EstadoValidacion>({ tipo: "inicial" });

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
      const r = await fetch("/api/admin/revision/validar", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ capituloId: capitulo.id, paquete: guardado }),
      });
      const cuerpo = await r.json().catch(() => null);
      if (!r.ok || !cuerpo || typeof cuerpo.estado !== "string") {
        setValidacion({ tipo: "error_red", mensaje: (cuerpo && typeof cuerpo.error === "string" && cuerpo.error) || `HTTP ${r.status}` });
        return;
      }
      setValidacion({ tipo: "resultado", resultado: cuerpo as ResultadoValidacion, huella, cuando: new Date().toLocaleTimeString() });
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
        ) : (
          <Badge variant="contorno" className="text-sm">Datos reales · sólo lectura</Badge>
        )}
      </div>

      <Resumen capitulo={capitulo} paquete={trabajo} identificacion={identificacion} recuento={n} validacion={validacion} vigente={vigente} />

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
            {validacion.tipo === "validando" ? "Validando…" : "Validar capítulo"}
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
          {PESTANAS.map((p) => (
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
            </button>
          ))}
        </div>
      </div>

      {pestana === "metadatos" ? <PestanaMetadatos paquete={trabajo} identificacion={identificacion} hs={hs} validado={validado} /> : null}
      {pestana === "metodos" ? <PestanaMetodos paquete={trabajo} hs={hs} validado={validado} editor={editor} /> : null}
      {pestana === "ejercicios" ? (
        <PestanaEjercicios paquete={trabajo} hs={hs} validado={validado} editor={editor} cambiar={editable ? cambiar : undefined} evidencia={capitulo.evidencia} />
      ) : null}
    </div>
  );
}

function Resumen({
  capitulo,
  paquete,
  identificacion,
  recuento,
  validacion,
  vigente,
}: {
  capitulo: CapituloRevision;
  paquete: Json;
  identificacion: { ciclo: string | null; capitulo: number | null } | null;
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
  hs,
  validado,
}: {
  paquete: Json;
  identificacion: { ciclo: string | null; capitulo: number | null } | null;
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
  paquete,
  hs,
  validado,
  editor,
  cambiar,
  evidencia,
}: {
  paquete: Json;
  hs: Hallazgo[];
  validado: boolean;
  editor: Editor;
  cambiar?: (ruta: (string | number)[], valor: unknown) => void;
  evidencia: CapituloRevision["evidencia"];
}) {
  const ejercicios = lista(paquete.ejercicios);
  const [abierto, setAbierto] = useState<number | null>(ejercicios.length ? 0 : null);
  if (!ejercicios.length) return <p className="text-sm text-muted-foreground">Este capítulo no trae ejercicios.</p>;
  return (
    <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
      <ul className="space-y-2">
        {ejercicios.map((e, i) => {
          const ruta = `$.ejercicios[${i}]`;
          const c = comprobacionesEjercicio(e, ruta, validado, hs);
          const errores = deRuta(hs, ruta).filter((h) => h.severidad === "error").length;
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
          <Insignia etiqueta="LaTeX y voz (T2)" estado={c.latex} />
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
            <ListaHallazgos hallazgos={deRuta(hs, ruta)} vacio="El validador no encontró problemas en este ejercicio." />
          ) : (
            <p className="text-sm text-muted-foreground">Sin validación vigente para este contenido.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
