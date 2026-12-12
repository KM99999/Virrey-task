"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { LogoColegio } from "@/components/logo-colegio";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { pedir } from "@/lib/docente/cliente";
import { departamentos, distritos, provincias, textoUbicacion } from "@/lib/ubigeo";
import { cn } from "@/lib/utils";

interface ColegioVista {
  id: string;
  nombre: string;
  codigoModular: string | null;
  ubigeo: string | null;
  departamento: string | null;
  provincia: string | null;
  distrito: string | null;
  direccion: string | null;
  logoUrl: string | null;
  _count: { usuarios: number; aulas: number };
  /** T11: alumnos distintos matriculados y `max_alumnos` (null = sin límite). */
  capacidad?: { alumnos: number; maximo: number | null; disponibles: number | null };
  /** Se guarda pero todavía no se aplica (T11). */
  fechaExpiracion?: string | null;
}

const MAX_PLAZAS = 100_000;

/** El texto de la capacidad, igual en la lista y tras guardar. */
export function textoCapacidad(c: { alumnos: number; maximo: number | null; disponibles: number | null }): string {
  return c.maximo === null
    ? `Alumnos: ${c.alumnos} · sin límite de plazas`
    : `Alumnos: ${c.alumnos} de ${c.maximo} plazas · quedan ${c.disponibles ?? 0}`;
}

/**
 * Tope de alumnos de un colegio (T11.1, sólo SUPERADMIN: la ruta lo exige).
 * «Sin límite» guarda NULL. Bajar el tope por debajo de los alumnos ya
 * matriculados pide confirmación aquí y en el servidor (que vuelve a contar
 * con el colegio bloqueado); nadie pierde su matrícula.
 */
function EditorCapacidad({ colegio, alGuardar }: { colegio: ColegioVista; alGuardar: (aviso: { tono: "ok" | "mal"; texto: string }) => Promise<void> }) {
  const actual = colegio.capacidad ?? { alumnos: 0, maximo: null, disponibles: null };
  const [abierto, setAbierto] = useState(false);
  const [sinLimite, setSinLimite] = useState(actual.maximo === null);
  const [valor, setValor] = useState(actual.maximo === null ? "" : String(actual.maximo));
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const abrir = () => {
    setSinLimite(actual.maximo === null);
    setValor(actual.maximo === null ? "" : String(actual.maximo));
    setError(null);
    setAbierto(true);
  };

  const leido = (): number | null | string => {
    if (sinLimite) return null;
    const t = valor.trim();
    if (!/^\d+$/.test(t)) return "Escribe un número entero de plazas (0 o más), o marca «Sin límite».";
    const n = Number(t);
    if (n > MAX_PLAZAS) return `Como máximo ${MAX_PLAZAS} plazas.`;
    return n;
  };
  const propuesto = leido();
  const reduceBajoUso = typeof propuesto === "number" && propuesto < actual.alumnos;

  const enviar = (maxAlumnos: number | null, confirmarReduccion: boolean) =>
    pedir<{ capacidad: { alumnos: number; maximo: number | null; disponibles: number | null }; excedido: boolean }>(
      `/api/admin/instituciones/${colegio.id}/capacidad`,
      { metodo: "PUT", cuerpo: confirmarReduccion ? { maxAlumnos, confirmarReduccion: true } : { maxAlumnos } },
    );

  const guardar = async () => {
    const v = leido();
    if (typeof v === "string") return setError(v);
    setError(null);
    let confirmar = false;
    if (v !== null && v < actual.alumnos) {
      if (!window.confirm(`${colegio.nombre} tiene ${actual.alumnos} alumno(s) matriculado(s) y el nuevo tope sería ${v}.\n\nNadie pierde su matrícula, pero no se admitirán matrículas nuevas hasta que haya plazas. ¿Guardar igualmente?`)) return;
      confirmar = true;
    }
    setGuardando(true);
    let r = await enviar(v, confirmar);
    // El servidor recuenta con el colegio bloqueado: si entretanto se
    // matricularon más alumnos, pide confirmar con las cifras reales.
    if (!r.ok && r.estado === 409 && /lo confirmas/.test(r.error)) {
      if (window.confirm(`${r.error}\n\n¿Guardar igualmente?`)) r = await enviar(v, true);
      else {
        setGuardando(false);
        return;
      }
    }
    setGuardando(false);
    if (!r.ok) return setError(r.error);
    setAbierto(false);
    await alGuardar({
      tono: r.datos.excedido ? "mal" : "ok",
      texto: r.datos.excedido
        ? `Tope guardado para ${colegio.nombre}: ${textoCapacidad(r.datos.capacidad)}. Hay más alumnos matriculados que plazas: no se admitirán matrículas nuevas hasta que haya plazas libres.`
        : `Tope guardado para ${colegio.nombre}: ${textoCapacidad(r.datos.capacidad)}.`,
    });
  };

  if (!abierto) {
    return (
      <Button variant="outline" size="sm" onClick={abrir} data-testid="editar-capacidad">
        Plazas
      </Button>
    );
  }
  return (
    <div className="w-full space-y-2 rounded-md border p-3" data-testid="editor-capacidad">
      <p className="text-sm font-medium">Plazas de alumnos · {colegio.nombre}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={sinLimite} onChange={(e) => setSinLimite(e.target.checked)} data-testid="sin-limite" />
        Sin límite
      </label>
      {!sinLimite && (
        <div className="flex items-center gap-2">
          <Label htmlFor={`tope-${colegio.id}`}>Tope de alumnos</Label>
          <Input
            id={`tope-${colegio.id}`}
            inputMode="numeric"
            className="w-32"
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            data-testid="tope-alumnos"
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">Ahora: {actual.alumnos} alumno(s) matriculado(s).</p>
      {reduceBajoUso && (
        <p className="text-xs font-medium text-destructive" data-testid="aviso-reduccion">
          El tope quedaría por debajo de los {actual.alumnos} alumnos ya matriculados. Nadie pierde su matrícula, pero no se admitirán
          matrículas nuevas hasta que haya plazas. Se pedirá confirmación.
        </p>
      )}
      {error && (
        <p className="text-xs font-medium text-destructive" role="alert" data-testid="error-capacidad">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void guardar()} disabled={guardando} data-testid="guardar-capacidad">
          {guardando ? "Guardando…" : "Guardar plazas"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setAbierto(false)} disabled={guardando}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

interface Formulario {
  id: string | null;
  nombre: string;
  codigoModular: string;
  departamento: string;
  provincia: string;
  distrito: string;
  direccion: string;
}

const VACIO: Formulario = { id: null, nombre: "", codigoModular: "", departamento: "", provincia: "", distrito: "", direccion: "" };

const TAMANO_MAXIMO = 2 * 1024 * 1024;
const TIPOS = ["image/png", "image/jpeg", "image/svg+xml"];

/**
 * Copia en PNG de un logo SVG, para los reportes PDF (que no dibujan SVG).
 * La dibuja el propio navegador: ningún servidor tiene que interpretar SVG.
 */
async function svgAPng(archivo: File): Promise<Blob | null> {
  const url = URL.createObjectURL(archivo);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((ok, mal) => {
      img.onload = () => ok();
      img.onerror = () => mal(new Error("svg"));
      img.src = url;
    });
    const ancho = img.naturalWidth || 512;
    const alto = img.naturalHeight || 512;
    const escala = 600 / Math.max(ancho, alto);
    const lienzo = document.createElement("canvas");
    lienzo.width = Math.max(1, Math.round(ancho * escala));
    lienzo.height = Math.max(1, Math.round(alto * escala));
    lienzo.getContext("2d")?.drawImage(img, 0, 0, lienzo.width, lienzo.height);
    return await new Promise((ok) => lienzo.toBlob((b) => ok(b), "image/png"));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * MÓDULO DE COLEGIOS (registro y edición): nombre, código del Ministerio,
 * ubicación con el Ubigeo del INEI en cascada (Departamento → Provincia →
 * Distrito), dirección exacta y logo institucional con vista previa.
 *
 * El colegio se guarda primero (JSON) y el logo después (archivo), así que
 * un logo que falle no impide crear el colegio: se avisa y se puede volver a
 * subir con «Editar».
 */
export function GestorColegios({ abrirAlta = false }: { abrirAlta?: boolean }) {
  const [colegios, setColegios] = useState<ColegioVista[] | "cargando">("cargando");
  const [almacen, setAlmacen] = useState<"supabase" | "base de datos">("base de datos");
  const [form, setForm] = useState<Formulario | null>(abrirAlta ? VACIO : null);
  const [logoActual, setLogoActual] = useState<string | null>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [vistaPrevia, setVistaPrevia] = useState<string | null>(null);
  const [quitarLogo, setQuitarLogo] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState<{ tono: "ok" | "mal"; texto: string } | null>(null);
  const entradaArchivo = useRef<HTMLInputElement>(null);

  const cargar = async () => {
    const r = await pedir<{ instituciones: ColegioVista[]; almacen: "supabase" | "base de datos" }>("/api/admin/instituciones");
    if (r.ok) {
      setColegios(r.datos.instituciones);
      setAlmacen(r.datos.almacen);
    } else {
      setColegios([]);
      setAviso({ tono: "mal", texto: r.error });
    }
  };

  useEffect(() => {
    void cargar();
  }, []);

  // La vista previa de un archivo elegido (y su limpieza al cambiarlo).
  useEffect(() => {
    if (!archivo) return setVistaPrevia(null);
    const url = URL.createObjectURL(archivo);
    setVistaPrevia(url);
    return () => URL.revokeObjectURL(url);
  }, [archivo]);

  const listaDepartamentos = useMemo(() => departamentos(), []);
  const listaProvincias = useMemo(() => (form?.departamento ? provincias(form.departamento) : []), [form?.departamento]);
  const listaDistritos = useMemo(() => (form?.provincia ? distritos(form.provincia) : []), [form?.provincia]);

  const abrir = (c: ColegioVista | null) => {
    setAviso(null);
    setArchivo(null);
    setQuitarLogo(false);
    if (entradaArchivo.current) entradaArchivo.current.value = "";
    if (!c) {
      setForm(VACIO);
      setLogoActual(null);
      return;
    }
    setForm({
      id: c.id,
      nombre: c.nombre,
      codigoModular: c.codigoModular ?? "",
      departamento: c.ubigeo?.slice(0, 2) ?? "",
      provincia: c.ubigeo?.slice(0, 4) ?? "",
      distrito: c.ubigeo ?? "",
      direccion: c.direccion ?? "",
    });
    setLogoActual(c.logoUrl);
  };

  const cerrar = () => {
    setForm(null);
    setArchivo(null);
    setQuitarLogo(false);
  };

  const elegirArchivo = (f: File | undefined) => {
    if (!f) return;
    if (!TIPOS.includes(f.type)) {
      setAviso({ tono: "mal", texto: "El logo debe ser una imagen PNG, JPG o SVG." });
      return;
    }
    if (f.size > TAMANO_MAXIMO) {
      setAviso({ tono: "mal", texto: "El logo pesa más de 2 MB. Redúcelo e inténtalo de nuevo." });
      return;
    }
    setAviso(null);
    setQuitarLogo(false);
    setArchivo(f);
  };

  const subirLogo = async (id: string, f: File): Promise<string | null> => {
    const datos = new FormData();
    datos.append("logo", f);
    if (f.type === "image/svg+xml") {
      const png = await svgAPng(f);
      if (png) datos.append("pdf", png, "logo-pdf.png");
    }
    const r = await fetch(`/api/admin/instituciones/${id}/logo`, { method: "POST", body: datos });
    if (r.ok) return null;
    const cuerpo = (await r.json().catch(() => null)) as { error?: string } | null;
    return cuerpo?.error ?? `No se pudo subir el logo (HTTP ${r.status}).`;
  };

  const guardar = async () => {
    if (!form) return;
    if (!form.nombre.trim()) return setAviso({ tono: "mal", texto: "El colegio necesita un nombre." });
    if (form.departamento && !form.distrito) {
      return setAviso({ tono: "mal", texto: "Completa la ubicación: elige la provincia y el distrito." });
    }
    setGuardando(true);
    const cuerpo = {
      nombre: form.nombre.trim(),
      codigoModular: form.codigoModular.trim() || undefined,
      ubigeo: form.distrito || undefined,
      direccion: form.direccion.trim() || undefined,
    };
    const r = form.id
      ? await pedir<{ institucion: { id: string } }>(`/api/admin/instituciones/${form.id}`, { metodo: "PATCH", cuerpo })
      : await pedir<{ institucion: { id: string } }>("/api/admin/instituciones", { metodo: "POST", cuerpo });
    if (!r.ok) {
      setGuardando(false);
      return setAviso({ tono: "mal", texto: r.error });
    }
    const id = r.datos.institucion.id;
    let errorLogo: string | null = null;
    if (archivo) errorLogo = await subirLogo(id, archivo);
    else if (quitarLogo && logoActual) {
      const q = await pedir(`/api/admin/instituciones/${id}/logo`, { metodo: "DELETE" });
      if (!q.ok) errorLogo = q.error;
    }
    setGuardando(false);
    await cargar();
    if (errorLogo) {
      setAviso({ tono: "mal", texto: `El colegio se guardó, pero el logo no: ${errorLogo}` });
      return;
    }
    setAviso({
      tono: "ok",
      texto: form.id ? `Cambios de "${cuerpo.nombre}" guardados.` : `Colegio "${cuerpo.nombre}" creado. Ya aparece en los selectores de institución.`,
    });
    cerrar();
  };

  const logoMostrado = quitarLogo ? null : (vistaPrevia ?? logoActual);

  return (
    <div className="space-y-4">
      {aviso && (
        <div
          role="status"
          className={cn(
            "rounded-md border px-4 py-3 text-sm",
            aviso.tono === "ok"
              ? "border-emerald-600/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
              : "border-destructive/30 bg-destructive/10 text-destructive",
          )}
        >
          {aviso.texto}
        </div>
      )}

      {!form && (
        <Button onClick={() => abrir(null)} data-testid="crear-colegio">
          Crear colegio
        </Button>
      )}

      {form && (
        <Card data-testid="formulario-colegio">
          <CardContent className="space-y-5 pt-6">
            <p className="text-sm font-medium">{form.id ? `Editar colegio · ${form.nombre}` : "Formulario de Colegios"}</p>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="nueva-institucion-nombre">Nombre</Label>
                <Input
                  id="nueva-institucion-nombre"
                  placeholder="Colegio San Martín"
                  value={form.nombre}
                  onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="nueva-institucion-codigo">Código del Ministerio (opcional)</Label>
                <Input
                  id="nueva-institucion-codigo"
                  value={form.codigoModular}
                  onChange={(e) => setForm({ ...form, codigoModular: e.target.value })}
                />
              </div>
            </div>

            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">Ubicación geográfica (Ubigeo)</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="colegio-departamento">Departamento (Región)</Label>
                  <Select
                    id="colegio-departamento"
                    value={form.departamento}
                    onChange={(e) => setForm({ ...form, departamento: e.target.value, provincia: "", distrito: "" })}
                  >
                    <option value="">Elige el departamento</option>
                    {listaDepartamentos.map((d) => (
                      <option key={d.codigo} value={d.codigo}>
                        {d.nombre}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="colegio-provincia">Provincia</Label>
                  <Select
                    id="colegio-provincia"
                    value={form.provincia}
                    disabled={!form.departamento}
                    onChange={(e) => setForm({ ...form, provincia: e.target.value, distrito: "" })}
                  >
                    <option value="">{form.departamento ? "Elige la provincia" : "Primero, el departamento"}</option>
                    {listaProvincias.map((p) => (
                      <option key={p.codigo} value={p.codigo}>
                        {p.nombre}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="colegio-distrito">Distrito</Label>
                  <Select
                    id="colegio-distrito"
                    value={form.distrito}
                    disabled={!form.provincia}
                    onChange={(e) => setForm({ ...form, distrito: e.target.value })}
                  >
                    <option value="">{form.provincia ? "Elige el distrito" : "Primero, la provincia"}</option>
                    {listaDistritos.map((d) => (
                      <option key={d.codigo} value={d.codigo}>
                        {d.nombre}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="colegio-direccion">Dirección exacta</Label>
                <Input
                  id="colegio-direccion"
                  maxLength={200}
                  placeholder="Calle, avenida, manzana/lote o referencia"
                  value={form.direccion}
                  onChange={(e) => setForm({ ...form, direccion: e.target.value })}
                />
              </div>
            </fieldset>

            <div className="space-y-2">
              <p className="text-sm font-medium">Logo institucional</p>
              <div className="flex flex-wrap items-center gap-4">
                <LogoColegio url={logoMostrado} nombre={form.nombre || "el colegio"} className="h-24 w-24" />
                <div className="space-y-2">
                  <input
                    ref={entradaArchivo}
                    id="colegio-logo"
                    type="file"
                    accept="image/png,image/jpeg,image/svg+xml"
                    className="sr-only"
                    onChange={(e) => elegirArchivo(e.target.files?.[0])}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => entradaArchivo.current?.click()}>
                      {logoMostrado ? "Reemplazar logo" : "Subir logo"}
                    </Button>
                    {logoMostrado && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setArchivo(null);
                          if (entradaArchivo.current) entradaArchivo.current.value = "";
                          setQuitarLogo(true);
                        }}
                      >
                        Quitar
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    PNG, JPG o SVG, máx. 2 MB.{archivo ? ` Elegido: ${archivo.name}` : ""}
                    {quitarLogo && logoActual ? " Se quitará al guardar." : ""}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={guardar} disabled={guardando}>
                {guardando ? "Guardando…" : form.id ? "Guardar cambios" : "Crear colegio"}
              </Button>
              <Button variant="outline" onClick={cerrar} disabled={guardando}>
                Cancelar
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="pt-6">
          {colegios === "cargando" ? (
            <p className="text-sm text-muted-foreground">Cargando colegios…</p>
          ) : colegios.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay colegios.</p>
          ) : (
            <ul className="divide-y" data-testid="lista-colegios">
              {colegios.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-4 py-3" data-testid="colegio">
                  <LogoColegio url={c.logoUrl} nombre={c.nombre} className="h-12 w-12" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {c.nombre}
                      {c.codigoModular && <span className="ml-2 text-xs font-normal text-muted-foreground">Cód. {c.codigoModular}</span>}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {[c.direccion, textoUbicacion(c)].filter(Boolean).join(" · ") || "Sin ubicación registrada"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {c._count.usuarios} usuario(s) · {c._count.aulas} aula(s)
                    </p>
                    {c.capacidad && (
                      <p
                        className={cn(
                          "text-xs",
                          c.capacidad.maximo !== null && c.capacidad.alumnos > c.capacidad.maximo ? "font-medium text-destructive" : "text-muted-foreground",
                        )}
                        data-testid="capacidad-colegio"
                      >
                        {textoCapacidad(c.capacidad)}
                        {c.capacidad.maximo !== null && c.capacidad.alumnos > c.capacidad.maximo && " · por encima del tope: matrículas nuevas bloqueadas"}
                      </p>
                    )}
                    {c.fechaExpiracion && (
                      <p className="text-xs text-muted-foreground" data-testid="expiracion-colegio">
                        Licencia: vence el {new Date(c.fechaExpiracion).toLocaleDateString("es-PE", { timeZone: "UTC" })} (registrada; todavía no se aplica)
                      </p>
                    )}
                  </div>
                  <EditorCapacidad
                    key={`${c.id}-${c.capacidad?.maximo ?? "x"}`}
                    colegio={c}
                    alGuardar={async (a) => {
                      setAviso(a);
                      await cargar();
                    }}
                  />
                  <Button variant="outline" size="sm" onClick={() => abrir(c)}>
                    Editar
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-xs text-muted-foreground">
            Los logos se guardan en {almacen === "supabase" ? "Supabase Storage" : "la base de datos de la plataforma (Supabase Storage no está configurado)"}.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
