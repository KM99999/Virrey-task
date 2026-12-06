import { z } from "zod";

import { aulaSchema } from "../docente/aulas.ts";
import { cursoValido } from "../curriculo/etapas.ts";

/**
 * GESTOR ACADÉMICO (observación del cliente): «que cada colegio pueda tener un
 * usuario administrativo encargado de crear aulas, registrar docentes y
 * matricular/importar alumnos, descargando al Director de esa tarea
 * operativa». Restricción crítica: no ve calificaciones, progreso ni libretas.
 *
 * Aquí, la forma de lo que el gestor puede pedir —sin Prisma ni Next.js, para
 * que la QA lo ejercite sin servidor—. La institución NUNCA viene del cuerpo
 * de la petición: sale de la cuenta del gestor (ver `lib/gestor/api.ts`).
 */

const nombre = z.string().trim().min(2, "El nombre es demasiado corto.").max(120);
const email = z.string().trim().toLowerCase().email("Correo electrónico no válido.");
const password = z.string().min(8, "La contraseña debe tener al menos 8 caracteres.").max(200);

/** Un aula nueva del colegio del gestor (sin docente: se asigna después). */
export const aulaGestorSchema = aulaSchema
  .extend({ etapa: z.enum(["PRIMARIA", "SECUNDARIA", "SUPERIOR"]) })
  .refine((d) => cursoValido(d.etapa, d.grado), {
    message: "Ese grado no existe dentro de la etapa elegida.",
    path: ["grado"],
  });
export type EntradaAulaGestor = z.infer<typeof aulaGestorSchema>;

/** Asignar o quitar el docente de un aula, o activarla/desactivarla. */
export const editarAulaGestorSchema = z
  .object({
    docenteId: z.string().trim().min(1).nullable().optional(),
    activa: z.boolean().optional(),
  })
  .refine((d) => d.docenteId !== undefined || d.activa !== undefined, { message: "No hay nada que cambiar." });
export type EntradaEditarAulaGestor = z.infer<typeof editarAulaGestorSchema>;

export const crearDocenteGestorSchema = z.object({ nombre, email, password });
export type EntradaCrearDocenteGestor = z.infer<typeof crearDocenteGestorSchema>;

/**
 * Un alumno nuevo, matriculado en un aula del colegio en el mismo paso: un
 * alumno sin aula quedaría fuera de la vista del gestor (que sólo ve a los
 * alumnos de SUS aulas), así que el aula es obligatoria.
 */
export const crearEstudianteGestorSchema = z.object({
  nombre,
  email,
  password,
  aulaId: z.string().trim().min(1, "Elige el aula del alumno."),
});
export type EntradaCrearEstudianteGestor = z.infer<typeof crearEstudianteGestorSchema>;

/** Matricular en un aula a un alumno que YA tiene cuenta (por su correo). */
export const matricularGestorSchema = z.object({
  email,
  aulaId: z.string().trim().min(1, "Elige el aula."),
});
export type EntradaMatricularGestor = z.infer<typeof matricularGestorSchema>;

export const estadoUsuarioGestorSchema = z.object({ activo: z.boolean() });

// ── Importación de alumnos (CSV) ─────────────────────────────────────────────

export const MAX_FILAS_IMPORTACION = 200;

export const importarGestorSchema = z.object({
  csv: z.string().min(1, "El archivo está vacío.").max(200_000, "El archivo es demasiado grande."),
  /** Aula para las filas que no dicen la suya. */
  aulaId: z.string().trim().min(1).nullable().optional(),
});

export interface FilaImportacion {
  /** Número de línea en el archivo (para que el gestor la encuentre). */
  linea: number;
  nombre: string;
  email: string;
  password: string | null;
  /** Código de acceso o nombre del aula; `null` = la elegida por defecto. */
  aula: string | null;
}

export interface ErrorImportacion {
  linea: number;
  error: string;
}

const COLUMNAS: Record<string, keyof Omit<FilaImportacion, "linea">> = {
  nombre: "nombre",
  "nombre completo": "nombre",
  alumno: "nombre",
  estudiante: "nombre",
  email: "email",
  correo: "email",
  "correo electronico": "email",
  "correo electrónico": "email",
  password: "password",
  contrasena: "password",
  contraseña: "password",
  clave: "password",
  aula: "aula",
  codigo: "aula",
  código: "aula",
  "codigo de acceso": "aula",
  "código de acceso": "aula",
};

/** Divide una línea CSV respetando comillas («"Pérez, Ana"»). */
function partir(linea: string, separador: string): string[] {
  const celdas: string[] = [];
  let actual = "";
  let entreComillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (entreComillas) {
      if (c === '"' && linea[i + 1] === '"') {
        actual += '"';
        i++;
      } else if (c === '"') entreComillas = false;
      else actual += c;
    } else if (c === '"') entreComillas = true;
    else if (c === separador) {
      celdas.push(actual.trim());
      actual = "";
    } else actual += c;
  }
  celdas.push(actual.trim());
  return celdas;
}

/**
 * Lee el CSV de alumnos. Acepta coma, punto y coma o tabulador (Excel en
 * español guarda con punto y coma) y la primera fila como cabecera
 * —nombre, correo, contraseña (opcional), aula (opcional: código o nombre)—.
 * Sin cabecera reconocible, se entiende ese mismo orden.
 */
export function leerCsvAlumnos(texto: string): { filas: FilaImportacion[]; errores: ErrorImportacion[] } {
  const lineas = texto.replace(/^﻿/, "").split(/\r?\n/);
  const primera = lineas.find((l) => l.trim()) ?? "";
  const separador = [";", "\t", ","].map((s) => [s, primera.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];

  let orden: (keyof Omit<FilaImportacion, "linea">)[] = ["nombre", "email", "password", "aula"];
  let inicio = 0;
  const cabecera = partir(primera, separador).map((c) => c.toLowerCase().trim());
  if (cabecera.some((c) => COLUMNAS[c])) {
    orden = cabecera.map((c) => COLUMNAS[c]);
    inicio = lineas.indexOf(primera) + 1;
  }

  const filas: FilaImportacion[] = [];
  const errores: ErrorImportacion[] = [];
  const vistos = new Set<string>();
  for (let i = inicio; i < lineas.length; i++) {
    if (!lineas[i].trim()) continue;
    const celdas = partir(lineas[i], separador);
    const valor = (campo: keyof Omit<FilaImportacion, "linea">) => {
      const j = orden.indexOf(campo);
      return j >= 0 ? (celdas[j] ?? "").trim() : "";
    };
    const linea = i + 1;
    const fila = {
      nombre: valor("nombre"),
      email: valor("email").toLowerCase(),
      password: valor("password") || null,
      aula: valor("aula") || null,
    };
    const n = nombre.safeParse(fila.nombre);
    const e = email.safeParse(fila.email);
    if (!n.success) errores.push({ linea, error: `Nombre no válido («${fila.nombre}»).` });
    else if (!e.success) errores.push({ linea, error: `Correo no válido («${fila.email}»).` });
    else if (fila.password !== null && fila.password.length < 8) errores.push({ linea, error: "La contraseña debe tener al menos 8 caracteres." });
    else if (vistos.has(fila.email)) errores.push({ linea, error: `El correo ${fila.email} se repite en el archivo.` });
    else {
      vistos.add(fila.email);
      filas.push({ linea, ...fila, nombre: n.data, email: e.data });
    }
  }
  return { filas, errores };
}

/** Contraseña inicial legible para quien no trae una («Mate-4821-kx»). */
export function contrasenaInicial(aleatorio: () => number = Math.random): string {
  const letras = "abcdefghjkmnpqrstuvwxyz";
  const numero = String(1000 + Math.floor(aleatorio() * 9000));
  const sufijo = letras[Math.floor(aleatorio() * letras.length)] + letras[Math.floor(aleatorio() * letras.length)];
  return `Mate-${numero}-${sufijo}`;
}
