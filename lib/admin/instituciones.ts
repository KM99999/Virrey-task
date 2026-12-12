import { z } from "zod";

import { ubicacionDe } from "../ubigeo/index.ts";

/**
 * Alta y edición de colegios (cierre HITO 4, observación del cliente:
 * "garantizar que cada institución tenga su propio currículo
 * independiente"; ampliado con la ubicación, la dirección y el logo).
 *
 * Separado de la ruta por el mismo motivo que `lib/admin/aulas.ts`: forma y
 * validación sin Prisma ni Next.js, para que la QA lo ejercite sin servidor.
 *
 * La edición manda el formulario completo (mismo esquema): un campo vacío
 * BORRA ese dato del colegio, igual que lo haría el administrador al
 * vaciarlo en pantalla.
 */
const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : undefined));

export const institucionSchema = z.object({
  nombre: z.string().trim().min(1, "Falta el nombre del colegio.").max(150, "Máximo 150 caracteres."),
  /// Optativo, igual que en el esquema: una academia privada puede no tener
  /// código oficial. `""` se normaliza a `undefined` para no chocar con la
  /// restricción `@unique` del esquema guardando cadenas vacías repetidas.
  codigoModular: opcional(30),
  /// Código de distrito del Ubigeo (seis dígitos). Departamento, provincia y
  /// distrito se deducen de él en el servidor —ver `ubicacionDe`—.
  ubigeo: opcional(6).refine((v) => v === undefined || ubicacionDe(v) !== null, "Elige un distrito válido del Ubigeo."),
  direccion: opcional(200),
});
export type EntradaInstitucion = z.infer<typeof institucionSchema>;

/** Las columnas que se guardan a partir de una entrada ya validada. */
export function columnasInstitucion(datos: EntradaInstitucion) {
  const u = datos.ubigeo ? ubicacionDe(datos.ubigeo) : null;
  return {
    nombre: datos.nombre,
    codigoModular: datos.codigoModular ?? null,
    ubigeo: u?.ubigeo ?? null,
    departamento: u?.departamento ?? null,
    provincia: u?.provincia ?? null,
    distrito: u?.distrito ?? null,
    direccion: datos.direccion ?? null,
  };
}

/**
 * T11.1 — Tope de alumnos del colegio (`max_alumnos`), sólo SUPERADMIN.
 * `null` = sin límite; un entero ≥ 0 = ese tope. `confirmarReduccion` hace
 * falta para guardar un tope por DEBAJO de los alumnos ya matriculados (no se
 * borra ni suspende a nadie: sólo se bloquean matrículas nuevas).
 * `.strict()`: el colegio sale de la URL y quién lo pide, de la sesión; el
 * cuerpo no puede traer nada más.
 */
export const MAX_CAPACIDAD = 100_000;
export const capacidadSchema = z
  .object({
    maxAlumnos: z
      .number({
        required_error: "Indica el tope de alumnos o «sin límite».",
        invalid_type_error: "El tope debe ser un número entero o «sin límite».",
      })
      .int("El tope debe ser un número entero.")
      .min(0, "El tope no puede ser negativo.")
      .max(MAX_CAPACIDAD, `Como máximo ${MAX_CAPACIDAD} plazas.`)
      .nullable(),
    confirmarReduccion: z.boolean().optional(),
  })
  .strict();
export type EntradaCapacidad = z.infer<typeof capacidadSchema>;
