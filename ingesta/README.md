# Verificador matemático de la ingesta curricular (T1 + T2)

> **T3 — contrato JSON v2.2**: el validador de paquetes completos está en
> `contrato/` y se documenta en [`CONTRATO_V2_2.md`](CONTRATO_V2_2.md); las
> decisiones pendientes del cliente, en
> [`T3_CLIENT_DECISIONS.md`](T3_CLIENT_DECISIONS.md). Uso:
> `python -m contrato.cli --catalogo RUTA/catalogo_cneb.json < paquete.json`.
>
> **T4 — puente TypeScript↔Python**: el servidor Next.js valida paquetes con
> `lib/ingesta/servidor.ts` → `validar_paquete.py`; ver [`PUENTE_T4.md`](PUENTE_T4.md).
>
> **T5 — esquema de base de datos** (sólo diseño, sin migración aplicada):
> [`ESQUEMA_BD_T5.md`](ESQUEMA_BD_T5.md) y el borrador en `bd_t5/`.
>
> **T6 — importador transaccional** (núcleo, sin interfaz ni migración aplicada):
> `lib/ingesta/importador.ts`; ver [`T6_IMPORTADOR.md`](T6_IMPORTADOR.md).
> Integración y bloqueos (B6, SVG, motores, Python, verificación con BD real):
> [`T6_1_INTEGRACION.md`](T6_1_INTEGRACION.md).

Paquete Python independiente que verifica, con SymPy, los ejercicios de los
paquetes curriculares **sin confiar** en las respuestas que traen ni en su campo
`verificado_sympy` (T1), y valida el LaTeX, las cadenas de implicaciones y las
locuciones del avatar (T2). La aplicación Next.js lo invoca desde el servidor
mediante el puente de T4 ([`PUENTE_T4.md`](PUENTE_T4.md)), sin persistencia.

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

> `python -I` (modo aislado) excluye la carpeta actual de la ruta de módulos.
> Para ese modo existe el lanzador `validar_paquete.py` (T4), que sólo añade su
> propia carpeta al final de `sys.path`:
> `python -I validar_paquete.py --catalogo RUTA/catalogo_cneb.json < paquete.json`.

## Contrato de entrada (stdin, JSON UTF-8, máx. 2 MiB, máx. 500 ítems)

Un ítem, `{"items": [ ... ]}`, o — con `--paquete` — un paquete v2.2. Del
paquete se extraen (el resto del contrato **no** se valida aquí: es la T3):

| Origen en el paquete | Ítem | `id` |
|---|---|---|
| `ejercicios[]` | ejercicio | `ejercicio:<orden>` |
| `procedimientos[].ahora_tu` | ejercicio | `procedimiento:<o>:ahora_tu` |
| `procedimientos[].pasos[].formula_katex` | cadena | `procedimiento:<o>:paso:<p>:formula_katex` |
| `metodos[].formula_katex`, `ejemplo_katex` | cadena | `metodo:<o>:formula_katex`… |
| `procedimientos[].introduccion_avatar`, `pasos[].locucion_avatar`, `ahora_tu.pista`, `metodos[].explicacion_avatar`, `locucion_avatar` | locución | `…:locucion_avatar`… |

Campos de un ítem:

| Campo | Tipo | Notas |
|---|---|---|
| `tipo` | texto | `ejercicio` (por defecto), `cadena` o `locucion` (T2). |
| `formula` | texto | `cadena`: fórmula KaTeX, con o sin `\implies`. |
| `texto` | texto | `locucion`: lo que dirá el avatar. |
| `huecos` | lista | `locucion`: nombres de huecos `{a}` admitidos en el texto. |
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
      "detalle": {},
      "codigo": null
    }
  ]
}
```

- `respuesta_normalizada`: la solución **calculada** en forma canónica (en una
  plantilla, la de la primera combinación verificada; en una cadena, el
  conjunto solución del último enunciado); `null` si no se pudo.
- `codigo` (T2): `null` si `ok`; si no, la clase del fallo (tabla de errores
  más abajo).
- `detalle.fallos`: hasta 5 combinaciones fallidas con sus valores, `codigo` y
  motivo. `detalle.enunciados` (cadenas): `[{indice, ok, codigo?, motivo?,
  posicion?}]` y `detalle.enunciado_fallido`. `detalle.errores` /
  `detalle.avisos` (locuciones).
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

## LaTeX (T2)

Código: `verificador/latex.py`. Todo el LaTeX se traduce a la notación plana de
T1 y la analiza el **mismo** analizador de T1; nunca se evalúa texto.

### Comandos admitidos (lista blanca)

| Comando | Equivale a / notas |
|---|---|
| `\frac{a}{b}` `\dfrac` `\tfrac` | `(a)/(b)`; argumentos obligatoriamente entre llaves y no vacíos |
| `\sqrt{a}` | `sqrt(a)`; `\sqrt[n]{}` se rechaza |
| `^{…}` | potencia (`^2` también) |
| `\cdot` `\times` `\div` | `*` `*` `/` |
| `\le` `\leq` `\ge` `\geq` `<` `>` `=` | relaciones |
| `\infty` `\pi` `\emptyset` `\varnothing` `\cup` `\mathbb{R}` | `∞` `π` `∅` `∪` `ℝ` (otro `\mathbb` se rechaza) |
| `\{ \}` `\lbrace \rbrace` | llaves de **conjunto** (equivalentes) |
| `\left` `\right` | se eliminan tras comprobar que van emparejados |
| `\text{…}` `\mbox{…}` | sólo el conector `o`/`ó` (`x = 2 \text{ o } x = 3`) o vacío |
| `\,` `\;` `\:` `\!` `\quad` `\qquad` | espaciado (se ignora) |
| `\implies` `\Rightarrow` `\Longrightarrow` `⇒` | sólo como **separador de cadena** (ver abajo) |

Cualquier otro comando (`\int`, `\sum`, `\alpha`, `\def`, `\input`,
`\begin`…), y los caracteres `_` `&` `#` `%` `~`, dan `comando_no_admitido`.

### Normalización

`normalizar_latex(texto)` devuelve la forma canónica, idempotente: quita `$`,
`\lbrace`/`\rbrace` → `\{`/`\}`, `\leq` → `\le`, `\geq` → `\ge`,
`\varnothing` → `\emptyset`, `\dfrac`/`\tfrac` → `\frac`, y colapsa espacios.
Antes comprueba la estructura y rechaza comandos desconocidos.

**Estructura** (`latex_mal_formado`): llaves de agrupación y de conjunto
equilibradas y **sin cruzarse** (comparten una pila: `{\{ 1 }\}` es
inválido), `\left`/`\right` emparejados, sin `\` final, argumentos presentes y
no vacíos (`\frac{}{2}`, `\frac{1}`), implicaciones fuera de llaves.

### Huecos de plantilla

- Un hueco es `{nombre}`: letra minúscula inicial, después minúsculas, dígitos o
  `_` (máx. 16): `{a}`, `{b}`, `{c}`, `{x_sol}`. Los nombres `pi`, `sqrt`,
  `raiz`, `inf` y `o` están reservados y no pueden declararse.
- En LaTeX, `{x}` justo detrás de un comando con argumentos (`\frac`, `\sqrt`,
  `\text`, `\mathbb`), de `}` o de `^`/`_` es un **argumento**, no un hueco. Un
  hueco dentro de un argumento se escribe con doble llave:
  `\frac{{a}}{2}`. Escribir `\frac{a}{2}` con `a` declarada da
  `hueco_sin_resolver` («escríbalo con doble llave»), para no confundir la
  letra con el hueco.
- Se sustituyen **sólo** los huecos declarados, siempre entre paréntesis
  (`{b}` con `-3` → `(-3)`), y sólo con valores de caracteres seguros
  (`0-9 a-z / + - * ^ ( ) .`, máx. 120). Después, el texto resultante se
  valida entero con la gramática de T1.
- Un hueco que queda sin resolver (no declarado, o un texto sin plantilla que
  aún tiene `{a}`) da `hueco_sin_resolver` y **nunca** se evalúa.

### Cadenas de implicaciones

`verificar_cadena(formula)` (ítem `tipo: "cadena"`):

1. Se parte por `\implies` / `\Rightarrow` / `\Longrightarrow` / `⇒` al nivel
   superior. Un enunciado vacío (`\implies x = 1`, `a \implies \implies b`) o
   una implicación dentro de llaves es `latex_mal_formado`; más de 12
   enunciados, `limite_excedido`.
2. **Cada enunciado se valida por separado** y debe ser una igualdad o
   desigualdad:
   - sin la incógnita → es una identidad y debe cumplirse (`14 - 6 = 8`,
     `(a+b)^2 = a^2 + 2 \cdot a \cdot b + b^2`); si no, `enunciado_falso`;
   - `a = b = c` → los miembros tras el primero deben ser iguales entre sí
     (`x = 14 - 6 = 8`; con `= 9` da `enunciado_falso`);
   - sólo la incógnita → se resuelve sobre ℝ;
   - incógnita y parámetros (`x - a = b`) → sólo igualdades, despejadas de
     forma exacta.
3. **Cada paso** `Pᵢ ⇒ Pᵢ₊₁` debe ser válido: toda solución de `Pᵢ` cumple
   `Pᵢ₊₁` (`x = 2 ⇒ x² = 4` vale; `x² = 4 ⇒ x = 2` da `implicacion_invalida`).
4. La cadena es válida **sólo si todo** lo anterior lo es. `motivo` dice
   «enunciado k de n: …»; `detalle.enunciados` informa de cada uno.

Ejemplos:

| Fórmula | Resultado |
|---|---|
| `x - a = b \implies x = a + b` | ✔ `{a + b}` |
| `x + 6 = 14 \implies x = 14 - 6 = 8` | ✔ `{8}` |
| `3x + 3 = 15 \implies 3x = 12 \implies x = 5` | ✘ enunciado 3, `implicacion_invalida` |
| `3x = 12 \implies x = \sqrt[3]{64}` | ✘ enunciado 2, `comando_no_admitido` |
| `3x = 12 \implies` | ✘ `latex_mal_formado` |

### Locución del avatar

`validar_locucion(texto, huecos=…, estricto=False)` (ítem `tipo: "locucion"`).
El texto se lee en voz alta, así que **no** puede llevar LaTeX:

- **Error** `latex_en_locucion`: cualquier comando `\…`, `$`, llaves (salvo
  huecos declarados en `huecos`), `^` o `_`.
- **Error** `locucion_vacia`, `caracter_no_admitido` (caracteres de control),
  `limite_excedido` (> 2000 caracteres).
- **Aviso** `notacion_en_locucion` (error con `estricto=True`): notación
  simbólica que conviene decir con palabras (`=`, `<`, `>`, `+`, `*`, `/`,
  `√`, `²`, `³`, `2x`).
- Se admite la puntuación normal: `. , ; : ¿ ? ¡ ! ( ) « » — - … %` y comillas.

### Errores estructurados

Cada error es una subclase de `ErrorVerificacion` con `codigo`, `motivo` y, si
se conoce, `posicion` (índice en el texto). Todo falla cerrado.

| `codigo` | Significado |
|---|---|
| `latex_mal_formado` | estructura LaTeX rota (llaves, `\left`/`\right`, argumentos) |
| `comando_no_admitido` | comando o carácter fuera de la lista blanca |
| `texto_no_admitido` | `\text{…}` con algo distinto del conector «o» |
| `hueco_sin_resolver` | `{a}` sin valor, no declarado o mal ubicado |
| `expresion_invalida` | sintaxis matemática inválida para la gramática de T1 |
| `matematica_indefinida` | división por cero, valor no real… |
| `no_soportado` | construcción válida pero fuera del alcance (o indecidible) |
| `limite_excedido` | algún límite superado o tiempo agotado |
| `respuesta_incorrecta` / `combinaciones_fallidas` | la respuesta no coincide |
| `enunciado_falso` / `implicacion_invalida` | cadena: enunciado o paso incorrecto |
| `latex_en_locucion`, `locucion_vacia`, `caracter_no_admitido` | locución |
| `error_interno` | fallo inesperado del verificador (nunca se verifica) |

`validar_latex(texto)` devuelve `InformeLatex(ok, normalizado, errores)` sin
lanzar excepciones.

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
- LaTeX: sin subíndices, matrices, sistemas, `\sqrt[n]{}`, `\mathbb` distinto
  de ℝ ni texto en las fórmulas (salvo «o»). Productos de letras explícitos:
  `2 \cdot a \cdot b`, no `2ab`.
- Cadenas: las desigualdades con parámetros no se verifican (`no_soportado`);
  un paso sólo se comprueba en un sentido (`Pᵢ ⇒ Pᵢ₊₁`), no la equivalencia;
  un enunciado sin relación (`2x + 3`) no se admite.
- Locución: la detección de notación es heurística (aviso, no error), y no se
  comprueba que la locución describa el mismo paso que la fórmula.
- El límite de tiempo sólo aplica con aislamiento de proceso (la CLI por
  defecto); las funciones de biblioteca llamadas directamente no lo tienen.
- Las respuestas decimales son exactas: `0.33` **no** equivale a `1/3`.
