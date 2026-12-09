# T5 — Esquema de base de datos para la importación curricular v2.2

> **Estado:** análisis y propuesta. **No se aplicó ninguna migración.** No se
> conectó a ninguna base de datos. `prisma/schema.prisma` y
> `prisma/migrations/` **no cambian** en T5.
>
> La propuesta confirmada (A) está en `ingesta/bd_t5/` como borrador listo para
> revisar. Está fuera del historial ejecutable porque `vercel-build` ejecuta
> `prisma migrate deploy` en Vercel **y** en Render: cualquier carpeta dentro de
> `prisma/migrations` se aplicaría sola en el siguiente despliegue.

Fuentes:

- **IC**: «Ingesta Curricular JSON».
- **A1/A2/A3**: Anexos 1–3.
- **EP**: «Esquema de tablas», propuesta técnica preliminar. Dice que es un
  «esquema preliminar» con «puntos a confirmar», así que **no** se trata como
  requisito.
- **T3**: `CONTRATO_V2_2.md` y `T3_CLIENT_DECISIONS.md`.
- **Código**: `prisma/schema.prisma` y las 25 migraciones.

---

## 1. Hallazgos del esquema actual

- PostgreSQL (Supabase) con Prisma 6.19. Hay 25 migraciones, de
  `20260826120000_paso1_fundacion` a `20261206100000_gestor_archivado_imagenes`.
- Ids `TEXT` con `cuid()`, no `uuid` como propone EP. Se mantiene el
  convenio del repositorio.
- **No hay importador curricular.** `prisma/seed-libros.ts` (IC) no existe. La
  única carga masiva de contenido es `prisma/seed.ts`. Sólo siembra el banco
  del PMV con los motores propios. Busca con `findFirst`
  `(motor, nivel, enunciado, ambito: MAESTRO)` y luego hace `update` o `create`.
- **No hay triggers, funciones, RLS ni políticas** en las migraciones. Toda la
  autorización vive en la aplicación (`lib/docente/api.ts`, `lib/rbac.ts`).
- SQL que Prisma no puede expresar y que ya está en el historial:
  - los índices únicos **parciales** `ejercicios_maestro_unico` y
    `ejercicios_banco_docente_unico` (migración `20261117120000_pmv3_hito1_bancos_docentes`).
  - Es el precedente que sigue la propuesta A.
- **Auditoría existente:**
  - `LogAuditoria`, genérica: `accion`, `entidad`, `entidadId`, `datosPrevios`,
    `datosNuevos` y `usuarioId`.
  - Versionado inmutable en `EjercicioVersion` y `FichaMetodoVersion`.
  - Copias congeladas en `TareaEjercicio`.
  - Archivado con «Restaurar» (`archivadoEn` + `estadoAntesDeArchivar`).
- **Despliegue:** `vercel-build` = `prisma generate && prisma migrate deploy &&
  seed && next build`. Lo usan `vercel.json` y `render.yaml`.

## 2. Modelos y relaciones relevantes para la ingesta

| Concepto del contrato v2.2 | Modelo actual | Notas |
|---|---|---|
| Asignatura | `Materia` (`codigo` único, `institucionId?`) | Matemáticas ya existe (`MAT`). |
| Tema / capítulo (`unidad`) | `NodoConocimiento` (`clave` única global, `titulo`, `materiaId?`, `motor Tema?`, `etapa?`, `cursoMin?`, `orden`, `padreId?`, `institucionId?`, `estado`) | `etapa` + `cursoMin` ya representan «Secundaria, desde 1.º» (`grado_minimo`). `orden` puede ser el n.º de capítulo (EP), pero depende de D2. **No tiene `ambito` ni `metadatos`.** |
| Métodos | No hay tabla «métodos». Candidatos: `Procedimiento` con `tipo = METODO`, o `ReglaMatematica` | Ver §4.4: es una decisión técnica de T6. |
| Procedimientos (+ pasos, «Ahora tú») | `Procedimiento` (`tipo`, `ejemplo`, `pasos Json`, `preguntas Json`, `pistas[]`, `verificado`, `informeVerificacion`, `ambito`, `institucionId?`, `metadatos`) | `pasos` y `preguntas` son JSON, así que caben sin tocar columnas. La forma interna difiere y hay que mapearla en T6. |
| Ejercicios | `Ejercicio` (`enunciado`, `respuestaCorrecta`, `plantilla`, `parametros Json`, `respuestaFormula?`, `pistas[]`, `nivel`, `motor?`, `validado`, `informeValidacion`, `validadoEn`, `ambito`, `institucionId?`, `version`, `metadatos`) | La verificación ya está representada. |
| Catálogo maestro | `ambito = MAESTRO` + `institucionId = null` | Es lo que A2/IC llaman `es_catalogo_maestro = true, institucion_id = null`. **No se duplica** con una columna booleana. |
| Contenido propio de un colegio | `institucionId = <colegio>`. En ejercicios, `ambito MAESTRO` es el catálogo propio del colegio. | HITO 4. Ver §6.3. |
| Banco privado del docente | `ambito = DOCENTE` + `autorId` | PMV 3 · HITO 1. |
| Taxonomía CNEB (competencia, capacidades, desempeño, rama, ciclo) | **No existe** | Es el hueco principal (§4.1). |
| Registro del paquete importado | **No existe** | Es el hueco principal (§4.1). |
| Roles | `Rol`: ESTUDIANTE, DOCENTE, DIRECTOR, SUPERADMIN, GESTOR | Los roles de Hito 3 ya existen. |
| Marca del colegio | `Institucion.logoUrl`, `logoPdfUrl`, `LogoInstitucion` | Faltan los colores (§7). `max_alumnos` y `fecha_expiracion` añadidos en T11 (`T11_CAPACIDAD_INSTITUCIONAL.md`). |

Reglas de inquilino (`lib/docente/api.ts`):

- `puedeLeerDeInstitucion`: `null` lo ve cualquiera; con un valor, sólo ese
  colegio.
- `puedeEscribirEnInstitucion`: `null` sólo lo escribe un SUPERADMIN.
- Así, el contenido importado como maestro es de **sólo lectura global**,
  como exigen A2 e IC, sin tocar el esquema.

## 3. Requisitos confirmados para el esquema

| # | Requisito | Fuente |
|---|---|---|
| R1 | Registrar cada paquete: versión del contrato, `codigo_paquete`, quién y cuándo | A2 (`codigo_paquete`, `version`), IC, A3 (registro) |
| R2 | SHA-256 del archivo para **bloquear cargas duplicadas exactas** | A3 |
| R3 | Importar en **una sola transacción**: tema, métodos, procedimientos y ejercicios | IC |
| R4 | Rechazar el ítem o revertir todo «según la política del lote», **registrando un reporte claro de errores** | A3 (la elección es D6) |
| R5 | Lo importado nace como catálogo maestro: `institucion_id = null`, sólo lectura global | IC, A2 |
| R6 | Cada tema registra etapa, grado (y ciclo), rama, competencia, capacidades y desempeño CNEB | A1, A2 |
| R7 | Métricas por «competencia/capacidad CNEB», tema y dificultad | A3 |
| R8 | El ejercicio sólo se aprueba con la verificación SymPy | IC |
| R9 | Separar pizarra y voz (`formula_katex` / `locucion_avatar`) | IC |

## 4. Cambios propuestos

### 4.1 A — Confirmados y preparados (borrador en `ingesta/bd_t5/`)

Archivos:

- `A_schema_prisma.diff`: diff **sólo de adiciones** sobre `prisma/schema.prisma`.
  Se aplica limpio con `git apply`.
- `A_paquetes_curriculares.sql`:
  - las secciones 1–6 las generó `prisma migrate diff` sin conexión a partir de
    ese diff;
  - la sección 7 es SQL manual: el índice parcial y los CHECK.

> **Ampliado en T6** ([`T6_IMPORTADOR.md`](T6_IMPORTADOR.md)):
>
> - `PaqueteCurricular` gana `capituloId`, `version`, `vigente`,
>   `reemplazadoEn`, `tema`, `motorId`, `motor` y el índice
>   `(capituloId, competenciaId)`.
> - La sección 7 añade los índices parciales `vigente_unico` y
>   `version_unica`, y los CHECK `vigente_importado`, `version_positiva` y
>   `capitulo_formato`. Además, `importado_completo` exige la identidad.
> - La sección 8 activa RLS sin políticas y hace REVOKE a
>   `anon`/`authenticated`.
>
> Todo esto sigue siendo un borrador: no está en `prisma/migrations/`.

**Nueva tabla `paquetes_curriculares` (modelo `PaqueteCurricular`) y enum `EstadoPaquete`**

| Campo | Por qué | ¿Confirmado? | ¿Existe ya? | Riesgo |
|---|---|---|---|---|
| `sha256` (NOT NULL, CHECK hex de 64) + índice **único parcial** `WHERE estado = 'IMPORTADO'` | R2. Es parcial para que un intento rechazado o fallido no impida reintentar el mismo archivo. | Sí (A3) | No | Ninguno: tabla nueva |
| `estado` IMPORTADO \| RECHAZADO \| FALLIDO | R1/R4. El informe de un intento fallido debe quedar registrado. | Sí: el requisito es registrar; los nombres son técnicos. | No | Los valores **no dependen de D6**: con `omitir_items` el estado sigue siendo IMPORTADO y las omisiones van en `resumen` e `informe`. |
| `codigoPaquete`, `versionContrato`, `marcoCurricular` | R1 | Sí (A2) | No | `codigoPaquete` **no es único** a propósito (§6.2, D2) |
| `etapa`, `grado`, `ciclo`, `rama`, `competencia`, `competenciaId`, `capacidades[]`, `desempeno` | R6, a nivel de **paquete** | Sí (A1, A2) | `NodoConocimiento.etapa`/`cursoMin` cubren etapa y grado mínimo; el resto no existe | Van en el paquete y no en el tema porque el contrato fija **una** competencia por paquete. Eso no depende de D4, que es cuántos paquetes tiene un capítulo. `ciclo` y `competenciaId` se deducen del catálogo y son opcionales. |
| `resumen` (conteos) + `informe` (hallazgos T1–T3) | R4 | Sí (A3) | Sí, pero sólo por ejercicio (`informeValidacion`) | El paquete en sí **no** se guarda, sólo el informe. |
| `importadoPorId` → `usuarios` (SET NULL), `creadoEn` | R1 | Sí (IC, auditoría HITO 4) | `LogAuditoria` registra acciones, pero no el resultado de la importación | Mismo criterio que `LogAuditoria.usuarioId` |
| CHECK `importado_completo` | Un IMPORTADO siempre trae su identificación | Sí (campos requeridos del contrato) | — | Un RECHAZADO puede no tenerla (JSON ilegible), por eso las columnas son NULL |

No se añade `institucionId` al paquete: el contrato lo fija a `null` (R5).

**Columnas nuevas en tablas existentes (todas NULL, sin DEFAULT)**

| Tabla.columna | Por qué | ¿Confirmado? | ¿Existe ya? | Riesgo |
|---|---|---|---|---|
| `nodos_conocimiento.paqueteId`, `ejercicios.paqueteId`, `procedimientos.paqueteId` → `paquetes_curriculares` **ON DELETE RESTRICT** + índice | Vínculo entre el paquete y los registros importados. Sirve para trazabilidad, reimportación y métricas por paquete. | Sí (EP `temas.paquete_id`; R1, R3) | `metadatos.copiadoDe` es un patrón JSON, sin integridad referencial | RESTRICT: no se puede borrar un paquete con contenido. Encaja con la regla del código de **archivar, no borrar**. En la tabla de tareas, `Tarea.nodoId` es SET NULL y no se ve afectado. |
| `ejercicios.capacidadCneb`, `procedimientos.capacidadCneb` | `capacidad_asociada` (A2) y R7. Sin columna, el dato se perdería al importar o quedaría en JSON sin poder consultarse bien. | Sí (A2) | No | Ninguno |

**Por qué la propuesta A es segura (evidencia, no promesa):**

1. Es **sólo aditiva**: no tiene `DROP`, `DELETE`, `UPDATE`, `RENAME`,
   `ALTER COLUMN`, `SET NOT NULL`, `ALTER TYPE … ADD VALUE`, ni triggers o
   funciones. Lo comprueba `ingesta/tests/test_borrador_bd_t5.py`, y se
   verificó que el test detecta esas mutaciones.
2. **Los datos existentes la cumplen por construcción:**
   - las columnas nuevas son NULL y sin DEFAULT;
   - las FK nuevas sólo afectan a esas columnas, todas NULL;
   - los índices únicos y los CHECK sólo afectan a la tabla nueva, que está vacía.
3. **Bloqueos:**
   - `ADD COLUMN` NULL sin DEFAULT sólo cambia el catálogo en PostgreSQL ≥ 11.
   - `ADD CONSTRAINT … FOREIGN KEY` recorre la tabla para validar, con un
     bloqueo SHARE ROW EXCLUSIVE breve. Las tablas tienen unos cientos de
     filas (el seed siembra ~400 ejercicios).
   - Si en producción crecieran mucho, se puede usar `NOT VALID` y después
     `VALIDATE CONSTRAINT`.
4. **Compatibilidad del código:**
   - El código actual sigue funcionando con la base migrada: ignora columnas
     que no selecciona.
   - El `$queryRaw` existente no hace `SELECT *` sobre estas tablas.
   - El orden del despliegue ya es correcto: `migrate deploy` corre antes de
     `next build`.
5. **Lo que NO sería seguro:** tocar `schema.prisma` sin la migración. El
   cliente de Prisma generado incluye todos los escalares en `findMany()` sin
   `select`, así que se rompería en producción al pedir `paqueteId`. Por eso
   T5 no toca `schema.prisma`: diff y SQL se adoptan **juntos** en T6.

**Riesgos que quedan en A (verificar en T6 sobre una base local desechable o en staging):**

- Igual que los índices parciales existentes, el índice parcial y los CHECK no
  están en `schema.prisma`. Hay que comprobar que `prisma migrate dev` no
  intente «corregirlos» como deriva. Es el mismo caso que el precedente.
- **Supabase / Data API:** las migraciones no habilitan RLS en ninguna tabla.
  Hay que confirmar en el panel de Supabase, sin cambiar nada desde T5, que
  `public` no está expuesto a las claves `anon`/`authenticated`. Si lo está, la
  tabla nueva quedaría expuesta igual que las existentes.

### 4.2 Cómo encaja el contenido (sin cambio de esquema)

| v2.2 | Destino propuesto | Comentario |
|---|---|---|
| `unidad.tema` | `NodoConocimiento.titulo`; `etapa` ← `etapa`; `cursoMin` ← `grado_minimo`; `materiaId` ← `MAT`; `institucionId = null`; `paqueteId` | La `clave` (única global) debe salir de un identificador estable del capítulo: D2. |
| `ejercicios[].enunciado_katex`, `respuesta_correcta`, `pistas`, `dificultad` | `enunciado`, `respuestaCorrecta`, `pistas`, `nivel` (Básico→BASICO…) | En una plantilla, `respuestaCorrecta` = la primera muestra que calcula T1, el convenio que ya documenta el modelo. |
| `es_plantilla`, `variables`, `formula_respuesta` | `plantilla`, `parametros` (JSON), `respuestaFormula` | **Ojo:** `parametros` hoy es `[{nombre,min,max,paso,excluir}]` (`lib/docente/parametros.ts`), y v2.2 trae listas de valores (`{"a":[2,3,4]}`). Es JSON y no cambia el esquema, pero **el código que instancia plantillas tendría que aceptar listas**. Es prerrequisito de T6 (§8). |
| `verificado_sympy` (declarativo) | Se ignora. `validado`, `validadoEn` e `informeValidacion` salen de T1. | R8 |
| `formula_katex`, `locucion_avatar` del ejercicio | `metadatos`, mientras D1 esté abierta | Ver §4.3 (B1). |
| `grafico_svg` | El almacén de imágenes existente (`imagenUrl` / `imagenes[]` vía `lib/imagenes/almacen.ts`) | T3 ya lo sanea. Servir SVG del mismo origen requiere cabeceras seguras (T6). |
| `capacidad_asociada` | `capacidadCneb` (A) | |
| Orden del ítem en el paquete | `metadatos.ordenPaquete` | Ya existe. No necesita columna. |

### 4.3 B — Dependientes de decisiones del cliente (**no preparados como migración**)

SQL **propuesto, no ejecutable**, sólo como referencia:

```sql
-- B1 (D1): si formula_katex/locucion_avatar del ejercicio pasan a ser contractuales
ALTER TABLE "ejercicios" ADD COLUMN "formulaKatex" TEXT, ADD COLUMN "locucionAvatar" TEXT;
-- (NOT NULL sólo si D1 los hace obligatorios Y tras rellenar los existentes: nunca en T5)

-- B2 (D2): identidad del capítulo. Dirección elegida: identificador OFICIAL del
-- catálogo, que el catálogo actual NO tiene (§6.4). Forma prevista sólo si el
-- catálogo llega a incluirlo:
ALTER TABLE "paquetes_curriculares" ADD COLUMN "capituloId" TEXT;
-- La unicidad «un paquete vigente por (capituloId, competenciaId)» depende
-- además de N2 (qué es «vigente») y de D4:
-- CREATE UNIQUE INDEX … ON "paquetes_curriculares"("capituloId","competenciaId") WHERE "estado" = 'IMPORTADO' AND <vigente>;

-- B3 (D3): trazabilidad del desempeño
ALTER TABLE "paquetes_curriculares" ADD COLUMN "desempenoIndiceCatalogo" INTEGER;

-- B4 (D4): capítulo con varias competencias
ALTER TABLE "paquetes_curriculares"
  ADD COLUMN "requiereRevisionDocente" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "capituloOrigen" TEXT;
-- Si varios paquetes hermanos comparten UN tema, `nodos_conocimiento.paqueteId`
-- pasa a significar «paquete que creó el tema» y harían falta los enlaces N:M.

-- B5 (motor, pregunta nueva N1): correspondencia motor_id → motor de la app
-- (posible tabla de correspondencias o columna `motorClave TEXT` en el tema, como en EP).

-- B6 (ejercicios_maestro_unico): ver §6.1. Sólo tras D2 y N1.
```

| Decisión | Efecto en el esquema |
|---|---|
| **D1** | B1. Mientras tanto, `metadatos`. |
| **D2** | B2: el identificador del capítulo, la `clave` del tema, la unicidad del paquete y la reimportación. Dirección elegida: identificador oficial del catálogo, **ausente en el catálogo actual** (§6.4). B2 queda sin preparar. **Bloquea T6.** |
| **D3** | B3, opcional. No cambia lo que se guarda: `desempeno` es texto. |
| **D4** | B4: la cardinalidad tema ↔ paquete y la marca de revisión. **Bloquea** los capítulos con varias competencias. |
| **D5** | Ninguno. Sólo cambia la política de validación (T3/T4). |
| **D6** | Ninguno. `estado` y `resumen` ya cubren las dos políticas. Sí afecta al **código** de T6. |
| **D7** | `audio_cdn_url` sería, si se aprueba, un dato **generado** (caché TTS), no del paquete: va a C. Para los demás campos, B1. |
| **D8** | Ninguno: `EtapaEducativa` ya tiene PRIMARIA y SUPERIOR. Sin el catálogo, esas etapas se rechazan (T3). |

**Preguntas nuevas que no estaban en D1–D8 (no se deciden aquí):**

- **N1. Motor.**
  - El contrato trae `motor_id` libre (p. ej. un identificador de motor
    simbólico), y la app usa el enum `Tema` con 5 motores deterministas.
  - Un ejercicio con `motor = null` **no entra** en el diagnóstico
    (`lib/diagnostico/prueba.ts:82`) ni en las lecciones
    (`lib/leccion/disponibles.ts:42`).
  - Hay que saber la correspondencia `motor_id` → motor de la app, o si la
    verificación SymPy al importar basta para corregir sin motor.
  - También decide si aplica `ejercicios_maestro_unico` (§6.1).
- **N2. Reimportación.**
  - Si llega una versión corregida del mismo capítulo (mismo `codigo_paquete`,
    otro sha256), ¿sustituye, archiva o convive con la anterior?
  - ¿Y qué pasa con las tareas ya asignadas? Esas están protegidas por
    `TareaEjercicio`.

### 4.4 Decisión técnica para T6 (no es del cliente, pero se deja abierta)

**Dónde guardar los «métodos»:**

- **(a) `Procedimiento` con `tipo = METODO`.**
  - El enum ya define METODO como «estrategia general de resolución».
  - Ya tiene `ambito`, `institucionId`, verificación, `metadatos` e imágenes,
    lo que hace falta para copy-on-write.
- **(b) `ReglaMatematica`.**
  - Sus campos `enunciado` (LaTeX), `descripcion` y `ejemplo` encajan casi uno
    a uno con método, regla formal y ejemplo.
  - Pero le faltan `institucionId`, `ambito`, `metadatos`, locución y SVG.
  - Además, su `nodoId` es **ON DELETE CASCADE**.

Recomendación: **(a)**. Con ella, A no necesita `paqueteId` en `reglas_matematicas`.

### 4.5 C — Alcance futuro (Hito 2 / Hito 3), sólo diseño

- **Activación por colegio** (EP `institucion_temas`; A3 «activo = true/false»
  sin corromper históricos; el cliente dijo que un tema nuevo nace activo):
  - tabla `institucion_temas (institucionId, nodoId, activo, actualizadoPorId,
    actualizadoEn)` con PK compuesta;
  - si no hay fila, vale `activo_por_defecto` del paquete.
- **Copy-on-write**: §7.
- **Licencias y marca**: `instituciones.max_alumnos`, `fecha_expiracion`,
  `color_primario`, `color_secundario`, `color_superficie_suave`, todas NULL.
  Hito 2 (`max_alumnos`) y Hito 3 (colores). *Actualización T11:*
  `max_alumnos` y `fecha_expiracion` ya existen (migración
  `20261209100000_instituciones_licencia`); faltan los colores.
- **Caché de audio TTS** (A3, D7): una tabla `(hash del texto, voz, url,
  creadoEn)`, no una columna del contenido.
- **Catálogos CNEB en BD** (D8): hoy son archivos locales (T4). Sólo harían
  falta en BD para métricas por competencia de varias etapas.
- **Login por DNI** (IC): `usuarios` no tiene `dni`. Está fuera de T5 y de la
  ingesta.
- **No se proponen** las tablas `grados` / `cursos` de EP: el modelo actual
  (`etapa` + `curso`/`cursoMin`, `Aula.etapa`/`grado`) ya lo representa, y
  duplicarlo crearía dos fuentes de verdad.

## 5. Decisiones del cliente pendientes y su impacto

| | Pregunta | Bloquea | Comportamiento hoy |
|---|---|---|---|
| D1 | ¿`formula_katex`/`locucion_avatar` obligatorios en ejercicios? | No bloquea A ni T6 (se guardan en `metadatos`) | Opcionales con advertencia (T3) |
| D2 | Identificador autoritativo del capítulo | **T6**: la `clave` del tema, la unicidad y la reimportación | **Dirección elegida:** el identificador oficial del catálogo. **El catálogo actual no lo tiene** (§6.4). Hoy el capítulo se deduce de `codigo_paquete` si encaja con el patrón (sólo advertencias). |
| D3 | ¿Desempeño literal MINEDU? | No | Advertencia |
| D4 | Capítulos con varias competencias y marca de revisión | **T6** para esos capítulos | Error `capacidad_de_otra_competencia` |
| D5 | Conteos estrictos o advertencias | No (es política) | Advertencias |
| D6 | Omitir ítems o revertir todo | El **código** de T6, no el esquema | `revertir` |
| D7 | Campos adicionales (`audio_cdn_url`) | No | `campo_pendiente_decision` |
| D8 | Catálogos de Primaria y Superior | Importar esas etapas | Error de etapa no cubierta |
| N1 | `motor_id` → motor de la app | **T6**: sin respuesta, lo importado no llega al diagnóstico ni a las lecciones | — |
| N2 | Reimportar un capítulo corregido | **T6** (reimportación) | sha256 sólo bloquea el archivo idéntico |

## 6. Unicidad y aislamiento entre colegios

### 6.1 `ejercicios_maestro_unico (motor, nivel, enunciado) WHERE ambito = 'MAESTRO'`

> **T6.1:** el choque de una versión corregida con su propia copia archivada
> (B6) se resolvió **sin tocar este índice**. Los ejercicios se reutilizan
> entre versiones y su pertenencia se guarda en una tabla nueva del borrador.
> Ver [`T6_1_INTEGRACION.md`](T6_1_INTEGRACION.md) §1.

Lo que sigue se demuestra **leyendo la definición del índice**, sin ejecutar
nada. El índice no incluye `nodoId` (tema o capítulo), ni `etapa`/`cursoMin`
(grado), ni `institucionId` (colegio), ni un paquete. Por eso, con un motor
**no nulo**:

1. **Colisión entre capítulos.**
   - Dos capítulos del mismo grado con el ejercicio Básico `2x + 3 = 7` y el
     mismo motor.
   - El segundo `INSERT` falla con P2002.
   - Con la política `revertir`, **se rechaza el capítulo entero**. El ejemplo
     es sintético, pero los enunciados simples se repiten entre capítulos.
2. **Plantillas.** Un enunciado de plantilla genérico (`{a}x + {b} = {c}`)
   colisiona con cualquier otra plantilla idéntica de otro capítulo o grado.
3. **Entre grados.** El mismo ejercicio en 1.º y en 2.º colisiona, porque
   `etapa` y `cursoMin` no están en la clave.
4. **Entre colegios (problema que ya existe hoy).**
   - El catálogo propio de un colegio (HITO 4) usa `ambito = MAESTRO` con
     `institucionId = X`.
   - Si ese colegio ya escribió un enunciado igual al de un paquete, **la
     importación de la plataforma falla por datos de un colegio**. Y al revés.
   - Además, el mensaje de la API («Ya existe en el banco un ejercicio con ese
     enunciado…», `app/api/docente/ejercicios/route.ts:216`) le confirma a un
     docente que el contenido existe en otro ámbito.
   - Es la misma fuga que el HITO 1 corrigió para los bancos privados.
5. **Copy-on-write futuro.** Si un clon del colegio conserva el enunciado y
   sigue siendo `ambito = MAESTRO`, colisiona con su fila maestra. Con este
   índice, la copia por colegio es imposible.

**Con `motor = null` no hay colisión**, porque PostgreSQL trata los NULL como
distintos. Pero tampoco hay deduplicación, y esos ejercicios no llegan al
diagnóstico ni a las lecciones. Por eso el riesgo real depende de **N1**.

**Propuesta compatible (B6, NO aplicada; requiere D2 y N1, y aprobación):**

1. **Crear antes de quitar**, como hizo el HITO 1, en su propia migración.
   `CONCURRENTLY` no puede ir dentro de una transacción:

   ```sql
   CREATE UNIQUE INDEX CONCURRENTLY "ejercicios_maestro_unico_v2"
     ON "ejercicios"(COALESCE("institucionId", ''), COALESCE("nodoId", ''), "nivel", "enunciado")
     WHERE "ambito" = 'MAESTRO';
   ```

2. **Comprobar antes** (sólo lectura, la ejecuta una persona autorizada) que
   los datos actuales cumplen la clave nueva. No es automático: hoy dos filas
   con `motor` NULL distinto pueden repetir la clave nueva.

   ```sql
   SELECT COALESCE("institucionId",''), COALESCE("nodoId",''), "nivel", "enunciado", count(*)
   FROM "ejercicios" WHERE "ambito" = 'MAESTRO'
   GROUP BY 1,2,3,4 HAVING count(*) > 1;
   ```

3. **Sólo después, y en otra migración aprobada**, `DROP INDEX "ejercicios_maestro_unico"`.

4. **Ajustar la semilla.** `prisma/seed.ts:338` busca el ejercicio maestro
   **sin filtrar `institucionId: null`**. Podría «adoptar» y reasignar un
   ejercicio del catálogo propio de un colegio. Es un hallazgo previo: no se
   corrige en T5.

### 6.2 Unicidad de `codigo_paquete`

- No se hace única en A.
  - Una restricción global impediría reimportar una versión corregida (N2).
  - Una por `(codigo, sha256)` sería redundante con el sha256.
- La identidad del capítulo es D2. La dirección elegida es el identificador
  oficial del catálogo, que hoy no existe (§6.4).
- `codigo_paquete` **no** sirve como identidad estable:
  - lleva la versión del contrato (`V2_2`);
  - su número de capítulo es una posición;
  - su formato no está confirmado.
- Hoy sólo hay un ejemplo del formato, y T3 lo trata como «no confirmado».

### 6.3 Estabilidad del tema, integridad y aislamiento

- **Identidad del tema.**
  - `NodoConocimiento.clave` es única global y no se reescribe al renombrar,
    así que es estable.
  - Pero la del tema importado tiene que derivarse de un identificador de
    capítulo autoritativo (D2). Si no, puede chocar con claves existentes.
- **Integridad.**
  - Las FK con RESTRICT garantizan que el contenido importado apunta a un
    paquete real.
  - Que un ejercicio y su tema apunten al **mismo** paquete no se puede
    expresar con FK simples. Lo debe garantizar el importador dentro de la
    transacción, y una prueba de T6.
- **Aislamiento.**
  - Lo importado queda con `institucionId = null` y `ambito = MAESTRO`.
  - Hay que fijarlo explícitamente: `Procedimiento.ambito` tiene DEFAULT
    `DOCENTE`, y los temas nacen `BORRADOR` por defecto.
  - Así, sólo un SUPERADMIN lo edita (`puedeEscribirEnInstitucion`) y todos los
    colegios lo leen.
- **Datos existentes.**
  - Ninguna restricción de A afecta a filas existentes.
  - Para B6 y para el CHECK de copy-on-write (§7), antes hay que contar con
    consultas de sólo lectura:
    - los ejercicios `MAESTRO` con `institucionId` no nulo;
    - los duplicados de la clave nueva.
  - Esas consultas no se ejecutaron: T5 no se conecta a ninguna base de datos.
- **Columnas NULL durante el despliegue.** Todas las de A lo son, y deben
  seguir así: el contenido no importado nunca tendrá paquete.

### 6.4 D2 — dirección confirmada y brecha del catálogo

> **Actualización (decisión de Virrey):** D2 está **decidido**.
>
> - Si el catálogo trae `capitulos[]`, se usa el id oficial verificado.
> - Si no, una clave **derivada** determinista `der.<etapa>-<grado>.<rama>.<tema>`,
>   que no es oficial.
>
> El borrador A añade `enum OrigenCapitulo {CATALOGO, DERIVADA}`, la columna
> `paquetes_curriculares.origenCapitulo` (obligatoria en `importado_completo`)
> y el CHECK `paquetes_curriculares_origen_capitulo`, que ata el prefijo `der.`
> a `DERIVADA`. Detalle en [`T6_1_INTEGRACION.md` §10.2](T6_1_INTEGRACION.md),
> y revisión de seguridad de la migración en §10.7. La brecha descrita abajo
> **sigue existiendo en el catálogo**: es la razón del modo derivado.

**Dirección elegida por el equipo:**

- La identidad canónica del capítulo es el **identificador oficial y estable
  del catálogo curricular MINEDU/CNEB** del proyecto.
- Se valida contra el catálogo antes de importar.
- Se usa para identificar el paquete, encontrar el capítulo, detectar
  duplicados y reimportar.
- **Nunca** se genera a partir del título ni de la posición.

**Lo que contiene el catálogo real** (`catalogo_cneb_secundaria_minedu_v2.json`,
leído sin copiarlo; sólo se describe su estructura):

| Ruta | Contenido |
|---|---|
| `$.marco_curricular`, `$.nivel` | Textos del marco y de la etapa |
| `$.ciclos` | Ciclo VI y VII → lista de grados |
| `$.competencias[]` | `id` (4 valores, `COMP_…`, distintos), `nombre`, `capacidades[]`, `desempenos_referenciales_por_grado`, `ramas_afines[]` |
| `$.instrucciones_para_llm_ingesta[]` | 5 instrucciones en prosa |

**Brecha del catálogo (sigue vigente; la cubre el modo derivado de D2):**

1. **El catálogo no tiene capítulos.** No hay ninguna lista ni campo de
   capítulo, unidad o tema, ni ningún identificador por debajo de la
   competencia. El único identificador estable que trae es
   `competencias[].id`, que identifica la **competencia**, no el capítulo.
   - Las apariciones de «capítulo» están sólo en las instrucciones en prosa.
2. **El capítulo pertenece al libro, no al CNEB.**
   - Las instrucciones del catálogo dicen «analiza el capítulo completo del
     libro». El CNEB define competencias, capacidades y desempeños por grado,
     no capítulos.
   - Por eso un identificador «oficial MINEDU» de capítulo no puede salir de
     este catálogo.
   - Ni el paquete ni el catálogo identifican el **libro** de origen. Así, el
     «capítulo 1» de dos libros distintos sería indistinguible.
3. **El contrato v2.2 tampoco tiene campo de capítulo.**
   - El único rastro es el patrón **no confirmado** de `codigo_paquete`
     (`SEC-1-ALG-CAP01-V2_2`), del que T3 deduce un número sólo como
     advertencia (`codigo_paquete_formato_no_confirmado`,
     `capitulo_no_identificado`).
   - El número `CAPnn` es la **posición** del capítulo en el libro: usarlo
     contradice la regla «no deducir de la posición».
   - El sufijo `V2_2` es la versión del **contrato**: si `codigo_paquete`
     entero fuera la identidad, cada versión del contrato crearía otro capítulo.
4. **Un capítulo puede dar varios paquetes.**
   - La instrucción 4 del catálogo pide separar un capítulo con varias
     competencias en varios paquetes JSON v2.2.
   - Por tanto, la identidad del **paquete** no es la del **capítulo**: haría
     falta, como mínimo, `(capítulo, competencia)`. Se cruza con D4.

> **Actualización T6** ([`T6_IMPORTADOR.md`](T6_IMPORTADOR.md) §4): se
> implementó R1, con autorización expresa:
>
> - El contrato tiene `metadata_catalogo.capitulo_id` (opcional para validar,
>   obligatorio para importar).
> - T3 lo valida contra `capitulos[]` cuando el catálogo los trae.
> - El borrador A añade `capituloId`, `version` y `vigente` (§4.1).
>
> El catálogo real **sigue sin `capitulos[]`**, así que la brecha de datos
> sigue abierta y ningún paquete real se puede importar todavía.

**Unicidad y estabilidad:**

- **Verificadas** sólo para `competencias[].id`: son 4 valores distintos.
  - Su estabilidad entre versiones del catálogo **no** se puede verificar: el
    catálogo no trae un campo de versión propio.
- **Para el capítulo no hay nada que verificar**, porque el identificador no
  existe.

**Alternativa determinista propuesta para revisión (no adoptada):**

- **(R1) Recomendada: ampliar el catálogo, cambio del cliente.**
  - El catálogo añade una lista `capitulos[]`, cada uno con:
    - `id` oficial y estable;
    - etapa y grado;
    - rama;
    - `competencia_ids[]`;
    - título;
    - identificador del libro o fuente.
  - El contrato añade un campo `capitulo_id` (p. ej. en `unidad`), que T3
    validaría contra esa lista por coincidencia exacta.
  - Es la única forma de cumplir la dirección elegida tal como está escrita.
  - Requiere: el catálogo ampliado del cliente, una extensión del contrato
    (hoy sería `campo_desconocido`) y un cambio en T3, fuera de este alcance.
- **(R2) Provisional, sólo si el cliente la acepta expresamente.**
  - Identidad compuesta **sólo de campos validados**:
    `(etapa del catálogo, grado, rama, competencia_id, número CAPnn de codigo_paquete)`,
    sin el sufijo de versión.
  - Es determinista, pero tiene tres debilidades:
    - el número es una posición en el libro;
    - el formato del código no está confirmado;
    - no distingue entre libros.
  - **No cumple** la dirección elegida. Se documenta sólo como opción a revisar.

**Correspondencia con `NodoConocimiento.clave` (la forma no depende de R1/R2; su valor sí):**

- `clave = "cneb:" + <identificador canónico normalizado>`. El espacio de nombres
  `cneb:` no lo usa la semilla, cuyas claves son `aritmetica`,
  `fracciones.suma`…
- **No** se usa `claveUnica()` (`lib/docente/curriculo.ts`). Ese ayudante deriva
  la clave del **título** y añade `-2`, `-3`… si choca. Para la identidad
  canónica, una colisión es un **error**, no un sufijo.
- Con varios paquetes por capítulo (D4), queda pendiente si hay un tema por
  capítulo o uno por `(capítulo, competencia)`.

**Uso previsto una vez exista el identificador:**

| Uso | Regla | Estado |
|---|---|---|
| Unicidad del paquete | sha256 único entre IMPORTADO (A, sin cambios) **más** «un paquete vigente por `(capituloId, competenciaId)`» | La segunda parte espera a **N2** (qué es «vigente») y **D4** |
| Búsqueda del capítulo | `NodoConocimiento.clave = "cneb:" + capituloId` | Espera al identificador (R1/R2) |
| Detección de duplicados | Archivo idéntico → sha256 (confirmado). Mismo capítulo y competencia con otro sha256 → es una reimportación, no un duplicado. | — |
| Reimportación | Encontrar el paquete y el tema vigentes por la identidad; qué hacer con ellos | **N2**. Hasta entonces, rechazar. |

**Cambios en los borradores:**

- **Ninguno.** El catálogo no respalda una columna de capítulo, así que
  `A_schema_prisma.diff` y `A_paquetes_curriculares.sql` no cambian.
- `codigoPaquete` sigue sin ser único.
- B2 (§4.3) muestra la forma que tendría `capituloId` si R1 se aprueba.

## 7. Hito 3 — diseño (no implementado)

**Copy-on-write (IC: «se clona… vinculándolo a su institucion_id y origen_maestro_id»).**

- **Columna:** `origenMaestroId TEXT NULL` → la misma tabla, en `ejercicios`,
  `procedimientos` y, si se edita el guion del tema, `nodos_conocimiento`.
- **Unicidad:** `UNIQUE (origenMaestroId, institucionId)`. Es parcial si
  «Restaurar» archiva en lugar de borrar.
- **El CHECK de EP es incompatible con los datos actuales.**
  - EP pide «fila maestra = ambos NULL; clon = ambos obligatorios», es decir,
    institución ⇒ origen.
  - Pero hoy existen filas con `institucionId` y **sin** origen: el currículo
    propio de cada colegio (HITO 4).
  - El CHECK compatible es `origenMaestroId IS NULL OR institucionId IS NOT NULL`.
  - Que el origen sea una fila maestra del mismo tema no se puede comprobar con
    un CHECK, que no ve otras filas. Necesitaría un trigger o la aplicación.
- **«Restaurar versión original».**
  - EP propone borrar el clon.
  - Pero el historial apunta al ejercicio con **SET NULL**
    (`RegistroProgreso`, `RespuestaDiagnostico`, `SesionTutoria`): borrar el
    clon dejaría esos registros sin referencia.
  - El código ya prefiere archivar cuando hay actividad (`ActividadContenido`).
  - Recomendación: archivar el clon (`estado = ARCHIVADO`) y que la lectura
    ignore los clones archivados. Las tareas no se ven afectadas, porque llevan
    su copia congelada en `TareaEjercicio`.
- **Lectura:** la consulta de EP (clon del colegio, o si no la maestra mediante
  `NOT EXISTS`) necesita un índice `(origenMaestroId, institucionId)`.
- **¿Trigger?** No se recomienda para clonar.
  - La BD no sabe qué colegio ni qué rol tiene la sesión, salvo con un `SET
    LOCAL` por transacción, que es frágil con el pooler de Supabase en modo
    transacción.
  - Prisma no vería la fila clonada, y la lógica quedaría oculta y difícil de
    probar.
  - Alternativa: clonar en la aplicación dentro de `prisma.$transaction`, con
    las restricciones anteriores y, como mucho, un trigger **sólo de
    verificación** para el invariante del mismo tema.
  - No se crea ningún trigger sin aprobación explícita.
- **Choque con `ejercicios_maestro_unico`:** §6.1, caso 5. Antes de
  copy-on-write hay que resolver B6.
- **Roles:** DIRECTOR y DOCENTE ya existen. Falta la activación por unidad
  (`institucion_temas`, §4.5) y la regla «sólo los docentes del colegio editan
  o restauran sus clones», que encaja con `puedeEscribirEnInstitucion`.
- **Marca del colegio:** las columnas de color, todas NULL (§4.5). El logo ya existe.
- **Copia actual:** `POST /api/docente/ejercicios/[id]/copiar` copia al **banco
  privado del docente** (`ambito DOCENTE`, `metadatos.copiadoDe`). Es por
  docente, no por colegio, y no oculta el original. **No** es el copy-on-write
  de IC, aunque se puede reutilizar como patrón.

## 8. Migración, reversión y prerrequisitos de T6

**Para adoptar A (en T6, con aprobación):**

1. `git apply ingesta/bd_t5/A_schema_prisma.diff`.
2. Copiar el SQL a `prisma/migrations/<fecha>_t5_paquetes_curriculares/migration.sql`.
3. `prisma migrate dev` **sólo** contra una base local desechable. Comprobar que
   no detecta deriva por el índice parcial ni por los CHECK.
4. Probarlo en staging. Recién entonces, el despliegue normal.

**Reversión:**

- Antes de importar nada: `DROP` de las tres FK, de las cinco columnas nuevas,
  de la tabla y del enum.
  - Esto es destructivo, así que sólo se documenta aquí y **no** se incluye
    como archivo.
- Después de importar: **no revertir el esquema**. Hay que desactivar el
  importador y corregir hacia delante.
  - RESTRICT impide perder la procedencia por accidente.

**Prerrequisitos de T6** (estado tras T6: ver `T6_IMPORTADOR.md` §12):

1. El **identificador oficial de capítulo** en el catálogo (D2: dirección
   elegida, pero el catálogo no lo tiene, §6.4). Respuestas a **N1** y **N2**,
   y a D4 para los capítulos con varias competencias.
2. La aprobación de la propuesta A, y de B6 si N1 da un motor no nulo.
3. Que la instanciación de plantillas acepte listas de valores (§4.2).
4. Elegir el destino de los métodos (§4.4).
5. Python en el servidor de despliegue (bloqueo de T4, `PUENTE_T4.md` §9).
6. Confirmar la exposición de la Data API de Supabase (§4.1).

## 9. Pruebas realizadas (sin base de datos)

| Comprobación | Resultado |
|---|---|
| `prisma validate` del esquema actual (URL de marcador, sin `.env`, sin conexión) | Válido |
| `prisma validate` del esquema con la propuesta A (copia temporal) | Válido |
| `prisma migrate diff --from-schema-datamodel … --to-schema-datamodel … --script` (sin conexión) | Generó las secciones 1–6 del borrador |
| `git apply --check` del diff sobre `schema.prisma` | Se aplica limpio |
| `ingesta/tests/test_borrador_bd_t5.py` | 6 pruebas: no está en el historial ejecutable; no es destructivo; sólo añade columnas NULL y FK RESTRICT; los índices únicos sólo tocan la tabla nueva; el diff sólo añade; el SQL y el esquema coinciden. Además se verificó que el test detecta DROP, NOT NULL, CASCADE, UPDATE y un índice único sobre una tabla existente. |
| `prisma generate` del esquema actual (sin cambios), `npm run typecheck`, suite Python completa y regresiones QA | Ver el informe de la tarea |
| `prisma migrate diff --from-migrations` (deriva entre el historial y el esquema) | **No ejecutado:** necesita una base auxiliar (shadow DB) |
| Consultas de §6.1 y §6.3 sobre los datos reales | **No ejecutadas:** necesitan acceso a la BD |

## 10. Lo que T5 NO hizo

- No modificó `prisma/schema.prisma` ni `prisma/migrations/`.
- No ejecutó `migrate dev`, `migrate deploy`, `db push`, `db pull`,
  introspección, la semilla ni SQL alguno.
- No se conectó a ninguna base de datos ni leyó credenciales.
- No tocó `ejercicios_maestro_unico` ni ningún otro índice.
- No creó triggers, funciones ni políticas RLS.
- No implementó el importador (T6), ni copy-on-write, ni la activación por
  colegio, ni la marca del colegio, ni el login.
- No resolvió D1–D8 ni N1–N2.
- No corrigió el hallazgo previo de `prisma/seed.ts:338`; sólo lo documenta.
- No modificó pruebas ni código de T1–T4.
