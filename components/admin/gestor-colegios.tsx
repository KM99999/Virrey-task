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
                      <p className="text-xs text-muted-foreground" data-testid="capacidad-colegio">
                        Alumnos: {c.capacidad.alumnos}
                        {c.capacidad.maximo === null
                          ? " · sin límite de plazas"
                          : ` de ${c.capacidad.maximo} plazas · quedan ${c.capacidad.disponibles}`}
                      </p>
                    )}
                  </div>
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
