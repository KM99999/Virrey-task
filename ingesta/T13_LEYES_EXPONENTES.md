# T13 — Leyes de exponentes en el verificador e incisos (`subitems`)

**Fecha:** 2026-12-11 · **Rama:** `feat/ingesta-curriculo-b2b`
**Origen:** prueba del cliente en staging con el Capítulo 1 «Leyes de
Exponentes I» (2.º de Secundaria). Aprobado por el cliente el 2026-12-11,
incluido el formato de incisos (`inciso`, `expresion_latex`, `respuesta_latex`).

## Qué fallaba

En notación plana (sin `\` ni `$`) el texto no pasaba por la conversión de
LaTeX, así que las llaves de `x^{8}` llegaban al analizador como llaves de
**conjunto**: `x^{8}`, `x^{0}`, `x^{-2}`, `(2^{3})^{2}` y `x^{2} = 16` se
rechazaban. `2^{x}` se confundía con un hueco de plantilla `{x}`. Además:
exponentes con letras que exigen bases positivas (`(x^a)^b`, `(xy)^n`), letras
pegadas (`x^{ab}`, `abc`), corchetes y llaves de agrupación de los libros
(`\{(7^3)^4\}^5`, `[13^5]^6`) y ejercicios con incisos a)–d).

## Cambios

| Dónde | Cambio |
|---|---|
| `verificador/latex.py` | `exponentes_a_parentesis`: en notación plana, `^{…}` → `^(…)` (sólo tras `^`; `{1, 2}` sigue siendo un conjunto). `comprobar_sin_huecos` no toma `^{x}` por un hueco. |
| `verificador/normalizar.py` | Letras pegadas = producto en LaTeX y dentro de un exponente. En enunciados LaTeX, `[ ]` y `\{ \}` son agrupación (con pareja obligatoria). Con exponentes literales, equivalencia con bases positivas y contraejemplo exacto (respuesta distinta → `respuesta_incorrecta`, no «indecidible»). |
| `contrato/esquema.py`, `contrato/validar.py` | `ejercicios[].subitems[]` (`inciso`, `expresion_latex`, `respuesta_latex`, `validacion_sympy` informativo). Cada inciso se verifica con T1; en plantillas es `campo_incompatible`; incisos repetidos → `elemento_duplicado`. |
| `components/admin/revision/revision-curricular.tsx` | El visor muestra los incisos con su enunciado, respuesta y estado propio. |
| `CONTRATO_V2_2.md` | Campos `subitems` y reglas de exponentes. |

Sin cambios de esquema de base de datos ni migraciones.

## Garantías que se mantienen (falla cerrada)

- Nada se evalúa: el analizador sigue siendo de lista blanca;
  `validacion_sympy` no se ejecuta nunca.
- `\sqrt{x^2}` no se da por `x`: sólo se asumen bases positivas cuando hay
  exponentes con letras.
- En notación plana siguen rechazándose `a[0]`, `{2^3}^4` y `xy` fuera de un
  exponente.
- Series con puntos suspensivos (`\dots`) no se verifican.

## Pruebas

- `tests/test_exponentes_t13.py`: 49 pruebas con ejercicios **sintéticos** de
  las mismas formas que el capítulo (el contenido del libro no se copia).
- `pytest`: 583 correctas con el ejemplo y el catálogo del cliente (0
  omitidas). El ejemplo del cliente sigue con 0 errores y 6 advertencias.
- `qa:revision-curricular` 163/0, `qa:revision-curricular-http` 31/0,
  `qa:ingesta-puente` 118/0. Navegador: el visor muestra los incisos.

## Resultado con el Capítulo 1 del cliente (sólo local, no se sube)

Convertido a las claves v2.2 y validado con el catálogo real:

- **Matemática:** 11 de 12 ejercicios y los 4 incisos del ejercicio 1 se
  verifican. El ejercicio 7 usa `\dots` (serie) y se rechaza: hay que
  escribir el producto completo o reformularlo.
- **Contenido a corregir por el cliente:**
  - pistas y locuciones con LaTeX (`$x^{2}$`): la voz debe ser texto
    hablado;
  - capacidades con punto final;
  - métodos sin `explicacion_avatar`/`ejemplo_katex`/`locucion_avatar`;
  - pasos de procedimiento como texto en vez de `{orden, titulo,
    formula_katex, locucion_avatar}`;
  - 11 ejercicios de **opción múltiple** (`alternativas`), tipo que el
    contrato v2.2 no define: decisión pendiente del cliente.

## Pendiente

- **Importación de incisos:** se validan y se muestran, pero el importador
  (desactivado) no los guarda. Requiere el esquema curricular T5 (P3).
- **Opción múltiple:** sin definir en el contrato.
- **Servicio de validación en staging:** ver `PLAN_STAGING.md` (B4).
