"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { GraduationCap, School, Upload, Users } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ETAPAS, etiquetaCurso } from "@/lib/curriculo/etapas";
import { pedir } from "@/lib/docente/cliente";
import type { ResumenGestor } from "@/lib/gestor/servidor";
import { cn } from "@/lib/utils";

type Pestana = "aulas" | "docentes" | "alumnos";
type Aviso = { tono: "ok" | "mal"; texto: string } | null;

interface ResultadoImportacion {
  resultados: (
    | { linea: number; email: string; nombre: string; estado: "creado"; aula: string; password: string; generada: boolean }
    | { linea: number; email: string; nombre: string; estado: "matriculado" | "ya-matriculado"; aula: string }
    | { linea: number; email: string; nombre: string; estado: "error"; error: string }
  )[];
  resumen: { creados: number; matriculados: number; yaMatriculados: number; errores: number };
}

const PLANTILLA_CSV = "nombre;correo;contraseña;aula\nAna Pérez;ana.perez@colegio.edu.pe;;\nLuis Rojas;luis.rojas@colegio.edu.pe;Clave-2026;\n";

function descargar(nombre: string, contenido: string) {
  const url = URL.createObjectURL(new Blob(["﻿" + contenido], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * PANEL DEL GESTOR ACADÉMICO: la parte operativa del colegio —aulas, docentes y
 * matrícula de alumnos—. A propósito no hay aquí ni una nota, ni un intento, ni
 * una libreta: eso es del director y de los docentes.
 */
export function PanelGestor({ inicial }: { inicial: ResumenGestor }) {
  const [datos, setDatos] = useState(inicial);
  const [pestana, setPestana] = useState<Pestana>("aulas");
  const [aviso, setAviso] = useState<Aviso>(null);
  const [pendiente, iniciar] = useTransition();

  const recargar = async () => {
    const r = await pedir<ResumenGestor>("/api/gestor/resumen");
    if (r.ok) setDatos(r.datos);
  };

  /** Ejecuta una petición, enseña el resultado y recarga los datos. */
  const ejecutar = (accion: () => Promise<{ ok: boolean; error?: string }>, exito: string, despues?: () => void) =>
    iniciar(async () => {
      const r = await accion();
      if (r.ok) {
        setAviso({ tono: "ok", texto: exito });
        despues?.();
        await recargar();
      } else setAviso({ tono: "mal", texto: r.error ?? "No se pudo guardar." });
    });

  const aulasActivas = datos.aulas.filter((a) => a.activa);
  const pestanas: { clave: Pestana; titulo: string; icono: typeof School; n: number }[] = [
    { clave: "aulas", titulo: "Aulas", icono: School, n: datos.aulas.length },
    { clave: "docentes", titulo: "Docentes", icono: Users, n: datos.docentes.length },
    { clave: "alumnos", titulo: "Alumnos", icono: GraduationCap, n: datos.estudiantes.length },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Gestión académica</h1>
        <p className="text-sm text-muted-foreground">
          Aulas, docentes y matrícula de alumnos de {datos.colegio?.nombre ?? "tu colegio"}. Las calificaciones, el progreso y las libretas
          los ven el director y los docentes, no este panel.
        </p>
        {datos.capacidad && (
          <p className="mt-1 text-sm" data-testid="capacidad-gestor">
            {datos.capacidad.maximo === null
              ? `Alumnos matriculados: ${datos.capacidad.alumnos} · sin límite de plazas`
              : `Alumnos matriculados: ${datos.capacidad.alumnos} de ${datos.capacidad.maximo} plazas · quedan ${datos.capacidad.disponibles}`}
            {datos.capacidad.maximo !== null && datos.capacidad.alumnos >= datos.capacidad.maximo && (
              <span className="ml-2 font-medium text-destructive">
                {datos.capacidad.alumnos > datos.capacidad.maximo ? "Por encima del tope: " : "Sin plazas libres: "}
                no se admiten matrículas de alumnos nuevos. Las plazas las amplía el administrador de la plataforma.
              </span>
            )}
          </p>
        )}
      </div>

      <div role="tablist" className="flex flex-wrap gap-2 border-b" data-testid="pestanas-gestor">
        {pestanas.map((p) => (
          <button
            key={p.clave}
            role="tab"
            type="button"
            aria-selected={pestana === p.clave}
            onClick={() => {
              setPestana(p.clave);
              setAviso(null);
            }}
            className={cn(
              "-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium",
              pestana === p.clave ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <p.icono className="h-4 w-4" />
            {p.titulo}
            <span className="rounded-full bg-muted px-2 text-xs">{p.n}</span>
          </button>
        ))}
      </div>

      {aviso && (
        <p
          role="status"
          data-testid="aviso-gestor"
          className={cn("rounded-md border px-3 py-2 text-sm", aviso.tono === "ok" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-red-300 bg-red-50 text-red-800")}
        >
          {aviso.texto}
        </p>
      )}

      {pestana === "aulas" && <PestanaAulas datos={datos} pendiente={pendiente} ejecutar={ejecutar} />}
      {pestana === "docentes" && <PestanaDocentes datos={datos} pendiente={pendiente} ejecutar={ejecutar} />}
      {pestana === "alumnos" && (
        <PestanaAlumnos datos={datos} aulasActivas={aulasActivas} pendiente={pendiente} ejecutar={ejecutar} setAviso={setAviso} recargar={recargar} />
      )}
    </div>
  );
}

type Ejecutar = (accion: () => Promise<{ ok: boolean; error?: string }>, exito: string, despues?: () => void) => void;

// ── Aulas ────────────────────────────────────────────────────────────────────
function PestanaAulas({ datos, pendiente, ejecutar }: { datos: ResumenGestor; pendiente: boolean; ejecutar: Ejecutar }) {
  const vacia = { nombre: "", etapa: "SECUNDARIA", grado: "1", seccion: "A" };
  const [nueva, setNueva] = useState(vacia);
  const etapa = ETAPAS.find((e) => e.valor === nueva.etapa)!;
  const docentesActivos = datos.docentes.filter((d) => d.activo);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Crear aula</CardTitle>
          <CardDescription>Se crea con su código de acceso. El docente se asigna después, en la tabla.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3 sm:grid-cols-[2fr_1.3fr_1fr_0.8fr_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              ejecutar(
                () => pedir("/api/gestor/aulas", { metodo: "POST", cuerpo: { nombre: nueva.nombre, etapa: nueva.etapa, grado: Number(nueva.grado), seccion: nueva.seccion } }),
                `Aula "${nueva.nombre}" creada.`,
                () => setNueva(vacia),
              );
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="aula-nombre">Nombre</Label>
              <Input id="aula-nombre" value={nueva.nombre} onChange={(e) => setNueva({ ...nueva, nombre: e.target.value })} placeholder="3.° B Secundaria" required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="aula-etapa">Etapa</Label>
              <Select id="aula-etapa" value={nueva.etapa} onChange={(e) => setNueva({ ...nueva, etapa: e.target.value, grado: "1" })}>
                {ETAPAS.map((e) => (
                  <option key={e.valor} value={e.valor}>{e.nombre}</option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="aula-grado">{etapa.unidad}</Label>
              <Select id="aula-grado" value={nueva.grado} onChange={(e) => setNueva({ ...nueva, grado: e.target.value })}>
                {Array.from({ length: etapa.cursos }, (_, i) => (
                  <option key={i + 1} value={i + 1}>{etiquetaCurso(etapa.valor, i + 1)}</option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="aula-seccion">Sección</Label>
              <Input id="aula-seccion" value={nueva.seccion} maxLength={10} onChange={(e) => setNueva({ ...nueva, seccion: e.target.value })} required />
            </div>
            <Button type="submit" disabled={pendiente}>Crear aula</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="overflow-x-auto pt-6">
          {datos.aulas.length === 0 ? (
            <p className="text-sm text-muted-foreground">El colegio todavía no tiene aulas.</p>
          ) : (
            <table className="w-full text-sm" data-testid="tabla-aulas-gestor">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2">Aula</th>
                  <th className="py-2">Código</th>
                  <th className="py-2">Docente</th>
                  <th className="py-2">Alumnos</th>
                  <th className="py-2 text-right">Estado</th>
                </tr>
              </thead>
              <tbody>
                {datos.aulas.map((a) => (
                  <tr key={a.id} className={cn("border-t", !a.activa && "opacity-60")} data-testid="aula-gestor">
                    <td className="py-2">
                      <span className="font-medium">{a.nombre}</span>
                      <span className="block text-xs text-muted-foreground">
                        {a.etapa ? `${ETAPAS.find((e) => e.valor === a.etapa)?.nombre} · ${etiquetaCurso(a.etapa, a.grado)}` : `Grado ${a.grado}`} · Sección {a.seccion}
                      </span>
                    </td>
                    <td className="py-2 font-mono">{a.codigoAcceso}</td>
                    <td className="py-2">
                      <Select
                        aria-label={`Docente de ${a.nombre}`}
                        className="h-9 min-w-44"
                        value={a.docenteId ?? ""}
                        disabled={pendiente}
                        onChange={(e) =>
                          ejecutar(
                            () => pedir(`/api/gestor/aulas/${a.id}`, { metodo: "PATCH", cuerpo: { docenteId: e.target.value || null } }),
                            e.target.value ? `Docente asignado a ${a.nombre}.` : `${a.nombre} queda sin docente.`,
                          )
                        }
                      >
                        <option value="">Sin docente</option>
                        {docentesActivos.map((d) => (
                          <option key={d.id} value={d.id}>{d.nombre}</option>
                        ))}
                        {a.docenteId && !docentesActivos.some((d) => d.id === a.docenteId) && <option value={a.docenteId}>{a.docente} (asignado actualmente)</option>}
                      </Select>
                    </td>
                    <td className="py-2 tabular-nums">{a.alumnos}</td>
                    <td className="py-2 text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={pendiente}
                        onClick={() =>
                          ejecutar(
                            () => pedir(`/api/gestor/aulas/${a.id}`, { metodo: "PATCH", cuerpo: { activa: !a.activa } }),
                            a.activa ? `${a.nombre} desactivada: ya no admite matrículas.` : `${a.nombre} activada.`,
                          )
                        }
                      >
                        {a.activa ? "Desactivar" : "Activar"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Docentes ─────────────────────────────────────────────────────────────────
function PestanaDocentes({ datos, pendiente, ejecutar }: { datos: ResumenGestor; pendiente: boolean; ejecutar: Ejecutar }) {
  const vacio = { nombre: "", email: "", password: "" };
  const [nuevo, setNuevo] = useState(vacio);
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Registrar docente</CardTitle>
          <CardDescription>La cuenta queda vinculada a {datos.colegio?.nombre ?? "tu colegio"}. Comunica la contraseña al docente.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3 sm:grid-cols-[1.4fr_1.6fr_1.2fr_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              ejecutar(() => pedir("/api/gestor/docentes", { metodo: "POST", cuerpo: nuevo }), `Docente ${nuevo.nombre} registrado.`, () => setNuevo(vacio));
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="docente-nombre">Nombre</Label>
              <Input id="docente-nombre" value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="docente-email">Correo</Label>
              <Input id="docente-email" type="email" value={nuevo.email} onChange={(e) => setNuevo({ ...nuevo, email: e.target.value })} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="docente-password">Contraseña (mín. 8)</Label>
              <Input id="docente-password" value={nuevo.password} minLength={8} onChange={(e) => setNuevo({ ...nuevo, password: e.target.value })} required />
            </div>
            <Button type="submit" disabled={pendiente}>Registrar</Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="overflow-x-auto pt-6">
          {datos.docentes.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay docentes registrados en el colegio.</p>
          ) : (
            <table className="w-full text-sm" data-testid="tabla-docentes-gestor">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2">Docente</th>
                  <th className="py-2">Correo</th>
                  <th className="py-2">Aulas</th>
                  <th className="py-2 text-right">Acceso</th>
                </tr>
              </thead>
              <tbody>
                {datos.docentes.map((d) => (
                  <tr key={d.id} className="border-t">
                    <td className="py-2 font-medium">{d.nombre}</td>
                    <td className="py-2 text-muted-foreground">{d.email}</td>
                    <td className="py-2 tabular-nums">{d.aulas}</td>
                    <td className="py-2 text-right">
                      <EstadoCuenta id={d.id} nombre={d.nombre} activo={d.activo} pendiente={pendiente} ejecutar={ejecutar} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function EstadoCuenta({ id, nombre, activo, pendiente, ejecutar }: { id: string; nombre: string; activo: boolean; pendiente: boolean; ejecutar: Ejecutar }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Badge variant={activo ? "exito" : "contorno"}>{activo ? "Activo" : "Suspendido"}</Badge>
      <Button
        variant="ghost"
        size="sm"
        disabled={pendiente}
        onClick={() =>
          ejecutar(() => pedir(`/api/gestor/usuarios/${id}/estado`, { metodo: "POST", cuerpo: { activo: !activo } }), activo ? `Cuenta de ${nombre} suspendida.` : `Cuenta de ${nombre} reactivada.`)
        }
      >
        {activo ? "Suspender" : "Reactivar"}
      </Button>
    </span>
  );
}

// ── Alumnos ──────────────────────────────────────────────────────────────────
function PestanaAlumnos({
  datos,
  aulasActivas,
  pendiente,
  ejecutar,
  setAviso,
  recargar,
}: {
  datos: ResumenGestor;
  aulasActivas: ResumenGestor["aulas"];
  pendiente: boolean;
  ejecutar: Ejecutar;
  setAviso: (a: Aviso) => void;
  recargar: () => Promise<void>;
}) {
  const vacio = { nombre: "", email: "", password: "", aulaId: aulasActivas[0]?.id ?? "" };
  const [nuevo, setNuevo] = useState(vacio);
  const [existente, setExistente] = useState({ email: "", aulaId: aulasActivas[0]?.id ?? "" });
  const [filtroAula, setFiltroAula] = useState("");
  const [busqueda, setBusqueda] = useState("");

  const alumnos = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return datos.estudiantes.filter(
      (a) => (!filtroAula || a.aulas.some((x) => x.id === filtroAula)) && (!q || a.nombre.toLowerCase().includes(q) || a.email.includes(q)),
    );
  }, [datos.estudiantes, filtroAula, busqueda]);

  const opcionesAula = aulasActivas.map((a) => (
    <option key={a.id} value={a.id}>{a.nombre}</option>
  ));

  if (aulasActivas.length === 0) {
    return (
      <Card>
        <CardContent className="pt-6 text-sm text-muted-foreground">Primero crea un aula (o activa una) en la pestaña Aulas: cada alumno se matricula en un aula.</CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Nuevo alumno</CardTitle>
            <CardDescription>Crea la cuenta y la matricula en el aula.</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                ejecutar(() => pedir("/api/gestor/estudiantes", { metodo: "POST", cuerpo: nuevo }), `${nuevo.nombre} creado y matriculado.`, () => setNuevo({ ...vacio, aulaId: nuevo.aulaId }));
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="alumno-nombre">Nombre</Label>
                <Input id="alumno-nombre" value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="alumno-email">Correo</Label>
                <Input id="alumno-email" type="email" value={nuevo.email} onChange={(e) => setNuevo({ ...nuevo, email: e.target.value })} required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="alumno-password">Contraseña (mín. 8)</Label>
                <Input id="alumno-password" value={nuevo.password} minLength={8} onChange={(e) => setNuevo({ ...nuevo, password: e.target.value })} required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="alumno-aula">Aula</Label>
                <Select id="alumno-aula" value={nuevo.aulaId} onChange={(e) => setNuevo({ ...nuevo, aulaId: e.target.value })}>{opcionesAula}</Select>
              </div>
              <Button type="submit" disabled={pendiente} className="sm:col-span-2 sm:justify-self-start">Crear y matricular</Button>
            </form>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Matricular alumno existente</CardTitle>
            <CardDescription>Para un alumno que ya tiene cuenta en la plataforma: basta su correo.</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                ejecutar(() => pedir("/api/gestor/matriculas", { metodo: "POST", cuerpo: existente }), "Alumno matriculado.", () => setExistente({ ...existente, email: "" }));
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="matricula-email">Correo del alumno</Label>
                <Input id="matricula-email" type="email" value={existente.email} onChange={(e) => setExistente({ ...existente, email: e.target.value })} required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="matricula-aula">Aula</Label>
                <Select id="matricula-aula" value={existente.aulaId} onChange={(e) => setExistente({ ...existente, aulaId: e.target.value })}>{opcionesAula}</Select>
              </div>
              <Button type="submit" disabled={pendiente} className="justify-self-start">Matricular</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Importar aulasActivas={aulasActivas} setAviso={setAviso} recargar={recargar} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Alumnos matriculados</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input aria-label="Buscar alumno" placeholder="Buscar por nombre o correo" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
            <Select aria-label="Filtrar por aula" value={filtroAula} onChange={(e) => setFiltroAula(e.target.value)}>
              <option value="">Todas las aulas</option>
              {datos.aulas.map((a) => (
                <option key={a.id} value={a.id}>{a.nombre}</option>
              ))}
            </Select>
          </div>
          {alumnos.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay alumnos que mostrar.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="tabla-alumnos-gestor">
                <thead className="text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="py-2">Alumno</th>
                    <th className="py-2">Correo</th>
                    <th className="py-2">Aula(s)</th>
                    <th className="py-2 text-right">Acceso</th>
                  </tr>
                </thead>
                <tbody>
                  {alumnos.map((a) => (
                    <tr key={a.id} className="border-t">
                      <td className="py-2 font-medium">{a.nombre}</td>
                      <td className="py-2 text-muted-foreground">{a.email}</td>
                      <td className="py-2">{a.aulas.map((x) => x.nombre).join(", ")}</td>
                      <td className="py-2 text-right">
                        <EstadoCuenta id={a.id} nombre={a.nombre} activo={a.activo} pendiente={pendiente} ejecutar={ejecutar} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Importar({ aulasActivas, setAviso, recargar }: { aulasActivas: ResumenGestor["aulas"]; setAviso: (a: Aviso) => void; recargar: () => Promise<void> }) {
  const archivo = useRef<HTMLInputElement>(null);
  const [aulaId, setAulaId] = useState(aulasActivas[0]?.id ?? "");
  const [nombreArchivo, setNombreArchivo] = useState("");
  const [csv, setCsv] = useState("");
  const [resultado, setResultado] = useState<ResultadoImportacion | null>(null);
  const [importando, setImportando] = useState(false);

  const importar = async () => {
    setImportando(true);
    setResultado(null);
    const r = await pedir<ResultadoImportacion>("/api/gestor/importar", { metodo: "POST", cuerpo: { csv, aulaId: aulaId || null } });
    setImportando(false);
    if (!r.ok) return setAviso({ tono: "mal", texto: r.error });
    setResultado(r.datos);
    const s = r.datos.resumen;
    setAviso({
      tono: s.errores ? "mal" : "ok",
      texto: `Importación terminada: ${s.creados} cuenta(s) nueva(s), ${s.matriculados} matrícula(s) de alumnos que ya tenían cuenta${s.yaMatriculados ? `, ${s.yaMatriculados} ya estaban matriculados` : ""}${s.errores ? ` y ${s.errores} fila(s) con error (ver detalle)` : ""}.`,
    });
    await recargar();
  };

  const credenciales = resultado?.resultados.filter((r) => r.estado === "creado") ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Importar alumnos (CSV)</CardTitle>
        <CardDescription>
          Una fila por alumno: nombre, correo, contraseña (opcional: si falta, se genera una) y aula (opcional: código o nombre; si falta, va al aula elegida aquí).
          Excel: «Guardar como» → CSV.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="importar-aula">Aula por defecto</Label>
            <Select id="importar-aula" className="min-w-52" value={aulaId} onChange={(e) => setAulaId(e.target.value)}>
              {aulasActivas.map((a) => (
                <option key={a.id} value={a.id}>{a.nombre}</option>
              ))}
            </Select>
          </div>
          <input
            ref={archivo}
            id="importar-archivo"
            type="file"
            accept=".csv,text/csv,text/plain"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              if (f.size > 200_000) return setAviso({ tono: "mal", texto: "El archivo es demasiado grande (máx. 200 KB, unos 200 alumnos)." });
              setNombreArchivo(f.name);
              setCsv(await f.text());
              setResultado(null);
            }}
          />
          <Button type="button" variant="outline" onClick={() => archivo.current?.click()}>
            <Upload className="h-4 w-4" />
            Elegir archivo
          </Button>
          <Button type="button" variant="ghost" onClick={() => descargar("plantilla-alumnos.csv", PLANTILLA_CSV)}>
            Descargar plantilla
          </Button>
          <Button type="button" disabled={!csv || importando} onClick={() => void importar()} data-testid="importar-alumnos">
            {importando ? "Importando…" : "Importar"}
          </Button>
        </div>
        {nombreArchivo && <p className="text-xs text-muted-foreground">Archivo: {nombreArchivo} · {csv.split(/\r?\n/).filter((l) => l.trim()).length} línea(s)</p>}

        {resultado && (
          <div className="space-y-2">
            {credenciales.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  descargar(
                    "credenciales-alumnos.csv",
                    "nombre;correo;contraseña;aula\n" + credenciales.map((c) => [c.nombre, c.email, c.estado === "creado" ? c.password : "", c.aula].join(";")).join("\n") + "\n",
                  )
                }
              >
                Descargar credenciales de las cuentas nuevas ({credenciales.length})
              </Button>
            )}
            <div className="max-h-72 overflow-auto rounded-md border">
              <table className="w-full text-xs" data-testid="resultado-importacion">
                <thead className="sticky top-0 bg-muted text-left">
                  <tr>
                    <th className="px-2 py-1">Línea</th>
                    <th className="px-2 py-1">Alumno</th>
                    <th className="px-2 py-1">Resultado</th>
                  </tr>
                </thead>
                <tbody>
                  {resultado.resultados.map((r) => (
                    <tr key={r.linea} className="border-t">
                      <td className="px-2 py-1 tabular-nums">{r.linea}</td>
                      <td className="px-2 py-1">{r.nombre || "—"} <span className="text-muted-foreground">{r.email}</span></td>
                      <td className={cn("px-2 py-1", r.estado === "error" && "text-red-700")}>
                        {r.estado === "error"
                          ? r.error
                          : r.estado === "creado"
                            ? `Cuenta creada y matriculada en ${r.aula}${r.generada ? " (contraseña generada)" : ""}`
                            : r.estado === "matriculado"
                              ? `Ya tenía cuenta: matriculado en ${r.aula}`
                              : `Ya estaba matriculado en ${r.aula}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
