# Contrato JSON v2.2 — paquete curricular (T3)

Un **paquete** describe **un capítulo** (1 tema = 1 capítulo, confirmado por el
cliente): metadatos, alineación CNEB, métodos, procedimientos resueltos y banco
de ejercicios. Este documento fija el contrato que valida `ingesta/contrato/`.
Las decisiones que el cliente aún debe tomar están en
[`T3_CLIENT_DECISIONS.md`](T3_CLIENT_DECISIONS.md) y se citan como **D1…D7**.

## Evidencia

| Clave | Documento del cliente | Qué aporta |
|---|---|---|
| **A2** | «Anexos a considerar», Anexo 2: *Contrato JSON v2.2 de Referencia (Estructura Mínima por Capítulo)* | La estructura. El paquete de ejemplo del cliente es idéntico campo a campo, y el cliente indicó que ese ejemplo fija los nombres y tipos exactos. |
| **A1** | Anexo 1 | Ramas (Aritmética, Álgebra, Geometría, Trigonometría), nivel/grado/ciclo, taxonomía CNEB. |
| **A3** | Anexo 3 | SVG < 5 KB sin scripts; audio en CDN (`audio_cdn_url o equivalente`); política de lote. |
| **IC** | «Ingesta Curricular JSON» | Conteos recomendados, niveles de dificultad, separación pizarra/voz. |
| **CAT** | Catálogo CNEB del cliente (JSON) | Competencias, capacidades, desempeños por grado, ciclos. |

**Regla de interpretación.** Todo campo que figura en A2 es **requerido**: A2 se
titula «estructura mínima». Un campo que sólo aparece en otro documento es
**opcional** o queda **pendiente** (nunca se vuelve obligatorio sin evidencia).
Ni el catálogo ni los documentos del cliente se copian al repositorio: el
catálogo se lee en tiempo de ejecución desde una ruta local.

## Convenciones

- **Requerido**: la clave debe estar. **Nulable**: admite `null`. Una clave
  requerida y no nulable con `null` da `campo_nulo`; ausente,
  `campo_requerido_ausente`; texto vacío o sólo espacios, `campo_vacio`.
- **texto**: cadena UTF-8 sin caracteres de control. **entero**: número entero
  JSON (no `true`/`false`, no decimales).
- Las rutas de los hallazgos siguen JSONPath: `$.ejercicios[2].respuesta_correcta`.
- **KaTeX** = validado por T2 (`verificador.latex`): subconjunto admitido,
  estructura, huecos. **Locución** = texto hablado por el avatar: **cero LaTeX**
  (T2 `validar_locucion`).

## Especificación campo por campo

### `metadata_catalogo` (objeto, requerido)

| Campo | Tipo | Req. | Null | Valores / formato | Reglas |
|---|---|---|---|---|---|
| `es_catalogo_maestro` | booleano | sí | no | `true` | Todo lo importado nace en el Catálogo Maestro (A2, IC). Otro valor: `valor_no_admitido`. |
| `institucion_id` | — | sí | **sólo** null | `null` | Filas maestras sin institución (A2, IC). |
| `codigo_paquete` | texto | sí | no | `^[A-Z0-9][A-Z0-9_-]{2,63}$` | Identificador único del paquete. El patrón del ejemplo `SEC-1-ALG-CAP01-V2_2` sólo da **advertencias** (formato no confirmado, D2): si encaja, se deducen capítulo y grado, y se comparan con `version` y `grado_minimo`. |
| `version` | texto | sí | no | `"2.2"` | Versión del contrato. |
| `marco_curricular` | texto | sí | no | ≤ 200 | Igual al del catálogo → OK; empieza por «CNEB» pero difiere → advertencia `marco_curricular_distinto` (A2 y el ejemplo usan textos distintos); otro → `marco_curricular_no_admitido`. |
| `capitulo_id` | texto | **no** (extensión D2, T6) | sí | `^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$` | Identificador canónico del capítulo. **Opcional para validar** (A2 no lo trae; ausente no produce hallazgos ni cambia la identificación). **Obligatorio para importar sólo si el catálogo trae `capitulos[]`**; si no, la unidad usa una clave derivada y este valor se guarda sólo como «declarado» (D2, Virrey: `T6_1_INTEGRACION.md` §10.2). Si figura, se verifica contra `capitulos[]` del catálogo (ver «Extensión D2»). Nunca se deduce de `codigo_paquete`. |

### `unidad` (objeto, requerido)

| Campo | Tipo | Req. | Null | Valores / formato | Reglas |
|---|---|---|---|---|---|
| `rama_disciplinaria` | texto | sí | no | `Aritmética` \| `Álgebra` \| `Geometría` \| `Trigonometría` (A1) | Si no está entre las ramas afines de la competencia en el catálogo: advertencia `rama_no_afin_a_competencia`. |
| `competencia_minedu` | texto | sí | no | Nombre **exacto** del catálogo | Diferencia sólo de mayúsculas, tildes, espacios o punto final → **error** `competencia_redaccion_distinta` (con el texto esperado). Inexistente → `competencia_desconocida`. Nunca se aprueba por parecido. |
| `capacidades_minedu` | lista de texto | sí | no | ≥ 1, ≤ 10, sin repetir | Cada una, texto exacto de una capacidad **de esa competencia**. De otra competencia → `capacidad_de_otra_competencia` (D4); parecida → `capacidad_redaccion_distinta`; inexistente → `capacidad_desconocida`; repetida → `elemento_duplicado`. |
| `desempeno_minedu` | texto | sí | no | ≤ 1000 | Se compara con los desempeños referenciales del grado. Si no coincide literalmente: **advertencia** `desempeno_no_coincide_catalogo` (error con `desempeno_estricto`). D3. |
| `etapa` | texto | sí | no | La del catálogo (`Secundaria` para «Educación Secundaria») | Otra → `etapa_no_cubierta_por_catalogo`. Primaria y Superior no tienen catálogo todavía. |
| `grado_minimo` | texto | sí | no | `^[1-9]\.º Grado$` (`1.º Grado`) | Debe figurar en los ciclos del catálogo (`grado_no_admitido`); de ahí se **deduce el ciclo** (Ciclo VI / VII), que el contrato no trae. |
| `tema` | texto | sí | no | ≤ 200 | Título del tema/capítulo. |
| `activo_por_defecto` | booleano | sí | no | | El cliente indicó que un tema nuevo nace activo: `false` → advertencia `activo_por_defecto_falso`. |
| `tiene_motor` | booleano | sí | no | | |
| `motor_id` | texto | sí | sí | `^[a-z][a-z0-9_]{0,63}$` | No nulo si `tiene_motor` es `true` (`campo_nulo`); con `false` se advierte si trae valor. |

### `metodos` (lista, requerida, ≥ 1) — cada elemento:

| Campo | Tipo | Req. | Null | Reglas |
|---|---|---|---|---|
| `orden` | entero ≥ 1 | sí | no | Único en la lista (`orden_duplicado`); no consecutivo → advertencia. |
| `titulo` | texto ≤ 200 | sí | no | |
| `explicacion_avatar` | texto ≤ 2000 | sí | no | Locución. 2–3 oraciones recomendado (IC, advertencia). |
| `formula_katex` | texto ≤ 500 | sí | no | KaTeX; validada como **cadena** T2: cada enunciado y cada `\implies` deben ser correctos. |
| `ejemplo_katex` | texto ≤ 500 | sí | no | Ídem. |
| `locucion_avatar` | texto ≤ 2000 | sí | no | Locución. |
| `grafico_svg` | texto ≤ 5120 | **no** | sí | SVG (ver más abajo). Clave opcional («SVG opcional», IC). |

### `procedimientos` (lista, requerida, ≥ 1) — cada elemento:

| Campo | Tipo | Req. | Null | Reglas |
|---|---|---|---|---|
| `orden` | entero ≥ 1 | sí | no | Único. |
| `titulo` | texto ≤ 200 | sí | no | |
| `dificultad` | texto | sí | no | `Básico` \| `Intermedio` \| `Avanzado`. |
| `capacidad_asociada` | texto | sí | no | Debe ser una de `unidad.capacidades_minedu` (texto exacto): `capacidad_asociada_no_declarada`. |
| `enunciado_katex` | texto ≤ 500 | sí | no | KaTeX; ecuación/inecuación con solución exacta (cadena T2). |
| `grafico_svg` | texto | no | sí | SVG. |
| `introduccion_avatar` | texto ≤ 2000 | sí | no | Locución. |
| `pasos` | lista ≥ 1, ≤ 30 | sí | no | Ver abajo. **Cada paso debe deducirse del anterior** (el primero, del enunciado): se valida `último enunciado anterior \implies paso` con T2. |
| `ahora_tu` | objeto | sí | no | Ver abajo. |

`pasos[]`: `orden` (entero, único), `titulo` (texto), `formula_katex` (KaTeX,
cadena T2), `locucion_avatar` (locución) — todos requeridos.

`ahora_tu`: `enunciado_katex` (KaTeX), `respuesta_correcta` (texto, formato de
respuesta, verificada con T1) y `pista` (locución, **una** pista) — todos
requeridos.

### `ejercicios` (lista, requerida, ≥ 1) — cada elemento:

| Campo | Tipo | Req. | Null | Reglas |
|---|---|---|---|---|
| `orden` | entero ≥ 1 | sí | no | Único. |
| `dificultad` | texto | sí | no | `Básico` \| `Intermedio` \| `Avanzado`. |
| `capacidad_asociada` | texto | sí | no | Una de `unidad.capacidades_minedu`. |
| `es_plantilla` | booleano | sí | no | |
| `enunciado_katex` | texto ≤ 500 | sí | no | KaTeX. En plantillas usa huecos `{a}`. |
| `grafico_svg` | texto | no | sí | SVG. |
| `respuesta_correcta` | texto ≤ 500 | **si no es plantilla** | no | Formato de respuesta (abajo); verificada con T1. En plantillas está **prohibida** (`campo_incompatible`). Un número JSON (`6`) es `tipo_invalido`: el ejemplo usa `"6"`. |
| `variables` | objeto | **si es plantilla** | no | `nombre → [enteros]`; prohibida si no es plantilla. |
| `formula_respuesta` | texto ≤ 500 | **si es plantilla** | no | Respuesta en función de los huecos (`{x_sol}`, `{b} - {a}`); prohibida si no es plantilla. |
| `verificado_sympy` | booleano | sí | no | **Declarativo**: no se confía en él; T1 recalcula. `false` pero verificable → advertencia. |
| `pistas` | lista de texto | sí | no | Locuciones; ≤ 10; 3 escalonadas recomendado (IC, advertencia). En plantillas admiten los huecos declarados. |
| `formula_katex` | texto ≤ 500 | **no** (D1) | sí | Sólo en IC/esquema, no en A2. Si llega, se valida como KaTeX (con huecos declarados). |
| `locucion_avatar` | texto ≤ 2000 | **no** (D1) | sí | Ídem, como locución. Su ausencia produce una única advertencia `voz_ejercicio_ausente`; con `exigir_voz_en_ejercicios` es error. |
| `subitems` | lista ≤ 26 | **no** (acordado con el cliente, 2026-12-11) | sí | Incisos a), b)… del ejercicio. Sólo si `es_plantilla` es `false` (en una plantilla: `campo_incompatible`). Con incisos, **se verifica cada inciso** con T1 y el enunciado/respuesta globales (`a) …; b) …`) sólo se validan como KaTeX y se muestran. |

`subitems[]` — cada inciso:

| Campo | Tipo | Req. | Null | Reglas |
|---|---|---|---|---|
| `inciso` | texto | sí | no | Una letra minúscula (`a`, `b`…); repetida → `elemento_duplicado`. |
| `expresion_latex` | texto ≤ 500 | sí | no | KaTeX; enunciado del inciso, verificado con T1 como un ejercicio. |
| `respuesta_latex` | texto ≤ 500 | sí | no | Formato de respuesta (abajo); verificada con T1. |
| `validacion_sympy` | texto ≤ 500 | no | sí | Informativo: **no se evalúa** ni se confía en él (T1 recalcula). |

### Leyes de exponentes (T1/T2, 2026-12-11)

- `^{…}` es siempre un exponente agrupado, también sin LaTeX: `x^{8}`,
  `x^{-2}`, `x^{2a}`, `(2^{3})^{2}`, `2^{x} = 8`. En una plantilla, un hueco
  en el exponente se sigue escribiendo `x^{n}` si `n` está declarada.
- Letras pegadas: en LaTeX (`abc \cdot abc`) y dentro de un exponente
  (`x^{mn}`) son un producto. En notación plana fuera de un exponente se
  siguen rechazando (`xy` → escriba `x y`).
- En los **enunciados** en LaTeX, `[ ]` y `\{ \}` son signos de agrupación,
  como en los libros (`\{(7^3)^4\}^5`, `[13^5]^6`); deben cerrar con su
  pareja. En las respuestas siguen siendo intervalos y conjuntos.
- Con exponentes que contienen letras (`(x^a)^b = x^{ab}`, `(xy)^n = x^n y^n`)
  se asume, como en el tema, que las **bases son positivas**. Sin exponentes
  literales no se asume nada: `\sqrt{x^2}` no es `x`. Una respuesta distinta se
  detecta con un contraejemplo exacto (`respuesta_incorrecta`).
- No se admiten series con puntos suspensivos (`\dots`, `\cdots`): no se
  pueden verificar exactamente (`comando_no_admitido`).

### Variables de plantilla

- Nombre: `^[a-z][a-z0-9_]{0,15}$`, sin los reservados `pi`, `sqrt`, `raiz`,
  `inf`, `o`. Máximo 8 variables, 100 valores por variable, valores **enteros**
  sin repetir (el ejemplo sólo usa enteros).
- Todo hueco suelto del enunciado y de `formula_respuesta` debe estar declarado
  (`hueco_no_declarado`); una variable declarada sin usar es una advertencia
  (`variable_no_usada`).
- Se verifican **todas** las combinaciones con T1 (máx. 1000; si se superan,
  `limite_excedido` en `variables`). Una sola combinación incorrecta invalida
  el ejercicio (`combinaciones_fallidas`, con «k/n combinaciones»).
- Una variable definida como fórmula (`"c": "{a} + {b}"`) la admite T1, pero no
  figura en el contrato: advertencia `extension_no_contractual` (D7).

### Formatos de respuesta (`respuesta_correcta`)

Los de T1 (`ingesta/README.md`): entero, fracción, decimal exacto, expresión,
conjunto (`\{-7, 7\}`, `{1, 2}`), intervalo (`[2, 5)`), unión, raíces
múltiples (`2, 3`, `x = 2 o x = 3`), `∅`, `ℝ` e inecuación (`x \le 3`). Lo
que T1 no puede analizar → `formato_respuesta_invalido`; lo que analiza pero no
coincide con la solución calculada → `respuesta_incorrecta`.

### `grafico_svg`

≤ 5120 bytes; raíz `<svg>`; sólo los elementos `svg g path line polyline
polygon rect circle ellipse text tspan title desc defs marker clipPath
linearGradient radialGradient stop`; sin atributos `on*`, sin `href`/`xlink:href`,
sin `javascript:`/`data:`/`url(…)` externos (`url(#id)` sí); sin DTD, entidades
ni CDATA → `svg_no_admitido`. Sólo se valida; no se limpia ni se genera.

### Campos no definidos

Política por defecto: **advertencia** `campo_desconocido` (el contrato no
define rechazo estricto). Con `campos_desconocidos="rechazar"`, error.
`audio_cdn_url` (A3) se reconoce pero su ubicación no está definida:
`campo_pendiente_decision` (D7).

### Extensión D2: `capitulo_id` y `capitulos[]` del catálogo (T6)

El catálogo real del cliente **no trae capítulos** (ver
`ESQUEMA_BD_T5.md` §6.4). T6 propone esta forma para cuando lo amplíe
(alternativa R1). Es **pendiente de confirmación del cliente**; hoy sólo la
usan catálogos sintéticos de pruebas:

```json
"capitulos": [
  {"id": "<id oficial>", "competencia_ids": ["COMP_…"], "grado": "1.º Grado", "rama": "Álgebra"}
]
```

- `id` (mismo formato que `capitulo_id`, sin repetir) y `competencia_ids`
  (ids existentes en `competencias[]`) son obligatorios. `grado` y `rama` son
  opcionales; si figuran, también se comprueban. Un `capitulos[]` mal formado
  invalida el catálogo entero (como el resto del catálogo).
- Con `capitulo_id` presente, el informe añade a `identificacion` las claves
  `capitulo_id` y `capitulo_verificado`. Sin `capitulo_id`, la identificación
  es exactamente la de antes.
- Hallazgos:

| Código | Severidad | Cuándo |
|---|---|---|
| `capitulo_no_verificable` | advertencia (D2) | El catálogo no trae `capitulos[]`; `capitulo_verificado = false`. |
| `capitulo_desconocido` | error | El id no figura en `capitulos[]`. |
| `capitulo_competencia_no_corresponde` | error | La competencia del paquete no está en `competencia_ids` del capítulo. Un capítulo con varias competencias se importa en paquetes separados, uno por competencia (D4). |
| `capitulo_grado_no_corresponde`, `capitulo_rama_no_corresponde` | error | El grado o la rama no son los del capítulo. |

`capitulo_verificado = true` sólo cuando el capítulo existe y todo corresponde.

- **Informe:** desde D2 el informe lleva también
  `catalogo: {"capitulos": true | false | null}`:
  - `true`: el catálogo trae `capitulos[]`;
  - `false`: no los trae;
  - `null`: no se validó con catálogo.
- **Importador (T6):**
  - con `true`, exige `capitulo_verificado = true`;
  - con `false`, usa la clave derivada `der.<etapa>-<grado>.<rama>.<tema>`;
  - con `null`, rechaza.
- **Prefijo reservado:** `der.` (sin distinguir mayúsculas) está reservado a
  las claves derivadas. Un catálogo con un capítulo `der.…` es inválido.

## Conteos (configurables)

| Regla | Por defecto | Severidad | Fuente |
|---|---|---|---|
| `metodos`, `procedimientos`, `ejercicios` ≥ 1 | 1 | **error** (contrato) | A2 (estructura mínima) |
| `pasos` ≥ 1 por procedimiento; `capacidades_minedu` ≥ 1 | 1 | **error** | A2 |
| procedimientos 3–5 | 3–5 | advertencia (calidad) | IC · D5 |
| ejercicios ≥ 9 | 9 | advertencia | IC «mínimo 9–12» · D5 |
| plantillas ≥ 3 | 3 | advertencia | IC · D5 |
| niveles de dificultad presentes | 3 | advertencia | IC · D5 |
| pistas por ejercicio | 3 | advertencia | IC · D5 |
| oraciones de `explicacion_avatar` | 2–3 | advertencia | IC · D5 |

`Politica(conteos={...})` reemplaza las reglas; `con_conteos_estrictos()` (CLI
`--conteos-estrictos`) convierte todas las advertencias de conteo en errores.

## Validación: capas y garantías

1. **JSON**: ≤ 2 MiB, UTF-8, sin claves duplicadas (`clave_duplicada`), sin
   `NaN`/`Infinity`, anidamiento acotado (`json_invalido`). Se calcula el
   **SHA-256** del archivo (para la idempotencia del importador, T6).
2. **Estructura**: tabla anterior (`esquema.py`, declarativo).
3. **Curricular** contra el catálogo, por coincidencia **exacta**. Sin
   catálogo → **error** `catalogo_no_disponible` (falla cerrada; con
   `exigir_catalogo=False` es advertencia).
4. **Contenido** reutilizando T1/T2 (sin duplicarlos):
   - KaTeX → `verificador.latex.validar_latex` / `dividir_implicaciones` (T2).
   - Cadenas (`formula_katex`, `ejemplo_katex`, pasos) → `verificar_cadena` (T2).
   - Locuciones y pistas → `validar_locucion` (T2); la notación simbólica es
     advertencia (`notacion_en_locucion`; error con `locucion_estricta`).
   - Respuestas → `analizar_respuesta` (formato) y `verificar_ejercicio` (T1);
     plantillas → todas las combinaciones (T1).
   - Todo cálculo SymPy corre con `verificar_lote` (proceso hijo, 10 s por
     ítem) salvo `aislamiento=False` (pruebas).
   - Un campo con error estructural no se vuelve a diagnosticar.
5. **Conteos** (tabla anterior).

**Falla cerrada**: lo que no se puede comprobar (LaTeX fuera del subconjunto,
desigualdades con parámetros, errores internos) es **error**. El informe nunca
copia enunciados, locuciones ni pistas: sólo metadatos citables (versión, etapa,
grado, rama, competencia, capacidades, dificultad…), tipos y conteos.

## Informe

```json
{"version": 1, "contrato": "2.2", "ok": false, "importable": false,
 "politica_lote": "revertir", "sha256": "…",
 "identificacion": {"codigo_paquete": "…", "version": "2.2", "capitulo": 7,
   "etapa": "Secundaria", "grado": "1.º Grado", "ciclo": "Ciclo VI",
   "rama": "Álgebra", "competencia_id": "…"},
 "resumen": {"errores": 0, "advertencias": 0, "metodos": 1, "procedimientos": 1,
   "ejercicios": 2, "plantillas": 1, "verificaciones_matematicas": 8,
   "combinaciones_verificadas": 10},
 "items_invalidos": ["$.ejercicios[0]"],
 "hallazgos": [{"codigo": "…", "severidad": "error|advertencia",
   "categoria": "contrato|curricular|contenido|calidad", "ruta": "$…",
   "mensaje": "…", "origen": "T1|T2|T3", "esperado": "…", "encontrado": "…",
   "decision": "PENDING_CLIENT_DECISION:Dn"}]}
```

- `ok`: sin errores. `importable`: con `revertir`, igual a `ok`; con
  `omitir_items`, no hay errores fuera de métodos/procedimientos/ejercicios y
  queda al menos un ítem válido en cada lista. **Sólo informa**: importar es T6
  (D6).
- `categoria`: `contrato` y `curricular` son incumplimientos del contrato;
  `contenido`, de corrección matemática/LaTeX/voz; `calidad`, recomendaciones.

### Códigos

| Código | Significado |
|---|---|
| `json_invalido`, `clave_duplicada` | Entrada que no es JSON aceptable. |
| `campo_requerido_ausente`, `campo_nulo`, `campo_vacio` | Ausente, `null` o vacío. |
| `tipo_invalido`, `formato_invalido`, `valor_no_admitido`, `caracter_no_admitido`, `limite_excedido` | Tipo, patrón, valor fijo/enumerado, control, tamaño. |
| `campo_incompatible`, `elemento_duplicado`, `orden_duplicado` | Combinaciones prohibidas, repetidos. |
| `campo_desconocido`, `campo_pendiente_decision`, `extension_no_contractual` | Fuera del contrato. |
| `catalogo_no_disponible`, `etapa_no_cubierta_por_catalogo`, `grado_no_admitido` | Etapa/grado/ciclo. |
| `competencia_desconocida`, `competencia_redaccion_distinta`, `capacidad_desconocida`, `capacidad_redaccion_distinta`, `capacidad_de_otra_competencia`, `capacidad_asociada_no_declarada` | Taxonomía CNEB (error). |
| `desempeno_no_coincide_catalogo`, `rama_no_afin_a_competencia`, `marco_curricular_distinto`, `marco_curricular_no_admitido` | Alineación (advertencia salvo `marco_curricular_no_admitido`). |
| `codigo_paquete_formato_no_confirmado`, `codigo_paquete_inconsistente`, `capitulo_no_identificado`, `activo_por_defecto_falso` | Identificación (advertencia). |
| `capitulo_no_verificable` (advertencia), `capitulo_desconocido`, `capitulo_competencia_no_corresponde`, `capitulo_grado_no_corresponde`, `capitulo_rama_no_corresponde` | Capítulo canónico (extensión D2). |
| `latex_mal_formado`, `comando_no_admitido`, `texto_no_admitido`, `hueco_sin_resolver`, `expresion_invalida`, `no_soportado`, `matematica_indefinida` | LaTeX/expresión (T2/T1). |
| `enunciado_falso`, `implicacion_invalida` | Cadenas y pasos (T2). |
| `formato_respuesta_invalido`, `respuesta_incorrecta`, `combinaciones_fallidas`, `hueco_no_declarado`, `variable_no_usada`, `verificado_sympy_desactualizado` | Ejercicios y plantillas. |
| `latex_en_locucion`, `locucion_vacia`, `notacion_en_locucion`, `voz_ejercicio_ausente` | Voz. |
| `svg_no_admitido` | SVG. |
| `conteo_insuficiente`, `conteo_excesivo`, `orden_no_consecutivo` | Conteos. |
| `error_interno` | Fallo inesperado: el paquete no se aprueba. |

## Uso

```bash
cd ingesta
../.venv/Scripts/python -m contrato.cli --catalogo RUTA/catalogo_cneb.json < paquete.json
# o: MENTORIA_CATALOGO_CNEB=RUTA ../.venv/Scripts/python -m contrato.cli < paquete.json
```

Opciones: `--campos-desconocidos advertir|rechazar`, `--politica-lote
revertir|omitir_items`, `--desempeno-estricto`, `--exigir-voz-ejercicios`,
`--locucion-estricta`, `--conteos-estrictos`, `--sin-catalogo-advertir` (no
recomendado), `--sin-aislamiento` (sólo pruebas). Salida: 0 sin errores · 1 con
errores · 2 uso, catálogo ilegible o JSON inválido.

```python
from contrato import Politica, cargar_catalogo, validar_texto_json
informe = validar_texto_json(open("paquete.json", "rb").read(), cargar_catalogo(ruta), Politica())
informe.ok, informe.errores, informe.a_dict()
```

## Ejemplo válido (sintético)

Valida **sin errores**; sólo da advertencias de calidad (conteos D5 y voz de
ejercicios D1), igual que el ejemplo del cliente. Catálogo sintético de
`tests/test_contrato_t3.py`.

```json
{
  "metadata_catalogo": {"es_catalogo_maestro": true, "institucion_id": null,
    "codigo_paquete": "SEC-1-ALG-CAP07-V2_2", "version": "2.2",
    "marco_curricular": "CNEB - Catálogo sintético de pruebas"},
  "unidad": {"rama_disciplinaria": "Álgebra",
    "competencia_minedu": "Resuelve problemas sintéticos de equivalencia",
    "capacidades_minedu": ["Traduce datos sintéticos", "Comunica relaciones sintéticas", "Usa estrategias sintéticas"],
    "desempeno_minedu": "Desempeño sintético de primer grado.",
    "etapa": "Secundaria", "grado_minimo": "1.º Grado", "tema": "Tema sintético de ecuaciones",
    "activo_por_defecto": true, "tiene_motor": true, "motor_id": "motor_sintetico_v1"},
  "metodos": [{"orden": 1, "titulo": "Método sintético de despeje",
    "explicacion_avatar": "Cuando un número resta en un lado, pasa sumando al otro. Así la igualdad se mantiene.",
    "formula_katex": "x - a = b \\implies x = a + b",
    "ejemplo_katex": "x - 4 = 6 \\implies x = 6 + 4 = 10",
    "locucion_avatar": "Si a equis le quitamos cuatro y queda seis, sumamos cuatro y equis vale diez.",
    "grafico_svg": null}],
  "procedimientos": [{"orden": 1, "titulo": "Procedimiento sintético 1", "dificultad": "Básico",
    "capacidad_asociada": "Usa estrategias sintéticas", "enunciado_katex": "3(x - 1) = 9",
    "grafico_svg": null, "introduccion_avatar": "Vamos a resolver este ejercicio con calma.",
    "pasos": [
      {"orden": 1, "titulo": "Paso 1", "formula_katex": "3x - 3 = 9", "locucion_avatar": "Aplicamos la operación inversa."},
      {"orden": 2, "titulo": "Paso 2", "formula_katex": "3x = 12 \\implies x = 4", "locucion_avatar": "Aplicamos la operación inversa."}],
    "ahora_tu": {"enunciado_katex": "4(x + 1) = 20", "respuesta_correcta": "4", "pista": "Haz lo mismo que en el ejemplo."}}],
  "ejercicios": [
    {"orden": 1, "dificultad": "Básico", "capacidad_asociada": "Usa estrategias sintéticas",
     "es_plantilla": false, "enunciado_katex": "x + 5 = 12", "grafico_svg": null,
     "respuesta_correcta": "7", "verificado_sympy": true,
     "pistas": ["Observa qué operación acompaña a la incógnita.", "Aplica la operación inversa en ambos lados.", "Comprueba el resultado en la ecuación original."]},
    {"orden": 2, "dificultad": "Intermedio", "capacidad_asociada": "Usa estrategias sintéticas",
     "es_plantilla": true, "variables": {"a": [1, 2], "b": [10, 20]},
     "enunciado_katex": "x + {a} = {b}", "grafico_svg": null, "formula_respuesta": "{b} - {a}",
     "verificado_sympy": true,
     "pistas": ["Observa qué operación acompaña a la incógnita.", "Aplica la operación inversa en ambos lados.", "Comprueba el resultado en la ecuación original."]}]
}
```

## Ejemplo inválido y su informe

Sobre el paquete anterior: competencia en minúsculas, respuesta `"8"` en el
ejercicio 1, `\frac{1}{2}` en la locución del método y sin `pista` en «Ahora
tú». Informe real (5 errores; de las 5 advertencias se muestra una):

```json
{
  "ok": false, "importable": false, "politica_lote": "revertir",
  "identificacion": {"codigo_paquete": "SEC-1-ALG-CAP07-V2_2", "version": "2.2", "capitulo": 7,
    "etapa": "Secundaria", "grado": "1.º Grado", "ciclo": "Ciclo VI", "rama": "Álgebra",
    "competencia_id": null},
  "items_invalidos": ["$.metodos[0]", "$.procedimientos[0]", "$.ejercicios[0]"],
  "hallazgos": [
    {"codigo": "campo_requerido_ausente", "severidad": "error", "categoria": "contrato",
     "ruta": "$.procedimientos[0].ahora_tu.pista", "mensaje": "falta un campo requerido", "origen": "T3"},
    {"codigo": "competencia_redaccion_distinta", "severidad": "error", "categoria": "curricular",
     "ruta": "$.unidad.competencia_minedu",
     "mensaje": "la competencia difiere del catálogo en la redacción; se exige el texto exacto", "origen": "T3",
     "esperado": "Resuelve problemas sintéticos de equivalencia",
     "encontrado": "resuelve problemas sintéticos de equivalencia"},
    {"codigo": "latex_en_locucion", "severidad": "error", "categoria": "contenido",
     "ruta": "$.metodos[0].locucion_avatar",
     "mensaje": "comando LaTeX en la locución: la fórmula va en formula_katex", "origen": "T2"},
    {"codigo": "latex_en_locucion", "severidad": "error", "categoria": "contenido",
     "ruta": "$.metodos[0].locucion_avatar",
     "mensaje": "llaves en la locución (marcado LaTeX o hueco no declarado)", "origen": "T2"},
    {"codigo": "respuesta_incorrecta", "severidad": "error", "categoria": "contenido",
     "ruta": "$.ejercicios[0].respuesta_correcta",
     "mensaje": "la respuesta no coincide con la solución calculada (el paquete declaraba verificado_sympy=true)",
     "origen": "T1"},
    {"codigo": "conteo_insuficiente", "severidad": "advertencia", "categoria": "calidad",
     "ruta": "$.procedimientos", "mensaje": "procedimientos: 3 a 5 procedimientos (IC)", "origen": "T3",
     "esperado": "3–5", "encontrado": "1", "decision": "PENDING_CLIENT_DECISION:D5"}
  ]
}
```

## Limitaciones conocidas

- **Catálogo sólo de Secundaria**: Primaria y Superior se rechazan
  (`etapa_no_cubierta_por_catalogo`) hasta tener su catálogo.
- **Matemática**: hereda los límites de T1/T2 — una incógnita (`x`), sin
  trigonometría, logaritmos, subíndices ni sistemas. Contenido de Geometría o
  Trigonometría fallará cerrado (`no_soportado`, `comando_no_admitido`) aunque
  sea correcto.
- Un paso de procedimiento debe ser una relación (`=`, `<`…); una expresión
  suelta (`2x + 6 - 6`) no es verificable y es error.
- La forma del `codigo_paquete`, el número de capítulo, la redacción del
  desempeño, los conteos y la política de lote están **pendientes** (D2, D3, D5,
  D6) y por eso sólo advierten o son configurables.
- No se comprueba la **unicidad** de `codigo_paquete` entre paquetes ni el
  SHA-256 contra importaciones previas: requiere la base de datos (T6).
- Las capacidades se comprueban contra la competencia, no por grado (el
  catálogo no las distingue por grado).
- El conteo de oraciones es heurístico (`.`, `!`, `?`, `…`).
- No se verifica que la locución describa lo mismo que la fórmula.
