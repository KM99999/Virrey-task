# T6 — Importador curricular transaccional (núcleo)

> **Estado:** el núcleo está implementado y probado **sin base de datos**: con un
> almacén en memoria, un adaptador Prisma con transacción falsa y el validador
> Python real. **No** hay botón, ruta API, semilla ni cambio de autenticación
> (eso es T7).
>
> **No se conectó a ninguna base de datos ni se aplicó ninguna migración.**
> `prisma/schema.prisma` y `prisma/migrations/` no cambian. El esquema que el
> importador necesita está en el borrador `ingesta/bd_t5/`, ampliado en T6.
>
> **Identidad del capítulo (D2), decidida por Virrey:** con el catálogo real,
> que no tiene `capitulos[]`, la unidad se identifica con una clave **derivada**
> determinista (`der.…`, no oficial). Ver §4 y `T6_1_INTEGRACION.md` §10.2.
>
> **Motores (decisión del cliente, T6.2):** los paquetes usan los cinco ids
> canónicos (`lineales` como alias). `algebra_simbolica_v1` era ilustrativo y se
> rechaza. Un paquete con `tiene_motor: false` y `motor_id: null` se importa con
> normalidad. Ver §6 y `T6_2_INTEGRACION_BD.md` §2.
>
> El resto de bloqueos está en §12.
>
> **T6.1** ([`T6_1_INTEGRACION.md`](T6_1_INTEGRACION.md)) resolvió B6: los
> ejercicios se reconcilian entre versiones. También añadió la comprobación
> estricta de SVG y corrigió dos defectos (`omitir_items` en una corrección y
> los pasos del motor). Este documento ya refleja esos cambios.

Documentos de partida:

- [`T6_PREPARACION.md`](T6_PREPARACION.md)
- [`ESQUEMA_BD_T5.md`](ESQUEMA_BD_T5.md)
- [`CONTRATO_V2_2.md`](CONTRATO_V2_2.md)
- [`PUENTE_T4.md`](PUENTE_T4.md)

---

## 1. Arquitectura

```
lib/ingesta/
  importador.ts            importarPaqueteCurricular(): la secuencia (§2). Sin Prisma ni Next.
  importacion-tipos.ts     tipos, códigos de resultado y el PUERTO AlmacenImportacion
  lectura.ts               lectura estructural (zod) de los MISMOS bytes que validó T3
  identidad.ts             D2/D4: (capitulo_id, competencia_id) → clave cneb:…
  motores.ts               N1: motor_id → enum Tema (sólo correspondencias inequívocas)
  mapeo.ts                 paquete → filas de la app (pura), con los esquemas zod de la app
  reconciliacion.ts        T6.1 · B6: ejercicios de la versión nueva frente a los de la unidad (pura)
  svg.ts                   T6.1: comprobación estricta de `grafico_svg` (lista blanca, < 5 KB)
  almacen-prisma.ts        adaptador del puerto sobre una transacción interactiva de Prisma
  importador-servidor.ts   cableado de servidor ("server-only"): validador T4 + adaptador
```

**Punto de entrada:**

```ts
import { importarPaqueteCurricularServidor } from "@/lib/ingesta/importador-servidor";

const r = await importarPaqueteCurricularServidor(textoJson, contexto, clientePrisma, opciones?);
// r.estado: "importado" | "duplicado" | "rechazado" | "fallido"
```

Decisiones de diseño:

- **Puerto y adaptador.** El importador sólo habla con `AlmacenImportacion`.
  Por eso se prueba entero sin base de datos (§10) y no depende del cliente
  Prisma global.
- **El cliente Prisma lo pasa quien llama.** Debe ser el generado DESPUÉS de
  migrar el borrador. El cliente actual **no encaja** en
  `ClientePrismaImportacion`, y `qa/ingesta-tipos-prisma.mjs` lo comprueba (es
  el control negativo). Así, nadie puede usarlo por error contra una base sin
  migrar.
- **`schema.prisma` no cambia.** `vercel-build` ejecuta `migrate deploy`; si
  el esquema cambiara sin su migración aprobada, el despliegue quedaría
  roto o incoherente. La adopción del borrador es T7, con aprobación.
- **Sólo servidor.** `importador-servidor.ts` importa `server-only`. El
  validador Python se lanza sin `shell` (T4).

## 2. Secuencia de importación

`importarPaqueteCurricular(entrada, contexto, deps, opciones)`:

| # | Paso | Si falla |
|---|---|---|
| 1 | Opciones válidas; contexto: `rol = SUPERADMIN`, `institucionId = null`, `usuarioId` con formato seguro | `configuracion_invalida`, `no_autorizado`, `contexto_invalido`. No se registra nada. |
| 2 | Entrada como texto o bytes (no un objeto). Tamaño ≤ `maxBytes`. sha256 de los bytes exactos. | `entrada_invalida`, `entrada_demasiado_grande` |
| 3 | ¿Ya hay un IMPORTADO con ese sha256? | `duplicado` / `paquete_ya_importado`. No escribe. |
| 4 | Validación T1–T3 por el puente T4, **fuera** de la transacción | `validacion_no_disponible`. Si es reintentable (ocupado, tiempo), no se registra. |
| 5 | El sha256 del informe = el de los bytes | `sha256_discrepante` |
| 6 | `importable` y, con `revertir`, `ok` | `validacion_con_errores`, con los hallazgos T1–T3 y sus rutas |
| 7 | Lectura estructural de los mismos bytes; sólo catálogo maestro | `estructura_invalida`, `institucion_no_admitida` |
| 8 | Identidad (§4) y motor (§6) | `catalogo_desconocido`, `capitulo_id_ausente`, `capitulo_id_discrepante`, `capitulo_no_verificado`, `capitulo_no_derivable`, `competencia_no_identificada`, `motor_sin_correspondencia`, `motor_incoherente` |
| 9 | Correspondencia pura con los modelos (§3) | `excede_limite_app`, `ejercicio_no_valido_app`, `motor_no_reproduce`, `enunciado_repetido`, `svg_inseguro`, `svg_no_soportado`, `etapa_no_admitida`, `grado_no_admitido` |
| 10 | **Una** transacción (§7) | `colision_clave_tema`, `colision_ejercicio_maestro`, `ejercicio_archivado_fuera_de_ingesta`, `omision_en_correccion`, `estado_inconsistente`, `conflicto_concurrente` (reintentable), `error_base_datos` |
| 11 | Fuera de la transacción: registrar el intento RECHAZADO o FALLIDO | Si el registro también falla, se devuelve el motivo original. |

El resultado (`ResultadoImportacion`) lleva:

- `estado`, `codigo` y `mensaje`;
- `paqueteId`, `sha256`, `identidad`, `version`, `versionAnteriorId` y `motor`;
- los conteos;
- `errores` y `advertencias`, con su ruta JSONPath y su componente (T1, T2, T3
  o T6);
- `reintentable`.

## 3. Correspondencia con los modelos

Cada fila se comprueba con los **mismos** esquemas zod del editor de la app
(`temaSchema`, `procedimientoSchema`, `ejercicioSchema`) y con
`validarEjercicio`. Así, lo importado se puede volver a editar y guardar, y
**nada se trunca**: lo que no cabe es un error con su ruta.

| Paquete v2.2 | Modelo | Detalle |
|---|---|---|
| fila del paquete | `PaqueteCurricular` (borrador) | sha256, `capituloId`, `competenciaId`, `version`, `vigente`, identificación CNEB, `motorId`/`motor`, resumen e informe (sin contenido) |
| `unidad` | `NodoConocimiento` | `clave = cneb:<capitulo_id>:<competencia_id>`, `titulo = unidad.tema`, `etapa`, `cursoMin = grado`, `motor`, `materiaId` (`MAT`), `paqueteId`, `institucionId = null` |
| `metodos[]` | `Procedimiento` `METODO` | Un paso: `escribe = formula_katex`, `explica = locucion_avatar`. `descripcion = explicacion_avatar`, `ejemplo = ejemplo_katex`. |
| `procedimientos[]` | `Procedimiento` `PROCEDIMIENTO` | Pasos ordenados por `orden`. `ahora_tu` pasa a ser la única pregunta. `capacidadCneb`. Los títulos de los pasos van en `metadatos.ingesta`. |
| `ejercicios[]` | `Ejercicio` | `nivel` según la dificultad. Las plantillas pasan a **parámetros de lista** (§3.1). `respuestaCorrecta` es la que fija `validarEjercicio` (la de la 1.ª combinación en una plantilla). `capacidadCneb`. `formula_katex` y `locucion_avatar` van en `metadatos` (D1). `pasos`: los del motor determinista, igual que el editor (T6.1). En una corrección, la MISMA fila se reutiliza o se actualiza (§5). |
| pertenencia (T6.1) | `PaqueteEjercicio` (borrador) | Una fila por ejercicio y versión: `accion`, `versionEjercicio` y la copia exacta de lo importado (`contenido`) |

Reglas comunes a todo lo importado:

- `institucionId = null` y `ambito = MAESTRO`.
- `origen = DETERMINISTA`, `verificado`/`validado = true`.
- `estado`: `estadoInicial` en una unidad nueva; en una corrección, el estado
  de la unidad.

### 3.1 Plantillas con variables de lista (compatible)

`lib/docente/parametros.ts` y `curriculo.ts` aceptan ahora **dos** formas:

- **rango**, sin cambios: `{nombre, min, max, paso?, excluir?}`;
- **lista**, nueva: `{nombre, valores: number[]}`, de 1 a 100 valores
  finitos. Se conserva el orden declarado y se quitan los repetidos.

Los mensajes de error de la forma de rango son idénticos a los de antes, y
`qa/ingesta-t6-preparacion.mjs` lo fija. El editor de la app todavía no
**edita** listas: lo hará T7.

## 4. Estrategia de identidad (D2, D4)

> **D2 (Virrey).** El modo lo decide el catálogo (`catalogo.capitulos` del
> informe T3):
>
> - **con** `capitulos[]`, se aplica lo que sigue (id oficial verificado,
>   `origenCapitulo = CATALOGO`);
> - **sin** `capitulos[]`, `capitulo_id` = clave derivada
>   `der.<etapa>-<grado>.<rama>.<tema>` (`origenCapitulo = DERIVADA`), y el
>   `capitulo_id` declarado sólo se guarda como «declarado»;
> - con un informe que no lo diga, `catalogo_desconocido`.
>
> Una unidad que ya exista con clave derivada no se duplica al llegar con id
> oficial: `unidad_con_clave_derivada`. Algoritmo completo en
> `T6_1_INTEGRACION.md` §10.2.

- **Unidad = (`capitulo_id`, `competencia_id`).**
  - `capitulo_id` es `metadata_catalogo.capitulo_id`. Es un campo nuevo del
    contrato, opcional para validar y **obligatorio para importar**.
  - T3 lo verifica contra `capitulos[]` del catálogo: el id existe, el
    capítulo incluye esa competencia y, si los declara, el grado y la rama
    coinciden.
  - `competencia_id` es el `id` del catálogo que T3 resuelve por nombre exacto.
- **Nunca se deduce.** No sale del título, de la posición, de `CAPnn` de
  `codigo_paquete` ni de `claveUnica()`. Si falta, es `capitulo_id_ausente`;
  si no está verificado, `capitulo_no_verificado`.
- **D4.** Un capítulo con varias competencias llega en paquetes separados.
  Cada uno es **otra unidad**, con su tema y sus versiones. Nunca se fusionan.
- **Propiedad.** Sólo se reutiliza un tema que el importador creó
  (`institucionId = null` y `paqueteId` no nulo). Si existe un tema con esa
  clave que sea de un colegio, de un docente o de la semilla, el resultado es
  `colision_clave_tema` y el tema no se toca. Ese es justo el caso que
  `prisma/seed.ts:338` no controla (no se corrigió la semilla).
- **Forma propuesta del catálogo:** ver `CONTRATO_V2_2.md`, «Extensión D2».
  Los ids de capítulo de las pruebas son **sintéticos** (`SINT-CAP-07`).

> **Catálogo real sin `capitulos[]`:** T3 emite la advertencia
> `capitulo_no_verificable` y `catalogo.capitulos = false`. Antes de la
> decisión de Virrey el importador rechazaba el paquete
> (`capitulo_no_verificado`); ahora lo importa con clave **derivada**. Lo fija
> la prueba de punta a punta (§11, parte I), y la parte L prueba el algoritmo.

## 5. Versionado (N2)

Cada fila IMPORTADO de `paquetes_curriculares` es una **versión inmutable**.

1. La versión nueva se crea con `vigente = false` y `version` igual al
   máximo + 1.
2. Su contenido se crea colgando de **ella**.
3. Los **procedimientos** de la versión anterior se **archivan**
   (`estado = ARCHIVADO`, `estadoAntesDeArchivar` y `archivadoEn`). Sólo se
   tocan filas con ese `paqueteId` **y** del catálogo maestro.
4. Los **ejercicios** se **reconcilian** (T6.1, B6; detalle en
   `T6_1_INTEGRACION.md` §1). Un ejercicio es la **misma fila** en todas las
   versiones de su unidad:
   - si es idéntico, se reutiliza;
   - si cambia, se edita como en el editor (con `ejercicio_versiones` si cambia
     la respuesta o las pistas);
   - si la versión anterior de la ingesta lo había archivado, se reactiva;
   - si la versión nueva ya no lo trae, se archiva, con
     `metadatos.ingestaArchivo.estadoAntesDeArchivar`.

   `paquete_curricular_ejercicios` guarda qué ejercicios forman cada versión y
   la copia exacta de su contenido. Nada se borra.
5. La anterior pasa a `vigente = false` y recibe `reemplazadoEn`.
6. La nueva pasa a `vigente = true`, como **último** paso antes de la
   auditoría.
7. Una corrección no puede omitir ítems (`omitir_items`): si lo hiciera, su
   contrapartida válida se archivaría sin que nadie lo decidiera
   (`omision_en_correccion`).

Todo ocurre en la misma transacción. Si falla cualquier paso, la versión
vigente sigue siendo la anterior y su contenido queda intacto (probado en §10,
D, incluido un fallo después de archivar).

Otras reglas:

- Re-importar los bytes de una versión antigua da `duplicado`: no la reactiva.
- Volver a una versión antigua exige importar un archivo nuevo.
- El tema se reutiliza y toma el título de la versión nueva.
- Una corrección hereda el estado de la unidad: si estaba PUBLICADO, la
  versión nueva entra publicada, sin dejar hueco.

## 6. Correspondencia de motores (N1) y entradas sin resolver

`lib/ingesta/motores.ts` admite los cinco ids **canónicos** que confirmó el
cliente (el enum `Tema` en minúsculas) y el alias `lineales`:

| `motor_id` | Motor (`Tema`) | Fuente |
|---|---|---|
| `ecuaciones_lineales`, `lineales` | `ECUACIONES_LINEALES` | enum `Tema` y `TEMAS_LECCION.clave` |
| `derivadas` | `DERIVADAS` | ídem |
| `factorizacion` | `FACTORIZACION` | ídem |
| `fracciones` | `FRACCIONES` | ídem |
| `aritmetica` | `ARITMETICA` | ídem |

Reglas:

- Sin coincidencias aproximadas: `Lineales` o `lineal` se rechazan.
- Un id que apuntara a dos motores haría fallar la carga del módulo.
- `tiene_motor = false` (con `motor_id = null`) importa la unidad **sin**
  motor (`motor = null`). La validación T1–T3 es la misma; sólo no habrá
  corrector interactivo en tiempo de ejecución.
- `tiene_motor = true` sin `motor_id`, o `tiene_motor = false` con un
  `motor_id`, es `motor_incoherente`. Un id no admitido es
  `motor_sin_correspondencia`. Los mensajes listan los ids admitidos y la forma
  «sin motor», sin repetir el valor recibido.
- Con motor, cada ejercicio debe quedar `verificado` por el motor de la app
  (`motor_no_reproduce` si no).

**Resuelto por el cliente (T6.2):** `algebra_simbolica_v1` era ilustrativo y
**no** se asigna a ningún motor (`MOTORES_EXTERNOS_RECHAZADOS`).
`CORRESPONDENCIAS_AUTORIZADAS` sigue vacía. La tabla completa está probada en
`qa/ingesta-importador.mjs` M, y con el ejemplo real del cliente en M2.

## 7. Comportamiento transaccional

- **Una** transacción interactiva de Prisma, con `maxWait` de 10 s y `timeout`
  de 30 s.
  - Contiene sólo escrituras de base de datos.
  - La validación Python (lenta) va **antes**, fuera de la transacción.
- **Bloqueo por unidad.**
  - Al empezar: `pg_advisory_xact_lock(hashtextextended(<clave>, 0))`, con la
    clave como parámetro (`$executeRaw` con plantilla).
  - Dos importaciones de la misma unidad se serializan: la segunda ve la
    versión de la primera y crea la siguiente.
  - El bloqueo se libera solo al confirmar o revertir.
- **Garantía dura.** Los índices únicos parciales del borrador:
  - sha256 único entre IMPORTADO;
  - una vigente por unidad;
  - versión única por unidad;
  - `clave` del tema.

  Aun sin el bloqueo, nunca hay dos vigentes: la segunda transacción falla con
  `conflicto_concurrente` (reintentable). Probado en §10, E.
- **Errores.**
  - El adaptador traduce `P2002` a una restricción conocida.
  - Cualquier otro error se convierte en `error_base_datos`, **sin** el
    mensaje original, que podría contener datos o la URL.
- **Fuera de la transacción.** El registro RECHAZADO o FALLIDO va aparte, para
  que la reversión no lo borre.
- **D6, política de lote.**
  - Por defecto es `revertir`: un error en cualquier ítem rechaza el paquete
    entero.
  - Con `omitir_items`, se importa sin los ítems que T3 marcó inválidos y se
    cuentan en `conteos.omitidos`.

## 8. Duplicados

| Caso | Resultado |
|---|---|
| Mismos bytes ya IMPORTADO | `duplicado`. No valida ni escribe. |
| Mismos bytes a la vez | Uno `importado` y el otro `duplicado`, por el índice sha256 (probado). |
| Misma unidad, otros bytes | Versión nueva (§5) |
| Mismo capítulo, otra competencia | Otra unidad (D4) |
| Mismo título, otro capítulo | Otra unidad (el título no identifica) |
| Dos ejercicios iguales (nivel + enunciado) en un paquete | `enunciado_repetido`, antes de la transacción |
| Ejercicio con motor igual a otro maestro (semilla u otra unidad) | `colision_ejercicio_maestro`, con su ruta. No se toca el existente. |
| Ejercicio igual al de la versión anterior de la MISMA unidad | Se reutiliza la misma fila (T6.1). Ya no choca con su copia archivada. |
| Ejercicio igual a uno de un colegio | Se importa: son ámbitos distintos y el del colegio no se toca. |

## 9. Controles de seguridad

**Implementados y probados sin base de datos:**

- Sólo `SUPERADMIN` sin colegio. El contexto lo construye el servidor; un
  contexto con colegio se rechaza.
- `usuarioId` con un patrón seguro.
- Sólo catálogo maestro (`es_catalogo_maestro = true`,
  `institucion_id = null`).
- Los tipos `Datos*` **no** tienen `institucionId` ni `ambito`. El adaptador
  fija `institucionId = null` y `ambito = MAESTRO` en cada escritura y en cada
  filtro de archivo, así que ni el paquete ni quien llama pueden cambiar la
  propiedad.
- No hay escrituras entre colegios: nunca se adopta ni se modifica un tema o
  un ejercicio ajeno, y un choque es un error.
- Límites:
  - `maxBytes` ≤ 2 MiB;
  - los límites zod de la app;
  - el tope de valores de lista;
  - los límites del puente T4 (tiempo, salida, concurrencia).
- Python sin `shell` y aislado (`-I`), con un entorno mínimo (T4).
- Sin contenido del paquete en mensajes, registros ni auditoría: sólo códigos,
  rutas, conteos y el sha256.
- Los errores de base de datos no propagan su mensaje.
- `grafico_svg` (T6.1): lista blanca estricta y rechazo, menos de 5 KB, sin
  scripts, eventos, referencias externas, DOCTYPE ni entidades
  (`svg_inseguro`).
- Una versión nueva sólo reutiliza, edita o archiva ejercicios importados por
  **su** unidad (T6.1). Nunca toca los de la semilla, los de un colegio ni los
  de otra unidad.

**Preparados en el borrador SQL, NO activos** (no hay migración aplicada):

- `paquetes_curriculares` con RLS activada **sin políticas** (denegar por
  defecto), más `REVOKE ALL` a `anon` y `authenticated` si existen.
- Limitación: el rol que usa Prisma debe ser el **dueño** de la tabla o tener
  `BYPASSRLS`. Si no, RLS también le bloquea. Hay que verificarlo en staging.
- CHECKs:
  - `importado_completo`, que incluye `capituloId`, `competenciaId`,
    `version` y `tema`;
  - `vigente_importado`;
  - `version_positiva`;
  - `capitulo_formato`.

**Propuestos para T7:**

- Ruta o acción con `exigirSuperadmin()`.
- Límite de tamaño en el cuerpo de la petición.
- Limitación de frecuencia.
- Registro de auditoría visible.

## 10. Configuración

Opciones (`OPCIONES_POR_DEFECTO`):

| Opción | Por defecto | Valores |
|---|---|---|
| `politicaLote` | `revertir` | `revertir`, `omitir_items` (D6) |
| `modo` | `predeterminada` | `predeterminada`, `estricta` (T4) |
| `maxBytes` | 2 MiB | 1 KiB – 2 MiB |
| `estadoInicial` | `BORRADOR` | `BORRADOR`, `PUBLICADO` (N3) |
| `codigoMateria` | `MAT` | `[A-Za-z0-9_-]{2,24}` |

El validador usa las variables `INGESTA_*` de T4 (`PUENTE_T4.md`).
Con `INGESTA_CATALOGO_CNEB` apuntando a un catálogo **con** `capitulos[]`, las
unidades usan el id oficial. Sin él, la clave derivada (D2).

## 11. Cómo ejecutar las pruebas

Ninguna necesita una base de datos.

```bash
npm run typecheck
npm run qa:ingesta-importador     # 228 comprobaciones (A–L)
npm run qa:ingesta-tipos-prisma   # borrador → prisma generate (URL de marcador) → tsc
npm run qa:ingesta-puente
node --experimental-strip-types --no-warnings qa/ingesta-t6-preparacion.mjs
cd ingesta && ../.venv/Scripts/python.exe -m pytest -q   # incluye tests/test_capitulo_t6.py
```

Qué prueba cada parte de `qa/ingesta-importador.mjs`:

| Parte | Con qué | Qué prueba |
|---|---|---|
| A–G, J | Almacén **en memoria** (`qa/ingesta-almacen-memoria.mjs`) + validador **falso** | Lógica: rechazos, identidad, versiones, atomicidad (fallos inyectados en cada operación), concurrencia con y sin bloqueo, propiedad, motor y la reconciliación de ejercicios de B6 (J). **Simula** las restricciones únicas y el aislamiento de PostgreSQL. |
| K | Funciones puras | Comprobación estricta de SVG (29 rechazos, 2 válidos) y su efecto en el importador |
| H | Adaptador Prisma con transacción **falsa** | Qué filtros y qué datos se envían: el SQL del bloqueo parametrizado, `MAESTRO` en escrituras y archivo, la traducción de P2002 y que no se filtran mensajes. **No** prueba PostgreSQL. |
| I | Puente T4 + **Python real** + almacén en memoria | Punta a punta con catálogo y paquetes **sintéticos**: importación válida (sin motor y con `lineales`); competencia desconocida, respuesta incorrecta (T1), LaTeX inválido (T2), combinación de plantilla que falla, capítulo ausente, desconocido o de otra competencia; catálogo sin `capitulos[]` → clave derivada (D2) |
| L | Funciones puras + almacén en memoria + validador falso | D2 (Virrey): clave derivada (normalización, longitud y sufijo hash, errores), modos catálogo/derivado/desconocido, `der.` reservado, `unidad_con_clave_derivada`, cambio de tema → otra unidad; garantías N2; lista exacta de motores y alias `lineales` |

`qa/ingesta-tipos-prisma.mjs` aplica el diff del borrador a una **copia** del
esquema y genera el cliente en `node_modules/.cache` con una URL de marcador.
Comprueba que ese cliente encaja en `ClientePrismaImportacion` y que el actual
no.

**No hay pruebas de integración con PostgreSQL real.** Antes de activar el
importador, hay que verificar en una base desechable o en staging:

1. el formato real de `meta.target` de P2002 en los índices parciales;
2. `pg_advisory_xact_lock` vía `$executeRaw` con el pooler de Supabase en modo
   transacción;
3. RLS y propiedad de la tabla;
4. los CHECKs.

## 12. Dependencias de datos del cliente (bloqueos)

| # | Bloqueo | Efecto hoy |
|---|---|---|
| 1 | ~~**D2:** el catálogo no tiene `capitulos[]` con ids oficiales~~ | **Decidido por Virrey:** se importa con clave derivada no oficial (`T6_1_INTEGRACION.md` §10.2). Un catálogo con ids oficiales sigue siendo deseable. |
| 2 | ~~**N1:** el `motor_id` del cliente (`algebra_simbolica_v1`) no tiene correspondencia~~ | **Decidido (T6.2):** era ilustrativo; los paquetes usarán los cinco ids canónicos o `tiene_motor: false`. |
| 3 | ~~**B6:** `ejercicios_maestro_unico` no excluye ARCHIVADO~~ | **Resuelto en T6.1** sin tocar el índice: los ejercicios se reutilizan entre versiones. Falta verificarlo en una base real (`T6_1_INTEGRACION.md` §5). |
| 4 | Aprobación del borrador A ampliado + migración | El adaptador no se puede usar contra la base actual. |
| 5 | `grafico_svg` sin destino (el almacén de imágenes sólo admite PNG/JPEG/WebP) | Un SVG peligroso se rechaza con `svg_inseguro`; uno seguro, con `svg_no_soportado`. La propuesta de destino está en `T6_1_INTEGRACION.md` §2.3. |
| 6 | Python en el servidor de despliegue (T4) | Sin él, `validacion_no_disponible`. |
| 7 | D6 (política de lote) y N3 (estado inicial) | Se usan los valores seguros: `revertir` y `BORRADOR`. |

## 13. Pendiente para T7

> **T7:** las rutas protegidas de previsualizar/importar, la bandera, la
> auditoría y la protección de la semilla están en `T7_IMPORTACION_ADMIN.md`.
> Siguen pendientes la adopción del esquema, el servicio de Python, la interfaz
> y el resto de esta lista.

- Adoptar el borrador A con aprobación:
  1. `git apply` del diff;
  2. migración en `prisma/migrations/`;
  3. probar en una base desechable y en staging (§11);
  4. confirmar la propiedad de la tabla frente a RLS.
- Ruta o acción de servidor con `exigirSuperadmin()` que lea el archivo, lo
  limite por tamaño y llame a `importarPaqueteCurricularServidor` con el
  cliente Prisma real.
- Interfaz de administración:
  - subir el archivo;
  - ver el informe con sus rutas;
  - el historial de versiones;
  - publicar lo importado en BORRADOR.
- Que el editor edite los parámetros de lista.
- Resolver el destino del SVG y las correspondencias N1 cuando el cliente
  responda (B6 quedó resuelto en T6.1).
- El transporte remoto hacia el servicio de validación en Python
  (`T6_1_INTEGRACION.md` §4).
- Pruebas de integración con PostgreSQL real.
