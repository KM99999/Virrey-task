import UBIGEO from "./peru.ts";

/**
 * UBIGEO DEL PERÚ (INEI): departamento → provincia → distrito.
 *
 * `peru.ts` es la lista oficial del INEI de 2016 (25 departamentos, 196
 * provincias, 1874 distritos, con los nombres en su grafía correcta) más los
 * 17 distritos creados después (Putis, Kumpirushiato, Santa María de Huachipa,
 * Huipoca…): 1891 en total. Cada nivel va ordenado alfabéticamente, que es
 * como se muestran en los selectores en cascada del formulario de colegios.
 *
 * Se guarda el CÓDIGO del distrito (seis dígitos: DDPPdd) y, junto a él, los
 * tres nombres, que el servidor deduce del código —nunca se fía de los que
 * envía el navegador— y que son los que se imprimen en los reportes.
 */

/** [código, nombre, hijos] — distritos: [código, nombre]. */
type Distrito = [string, string];
type Provincia = [string, string, Distrito[]];
type Departamento = [string, string, Provincia[]];

const DEPARTAMENTOS: Departamento[] = UBIGEO;

export interface Opcion {
  codigo: string;
  nombre: string;
}

export const departamentos = (): Opcion[] => DEPARTAMENTOS.map(([codigo, nombre]) => ({ codigo, nombre }));

export function provincias(departamento: string): Opcion[] {
  const d = DEPARTAMENTOS.find(([c]) => c === departamento);
  return d ? d[2].map(([codigo, nombre]) => ({ codigo, nombre })) : [];
}

export function distritos(provincia: string): Opcion[] {
  const d = DEPARTAMENTOS.find(([c]) => c === provincia.slice(0, 2));
  const p = d?.[2].find(([c]) => c === provincia);
  return p ? p[2].map(([codigo, nombre]) => ({ codigo, nombre })) : [];
}

export interface Ubicacion {
  ubigeo: string;
  departamento: string;
  provincia: string;
  distrito: string;
}

/** Los tres nombres de un código de distrito, o `null` si el código no existe. */
export function ubicacionDe(ubigeo: string): Ubicacion | null {
  if (!/^\d{6}$/.test(ubigeo)) return null;
  const d = DEPARTAMENTOS.find(([c]) => c === ubigeo.slice(0, 2));
  const p = d?.[2].find(([c]) => c === ubigeo.slice(0, 4));
  const x = p?.[2].find(([c]) => c === ubigeo);
  if (!d || !p || !x) return null;
  return { ubigeo, departamento: d[1], provincia: p[1], distrito: x[1] };
}

/** «Distrito, Provincia, Departamento» —el orden de una dirección postal peruana—. */
export function textoUbicacion(u: { distrito?: string | null; provincia?: string | null; departamento?: string | null }): string {
  return [u.distrito, u.provincia, u.departamento].filter(Boolean).join(", ");
}
