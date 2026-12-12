# T6 — Preparación del importador curricular v2.2

> **Estado:** revisión de preparación. **No implementa el importador.** No hay
> ruta API, interfaz de administración, semilla ni lógica de importación. No se
> tocó `prisma/schema.prisma` ni `prisma/migrations/`. No se conectó a ninguna
> base de datos.
>
> **D2:** el equipo eligió la dirección (identificador oficial de capítulo del
> catálogo), pero el catálogo actual **no lo contiene** (§6.1). **N1** y **N2**
> siguen sin respuesta, y el borrador A de T5 sin aprobar. Este documento **no supone ninguna respuesta**: cada punto
> que depende de ellas lleva la marca **⏳ CLIENTE (Dn/Nn)**.
>
> **Actualización:** el núcleo del importador ya está implementado con las
> decisiones autorizadas (D2 con `capitulo_id` explícito, D4, N1 sólo con ids
> inequívocos, N2 con versiones inmutables, D6 `revertir` configurable). Ver
> [`T6_IMPORTADOR.md`](T6_IMPORTADOR.md). Este documento se conserva como
> análisis previo. Lo que cambió respecto a él:
>
> - el borrador A **sí** cambia: `capituloId`, `version`, `vigente`,
>   `reemplazadoEn`, `tema`, `motorId`, `motor`, índices parciales y RLS;
> - `grafico_svg` no nulo se rechaza (`svg_no_soportado`);
> - lo que excede un límite de la app se rechaza, nunca se trunca.
>
> Las marcas **🔧 T6** señalan decisiones técnicas propias de T6, que se toman
> al implementar y no son del cliente.

Documentos de partida:

- [`CONTRATO_V2_2.md`](CONTRATO_V2_2.md) (T3)
- [`T3_CLIENT_DECISIONS.md`](T3_CLIENT_DECISIONS.md) (D1–D8)
- [`PUENTE_T4.md`](PUENTE_T4.md) (T4)
- [`ESQUEMA_BD_T5.md`](ESQUEMA_BD_T5.md) (T5, preguntas N1 y N2)

Las afirmaciones sobre el código actual que el diseño necesita están fijadas
por `qa/ingesta-t6-preparacion.mjs`: 40 comprobaciones sin base de datos, §9.

---

## 1. Arquitectura actual y archivos relevantes

### 1.1 Lo que ya existe (T1–T5)

| Pieza | Archivos | Qué da a T6 |
|---|---|---|
| T1 · verificación matemática | `ingesta/verificador/` | Recalcula respuestas y **todas** las combinaciones de plantilla con SymPy, en un proceso hijo aislado. |
| T2 · LaTeX y voz | `ingesta/verificador/latex.py` y afines | KaTeX válido, cadenas `\implies` verdaderas y locuciones sin LaTeX. |
| T3 · contrato | `ingesta/contrato/` y `CONTRATO_V2_2.md` | Esquema, catálogo CNEB, conteos, `sha256`, `identificacion` (con el capítulo **deducido**, sin confirmar: D2), `items_invalidos` e `importable`. |
| T4 · puente | `lib/ingesta/{tipos,configuracion,puente,servidor}.ts` | `validarPaqueteCurricular()`, sólo de servidor (`server-only`). Devuelve `validado` / `entrada_invalida` / `fallo_ejecucion`. **No guarda nada.** |
| T5 · esquema | `ingesta/ESQUEMA_BD_T5.md`, `ingesta/bd_t5/A_*` | El borrador A, **no aplicado**: tabla `paquetes_curriculares`, `paqueteId` en tema, ejercicio y procedimiento, y `capacidadCneb`. |

### 1.2 Lo que hay en la aplicación y afecta al importador

| Área | Archivo | Hecho relevante |
|---|---|---|
| Modelos | `prisma/schema.prisma` | `NodoConocimiento` (`clave` única global), `Ejercicio`, `Procedimiento` (`tipo` REGLA/METODO/PROCEDIMIENTO), `ReglaMatematica` (`nodoId` **CASCADE**), `LogAuditoria`, `EjercicioVersion`. |
| Índices parciales | `prisma/migrations/20261117120000_pmv3_hito1_bancos_docentes` | `ejercicios_maestro_unico (motor, nivel, enunciado) WHERE ambito='MAESTRO'`. Ver §7. |
| Permisos | `lib/admin/api.ts` (`exigirSuperadmin`), `lib/docente/api.ts` (`puedeEscribirEnInstitucion`, `clausulaInstitucional`), `lib/rbac.ts` (`/admin` sólo SUPERADMIN) | El catálogo base (`institucionId = null`) sólo lo escribe un SUPERADMIN. |
| Plantillas | `lib/docente/parametros.ts`, `lib/docente/validador.ts`, `lib/docente/curriculo.ts` (`parametroSchema`) | Sólo **rangos** `{nombre,min,max,paso,excluir}`. Ver §4. |
| Pasos y preguntas | `lib/docente/procedimientos.ts` (`pasoSchema`, `preguntaSchema`, `leerPasos`, `leerPreguntas`) | JSON leído con `safeParse`: **si un paso no cumple, se descartan todos** (§3.4). |
| Límites del editor | `curriculo.ts`, `procedimientos.ts`, `validador.ts` (`MAX_LONGITUD_ENUNCIADO = 300`) | Más estrictos que el contrato (§3.4). |
| Consumo por el alumno | `lib/diagnostico/prueba.ts` y `seleccion.ts`, `lib/leccion/disponibles.ts`, `app/api/docente/tareas/route.ts` | El diagnóstico y las lecciones exigen `motor`. Las tareas exigen `PUBLICADO + validado + !plantilla`, **no** `motor`. **Ninguna plantilla llega al alumno.** |
| Imágenes | `lib/imagenes/validar.ts`, `lib/imagenes/almacen.ts` | Sólo PNG, JPEG y WebP. **No admite SVG** (§3.5). |
| Render | `components/math.tsx` (`TextoMatematico`) | Texto mixto: respeta `$…$` o detecta fórmulas. El contrato trae KaTeX **sin delimitadores** (§3.6). |
| Transacciones | `app/api/docente/archivo/route.ts` | Precedente de transacción interactiva con `{ maxWait: 10_000, timeout: 30_000 }`. |
| Auditoría | `lib/gestor/servidor.ts` (`tx.logAuditoria.create`), `app/api/docente/archivo/route.ts` (`auditar`) | El patrón ya existe. No hay ayudante compartido. |
| Semilla | `prisma/seed.ts` (se ejecuta en **cada** despliegue con `vercel-build`) | Hace `upsert` de temas por `clave` y `findFirst` + `update` de ejercicios maestros por `(motor, nivel, enunciado)` **sin** filtrar `institucionId` ni paquete (§7.2). |

## 2. Secuencia propuesta del importador

Ningún paso está implementado. La numeración es la del flujo.

```
SUPERADMIN ── archivo .json ──► POST /api/admin/ingesta/importar   (runtime nodejs)
  1. exigirSuperadmin()                                   → 401/403
  2. leer el cuerpo como BYTES, ≤ 2 MiB (antes de parsear)   → 413
  3. sha256(bytes) en TS
  4. ¿existe un PaqueteCurricular IMPORTADO con ese sha256?   → 409 (atajo; la
     garantía real es el índice único parcial, paso 9)
  5. validarPaqueteCurricular({ paquete: bytes, modo, ajustes })   ── FUERA de la transacción
       fallo_ejecucion  → 503 si reintentable; si no, 500 (+ registro FALLIDO, 🔧 T6)
       entrada_invalida → registro RECHAZADO + 422
       validado && !importable → registro RECHAZADO (informe) + 422
       informe.sha256 ≠ sha256 del paso 3 → fallo (500), nunca se importa
  6. JSON.parse(bytes) y lectura ESTRUCTURAL en TS (zod, sin revalidar matemática)
  7. mapearPaquete(paquete, informe) → plan de filas        (función PURA, sin BD)
       - aplica la política de lote (D6): con omitir_items quita items_invalidos
       - comprueba los límites de la app (§3.4) → errores de correspondencia
       - convierte las variables a la forma de lista de la app (§4)
  8. si el plan tiene errores → registro RECHAZADO + 422
  9. prisma.$transaction(async tx => { … }, { maxWait, timeout })   (§5)
       paquete IMPORTADO → tema → métodos → procedimientos → ejercicios → auditoría
 10. error en 9 → ROLLBACK completo; fuera de la transacción, registro FALLIDO
     con un código saneado (§5.3) → 409/500
 11. 201 { paqueteId, conteos, advertencias }
```

Decisiones de esta secuencia:

- **La validación Python (segundos) nunca ocurre dentro de la transacción.**
  Una transacción abierta durante SymPy retendría una conexión del pooler de
  Supabase y superaría el `timeout`.
- **El contenido se lee del JSON, no del informe.** El informe T3 nunca copia
  enunciados ni locuciones (`CONTRATO_V2_2.md`, «Falla cerrada»). Por eso el
  paso 6 vuelve a leer los mismos bytes que validó Python.
  - El `sha256` del paso 3 debe coincidir con `informe.sha256`. Así se demuestra
    que se importa exactamente lo que se validó.
  - No hay riesgo de claves duplicadas: si las hubiera, Python ya habría
    devuelto `entrada_invalida`.
- **🔧 T6. Dos pasos o uno.** Puede haber un `POST …/validar` previo, sin
  escritura, para que el administrador vea el informe antes de importar. El
  importador debe **revalidar siempre** en el paso 5, porque no se puede
  confiar en un informe que envíe el cliente.
- **🔧 T6. Qué se registra como FALLIDO.** Las fallas de ejecución
  reintentables (`ocupado`, `tiempo_agotado`) probablemente no necesitan fila.
  Las demás sí, para cumplir R4 («registrar un reporte claro»).

## 3. Correspondencia de modelos

### 3.1 Paquete y unidad → `PaqueteCurricular` y `NodoConocimiento`

| v2.2 | Destino | Estado |
|---|---|---|
| bytes del archivo | `PaqueteCurricular.sha256` | Confirmado (A3). Necesita el **borrador A aprobado** ⏳. |
| `metadata_catalogo.codigo_paquete`, `version`, `marco_curricular` | `codigoPaquete`, `versionContrato`, `marcoCurricular` | Confirmado (A2). Que `codigoPaquete` sea único es **⏳ CLIENTE (D2/N2)**. |
| `unidad.etapa` / `grado_minimo` / ciclo deducido / `rama_disciplinaria` / `competencia_minedu` / `capacidades_minedu` / `desempeno_minedu` | Columnas del paquete (A) | Confirmado (A1, A2). |
| `unidad.tema` | `NodoConocimiento.titulo` | Confirmado. El título del contrato llega a 200 caracteres y el editor admite 160 (§3.4). |
| identificador del capítulo | `NodoConocimiento.clave = "cneb:" + <id canónico>` | Dirección D2 elegida: el id oficial del catálogo. **El catálogo actual no lo tiene** (§6.1; T5 §6.4). |
| `unidad.etapa`, `grado_minimo` | `etapa = SECUNDARIA`, `cursoMin = n` | Confirmado. |
| — | `materiaId` = materia `MAT`, `institucionId = null`, `autorId` = el SUPERADMIN | Confirmado (R5, IC). |
| `unidad.tiene_motor`, `motor_id` | `NodoConocimiento.motor` (enum `Tema`) | **⏳ CLIENTE (N1).** Sin correspondencia, `motor = null`. |
| `unidad.activo_por_defecto` | `estado` (`PUBLICADO` / `BORRADOR`) | **Supuesto, sin confirmar.** El cliente dijo que «un tema nuevo nace activo». No está confirmado si «activo» equivale a `PUBLICADO` (visible a todos los colegios) o a la activación por colegio del Hito 2/3 (`institucion_temas`, C). Se propone como pregunta **N3** (§10). |

### 3.2 Métodos → `Procedimiento` con `tipo = METODO` (🔧 T6, recomendación de T5 §4.4)

| v2.2 `metodos[]` | `Procedimiento` | Nota |
|---|---|---|
| `titulo` | `titulo` (≤ 160) | El contrato admite 200. |
| `explicacion_avatar` | `descripcion` (≤ 1000) | El contrato admite 2000. |
| `ejemplo_katex` | `ejemplo` (≤ 200, obligatorio) | El contrato admite 500. |
| `formula_katex` + `locucion_avatar` | `pasos = [{ escribe: formula_katex, explica: locucion_avatar, tipo: "definicion" }]` | **Supuesto 🔧.** La app exige al menos un paso, también en un `METODO` (fijado en QA). La fórmula del método es lo único que encaja como paso. `escribe` ≤ 200 y `explica` ≤ 400. |
| `orden` | `metadatos.ordenPaquete` | |
| `grafico_svg` | — | Ver §3.5. |
| — | `ambito = MAESTRO`, `origen = DETERMINISTA`, `institucionId = null`, `verificado = true` (T2 verificó la cadena), `informeVerificacion` = resumen del informe, `paqueteId` | `Procedimiento.ambito` tiene DEFAULT **`DOCENTE`**: hay que fijarlo explícitamente. Si no, el método quedaría como banco privado del importador. |

Se descarta `ReglaMatematica`. No tiene `institucionId`, `ambito` ni
`metadatos`, y su `nodoId` es **ON DELETE CASCADE**, de modo que borrar el tema
borraría contenido con procedencia.

### 3.3 Procedimientos, pasos y «Ahora tú» → `Procedimiento` con `tipo = PROCEDIMIENTO`

| v2.2 `procedimientos[]` | Destino | Nota |
|---|---|---|
| `titulo` | `titulo` (≤ 160) | |
| `enunciado_katex` | `ejemplo` (≤ 200) | |
| `introduccion_avatar` | `descripcion` (≤ 1000) | |
| `dificultad` | `metadatos.dificultad`. `Procedimiento` **no tiene `nivel`**. | Supuesto 🔧. No hay columna; no se propone una sin necesidad. |
| `capacidad_asociada` | `capacidadCneb` (borrador A) | ⏳ Aprobación de A. |
| `pasos[].formula_katex` | `pasos[].escribe` (≤ 200) | |
| `pasos[].locucion_avatar` | `pasos[].explica` (≤ 400) | |
| `pasos[].titulo` | **sin destino en `pasoSchema`**: `zod` lo descarta | Supuesto 🔧: se pierde, o se guarda en `metadatos.titulosPasos`. |
| `pasos[].orden` | orden del array | |
| `pasos[]` (≤ 30) | `MAX_PASOS = 12` | Conflicto §3.4. |
| `ahora_tu.enunciado_katex` | `preguntas[0].enunciado` (≤ 300) | |
| `ahora_tu.respuesta_correcta` | `preguntas[0].respuesta` (≤ 200) | |
| `ahora_tu.pista` | `preguntas[0].pistas = [pista]` (≤ 240) | |
| — | `tipo = PROCEDIMIENTO`, `ambito = MAESTRO`, `origen = DETERMINISTA`, `verificado = true`, `motor` = el del tema (N1) | |

### 3.4 Conflictos de límites (contrato frente a app), fijados por QA

El contrato T3 es **más permisivo** que el editor de la aplicación. Un paquete
válido para T3 puede producir filas que el editor no puede volver a guardar.
Peor aún, puede producir **pasos que la app descarta en silencio**:
`leerPasos()` hace `safeParse` del array entero y, si **un** paso excede, devuelve
`[]`.

| Campo | Contrato (T3) | App | Efecto si se excede |
|---|---|---|---|
| Enunciado de ejercicio | 500 | 300 (`ejercicioSchema`, `MAX_LONGITUD_ENUNCIADO`) | El editor no guarda; el validador TS da error |
| `respuesta_correcta` / `formula_respuesta` | 500 | 200 | El editor no guarda |
| `pistas` del ejercicio | ≤ 10 | ≤ 5 × 240 | El editor no guarda |
| Variables de plantilla | ≤ 8 × 100 valores | ≤ 6 rangos | El editor no guarda (§4) |
| `unidad.tema` | 200 | 160 (`temaSchema`) | El editor no guarda |
| Título de método o procedimiento | 200 | 160 | El editor no guarda |
| `ejemplo_katex` / `enunciado_katex` del procedimiento | 500 | 200 (`ejemplo`) | El editor no guarda |
| `explicacion_avatar` / `introduccion_avatar` | 2000 | 1000 (`descripcion`) | El editor no guarda |
| `pasos[].formula_katex` | 500 | 200 (`escribe`) | **`leerPasos` → `[]`: el procedimiento se muestra sin pasos** |
| `pasos[].locucion_avatar` | 2000 | 400 (`explica`) | **Igual** |
| `pasos` por procedimiento | 30 | 12 | **Igual** |
| `ahora_tu.enunciado_katex` | 500 | 300 | **`leerPreguntas` → `[]`** |

**Regla para T6 (🔧):**

- `mapearPaquete` (paso 7) valida cada fila contra **los mismos esquemas zod de
  la app**: `pasoSchema`, `preguntaSchema`, `procedimientoSchema` y
  `ejercicioSchema`.
- Si una fila excede, se rechaza con un error de correspondencia que cita la
  ruta JSONPath. Nunca se trunca.
- La alternativa es alinear los límites del contrato con la app, en T3, o al
  revés. Eso cambia T1–T5 o el editor, y queda fuera de esta preparación.
  **Elegir una de las dos es prerrequisito de implementación.**

### 3.5 `grafico_svg`

- T3 valida el SVG (≤ 5 KB, lista blanca, sin scripts).
- Pero el almacén de imágenes **sólo admite PNG, JPEG y WebP**
  (`TIPOS_IMAGEN`, fijado en QA). Esto corrige T5 §4.2, que lo daba por
  almacenable.
- Opciones 🔧, sin decidir:
  - (a) ampliar el almacén a `image/svg+xml`, con `Content-Type` fijo,
    `Content-Security-Policy: sandbox` y `X-Content-Type-Options: nosniff`, y
    servirlo sólo como `<img>`;
  - (b) rasterizar a PNG al importar;
  - (c) guardarlo en `metadatos` y no mostrarlo todavía.
- Mientras no se decida, **un paquete con SVG no nulo no debe importarse en
  silencio sin él.**

### 3.6 Ejercicios → `Ejercicio`

| v2.2 `ejercicios[]` | `Ejercicio` | Nota |
|---|---|---|
| `enunciado_katex` | `enunciado` | KaTeX **sin** `$…$`. `TextoMatematico` respeta `$…$` o detecta fórmulas. 🔧 T6 debe decidir si se envuelve en `$…$` y probar el render (§9, prueba P11). El motor del tutor trabaja sobre texto plano. |
| `dificultad` | `nivel` (Básico→BASICO, Intermedio→INTERMEDIO, Avanzado→AVANZADO) | Confirmado (IC). |
| `capacidad_asociada` | `capacidadCneb` | ⏳ Aprobación de A. |
| `es_plantilla` | `plantilla` | |
| `respuesta_correcta` (no plantilla) | `respuestaCorrecta` | |
| `variables` (plantilla) | `parametros` en forma de lista (§4) | Requiere el cambio de §4. |
| `formula_respuesta` (plantilla) | `respuestaFormula` | La sintaxis `{b} - {a}` es la misma que usa la app. |
| — (plantilla) | `respuestaCorrecta` (NOT NULL) = la respuesta de la **primera** combinación | Convenio del modelo. 🔧 Calcularla en TS con `sustituir` y la evaluación de fórmulas de `validador.ts`, sobre la primera combinación en el orden declarado. Si TS no puede evaluarla, es un error de correspondencia. T1 ya verificó **todas** las combinaciones. |
| `pistas` | `pistas` | ≤ 5 en la app (§3.4). |
| `verificado_sympy` | **se ignora** | R8: decide T1. |
| — | `validado = true`, `validadoEn = now`, `informeValidacion = { origen: "ingesta-T1", sha256, combinaciones, … }` | Sólo los ítems sin error. |
| `formula_katex`, `locucion_avatar` | `metadatos.formulaKatex` / `metadatos.locucionAvatar` | ⏳ D1. Sin columna mientras D1 esté abierta (T5, B1). |
| `orden` | `metadatos.ordenPaquete` | |
| — | `motor` = el del tema | ⏳ **N1**. |
| — | `etapa`/`cursoMin` = `null` (heredan del tema) | Convenio actual de la app. |
| — | `ambito = MAESTRO`, `institucionId = null`, `origen = DETERMINISTA`, `autorId` = el SUPERADMIN, `paqueteId`, `pasos = []` | `Ejercicio.ambito` ya tiene DEFAULT `MAESTRO`, pero se fija explícitamente. |

**Consecuencias para el alumno, que hay que saber antes de importar:**

- **Diagnóstico y lecciones:** exigen `motor`. Con N1 abierta (`motor = null`)
  lo importado **no llega**. Fijado en QA.
- **Tareas:** exigen `PUBLICADO + validado + !plantilla`, **sin** `motor`.
  - Si lo importado nace `PUBLICADO` (N3), los ejercicios no plantilla
    **serían asignables** como tarea aunque N1 siga abierta.
  - T6 debe verificar cómo se califica en una tarea un ejercicio sin motor y
    con respuesta en KaTeX antes de publicar.
- **Plantillas:** ninguna ruta las presenta al alumno hoy. Diagnóstico y
  tareas las excluyen, y nada las instancia fuera del validador.

### 3.7 Metadatos CNEB

- Competencia, capacidades, desempeño, rama, etapa, grado y ciclo van al
  **paquete** (A). El tema los obtiene a través de `paqueteId`.
- `capacidad_asociada` va a cada ejercicio y procedimiento (`capacidadCneb`, A).
- R7 (métricas por capacidad, tema y dificultad) se resuelve con esas columnas.
  No se duplica la taxonomía en `NodoConocimiento`.
- Un capítulo con varias competencias (**D4**) se rechaza hoy en T3
  (`capacidad_de_otra_competencia`). No se importa hasta que D4 se resuelva.

## 4. Variables de plantilla en forma de lista (cambio necesario, compatible)

**Situación actual (fijada en QA):**

- `Parametro` sólo tiene la forma `{ nombre, min, max, paso?, excluir? }`.
- `parametroSchema` rechaza `{ nombre, valores }`.
- `valoresPosibles()` devuelve `[]` en silencio para una lista, porque `min`
  es `undefined`.
- Así, `validarEjercicio` declara inválida una plantilla con listas.
- Si el importador guardara listas sin este cambio, el editor mostraría
  parámetros vacíos y cualquier edición (`PATCH`) fallaría la validación.

**Cambio propuesto para T6** (no aplicado; aditivo; los datos existentes no cambian):

```ts
// lib/docente/parametros.ts
export type Parametro = ParametroRango | ParametroLista;
export interface ParametroRango { nombre: string; min: number; max: number; paso?: number; excluir?: number[] }
export interface ParametroLista { nombre: string; valores: number[] }        // NUEVO
export function esLista(p: Parametro): p is ParametroLista { return Array.isArray((p as ParametroLista).valores); }
// valoresPosibles(p): si esLista(p) → valores finitos, redondeados, sin repetir, en su ORDEN,
//                     con tope MAX_VALORES_POR_PARAMETRO; si no, el cálculo actual sin cambios.
// revisarDeclaracion: el mensaje de «no admite ningún valor» no debe citar p.min/p.max para una lista.

// lib/docente/curriculo.ts
export const parametroSchema = z.union([parametroRangoSchema /* el actual, sin cambios */,
  z.object({ nombre: <misma regex>, valores: z.array(z.number().finite()).min(1).max(100) }).strict()]);
```

- **Forma guardada:**
  - Se mantiene el **array** de objetos que ya usa `Ejercicio.parametros`:
    `[{ "nombre": "a", "valores": [2, 3, 4] }]`.
  - No se guarda el objeto v2.2 `{ "a": [2, 3, 4] }`.
  - El orden del array = el orden de las claves en `variables`, que define la
    primera combinación (§3.6).
- **Compatibilidad:**
  - Las filas existentes (rangos) siguen por la misma rama de código.
  - `combinaciones()` no cambia, porque trabaja sobre dominios.
  - `LIMITE_EXHAUSTIVO = 240` frente a las ≤ 1000 combinaciones de T1: el
    validador TS muestrearía, pero T1 ya recorrió todas.
- **Los límites deben decidirse juntos** (§3.4): `max(6)` parámetros frente a
  las 8 variables del contrato.
- **Consumidores que hay que tocar:**
  - `parametros.ts` y `curriculo.ts`;
  - `validador.ts` (sólo tipos);
  - `components/docente/gestor-ejercicios.tsx` (`ParametroFormulario`): debe
    mostrar o editar listas, o mostrarlas en sólo lectura;
  - `app/admin/ejercicios/page.tsx` (convierte `parametros` a
    `ParametroFormulario`);
  - las cuatro rutas que hacen `as Parametro[]`
    (`app/api/docente/ejercicios/route.ts`, `…/validar`, `…/[id]`,
    `app/api/docente/temas/[id]`).
- **Pruebas:**
  - `qa/hito1.mjs` (rangos) debe seguir pasando sin cambios;
  - las comprobaciones de §1 de `qa/ingesta-t6-preparacion.mjs` que fijan
    «hoy no hay listas» **deben** cambiar en ese momento, y es lo esperado.

## 5. Diseño transaccional

### 5.1 Límites de la transacción

- **Una** transacción interactiva por paquete: `prisma.$transaction(async (tx) => …)`.
  Cumple R3 («una sola transacción: tema, métodos, procedimientos y ejercicios»).
- Opciones: `{ maxWait: 10_000, timeout: 30_000 }`, como el precedente de
  `app/api/docente/archivo/route.ts`. El valor por defecto de Prisma (5 s) es
  corto para unos cientos de filas a través del pooler.
- Orden dentro de la transacción:
  1. `paqueteCurricular.create({ estado: "IMPORTADO", sha256, … })`. Va
     **primero**, para que el índice único parcial falle antes de escribir
     contenido si hay dos importaciones simultáneas del mismo archivo.
  2. `nodoConocimiento.create` (o la reimportación, ⏳ N2).
  3. `procedimiento.create` de los métodos y procedimientos, uno a uno:
     `pasos` y `preguntas` son JSON y son pocas filas.
  4. `ejercicio.createMany` (≤ 500 ítems por paquete, límite de T3), con
     `paqueteId` y `nodoId`.
  5. `logAuditoria.create({ accion: "importar", entidad: "PaqueteCurricular", entidadId, datosNuevos: resumen })`,
     sin contenido.
- **Fuera** de la transacción: la validación Python, el parseo, la
  correspondencia y el registro RECHAZADO/FALLIDO.
- No hay efectos externos dentro de la transacción: ni archivos, ni almacén de
  imágenes, ni TTS.
  - Si (§3.5) se suben imágenes, la subida va **antes**, y en caso de rollback
    deja huérfanos que hay que limpiar.
  - O va **después**, con una segunda escritura. 🔧 T6.

### 5.2 Política de lote (⏳ D6; hoy, `revertir`)

- **`revertir`**: cualquier error de validación o de correspondencia significa
  que no se importa nada.
- **`omitir_items`**: los ítems de `items_invalidos` y los que fallan la
  correspondencia se excluyen del plan **antes** de la transacción.
  - Las omisiones quedan en `resumen` e `informe`.
  - El estado sigue siendo IMPORTADO (T5 §4.1).
- **En las dos políticas, un error *de base de datos* dentro de la transacción
  revierte todo.** No se hacen *savepoints* por ítem: dejaría el paquete a
  medias sin que el informe lo explique.

### 5.3 Errores e informe

| Situación | HTTP | Registro | Lo que ve el administrador |
|---|---|---|---|
| Sin sesión o sin rol | 401/403 | — | Mensaje fijo |
| Cuerpo > 2 MiB | 413 | — | Mensaje fijo |
| sha256 ya IMPORTADO | 409 | — | Id y fecha del paquete existente |
| `fallo_ejecucion` reintentable | 503 | — (🔧) | «Inténtalo más tarde» |
| `fallo_ejecucion` no reintentable | 500 | FALLIDO (🔧) | `fallo.tipo` (texto fijo, sin trazas) |
| JSON inválido / no importable | 422 | RECHAZADO + informe | Hallazgos T1–T3 con ruta JSONPath |
| Error de correspondencia (§3.4, §3.5) | 422 | RECHAZADO + informe | Código nuevo (p. ej. `excede_limite_app`) + ruta |
| P2002 en `paquetes_curriculares_sha256_importado` | 409 | — | Como un sha256 duplicado (carrera) |
| P2002 en `ejercicios_maestro_unico` | 409 | FALLIDO | `colision_ejercicio_maestro` + **ruta del ítem del paquete**, nunca el id ni el colegio de la fila existente (§7) |
| P2002 en `nodos_conocimiento.clave` | 409 | FALLIDO | `colision_clave_tema` (⏳ D2) |
| Otro error de base de datos | 500 | FALLIDO | Código genérico. El detalle va sólo al registro del servidor, sin contenido. |

- El informe guardado en `PaqueteCurricular.informe` es el de T3: metadatos y
  códigos, **nunca** enunciados.
- Los errores de correspondencia siguen el mismo formato: `codigo`, `ruta`,
  `mensaje` y `componente: "T6"`.

## 6. Duplicados y versionado

### 6.1 Identidad del capítulo y clave del tema — ✅ D2 decidido por Virrey (id oficial o clave derivada)

> **Actualización (decisión de Virrey):** D2 queda **decidido**.
>
> - Si existe, se usa el id oficial y estable del catálogo, verificado por T3
>   contra `capitulos[]`.
> - Si el catálogo no trae `capitulos[]` (el real, hoy), se usa una clave
>   **derivada, determinista y documentada**:
>   `der.<etapa>-<grado>.<rama>.<tema>`. Se marca `origenCapitulo = DERIVADA` y
>   **nunca** se presenta como oficial.
> - El sha256 del archivo sigue siendo sólo el detector de duplicados.
>
> Algoritmo, normalización, colisiones y cambio de tema:
> [`T6_1_INTEGRACION.md` §10.2](T6_1_INTEGRACION.md). Lo que sigue es el
> análisis previo y se conserva como historia; la alternativa R2 (con `CAPnn`)
> **no** se adoptó.


**Dirección elegida (equipo):**

- La identidad canónica es el **identificador oficial y estable de capítulo
  del catálogo MINEDU/CNEB**, validado contra el catálogo antes de importar.
- Nunca se deriva del título ni de la posición.

**Resultado de la inspección (detalle en T5 §6.4):**

- El catálogo real **no contiene capítulos**: sólo `ciclos`, `competencias[]`
  (`id`, `nombre`, `capacidades`, desempeños por grado, ramas afines) e
  instrucciones.
- El contrato v2.2 tampoco tiene campo de capítulo.
- `codigo_paquete` sólo da un número `CAPnn`, que es una posición en el libro,
  con un formato sin confirmar y con la versión del contrato incluida.
- *(Antes de la decisión de Virrey)* D2 no podía darse por resuelto con el
  catálogo solo: de ahí la clave derivada.

**Alternativas para revisión:**

- **R1 (recomendada):** el cliente amplía el catálogo con `capitulos[].id`, y
  el contrato añade `capitulo_id`, validado por T3.
- **R2 (provisional, sólo con aceptación expresa):** identidad compuesta de
  etapa, grado, rama, `competencia_id` y `CAPnn`, sin versión. No cumple la
  dirección elegida.

**Lo que sí queda fijado:**

- `clave = "cneb:" + <id canónico normalizado>`, en un espacio de nombres que
  la semilla no usa.
- **No** se usa `claveUnica()`: deriva la clave del título y añade sufijos.
  Una colisión de clave canónica es un error (`colision_clave_tema`).
- **Identidad del paquete ≠ identidad del capítulo.** El catálogo pide separar
  un capítulo con varias competencias en varios paquetes, así que el paquete
  vigente se identifica por `(capítulo, competencia_id)`. Se cruza con D4.

**Usos una vez exista el identificador:**

| Uso | Regla | Pendiente |
|---|---|---|
| Unicidad del paquete | sha256 (confirmado) + un paquete vigente por `(capituloId, competenciaId)` | N2, D4 |
| Búsqueda del capítulo | Por `clave` | El identificador |
| Duplicados | sha256 idéntico → 409. Misma identidad con otro sha256 → reimportación (§6.3) | — |
| Reimportación | Por la identidad | N2; hasta entonces, rechazar |

- El borrador A **no cambia**. La columna `capituloId` (T5 B2) sólo se añadiría
  con R1 aprobada.

### 6.2 Duplicado exacto — confirmado (A3)

- El mismo archivo (mismo sha256) **no se importa dos veces**.
- Lo garantiza el índice único parcial `WHERE estado = 'IMPORTADO'` del
  borrador A, que todavía necesita aprobación ⏳.
- Los intentos RECHAZADO o FALLIDO no bloquean un reintento.

### 6.3 Versión corregida del mismo capítulo — ⏳ CLIENTE (N2)

- Es el caso de otro sha256 con la misma identidad de capítulo.
- Opciones documentadas, **sin elegir**:

| Opción | Efecto | Riesgo |
|---|---|---|
| (a) Sustituir | Archivar el tema y el contenido anteriores (`ARCHIVADO`, `archivadoEn`, como «Restaurar») y crear los nuevos en la misma transacción | Las tareas ya asignadas conservan su copia congelada (`TareaEjercicio`). El progreso histórico apunta a filas archivadas, no borradas. |
| (b) Actualizar en sitio | Emparejar ítems por `orden` y actualizar las filas, con `EjercicioVersion` | Requiere una identidad estable por ítem, que el contrato no da (`orden` puede cambiar). No recomendado sin respuesta del cliente. |
| (c) Convivir | Dos temas para el mismo capítulo | Duplica el currículo visible. |
| (d) Rechazar | Exigir que se archive a mano antes de reimportar | Más seguro y más manual. |

- **Nunca se borra** contenido con procedencia: `paqueteId` es RESTRICT y el
  historial es SET NULL.
- **Mientras N2 esté abierta**, la única política segura de implementar es
  **(d) rechazar**: «ya existe un paquete IMPORTADO para este capítulo».
  Esa comprobación también depende de D2.

## 7. Conflictos con el índice único de ejercicios

### 7.1 `ejercicios_maestro_unico (motor, nivel, enunciado) WHERE ambito = 'MAESTRO'`

Análisis completo en T5 §6.1. Para el diseño del importador:

| Caso | ¿Ocurre con N1 abierta (`motor = null`)? | ¿Ocurre con un motor asignado? |
|---|---|---|
| El mismo enunciado y nivel en dos capítulos o grados del catálogo | No (los NULL son distintos) | **Sí**: P2002, y con `revertir` se rechaza el capítulo entero |
| Plantillas genéricas idénticas (`x + {a} = {b}`) | No | **Sí** |
| Enunciado igual al de un ejercicio de la **semilla** (mismo motor y nivel) | No | **Sí**: el importador choca con la semilla |
| Enunciado igual al del catálogo propio de un colegio (`MAESTRO` + `institucionId`) | No | **Sí**: un colegio bloquea la importación de la plataforma, y el mensaje actual de la API (`app/api/docente/ejercicios/route.ts:216`) revela que el contenido existe |
| Dentro del mismo paquete, dos ítems iguales | No | **Sí**. T3 no detecta enunciados repetidos entre ítems. 🔧 `mapearPaquete` debe detectarlo antes de la transacción. |

**Para T6:**

- Con `motor = null` no hay colisión, pero tampoco deduplicación.
- Con motor, **no se debe importar sin resolver antes B6**: el índice nuevo
  por `(institucionId, nodoId, nivel, enunciado)`, creado antes de quitar el
  antiguo, con una comprobación previa de sólo lectura. B6 necesita **D2 y N1**
  y su propia aprobación.
- El importador debe traducir el P2002 a `colision_ejercicio_maestro` con la
  ruta del ítem, **sin** consultar ni mostrar la fila existente.

### 7.2 Interacción con la semilla, que corre en cada despliegue

- `prisma/seed.ts:338` busca `findFirst({ motor, nivel, enunciado, ambito: "MAESTRO" })`
  **sin** `institucionId: null` ni `paqueteId: null`, y después hace
  **`update`** con `nodoId`, `metadatos`, `estado`… de la semilla.
- Si un ejercicio importado con motor coincide con uno de la semilla, el
  **siguiente despliegue reescribiría la fila importada**: cambiaría su tema y
  borraría sus `metadatos`.
- Con `motor = null` no coincide, porque la semilla siempre trae motor.
- **Prerrequisito de T6 si N1 asigna motores:** filtrar la semilla por
  `paqueteId: null` e `institucionId: null`. Es un cambio en `prisma/seed.ts`,
  fuera de esta preparación.
- Las claves de tema de la semilla y las importadas no deben solaparse (§6.1).

## 8. Seguridad

- **Autorización:** sólo `exigirSuperadmin()` (`lib/admin/api.ts`), bajo
  `/api/admin/…`.
  - El middleware ya restringe `/admin` a SUPERADMIN, y la ruta API vuelve a
    comprobarlo.
  - Un DIRECTOR o DOCENTE recibe 403 aunque fabrique la petición.
- **Aislamiento entre colegios:**
  - Todo lo importado se escribe con `institucionId = null` y `ambito = MAESTRO`
    de forma **explícita**: `Procedimiento.ambito` tiene DEFAULT `DOCENTE`.
  - Ningún dato de la petición decide el colegio. El contrato fija
    `institucion_id: null`, y T3 rechaza otro valor.
  - Los mensajes de colisión no revelan filas de otros ámbitos (§7.1).
- **Entrada:**
  - Límite de bytes antes de parsear, y JSON estricto (Python).
  - El paquete llega al proceso hijo sólo por stdin, con `shell: false` (T4).
  - Los textos se guardan tal cual, sin interpolarlos en SQL ni en HTML. El
    render usa KaTeX y React.
  - El SVG nunca se inserta como HTML (§3.5).
- **Secretos:**
  - `INGESTA_*` sólo en el entorno del servidor. El proceso hijo no recibe
    `DATABASE_URL`.
  - Los registros no incluyen contenido del paquete, rutas absolutas ni
    credenciales (política de T4).
- **Abuso:**
  - La concurrencia está acotada por la cola de T4.
  - 🔧 T6: un límite de tasa por usuario en la ruta, siguiendo el patrón de
    `lib/seguridad/limite-tasa.ts`.
  - Validar sin importar debe costar lo mismo, porque SymPy consume CPU.
- **Base de datos:**
  - Las migraciones no habilitan RLS.
  - Hay que confirmar en el panel de Supabase que `public` no está expuesto a
    `anon` y `authenticated` **antes** de crear `paquetes_curriculares`
    (T5 §4.1).
- **Despliegue:**
  - Python y SymPy no están en Vercel. Render necesita el venv (PUENTE_T4 §9).
  - Hasta que se resuelva, la ruta debe responder `fallo_ejecucion`
    (`interprete_no_encontrado`) y **no** importar.

## 9. Plan de pruebas

**Sin base de datos (`qa/*.mjs`, como las baterías existentes):**

| # | Prueba | Cubre |
|---|---|---|
| P1 | `mapearPaquete` con el paquete sintético de `CONTRATO_V2_2.md` → plan de filas esperado | §3 |
| P2 | Cada límite de §3.4 excedido produce un error de correspondencia con su ruta, y nada se trunca | §3.4 |
| P3 | Los pasos y preguntas producidos pasan `leerPasos` y `leerPreguntas` **con la misma longitud** | §3.3 |
| P4 | Método → `Procedimiento METODO` con un paso; `ambito = MAESTRO` y `institucionId = null` explícitos | §3.2, §8 |
| P5 | Las variables v2.2 se convierten en `[{ nombre, valores }]` en el orden declarado, y la primera combinación da `respuestaCorrecta` | §3.6, §4 |
| P6 | Listas en `parametros.ts`: dominios, combinaciones y `revisarDeclaracion`; los rangos siguen idénticos (`qa/hito1.mjs` sin cambios) | §4 |
| P7 | `omitir_items` quita exactamente `items_invalidos`; `revertir` no produce plan | §5.2 |
| P8 | Enunciados repetidos dentro de un paquete → error antes de la transacción | §7.1 |
| P9 | Discrepancia entre el `sha256` de TS y `informe.sha256` → no importa | §2 |
| P10 | Traducción de P2002 por índice → código, sin datos de la fila existente | §5.3 |
| P11 | Render de enunciados KaTeX del contrato con `TextoMatematico` (con y sin `$…$`) | §3.6 |
| P12 | Comprobación estática de que la ruta usa `exigirSuperadmin` e importa sólo `lib/ingesta/servidor` | §8 |

**Con base de datos (sólo en una base local desechable o en staging, tras aprobar A):**

| # | Prueba |
|---|---|
| D1 | Un paquete válido → un IMPORTADO, el tema y el contenido con el mismo `paqueteId` |
| D2 | El mismo archivo dos veces → 409. Dos importaciones simultáneas → una gana y la otra recibe P2002 en sha256 |
| D3 | Un error forzado a mitad de la transacción → **cero** filas de contenido y un FALLIDO fuera de ella |
| D4 | Lo importado: lo lee un docente de cualquier colegio, sólo lo edita un SUPERADMIN, un DIRECTOR o DOCENTE recibe 403 |
| D5 | La semilla después de importar: no modifica filas importadas (tras el arreglo de §7.2) |
| D6 | `prisma migrate dev` no detecta deriva por los índices parciales ni los CHECK (T5 §4.1) |
| D7 | Si N1 asigna motor: colisiones de §7.1 con B6 aplicado y sin él |
| D8 | Tareas: un ejercicio importado sin motor se asigna y se califica correctamente, o se excluye a propósito (§3.6) |

**Regresiones obligatorias:**

- `npm run typecheck`;
- la suite de pytest de `ingesta/`;
- `qa/ingesta-puente.mjs`, `qa/hito1.mjs`, `qa/matematicas.mjs`, `qa/rigor.mjs`;
- `qa/pmv3-tutor-motor.mjs`, `qa/pmv3-pizarra-sincronia.mjs`;
- `qa/ingesta-t6-preparacion.mjs`, actualizado conscientemente en §1 cuando
  llegue §4.

## 10. Bloqueos que requieren respuesta del cliente

| | Pregunta | Qué bloquea | Sin respuesta, T6 puede… |
|---|---|---|---|
| **D2** | Dirección elegida: id oficial de capítulo del catálogo. **El catálogo no lo tiene**: falta que el cliente lo aporte (R1) o que acepte R2 (§6.1) | Clave del tema, unicidad del paquete, detección de reimportación, B6 | Nada que cree temas de forma definitiva |
| **N1** | `motor_id` → motor de la app (`Tema`) | Que lo importado llegue al diagnóstico y las lecciones; si se aplica `ejercicios_maestro_unico`; arreglo de la semilla | Importar con `motor = null`, si el cliente acepta que no llegue al alumno |
| **N2** | Reimportar un capítulo corregido | Versionado (§6.3) | Rechazar la reimportación (opción d) |
| **A** | Aprobación del borrador de migración de T5 | Toda persistencia del paquete (`paquetes_curriculares`, `paqueteId`, `capacidadCneb`) | **Nada en la base de datos** |
| D4 | Capítulos con varias competencias | Esos capítulos | El resto |
| D6 | `omitir_items` frente a `revertir` | Sólo el código de §5.2 | Usar `revertir` (hoy por defecto) |
| D1 | Voz de ejercicios como columna | Nada: `metadatos` | Guardarla en `metadatos` |
| **N3** (pregunta nueva) | ¿«Nace activo» significa `PUBLICADO` para todos los colegios, o activo en la futura activación por colegio? | Estado inicial del contenido importado, y si entra en tareas (§3.6) | Importar como `BORRADOR` para revisión del SUPERADMIN (supuesto conservador) |

**Decisiones técnicas previas a implementar (equipo, no cliente):**

- Límites contrato/app (§3.4).
- Destino del SVG (§3.5).
- Envolver el KaTeX en `$…$` (§3.6).
- Destino de `pasos[].titulo` y de `dificultad` del procedimiento.
- Validar e importar en un paso o en dos.
- Python en el despliegue.
- Exposición de la Data API de Supabase.

## 11. Archivos que T6 creará o modificará

**Crear:**

| Archivo | Contenido |
|---|---|
| `prisma/migrations/<fecha>_t5_paquetes_curriculares/migration.sql` | El SQL del borrador A, **sólo tras su aprobación** |
| `lib/ingesta/mapeo.ts` | `mapearPaquete()`: función pura, sin Prisma |
| `lib/ingesta/lectura.ts` | Lectura estructural en zod del JSON v2.2 (paso 6) |
| `lib/ingesta/importador.ts` | `import "server-only"`; orquesta los pasos 3–10 y la transacción |
| `app/api/admin/ingesta/importar/route.ts` (y quizá `…/validar`) | Ruta `nodejs`, `exigirSuperadmin` |
| `app/admin/ingesta/page.tsx` + componente | Subir el archivo, ver el informe, historial de paquetes |
| `qa/ingesta-importador.mjs` | P1–P12 |

**Modificar:**

| Archivo | Cambio |
|---|---|
| `prisma/schema.prisma` | `git apply ingesta/bd_t5/A_schema_prisma.diff`, junto con la migración |
| `lib/docente/parametros.ts`, `lib/docente/curriculo.ts` | Listas (§4) |
| `components/docente/gestor-ejercicios.tsx`, `app/admin/ejercicios/page.tsx` | Mostrar o editar listas |
| `prisma/seed.ts` | Filtro `paqueteId: null, institucionId: null` (§7.2), si N1 asigna motor |
| `lib/imagenes/*` | Sólo si se elige la opción (a) de §3.5 |
| `qa/ingesta-t6-preparacion.mjs` | Actualizar §1 cuando lleguen las listas |
| `ingesta/README.md`, `.env.example` | Documentación; sin variables nuevas previstas |

**No modificar:** T1–T4 (`ingesta/verificador`, `ingesta/contrato`,
`lib/ingesta/{tipos,configuracion,puente,servidor}.ts`), salvo una decisión
explícita sobre §3.4.

## 12. Lista de implementación

- [ ] Identificador oficial de capítulo en el catálogo (D2, R1) o aceptación
      expresa de R2. Respuestas a N1 y N2, y aprobación de A (§10). Preguntar N3.
- [ ] Decidir los límites contrato/app, el SVG y el KaTeX (§3.4–§3.6).
- [ ] Confirmar Python en el despliegue y la exposición de la Data API.
- [ ] Adoptar A: diff y migración juntos; `migrate dev` en una base desechable; staging.
- [ ] Listas de variables (§4) y sus pruebas (P6).
- [ ] `lectura.ts` + `mapeo.ts` + P1–P5, P7–P9.
- [ ] `importador.ts` (transacción §5) + P10.
- [ ] Ruta API (`exigirSuperadmin`, límite de bytes y de tasa) + P12.
- [ ] Interfaz de administración (subida, informe, historial).
- [ ] Arreglo de la semilla (§7.2) si N1 asigna motores; B6 si corresponde.
- [ ] Pruebas con base de datos D1–D8 en staging.
- [ ] Regresiones (§9) y documentación.

## 13. Requisitos confirmados frente a supuestos

**Confirmados por el cliente o por los documentos:**

- Una sola transacción por paquete (R3, IC).
- sha256 que bloquea duplicados exactos (R2, A3).
- Registrar el informe de errores (R4, A3).
- Lo importado es catálogo maestro: `institucionId = null`, sólo lectura global (R5).
- Metadatos CNEB (R6, A1, A2) y métricas por capacidad (R7).
- Sólo se aprueba lo verificado por SymPy (R8). Pizarra y voz separadas (R9).
- Un paquete = un capítulo = un tema. Pero las instrucciones del catálogo
  permiten varios paquetes por capítulo si hay varias competencias (D4).
- D2, dirección del equipo: la identidad canónica es el id oficial de capítulo
  del catálogo. **Verificado:** el catálogo actual no lo contiene (§6.1).
- El ejemplo del cliente fija los nombres y tipos de campo.
- El catálogo sólo cubre Secundaria (D8).

**Supuestos de esta preparación (a revisar):**

- Métodos → `Procedimiento METODO` con un único paso (fórmula + locución).
- Estado inicial `BORRADOR` mientras N3 no se responda.
- `pasos[].titulo` y la dificultad del procedimiento van a `metadatos`.
- Reimportación rechazada mientras N2 no se responda.
- Espacio de nombres reservado para la `clave` de los temas importados.
- Variables guardadas como `[{ nombre, valores }]`.
- `respuestaCorrecta` de una plantilla = la de la primera combinación.
- Rechazar, sin truncar, lo que excede los límites de la app.
- Transacción con `timeout` de 30 s y la validación Python fuera de ella.

## 14. Lo que esta preparación NO hizo

- No implementó el importador, ninguna ruta API, interfaz, semilla ni mapeo.
- No modificó T1–T5, `prisma/schema.prisma`, `prisma/migrations/`, permisos,
  autenticación ni el comportamiento del currículo.
- No creó migraciones ni se conectó a ninguna base de datos.
- No aplicó el cambio de listas (§4), sólo lo especifica.
- No respondió D1–D8 ni N1–N3.
- Añadió **sólo** `qa/ingesta-t6-preparacion.mjs`: pruebas de caracterización
  del comportamiento actual, sin base de datos y sin cambiar código de
  producción.
