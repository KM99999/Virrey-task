/**
 * BOTONES RÁPIDOS DE LaTeX (observación del cliente): el docente no tiene que
 * memorizar comandos. Cada botón inserta su plantilla en la posición del
 * cursor y lo deja DENTRO del primer hueco (`{}` o `()`), listo para escribir
 * —en una fracción, el numerador—. Por detrás el campo sigue guardando
 * LaTeX limpio, que es lo que compone KaTeX.
 *
 * Sin React ni DOM, para que la QA lo compruebe sin navegador.
 */
export const PLANTILLAS_LATEX = [
  { clave: "fraccion", etiqueta: "Fracciones", plantilla: "\\frac{}{}" },
  { clave: "potencia", etiqueta: "Potencia", plantilla: "^{}" },
  { clave: "raiz", etiqueta: "Raíz", plantilla: "\\sqrt{}" },
  { clave: "seno", etiqueta: "Seno", plantilla: "\\sin()" },
  { clave: "coseno", etiqueta: "Coseno", plantilla: "\\cos()" },
  { clave: "tangente", etiqueta: "Tangente", plantilla: "\\tan()" },
  { clave: "cotangente", etiqueta: "Cotangente", plantilla: "\\cot()" },
  { clave: "secante", etiqueta: "Secante", plantilla: "\\sec()" },
  { clave: "cosecante", etiqueta: "Cosecante", plantilla: "\\csc()" },
  { clave: "derivada", etiqueta: "Derivadas", plantilla: "\\frac{d}{dx}()" },
  { clave: "integral", etiqueta: "Integrales", plantilla: "\\int_{}^{} \\, dx" },
] as const;

/** Posición DENTRO del primer hueco vacío (`{}` o `()`) de un texto, o -1. */
export function primerHueco(texto: string): number {
  const llaves = texto.indexOf("{}");
  const parentesis = texto.indexOf("()");
  const candidatos = [llaves, parentesis].filter((i) => i >= 0);
  return candidatos.length ? Math.min(...candidatos) + 1 : -1;
}

/**
 * Inserta `plantilla` en `texto` sobre la selección [inicio, fin).
 * Lo que estuviera seleccionado entra en el primer hueco (seleccionar «x+1» y
 * pulsar Raíz da `\sqrt{x+1}`), y entonces el cursor salta al hueco siguiente.
 */
export function insertarPlantilla(texto: string, inicio: number, fin: number, plantilla: string): { texto: string; cursor: number } {
  const a = Math.max(0, Math.min(inicio, texto.length));
  const b = Math.max(a, Math.min(fin, texto.length));
  const seleccion = texto.slice(a, b);
  const hueco = primerHueco(plantilla);

  if (hueco < 0) {
    const insercion = plantilla + seleccion;
    return { texto: texto.slice(0, a) + insercion + texto.slice(b), cursor: a + insercion.length };
  }

  const insercion = plantilla.slice(0, hueco) + seleccion + plantilla.slice(hueco);
  let cursor: number;
  if (!seleccion) {
    cursor = a + hueco;
  } else {
    const resto = plantilla.slice(hueco + 1);
    const siguiente = primerHueco(resto);
    cursor = siguiente < 0 ? a + insercion.length : a + hueco + seleccion.length + 1 + siguiente;
  }
  return { texto: texto.slice(0, a) + insercion + texto.slice(b), cursor };
}
