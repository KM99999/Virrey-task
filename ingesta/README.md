# Verificador matemático de la ingesta curricular (T1)

Paquete Python independiente que verifica, con SymPy, los ejercicios de los
paquetes curriculares **sin confiar** en las respuestas que traen ni en su campo
`verificado_sympy`. Todavía no está conectado a la aplicación Next.js: el puente
TypeScript↔Python es la tarea T4.

- Python 3.12 · SymPy 1.14.0 (fijado en `requirements.txt`)
- Sin dependencias de la base de datos, de Prisma ni de la aplicación.

## Uso

```bash
cd ingesta
../.venv/Scripts/python -m verificador.cli < items.json            # ítems sueltos
../.venv/Scripts/python -m verificador.cli --paquete < paquete.json  # paquete v2.2
../.venv/Scripts/python -m pytest -q                                 # pruebas
```

Opciones: `--max-combinaciones N` (por defecto 1000), `--tiempo S` (segundos
por ítem, por defecto 10), `--sin-aislamiento` (sólo pruebas: sin proceso hijo ni
límite de tiempo).

> `python -I` (modo aislado) excluye la carpeta actual de la ruta de módulos; si
> se usa, hay que lanzar el verificador con la ruta de `ingesta/` explícita. Se
> decidirá en T4 junto con el puente.

## Contrato de entrada (stdin, JSON UTF-8, máx. 2 MiB, máx. 500 ítems)

Un ítem, `{"items": [ ... ]}`, o — con `--paquete` — un paquete v2.2 del que se
extraen los `ejercicios` y los `ahora_tu` de los `procedimientos` (el resto del
contrato **no** se valida aquí: es la T3).

| Campo | Tipo | Notas |
|---|---|---|
| `id` | texto/número | Opcional; se devuelve tal cual (máx. 64 caracteres). |
| `enunciado` | texto | Expresión o UNA relación (`=`, `<`, `>`, `<=`, `>=`) en una incógnita. |
| `respuesta` | texto/entero | Ejercicio normal. |
| `variable` | texto | Incógnita; por defecto `x`. |
| `es_plantilla` | bool | |
| `variables` | objeto | Plantilla: `nombre: [valores]` (enumerada) o `nombre: "fórmula"` (derivada de variables enumeradas, p. ej. `"c": "{a}*{s} - {b}"`). |
| `formula_respuesta` | texto | Plantilla: respuesta en función de las variables (`"{x_sol}"`). |
| `verificado_sympy` | bool | **Se ignora** para decidir; si decía `true` y no se verifica, se avisa en `detalle.aviso`. |

## Contrato de salida (stdout)

```json
{
  "version": 1,
  "ok": true,
  "resumen": {"total": 3, "verificados": 3, "fallidos": 0},
  "resultados": [
    {
      "id": "ejercicio:2",
      "ok": true,
      "motivo": "",
      "respuesta_normalizada": "{2}",
      "combinaciones_verificadas": 36,
      "combinaciones_totales": 36,
      "detalle": {}
    }
  ]
}
```

- `respuesta_normalizada`: la solución **calculada** en forma canónica (en una
  plantilla, la de la primera combinación verificada); `null` si no se pudo.
- `detalle.fallos`: hasta 5 combinaciones fallidas con sus valores y motivo.
- **Código de salida:** `0` todo verificado · `1` algún ítem no se verifica ·
  `2` entrada inválida (JSON roto, demasiado grande, sin ítems).
- stderr sólo lleva diagnósticos; ni stdout ni stderr repiten enunciados ni
  respuestas. La entrada nunca se modifica.

## Qué se verifica

| Caso | Cómo |
|---|---|
| Ecuación / inecuación en una incógnita | `solveset` sobre ℝ y comparación **de conjuntos** |
| Expresión | equivalencia simbólica exacta (`simplify(a − b) = 0`) |
| Plantilla | **todas** las combinaciones del producto cartesiano; una sola que falle hace fallar la plantilla. Si superan el límite, falla con un motivo explícito (no se muestrea) |

Formatos de respuesta normalizados (y probados):

| Formato | Ejemplos | Forma canónica |
|---|---|---|
| Entero, fracción, decimal exacto | `6`, `-3/4`, `3.5` | `6`, `-3/4`, `7/2` |
| Conjunto (sin orden ni repetidos) | `{1, 2}`, `\{1, 2\}` | `{1, 2}` |
| Intervalo (abierto/cerrado se respeta) | `[2, 5)`, `(-∞, 3]` | `[2, 5)` |
| Unión | `(-∞, 2) ∪ (3, ∞)` | |
| Raíces múltiples | `2, 3` · `2; 3` · `x = 2 o x = 3` | `{2, 3}` |
| Vacío / todos los reales | `∅`, `{}`, `\emptyset` / `ℝ`, `\mathbb{R}` | `∅` / `ℝ` |
| Inecuación como respuesta | `x > 2` | `(2, ∞)` |

Subconjunto de LaTeX admitido: `\frac` `\dfrac` `\tfrac` `\sqrt{}` `^{}`
`\cdot` `\times` `\div` `\left` `\right` `\le(q)` `\ge(q)` `\infty` `\pi`
`\cup` `\emptyset` `\varnothing` `\mathbb{R}` `\{ \}` `\lbrace \rbrace` y
espaciados. Con LaTeX, las llaves sueltas son agrupación; en una plantilla los
huecos dentro de un comando se escriben con doble llave: `\frac{x}{{a}}`.

## Modelo de seguridad

Los paquetes son entrada **no confiable**. `parse_expr()` y `sympify()` de SymPy
usan `eval` por dentro, así que **no se usan**; tampoco `eval`, `exec`,
`compile` ni `parse_latex` (una prueba lo comprueba sobre el AST del código).

1. **Léxico de lista blanca** (`normalizar.tokenizar`): números decimales,
   letras sueltas de una lista fija de variables, las palabras `sqrt`/`raiz`,
   `pi`, `inf`, `o`, y un conjunto cerrado de signos. Cualquier otro carácter o
   identificador (`_`, comillas, `.` fuera de un número, `__import__`, `lambda`,
   `os`…) es un error.
2. **Gramática propia** (descendente recursiva): construye los objetos de SymPy
   directamente (`Integer`, `Rational`, `Symbol` de una tabla fija, `+ − × ÷ ^`,
   `sqrt`, `pi`). Ningún texto llega a convertirse en código.
3. **LaTeX por lista blanca** (`latex.py`): traduce comandos conocidos a la
   notación plana anterior; cualquier otro comando se rechaza.
4. **Límites** (configurables en `Limites`): 500 caracteres, 400 fichas,
   anidamiento 25, 30 dígitos por literal, exponente ≤ 100, resultado de una
   potencia ≤ 400 dígitos, 1000 combinaciones, 100 valores por variable, 8
   variables, 10 s por ítem.
5. **Aislamiento de proceso**: la CLI verifica cada ítem en un proceso hijo y
   lo mata si agota el tiempo; el ítem queda como no verificado.
6. **Falla cerrada**: lo ambiguo, no soportado o indecidible se rechaza con un
   motivo; nunca se marca como verificado.

### Limitaciones conocidas

- Variables de una letra; `e`, `i`, `o` no son variables. `xy` pegado, `x2`,
  `1/2x`, `2 3`, `1e5` y la coma decimal (`1,5`) se rechazan por ambiguos.
- Sólo `sqrt` como función: sin trigonometría, logaritmos, valor absoluto ni
  raíces n-ésimas. Sin sistemas de ecuaciones.
- No comprueba la **forma** de una respuesta (p. ej. que una factorización esté
  factorizada): sólo su equivalencia.
- Sin `\text`, `\mbox`, `\implies` ni pasos de procedimientos: es la T2.
- El límite de tiempo sólo aplica con aislamiento de proceso (la CLI por
  defecto); las funciones de biblioteca llamadas directamente no lo tienen.
- Las respuestas decimales son exactas: `0.33` **no** equivale a `1/3`.
