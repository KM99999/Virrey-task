# T6.1 — Preparación para la integración y resolución de bloqueos

> **Alcance:** bloqueos técnicos de T6 que se pueden resolver **sin datos del
> cliente y sin base de datos**. No implementa T7: no hay botón, ruta API, cambio
> en la semilla ni en la autenticación.
>
> **No se conectó a ninguna base de datos, no se aplicó ninguna migración y no
> se desplegó nada.** `prisma/schema.prisma` y `prisma/migrations/` no cambian.
> Los cambios de base de datos siguen siendo un **borrador** en `ingesta/bd_t5/`.
>
> **Estado al cerrar T6.1:**
>
> | Bloqueo | Estado |
> |---|---|
> | B6 (unicidad de ejercicios entre versiones) | ✅ **Resuelto en el código.** Probado con el almacén en memoria y la transacción falsa de Prisma. Falta verificarlo en una base real (§5). |
> | `omitir_items` en una corrección | ✅ Encontrado en esta revisión y corregido. Archivaba sin aviso la versión válida anterior (§1.6). |
> | Pasos del motor en los ejercicios importados | ✅ Corregido. Se guardaban vacíos; ahora se calculan igual que en el editor (§1.6). |
> | SVG | 🟡 Hay comprobación estricta implementada (rechaza lo peligroso). **Sigue sin destino de almacenamiento:** necesita aprobación (§2). |
> | Correspondencia de `algebra_simbolica_v1` | ✅ **Decidido por el cliente (T6.2):** era ilustrativo, no se asigna a ningún motor. Ver `T6_2_INTEGRACION_BD.md` §2. |
> | Python en producción | 🔴 Hay diseño, pero no se ha desplegado (§4). |
> | Identidad del capítulo (D2) | ✅ **Decidido por Virrey e implementado:** id oficial verificado si el catálogo trae `capitulos[]`; si no, clave derivada determinista `der.…`, marcada como no oficial (§10.2) |
> | Verificación en una base real | 🔴 Autorizada sólo en desarrollo/pruebas, pero **no hay destino identificable**: no se aplicó (§10.8). La lista está en §5. |
> | Motores | ✅ Auditados (§10.3). El cliente confirmó los cinco ids canónicos y el alias `lineales` (T6.2) |

Documentos relacionados: [`T6_IMPORTADOR.md`](T6_IMPORTADOR.md),
[`ESQUEMA_BD_T5.md`](ESQUEMA_BD_T5.md) y [`PUENTE_T4.md`](PUENTE_T4.md).

---

## 1. B6: unicidad de ejercicios entre versiones

### 1.1 El problema, leído en el código

- El índice existe desde la migración
  `20261117120000_pmv3_hito1_bancos_docentes`:

  ```sql
  CREATE UNIQUE INDEX "ejercicios_maestro_unico"
    ON "ejercicios"("motor", "nivel", "enunciado") WHERE "ambito" = 'MAESTRO';
  ```

  No mira `estado`: un ejercicio ARCHIVADO sigue ocupando su clave.
- El importador de T6 archivaba los ejercicios de la versión anterior y creaba
  copias nuevas. Un ejercicio **sin cambios** con motor (motor no nulo) chocaba
  con su propia copia archivada, y la corrección se rechazaba con
  `colision_ejercicio_maestro`.
- Sin motor no chocaba, porque PostgreSQL trata dos NULL como distintos. Pero
  duplicaba la fila.

Lo que el código de la app dice de `Ejercicio` y que condiciona la solución:

| Hecho | Dónde |
|---|---|
| `RegistroProgreso`, `RespuestaDiagnostico`, `SesionTutoria`, `TareaEjercicio.ejercicioId` y `Tarea.ejercicioIds[]` apuntan al **id** del ejercicio | `prisma/schema.prisma` |
| Editar un ejercicio es **editar la fila**: si cambian enunciado, respuesta, pistas o imagen, `version` sube y la versión anterior se copia en `ejercicio_versiones` | `app/api/docente/ejercicios/[id]/route.ts`, `cambioDeContenido` |
| Las tareas ya asignadas llevan su **copia congelada** (`TareaEjercicio`) | `schema.prisma` |
| Archivar es cambiar `estado`; restaurar (PATCH `estado`) choca con el índice si la clave ya está ocupada | editor (P2002 → «ya existe…») |
| La semilla no usa `upsert` por la clave compuesta, sino `findFirst` | comentario de `Ejercicio` |

### 1.2 Alternativas

| Criterio | **A. Reutilizar la fila + pertenencia por versión** | **B. Unicidad que incluye la versión** (p. ej. `(motor, nivel, enunciado, paqueteId)`) | **C. Unicidad sólo entre no archivados** (`… WHERE ambito='MAESTRO' AND estado <> 'ARCHIVADO'`) |
|---|---|---|---|
| Datos existentes | No toca nada existente: el índice queda igual. Añade una tabla nueva al borrador. | Hay que **sustituir** el índice de una tabla con datos (crear el nuevo y quitar el viejo) | También hay que **sustituir** el índice |
| Integridad referencial | El progreso, el diagnóstico, las tutorías y las tareas **siguen apuntando** al mismo ejercicio | Cada versión crea **ids nuevos**: el progreso queda en filas archivadas y el alumno «empieza de cero» | Igual que B: ids nuevos en cada versión |
| Maestro frente a colegio | Sólo se reutilizan filas importadas por **esta unidad** (tema + paquete de la misma unidad + `MAESTRO` + sin colegio) | Debilita la garantía del catálogo: dos ejercicios maestros iguales activos en dos versiones o unidades | Admite duplicados maestros si uno está archivado |
| Historia de versiones | `paquete_curricular_ejercicios` guarda qué ejercicios forman cada versión y una **copia exacta** del contenido importado; `ejercicio_versiones` guarda las ediciones | Las filas viejas quedan, pero sin lista de pertenencia | Igual que B |
| Importaciones simultáneas | Bloqueo por unidad + índice actual. Un choque con otra unidad da un error explícito. | Índice nuevo | Índice nuevo. Además hay que archivar **antes** de insertar. |
| Consultas existentes | Sin cambios: las lecciones y el diagnóstico siguen viendo una sola fila por ejercicio | Sin cambios, pero con más filas archivadas | **Cambia** el editor: restaurar un archivado puede chocar donde antes no |
| Migración y reversión | Aditiva: tabla nueva sin FK desde tablas existentes. Se revierte con `DROP` de esa tabla antes de usarla. | Reemplazo de índice en producción: la reversión exige comprobar duplicados | Igual que B |

**Elegida: A.** Es la única que conserva las referencias de los alumnos, no
toca el índice actual y sigue el modelo de versiones que la app ya usa
(`Ejercicio.version` + `ejercicio_versiones`). B y C debilitarían una garantía
del catálogo y romperían el vínculo con el progreso de cada corrección.

### 1.3 Implementación (`lib/ingesta/reconciliacion.ts`, pura)

Un ejercicio se identifica dentro de su unidad por **(nivel, enunciado)**, la
misma clave que usa el índice (más el motor de la unidad).

Para cada ejercicio de la versión nueva:

| Situación | Acción | Escritura |
|---|---|---|
| No existe en la unidad | **CREADO** | Fila nueva (`version = 1`) |
| Existe y su contenido importable es idéntico | **REUTILIZADO** | Ninguna en `ejercicios` |
| Existe con otro contenido | **ACTUALIZADO** | La fila se edita **como en el editor**: si cambian la respuesta o las pistas (`cambioDeContenido`), primero se copia la versión anterior en `ejercicio_versiones` y `version` sube. Conserva su tema, su paquete de origen, su estado y su imagen. |
| Lo archivó una versión anterior de la ingesta | **REACTIVADO** | Vuelve con el estado de la unidad |
| Lo archivó **una persona** desde el editor | ❌ `ejercicio_archivado_fuera_de_ingesta` | Ninguna: la importación no deshace esa decisión sin avisar |
| Dos filas importadas de la unidad con la misma clave | ❌ `estado_inconsistente` | Ninguna |

Además:

- Los ejercicios de la unidad que la versión nueva **no trae** se **archivan**
  (no se borran), con `metadatos.ingestaArchivo`.
- Cada versión deja una fila por ejercicio en `paquete_curricular_ejercicios`,
  con `accion`, `versionEjercicio` y `contenido`, que es la copia exacta de lo
  importado.
- **Qué se considera «de la unidad».** `ejerciciosDeUnidad(nodoId,
  capituloId, competenciaId)` sólo devuelve ejercicios que cumplen todo esto:
  - `ambito = MAESTRO` e `institucionId = null`;
  - están en el tema de la unidad;
  - su `paqueteId` es de un paquete de **esa misma** unidad.

  Así quedan fuera los ejercicios de la semilla (`paqueteId` nulo), los de un
  colegio y los de otra unidad, aunque coincidan en la clave del índice. Si
  coinciden con uno de la versión nueva, el resultado es
  `colision_ejercicio_maestro` y no se toca nada.
- Los **procedimientos** siguen el esquema de T6: cada versión crea los suyos
  y archiva los de la anterior. No tienen índice único ni referencias fuertes,
  sólo referencias blandas (`actividad_contenido.contenidoId` y
  `eventos_tutoria.detalle.procedimientoId`, que sólo sirven para
  estadísticas).

### 1.4 Esquema (borrador, no aplicado)

`ingesta/bd_t5/A_schema_prisma.diff` y `A_paquetes_curriculares.sql` añaden:

- el enum `AccionEjercicioPaquete`
  (`CREADO | REUTILIZADO | ACTUALIZADO | REACTIVADO`);
- la tabla `paquete_curricular_ejercicios` (`PaqueteEjercicio`), con:
  - `paqueteId` → `paquetes_curriculares`, **RESTRICT**;
  - `ejercicioId` → `ejercicios`, **SET NULL** (si alguien borra el
    ejercicio desde el editor, la copia de `contenido` queda);
  - `ruta`, `accion`, `versionEjercicio` y `contenido` (jsonb);
  - únicos `(paqueteId, ruta)` y `(paqueteId, ejercicioId)`;
  - CHECK `versionEjercicio >= 1`;
  - RLS sin políticas y REVOKE a `anon`/`authenticated`, igual que
    `paquetes_curriculares`.
- dos relaciones inversas en el modelo de Prisma (`Ejercicio.enPaquetes`,
  `PaqueteCurricular.miembros`). No crean columnas.

**`ejercicios_maestro_unico` no cambia.** No hay ningún `ALTER` sobre
`ejercicios` además de las columnas de T5. `tests/test_borrador_bd_t5.py`
comprueba que el borrador no menciona ese índice.

### 1.5 Garantías y pruebas

Todo esto está probado **sin base de datos** (`qa/ingesta-importador.mjs`,
partes C, G, H y J):

- Una corrección con motor que repite todos los ejercicios: las mismas filas,
  nada archivado, nada creado. Antes daba `colision_ejercicio_maestro`.
- Corrección de pistas: misma fila, `version` 2, la anterior en
  `ejercicio_versiones`, y la pertenencia de v1 conserva las pistas viejas.
- Cambio que no toca respuesta ni pistas: se actualiza sin subir la versión.
- Quitar un ejercicio en v2 y volver a traerlo en v3: archivado y después
  reactivado (misma fila).
- Archivado a mano: error y ningún cambio.
- Imagen puesta desde el editor: se conserva.
- Clave ocupada por otra unidad: colisión y ningún cambio.
- Cambio de motor de la unidad: mismas filas, con el motor nuevo.
- Fallo después de actualizar: se revierten la edición, el historial y la
  pertenencia.
- Dos correcciones simultáneas: v2 y v3, y la fila acaba en la versión 3 con
  dos entradas en el historial.
- Adaptador Prisma con una transacción falsa:
  - la edición se hace con `updateMany`, protegida por id, `MAESTRO`, sin
    colegio y con `paqueteId` no nulo;
  - nunca envía `imagenUrl`, `nodoId` ni `paqueteId`;
  - la copia en `ejercicio_versiones` va **antes** de la edición.
- Comprobación con mutaciones: quitar la reutilización, la protección del
  archivado a mano, la copia de versión, el archivado de lo que sobra o la
  lista blanca del SVG hace fallar las pruebas.

### 1.6 Otros defectos encontrados en esta revisión

| Defecto | Efecto | Corrección |
|---|---|---|
| Con `omitir_items`, un ítem inválido en una **corrección** no tenía equivalente en el plan | Su versión anterior (válida) se archivaba sin que nadie lo decidiera. Pérdida silenciosa de contenido visible. | Una corrección que omite ítems se rechaza con `omision_en_correccion` (probado) |
| `Ejercicio.pasos` se guardaba vacío | El editor guarda los pasos del motor (`pasosDeterministas`), que usa la pizarra. Lo importado quedaba distinto de lo creado en el editor. | `mapeo.ts` los calcula igual que el editor, sobre la primera muestra (probado con el motor lineal) |

**Comportamientos documentados que no son pérdida de datos:**

- El título del tema toma el de la versión vigente; los títulos anteriores
  quedan en `paquetes_curriculares.tema`.
- Si el tema de la unidad estaba ARCHIVADO, la versión nueva entra con
  `estadoInicial` y el tema **no** se reactiva.
- Si un administrador editó un ejercicio importado, la versión siguiente del
  paquete lo sobrescribe (el paquete es la fuente de la unidad). La edición
  manual queda en `ejercicio_versiones` si cambió el contenido versionado.

## 2. Gráficos SVG

### 2.1 Lo que existe

`lib/imagenes/almacen.ts` + `lib/imagenes/validar.ts`:

- Sólo admite **PNG, JPEG y WebP**, de hasta 2 MB. El tipo se detecta por los
  bytes.
- Hay dos destinos:
  - **Supabase Storage**: bucket público `imagenes`, creado con
    `allowed_mime_types` PNG/JPEG/WebP; nombre aleatorio en
    `<usuario>/<fecha>-<uuid>`;
  - **tabla `imagenes_contenido`**: servida por `GET /api/imagenes/{id}` con
    `Content-Security-Policy: default-src 'none'; sandbox` y `nosniff`.
- `borrarSiHuerfanas` borra una imagen sólo cuando ya nadie la usa
  (procedimientos, ejercicios, versiones y tareas congeladas).

**No se puede reutilizar sin cambios aprobados:**

1. El bucket de Supabase rechaza `image/svg+xml`. Cambiarlo es un cambio de
   infraestructura.
2. Un SVG en un bucket **público** abierto directamente se ejecuta como
   documento en el dominio de Supabase.
3. La ruta local de la base serviría SVG desde el **mismo origen** que la app.
   Aunque la CSP con `sandbox` lo mitiga, exige revisar esa ruta y añadir el
   tipo a `TIPOS_IMAGEN`.
4. La subida a Supabase va **fuera** de la transacción de la base de datos.
   Si la importación falla, quedan archivos huérfanos.

### 2.2 Lo implementado (seguro e independiente): `lib/ingesta/svg.ts`

`comprobarSvg(svg)` aplica una **lista blanca** y **rechaza**. No limpia ni
reescribe el SVG, así que no hay riesgo de mXSS al reescribir.

- **Tamaño:** menos de 5 KB (5 × 1024 bytes UTF-8). Es un requisito del cliente
  («SVG de menos de 5 KB y sin contenido ejecutable», *MentoriaMath_Esquema_e_Ingesta*).
- **Elementos admitidos:** `svg g path rect circle ellipse line polyline
  polygon text tspan title desc defs marker linearGradient radialGradient stop`.
  Todo lo demás se rechaza (`script`, `foreignObject`, `use`, `image`, `a`,
  `style`, `animate`, `set`…).
- **Atributos:** sólo geométricos y de presentación. Se rechazan `on*`,
  `href`, `xlink:*` y `style`. Sólo se admite un `xmlns`, el de SVG, y sólo en
  la raíz.
- **Valores:** `url()` sólo en la forma `url(#id)`. Ni `javascript:`, ni
  `data:`, ni `vbscript:`, ni `expression(`, tampoco disfrazados con
  referencias numéricas. Entidades: sólo las cinco de XML.
- **Estructura:**
  - se rechazan DOCTYPE, ENTITY (evita XXE), CDATA, comentarios e
    instrucciones de proceso, salvo la declaración XML;
  - la raíz debe ser un único `<svg>`, sin otro `<svg>` dentro;
  - las etiquetas deben estar bien anidadas;
  - sólo hay texto dentro de `text`, `tspan`, `title` y `desc`;
  - como máximo 500 elementos y 32 niveles de anidamiento.
- **Identidad:** sha256 de los bytes (direccionamiento por contenido).
- Los motivos de rechazo nunca copian contenido del SVG.

**En el importador:**

- SVG peligroso → `svg_inseguro`, con su ruta.
- SVG seguro → **sigue** dando `svg_no_soportado`, porque no hay destino
  aprobado.

29 casos de rechazo y 2 válidos están probados en `qa/ingesta-importador.mjs` K.

### 2.3 Diseño propuesto (requiere aprobación; no implementado)

| Aspecto | Propuesta |
|---|---|
| Destino | Guardar el SVG ya comprobado **en la base de datos**, dentro de la transacción de importación. Puede ser `imagenes_contenido` (`tipo = image/svg+xml`) o una tabla `graficos_svg` con `sha256` como clave. Así, si la importación falla, se revierte con todo lo demás y no quedan archivos huérfanos ni hace falta un paso de compensación. |
| Identidad | `sha256` de los bytes, con un índice único: el mismo gráfico se guarda una sola vez. |
| Propiedad | Catálogo maestro (`institucionId = null`), con autor el SUPERADMIN que importa. |
| Servir | Ruta del servidor con `Content-Type: image/svg+xml`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` y `Content-Disposition: inline`. Se volvería a comprobar al servir (defensa en profundidad). |
| Mostrar | Sólo con `<img src>`, nunca `dangerouslySetInnerHTML`. Dentro de `<img>` los navegadores no ejecutan scripts ni cargan recursos externos de un SVG. |
| Dónde se enlaza | `Ejercicio.imagenUrl` (ya existe), y `Procedimiento.imagenes[]` para métodos y procedimientos. `borrarSiHuerfanas` ya considera versiones y tareas. |
| Límite | Menos de 5 KB por SVG; un máximo por paquete por definir. |
| Reversión | Igual que el resto: todo en la misma transacción. |

**Aprobación necesaria:**

- añadir `image/svg+xml` a los tipos del almacén, o crear la tabla nueva
  (migración);
- revisar la ruta que sirve imágenes;
- decidir si se usa Supabase Storage (con bucket privado y URLs firmadas; nunca
  público para SVG).

## 3. Correspondencia de motores (N1)

**Motores de la app** (`prisma/schema.prisma` enum `Tema`,
`lib/leccion/temas.ts`):

- `ECUACIONES_LINEALES` (`lineales`)
- `DERIVADAS`
- `FACTORIZACION`
- `FRACCIONES`
- `ARITMETICA`

Cada uno es un corrector determinista en JS (`src/preLight.js`).

**Evidencia disponible sobre `algebra_simbolica_v1`** (leída en `../docs/`, sin
copiarla):

| Fuente | Qué dice |
|---|---|
| `ejemplo_paquete_curriculo_v2_2.json` y *Anexos a considerar* | Sólo aparece como valor de ejemplo: `"tiene_motor": true, "motor_id": "algebra_simbolica_v1"` en una unidad con el tema «Ecuaciones lineales de primer grado» |
| *Anexos a considerar* | El alcance de la rama de Álgebra es «leyes de exponentes, polinomios, ecuaciones, inecuaciones, sistemas y funciones con validación simbólica (SymPy)» |
| *MentoriaMath_Esquema_e_Ingesta* | `temas.motor_clave` es «el vínculo al motor determinista», pero no da una tabla de valores |
| *IngestaCurricularJSON* | «Tema (vinculado al motor determinista)», también sin valores |
| `catalogo_cneb_secundaria_minedu_v2.json`, `chathistory.txt` | No mencionan `motor_id` |

**Conclusión: no se puede demostrar una correspondencia exacta.**

- El nombre describe un motor simbólico **general** de álgebra: exponentes,
  polinomios, inecuaciones, sistemas…
- La app sólo tiene un motor de ecuaciones lineales. Asignarlo a
  `ECUACIONES_LINEALES` sería deducirlo de un ejemplo y de un parecido, y
  dejaría sin corregir bien las unidades de polinomios o inecuaciones que
  traigan el mismo `motor_id`.
- `CORRESPONDENCIAS_AUTORIZADAS` sigue **vacía**, y `algebra_simbolica_v1`
  sigue en `MOTORES_EXTERNOS_PENDIENTES`. Un `motor_id` desconocido se rechaza
  (`motor_sin_correspondencia`), y no se admiten mayúsculas ni nombres
  parecidos (probado).

**Información exacta que se necesita del cliente:**

1. La lista completa de valores de `motor_id` que usarán sus paquetes.
2. Para cada uno, uno de estos:
   - a) el motor de la app que corresponde (`ECUACIONES_LINEALES`,
     `DERIVADAS`, `FACTORIZACION`, `FRACCIONES` o `ARITMETICA`);
   - b) «ninguno»: la unidad se importa con `tiene_motor: false`;
   - c) «un motor nuevo»: es desarrollo, fuera de T6.
3. Si un mismo `motor_id` puede cubrir temas distintos, por ejemplo
   `algebra_simbolica_v1` para lineales y para polinomios. En ese caso, la
   correspondencia tendría que ser por `(motor_id, tema)` o el cliente tendría
   que usar ids distintos.

## 4. Arquitectura de Python en producción

### 4.1 Situación

- T4 lanza `python -I -X utf8 ingesta/validar_paquete.py --formato-puente`
  como proceso hijo, sin `shell`, con un entorno mínimo.
- Vercel (funciones de Node) no tiene Python.
- Render (`render.yaml`: `runtime: node`, `plan: free`) no garantiza Python
  3.12.
- El catálogo CNEB debe estar disponible para el validador.

### 4.2 Propuesta: servicio de validación aparte (no desplegado)

```
Next.js (Vercel/Render)  ──HTTPS + firma HMAC──▶  validador-curricular (Render, Python 3.12)
  lib/ingesta/puente.ts      POST /v1/validar         ingesta/validar_paquete.py (el MISMO código T1–T3)
  (transporte remoto)        cuerpo = bytes del paquete
                             ◀── informe JSON v1 (`--formato-puente`), idéntico al actual
```

| Aspecto | Diseño |
|---|---|
| Host | Render Web Service con `runtime: python` (o Docker `python:3.12-slim`), en la región **oregon**, como la app. `pip install -r ingesta/requirements.txt` fija **SymPy 1.14.0** y mpmath 1.3.0. No sirve un Private Service de Render: Vercel no está en su red privada. Si la app se queda sólo en Render, sí podría usarse uno. |
| Código | El servicio es una capa HTTP mínima alrededor de `validar_paquete.py`. **No hay segunda implementación** de T1–T3. Un proceso hijo por validación, con `-I`, como ahora; el servidor HTTP nunca ejecuta SymPy en su propio proceso. |
| Contrato | Petición: `POST /v1/validar`; cuerpo = bytes **exactos** del paquete (`application/json`); parámetros = el modo y las banderas de política de la lista cerrada de T4 (`banderasDePolitica`). Respuesta: el **mismo** informe JSON (`version: 1`) que hoy lee `interpretarInforme`, así que el resultado para el importador es idéntico (`ResultadoValidacion`). El servicio calcula el sha256 y el importador lo comprueba contra los bytes (`sha256_discrepante`). |
| Autenticación | Firma servidor a servidor: `X-Firma: HMAC-SHA256(secreto, marcaDeTiempo + "\n" + sha256(cuerpo))` y `X-Marca-Tiempo`, con una ventana de ±300 s. El servicio rechaza firmas fuera de ventana y repetidas (caché de firmas vistas durante la ventana). El secreto (`INGESTA_SERVICIO_SECRETO`) es distinto en desarrollo y en producción. Sólo vive en las variables del servidor (nunca `NEXT_PUBLIC_*`) y del servicio. El navegador nunca llama al servicio: sólo el servidor Next, tras `exigirSuperadmin()` (T7). |
| Límites | Cuerpo ≤ 2 MiB (`MAX_ENTRADA_MOTOR`), comprobado en los dos lados. Tiempo ≤ 120 s por validación (`INGESTA_TIEMPO_MAXIMO_MS`), con el proceso hijo terminado al vencer. Informe ≤ 8 MiB. Concurrencia por instancia de 1 a 2, según los núcleos; si está lleno, `429`, que el puente traduce a `ocupado` (reintentable). |
| Fallos de red | Tiempo de conexión de 5 s; tiempo total = límite de validación + margen. Mapeo: `ocupado` / `tiempo_agotado` / `servicio_no_disponible`, siempre `reintentable: true` y **sin registrar** el intento (como ya hace el importador). No hay reintentos automáticos dentro de una importación; los decide el administrador. Una respuesta mal formada o sin firma de vuelta se trata como fallo de ejecución. |
| Catálogo | Archivo en el servicio (disco del servicio o secreto de archivo de Render). Nunca en el repositorio ni en la petición. La respuesta incluye un `catalogo_sha256` para auditar qué catálogo se usó. |
| Privacidad | El servicio no guarda nada ni registra el paquete: sólo el sha256, la duración y el código. Sin CORS: no responde a navegadores. |
| Entornos | Dos servicios (desarrollo/staging y producción), con URL (`INGESTA_SERVICIO_URL`), secreto y catálogo distintos. En local se sigue usando el proceso hijo de T4 (`INGESTA_PYTHON`). Sin URL configurada, no se valida en remoto: el puente falla de forma explícita (`catalogo_no_configurado` o `interprete_no_encontrado`). |
| Arranque en frío | El plan gratuito de Render duerme el servicio. La primera validación puede tardar 30–50 s. Para la importación (manual, de SUPERADMIN) es aceptable; si no, hace falta un plan de pago. |

**Cambios de código (T7, no hechos):**

- un transporte remoto en `lib/ingesta/puente.ts`, que se elige por
  configuración y reutiliza `interpretarInforme` sin cambios;
- `ingesta/servicio_http.py`, con la capa HTTP y la comprobación de la firma;
- pruebas con una respuesta HTTP falsa, como las de T4 con el proceso falso.

**Aprobación necesaria:** el servicio, su plan y los secretos.

## 5. Lista de verificación con base de datos real

Cuando se autorice, debe hacerse **en una base desechable o en staging, nunca
en producción**, y con una copia de seguridad previa.

| # | Qué | Cómo | Resultado esperado |
|---|---|---|---|
| 1 | Compatibilidad con el historial de Prisma | `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel <esquema+borrador> --shadow-database-url …` y después `migrate dev` en una base vacía | Sólo el borrador como diferencia. Sin deriva por los índices parciales ni por los CHECK. |
| 2 | Índices parciales | Insertar dos IMPORTADO con el mismo sha256; dos vigentes de la misma unidad; dos versiones iguales; dos RECHAZADO con el mismo sha256 | Los tres primeros fallan; el último se admite |
| 3 | `meta.target` de P2002 | Capturar el error de cada índice parcial y de `ejercicios_maestro_unico` | `restriccionDeP2002` lo traduce bien. Ajustarlo si Prisma da el nombre del índice o las columnas. |
| 4 | Bloqueo consultivo y pooler | Dos importaciones de la misma unidad a la vez, a través de la URL del pooler de Supabase (modo transacción) | La segunda espera y crea v2. `pg_locks` muestra el bloqueo sólo durante la transacción. |
| 5 | `ejercicios_maestro_unico` y B6 | v1 con motor, v2 idéntica, v2 con pistas cambiadas, v3 que quita y otra que repone | Sin P2002. Mismas filas. `ejercicio_versiones` y `paquete_curricular_ejercicios` como en las pruebas en memoria. |
| 6 | Reversión | Forzar un fallo a mitad (p. ej. un CHECK en la última fila) | Ninguna fila nueva en las 7 tablas tocadas; v1 sigue vigente |
| 7 | Concurrencia sin bloqueo | Desactivar el bloqueo en una rama de prueba y lanzar dos correcciones | Una falla con `conflicto_concurrente` |
| 8 | Cambio de vigente | v1 → v2 → v3 | Una sola fila con `vigente`, `reemplazadoEn` en las anteriores y la versión correcta en la auditoría |
| 9 | Claves foráneas | Borrar un paquete con contenido; borrar un ejercicio importado | Lo primero falla (RESTRICT). Lo segundo deja la pertenencia con `ejercicioId` nulo y su `contenido`. |
| 10 | RLS y permisos | Con el rol de Prisma: leer y escribir las dos tablas nuevas. Con `anon`/`authenticated` (Data API): leerlas. | El primero puede, porque es el dueño de la tabla o tiene BYPASSRLS. El segundo, 0 filas o permiso denegado. |
| 11 | Tiempos | Importar un paquete grande (2 MiB) | La transacción, por debajo de 30 s. Ajustar `OPCIONES_TRANSACCION` si no. |
| 12 | Semilla | Ejecutar `vercel-build` (migraciones + semilla) en staging después de importar | La semilla no toca nada importado ni falla por las claves `cneb:` |

## 6. Decisiones del cliente que se necesitan

| # | Decisión | Bloquea |
|---|---|---|
| D2 | ✅ Decidido (Virrey, §10.2). Sigue siendo **deseable** un catálogo con `capitulos[]` (id oficial): hasta entonces las unidades usan clave derivada | — |
| N1 | Tabla `motor_id` → motor de la app (§3) | Paquetes con motor |
| SVG | Aprobar el destino (§2.3) | Paquetes con gráficos |
| Python | Aprobar el servicio, el plan y los secretos (§4) | Validar en producción |
| D6 | Política de lote (por defecto `revertir`) | — |
| N3 | Estado inicial (por defecto `BORRADOR`) | — |
| B6 | Aceptar que el paquete es la fuente de la unidad: una versión nueva sobrescribe las ediciones manuales de sus ejercicios, que quedan en el historial | — (implementado así) |
| Esquema | Aprobar el borrador A ampliado y su migración | El adaptador real |

## 7. Borradores de migración

Siguen fuera de `prisma/migrations/`:

- `ingesta/bd_t5/A_schema_prisma.diff`: se aplica limpio sobre
  `schema.prisma` y sólo añade;
- `ingesta/bd_t5/A_paquetes_curriculares.sql`: las secciones 1–6 las generó
  `prisma migrate diff` sin conexión; el resto es la sección 7 (SQL manual) y
  la 8 (acceso).

Novedades de T6.1:

- la tabla y el enum de pertenencia;
- su CHECK y el índice único `(paqueteId, ejercicioId)`;
- RLS y REVOKE también para la tabla nueva.

Sin cambios en tablas ni índices existentes, salvo las columnas y FK nulas de
T5. Reversión antes de usarla: `DROP TABLE "paquete_curricular_ejercicios";
DROP TYPE "AccionEjercicioPaquete";` y lo de T5. Es destructivo, así que sólo
se documenta.

## 8. Riesgos y limitaciones

- **Nada está probado contra PostgreSQL.** La atomicidad, los índices y el
  bloqueo se **simulan** en memoria, y el adaptador se prueba con una
  transacción falsa. §5 es obligatorio antes de activar nada.
- La reconciliación se basa en (nivel, enunciado). Si se corrige el
  **enunciado**, el ejercicio es otro: el viejo se archiva y el nuevo se crea,
  y el progreso de los alumnos queda en el archivado. Es el mismo criterio del
  índice y del editor; para conservarlo haría falta un id de ejercicio estable
  en el contrato, que es una decisión del cliente.
- La copia `contenido` de la pertenencia ocupa espacio: unos pocos KB por
  ejercicio y versión.
- La comprobación de SVG es propia, sin un parser de XML. Por eso rechaza
  cualquier cosa fuera de su gramática, aunque fuera un SVG válido (p. ej.
  comentarios o `style`). Si el cliente necesita más, se amplía la lista
  blanca con pruebas.
- El servicio de Python es un diseño. Hasta desplegarlo, sólo se valida donde
  haya Python local.
- Las referencias blandas a procedimientos (estadísticas de uso) se reinician
  en cada versión.

## 9. Pruebas de T6.1

| Tipo | Qué | Resultado |
|---|---|---|
| **Automáticas, sin base de datos** | `npm run typecheck`; `qa:ingesta-importador`, con las partes nuevas J (B6) y K (SVG), más la parte I de punta a punta con Python real; `qa:ingesta-tipos-prisma`; `qa:ingesta-puente`; `qa/ingesta-t6-preparacion.mjs`; pytest (incluye `test_borrador_bd_t5.py` con la tabla de pertenencia); regresiones `hito1`, `matematicas`, `pmv3-tutor-motor`, `pmv3-pizarra-sincronia`, `rigor` | Ver el informe de la tarea |
| **Base de datos simulada** | El almacén en memoria (restricciones únicas, atomicidad, bloqueo) y la transacción falsa de Prisma | Es una simulación, **no** PostgreSQL |
| **Base de datos real** | **Ninguna** | Pendiente (§5) |

## 10. Virrey — decisiones confirmadas y pendientes (decisions confirmed and pending)

### 10.1 Resumen

| Tema | Decisión de Virrey | Estado en el código |
|---|---|---|
| **D2** · identidad del capítulo | Id oficial y estable de MINEDU/catálogo si existe. Si no, clave **derivada, determinista y documentada** de grado, rama y tema. El hash del archivo queda aparte. La identidad del capítulo, distinta de la de competencia/paquete. Nunca inventar ids oficiales ni llamar oficial a una clave derivada. | ✅ **Implementado** (§10.2). Funciona con el catálogo actual sin `capitulos[]`, sin inventar registros. |
| **Motores** | Auditar los cinco motores reales. No inventar correspondencias: un id desconocido sigue rechazado. | ✅ Auditados (§10.3). Mensaje para el cliente listo (§10.4). `algebra_simbolica_v1` **sigue pendiente** del cliente. |
| **N2** · versiones | Versiones anteriores consultables e inalteradas; una vigente por identidad; referencias y clones válidos; un fallo no deja la unidad sin vigente; reimportar idéntico es idempotente; una corrección crea versión nueva. | ✅ Confirmado con pruebas (§10.5), **simuladas**: no hay PostgreSQL (§10.8). |
| **B6** | Seguir investigando sin debilitar `ejercicios_maestro_unico`. | ✅ Resuelto en código desde T6.1 (§1); el índice no se toca. Falta la base real (§5, fila 5). |
| **Migración** | Sólo en desarrollo/pruebas y sólo tras comprobar destino, copia, rol, permisos y reversión. Nunca producción. | ⛔ **No aplicada.** No hay destino identificable (§10.8). Revisión de seguridad en §10.7. |

### 10.2 D2 — algoritmo de identidad (`lib/ingesta/identidad.ts`)

**Quién decide el modo.** El **catálogo** con el que T3 validó, nunca el
paquete. T3 añade al informe `catalogo: {capitulos: true | false | null}`
(`ingesta/contrato/validar.py`), y el puente lo lee como
`catalogoConCapitulos` (`lib/ingesta/puente.ts`).

| `catalogo.capitulos` | Modo | `capituloId` de la unidad | `origenCapitulo` |
|---|---|---|---|
| `true` | **CATÁLOGO** | `metadata_catalogo.capitulo_id`, **verificado** por T3 contra `capitulos[]`. Sin él → `capitulo_id_ausente`; no verificado → `capitulo_no_verificado` (como en T6). | `CATALOGO` |
| `false` | **DERIVADO** | `claveDerivada(etapa, grado, rama, tema)`. Un `capitulo_id` declarado **no decide nada**: nadie lo puede verificar. Se guarda como `capituloDeclarado` en el resultado y en la auditoría. | `DERIVADA` |
| `null` / ausente | — | Rechazo `catalogo_desconocido`: no se sabe con qué catálogo se validó. | — |

**Clave derivada:**

```
der.<etapa>-<grado>.<rama>.<tema>
p. ej.  der.secundaria-1.algebra.ecuaciones-lineales-de-primer-grado
        (la unidad del paquete de ejemplo del cliente)
```

- **Entradas:** `unidad.etapa`, `unidad.grado_minimo` («N.º Grado» → `N`),
  `unidad.rama_disciplinaria` y `unidad.tema`. Se leen de los **mismos bytes**
  que validó T3.
- **Normalización** (`normalizarParaClave`):
  1. Unicode NFKD.
  2. Quitar marcas diacríticas (`\p{M}`).
  3. Minúsculas.
  4. Toda racha de caracteres fuera de `[a-z0-9]` → `-`.
  5. Quitar `-` en los extremos.

  Así, «Álgebra» = «ALGEBRA» = «algebra», y «Ecuaciones: lineales» =
  «ecuaciones   lineales». Si una parte queda vacía → `capitulo_no_derivable`.
  Un grado que no siga «N.º Grado» también da `capitulo_no_derivable`.
- **Longitud:** como máximo 80 caracteres, el patrón de `capitulo_id`. Si no
  cabe, el **tema** se recorta y se le añade
  `-<10 hex del sha256 del tema normalizado COMPLETO>`. Dos temas largos que
  sólo difieren al final siguen dando claves distintas (probado).
- **Prefijo reservado `der.`:** T3 rechaza un catálogo con un capítulo
  `der.…` (`ingesta/contrato/catalogo.py`). En modo catálogo, un `capitulo_id`
  `der.…` se rechaza. En la base, el CHECK `paquetes_curriculares_origen_capitulo`
  ata `der.` a `DERIVADA` y lo demás a `CATALOGO`. Una clave derivada **no
  puede** pasar por oficial.
- **Tres identidades separadas:**
  - **unidad** = `(capituloId, competenciaId)`;
  - **tema** = `cneb:<capituloId>:<competenciaId>`;
  - **archivo** = sha256 de los bytes, que sólo sirve para el atajo
    «duplicado» y para el índice `sha256_importado`.

  La competencia sigue siendo el `id` del catálogo (coincidencia exacta, T3):
  dos competencias del mismo capítulo son dos unidades (D4).

**Colisiones:**

- **Dos capítulos distintos con grado, rama, tema y competencia iguales tras
  normalizar caen en la misma unidad.** La segunda importación sería la
  «versión 2» de la primera.
  - Con el catálogo actual no hay forma de distinguirlos: el tema **es** el
    nombre del capítulo.
  - Mitigación: el resultado y la auditoría guardan `capituloDeclarado` y el
    `tema`.
  - Pendiente para T7: el administrador debe **confirmar** toda importación
    que cree una versión 2 o posterior en modo derivado, viendo el tema
    anterior y el nuevo.
- Una colisión de la clave del tema con contenido que no es del importador
  sigue siendo `colision_clave_tema`. Nunca se arregla con `claveUnica()`.

**Cambio de tema:**

- En modo derivado, **renombrar el tema es otra clave, y por tanto otra
  unidad** (versión 1).
- La unidad anterior **no se toca**: sigue vigente, con su tema, sus
  ejercicios y su progreso (probado).
- Retirarla o fusionarla es una operación **explícita** de T7 o posterior. No
  ocurre como efecto lateral de una importación.
- Corregir el contenido **sin** cambiar el tema crea la versión 2 de la misma
  unidad, aunque cambie el `capitulo_id` declarado (probado).

**Paso de derivado a oficial:**

- Si el cliente publica después `capitulos[]`, la primera importación en modo
  catálogo de una unidad que ya existe con clave derivada (misma competencia y
  misma clave derivada) se **aborta** con `unidad_con_clave_derivada`. No se
  crea un duplicado.
  - La transacción bloquea las dos claves en orden fijo: oficial y después
    derivada.
  - En PostgreSQL, el bloqueo consultivo por transacción es reentrante.
- El mismo archivo exacto da `duplicado` antes de llegar ahí.
- La **re-clave** (cambiar `capituloId`/`clave` y `origenCapitulo` en sitio,
  conservando los ids de filas) queda pendiente: es una operación de
  mantenimiento con auditoría, fuera de T6.

**¿Funciona con el catálogo actual?** Sí.
`catalogo_cneb_secundaria_minedu_v2.json` no tiene `capitulos[]`. El modo
derivado no necesita **ningún** registro nuevo en el catálogo: sólo usa el `id`
de competencia, que ya existe. La parte I de `qa:ingesta-importador` lo prueba
de punta a punta con Python real y un catálogo sin `capitulos[]`: antes
bloqueaba (`capitulo_no_verificado`), ahora importa con origen `DERIVADA`.

**Pruebas que cambiaron porque cambió el comportamiento, por decisión de
Virrey:**

- `qa/ingesta-importador.mjs` A: la identidad lleva ahora `origen`,
  `capituloDeclarado` y `claveDerivada`.
- `qa/ingesta-importador.mjs` I: «catálogo sin `capitulos[]`» pasa de
  «bloquea» a «importa con clave derivada».
- `ingesta/tests/test_identidad_capitulo_d2.py`: los documentos ya no dicen
  «D2 no queda resuelto», sino que D2 está decidido.

**Esquema (borrador, no aplicado):**

- `enum OrigenCapitulo {CATALOGO, DERIVADA}`;
- columna `paquetes_curriculares.origenCapitulo` (nula para RECHAZADO/FALLIDO
  y obligatoria en `importado_completo`);
- CHECK `paquetes_curriculares_origen_capitulo`.

### 10.3 Motores — auditoría

| Motor de la app (enum `Tema`, migración `20260826120000_paso1_fundacion`) | Nombre visible (`TEMAS_LECCION`, `lib/leccion/temas.ts`) | Clave de lección | `motor_id` aceptado por el importador |
|---|---|---|---|
| `ARITMETICA` | Aritmética | `aritmetica` | `aritmetica` |
| `FRACCIONES` | Fracciones | `fracciones` | `fracciones` |
| `ECUACIONES_LINEALES` | Ecuaciones lineales | `lineales` | `ecuaciones_lineales`, `lineales` |
| `FACTORIZACION` | Factorización | `factorizacion` | `factorizacion` |
| `DERIVADAS` | Derivadas | `derivadas` | `derivadas` |

Hallazgos sobre los alias:

- **`lineales` es un alias, no un sexto motor.** Es la clave de lección de
  `ECUACIONES_LINEALES`. `SOLVERS_POR_TEMA` (`lib/leccion/correccion.ts`) asigna
  `lineales` y `ecuaciones_lineales` al **mismo** corrector.
- El banco de diagnóstico de la semilla usa los nombres del enum en minúsculas
  (`ecuaciones_lineales`, …), que `temaAEnum` convierte.
- El importador acepta exactamente 6 ids:
  - los 5 nombres del enum en minúsculas;
  - `lineales`.

  No acepta mayúsculas ni parecidos (`Lineales`, `lineal`, `ECUACIONES_LINEALES`).
- **Sin correspondencia:** `algebra_simbolica_v1`, el único `motor_id` del
  cliente, que sale del paquete de ejemplo.
  - `CORRESPONDENCIAS_AUTORIZADAS` sigue vacía.
  - El paquete se rechaza con `motor_sin_correspondencia` (probado en la parte L
    y de punta a punta en la I).

### 10.4 Mensaje para el cliente (motores)

> **Asunto: Correspondencia de `motor_id` en los paquetes curriculares v2.2**
>
> Hola. Para importar paquetes con `"tiene_motor": true` necesitamos saber a qué
> corrector de la plataforma corresponde cada `motor_id`. Hoy la plataforma
> tiene exactamente cinco correctores automáticos:
>
> | Corrector | Qué corrige | `motor_id` que ya aceptamos |
> |---|---|---|
> | Aritmética | operaciones con enteros | `aritmetica` |
> | Fracciones | operaciones con fracciones | `fracciones` |
> | Ecuaciones lineales | ecuaciones de primer grado con una incógnita | `ecuaciones_lineales` (o `lineales`) |
> | Factorización | factorización de polinomios | `factorizacion` |
> | Derivadas | derivadas de funciones | `derivadas` |
>
> El paquete de ejemplo usa `"motor_id": "algebra_simbolica_v1"`, que no está en
> esta lista. No lo asignamos por nuestra cuenta, porque el nombre sugiere un
> motor de álgebra general (polinomios, inecuaciones, sistemas…) y sólo tenemos
> uno de ecuaciones lineales. Mientras no lo confirmen, los paquetes con ese
> valor se rechazan sin importar nada.
>
> Para cada `motor_id` que vayan a usar, ¿nos pueden indicar una de estas tres
> opciones?
>
> 1. **Corresponde a uno de los cinco correctores** (diga cuál).
> 2. **Ninguno:** la unidad se importará sin corrección automática
>    (`"tiene_motor": false`).
> 3. **Es un motor nuevo:** sería un desarrollo aparte.
>
> Y una pregunta más: ¿un mismo `motor_id` puede usarse para temas distintos
> (por ejemplo, `algebra_simbolica_v1` para ecuaciones lineales **y** para
> polinomios)? Si es así, necesitaríamos la correspondencia por tema, o ids
> distintos por tema.
>
> Gracias.

### 10.5 N2 — confirmación

| Garantía | Cómo se cumple | Prueba (simulada) |
|---|---|---|
| Las versiones anteriores se pueden consultar y no cambian | La versión anterior queda `IMPORTADO`, `vigente = false` y con `reemplazadoEn`. Su fila, su `informe` y su pertenencia (`paquete_curricular_ejercicios`, con copia de `contenido`) no se reescriben. Sus procedimientos se **archivan**, no se borran. Las FK son `RESTRICT`. | C, J, L («la versión anterior se conserva…») |
| Una vigente por identidad | El índice parcial `paquetes_curriculares_vigente_unico (capituloId, competenciaId) WHERE vigente`, más el bloqueo consultivo de la unidad | C, E, L |
| Referencias y clones siguen válidos | Un solo tema (`NodoConocimiento`) por unidad, con clave estable. Los ejercicios son la **misma fila** en todas las versiones (B6) y lo quitado se archiva, nunca se borra. Los clones (Hito 3, `origen_maestro_id`) apuntan a ids que no cambian. | J, L («un solo tema…») |
| Un fallo nunca deja la unidad sin vigente | Todo ocurre en **una** transacción, y la vigencia cambia al final. Si algo falla, se revierte y la anterior sigue vigente. | D, L («una corrección que FALLA…») |
| Reimportar lo idéntico es idempotente | Atajo por sha256, más el índice `sha256_importado`. Resultado `duplicado`, sin escribir nada. | C, E, L |
| Una corrección crea versión nueva | Mismo `(capituloId, competenciaId)` → `ultimaVersion + 1`. Los ejercicios se reconcilian (B6). | C, J, L |

Límites:

- **Cambiar el tema en modo derivado no es una corrección, es otra unidad**
  (§10.2).
- Todo lo anterior se ha probado con el almacén en memoria y con la
  transacción falsa de Prisma, **no** con PostgreSQL (§5).

### 10.6 SVG y Python: hallazgos

- **SVG:** sin cambios desde §2.
  - `lib/ingesta/svg.ts` rechaza lo peligroso (`svg_inseguro`) y lo que pase de
    5 KB.
  - Un SVG seguro sigue rechazado (`svg_no_soportado`) porque **no hay destino
    aprobado**: el editor no tiene campo de gráfico y la propuesta §2.3 está
    pendiente.
- **Python:** el `.venv` local es Python 3.12.10, con `sympy==1.14.0`,
  `mpmath==1.3.0` y `pytest==9.2.0` (`ingesta/requirements.txt`). Las partes I y
  L lanzan T1–T3 reales por el puente T4.
  - En producción sigue sin haber Python: Vercel no lo tiene y Render es
    `runtime: node`.
  - El servicio de §4.2 sigue siendo un diseño pendiente de aprobación.

### 10.7 Migración — revisión de seguridad

Revisado sobre `ingesta/bd_t5/A_paquetes_curriculares.sql` y `A_schema_prisma.diff`:

| Aspecto | Hallazgo |
|---|---|
| **Aditiva** | Sí. Sólo: `CREATE TYPE` (3: `EstadoPaquete`, `OrigenCapitulo`, `AccionEjercicioPaquete`), `CREATE TABLE` (2), `ADD COLUMN` nulas sin DEFAULT en `nodos_conocimiento`, `procedimientos` y `ejercicios`, índices y CHECK sobre las tablas **nuevas**, y FK sobre columnas nuevas. Sin `DROP`, `RENAME`, `UPDATE` ni `DELETE`, y sin cambios en `ejercicios_maestro_unico` (`test_borrador_bd_t5.py`). |
| **RLS** | `ENABLE ROW LEVEL SECURITY` **sin políticas** en `paquetes_curriculares` y `paquete_curricular_ejercicios`: ningún rol sin BYPASSRLS ve filas. No se usa `FORCE`. El dueño de la tabla (el rol que ejecuta la migración, el mismo que usa Prisma) **sí** las ve. **Requisito:** que `DATABASE_URL`/`DIRECT_URL` conecten con ese rol, o con uno con BYPASSRLS. Si no, el importador leería 0 filas. Es la comprobación 10 de §5. |
| **Grants** | `REVOKE ALL` a `anon` y `authenticated`, condicionado a que el rol exista (Supabase), para que la Data API no exponga las tablas. Ningún `GRANT`, `POLICY`, `SECURITY DEFINER` ni `BYPASSRLS` en el borrador (probado). |
| **Propiedad** | Las tablas nuevas pertenecen al rol que ejecuta `migrate deploy`. No hay `ALTER … OWNER`. Si el rol de la app fuera otro, haría falta un `GRANT` explícito y revisado. No se añade a ciegas. |
| **FK** | `paqueteId` (nodos, procedimientos, ejercicios y pertenencia) → `ON DELETE RESTRICT`: un paquete con contenido no se puede borrar. Pertenencia → ejercicio: `ON DELETE SET NULL`, que conserva la historia (`contenido`). `importadoPorId` → usuario, como en T5. |
| **Unicidad** | `sha256_importado` (parcial, IMPORTADO); `vigente_unico` (parcial, vigente); `version_unica` (parcial, IMPORTADO); pertenencia `(paqueteId, ruta)` y `(paqueteId, ejercicioId)`. `ejercicios_maestro_unico` **no se toca**. |
| **CHECK** | `sha256_formato`, `importado_completo` (ahora incluye `origenCapitulo`), `grado_rango`, `vigente_importado`, `version_positiva`, `capitulo_formato`, `origen_capitulo` y `versionEjercicio >= 1`. Todos sobre tablas nuevas, así que los datos actuales no pueden violarlos. |
| **Clones** | Compatibles. Las columnas nuevas de `ejercicios`, `procedimientos` y `nodos_conocimiento` son nulas. Un clon futuro (Hito 3) no hereda `paqueteId` salvo que se copie a propósito, y `ejerciciosDeUnidad` sólo mira filas `MAESTRO` sin colegio. |
| **Reversión** | Antes de que haya datos: `DROP TABLE` de las 2 tablas, `DROP TYPE` de los 3 enums, y `DROP COLUMN` de `paqueteId`/`capacidadCneb` en las 3 tablas existentes. Es **destructivo**: sólo se documenta y no se ejecuta. Con datos importados, la reversión real es una copia de seguridad previa. |
| **Fuera del historial** | Sigue en `ingesta/bd_t5/`. `vercel-build` (`migrate deploy`) **no** la ejecuta. Pasarla a `prisma/migrations/` necesita aprobación. |

### 10.8 Base de datos de desarrollo/pruebas: comprobaciones

| Comprobación previa (Virrey) | Resultado |
|---|---|
| Identificar el destino sin imprimir credenciales | **No hay destino.** `DATABASE_URL`, `DIRECT_URL`, `SHADOW_DATABASE_URL`, `PGHOST`, `PGDATABASE` y `SUPABASE_URL` no están definidas. No existe `.env` (sólo `.env.example`). No hay `psql`, `pg_ctl` ni Docker. Sólo se comprobó si existían los nombres; no se leyó ningún valor. |
| Demostrar que es desarrollo/pruebas | Imposible sin destino. |
| Confirmar que es aditiva | ✅ (§10.7) |
| Copia de seguridad, rol, permisos y reversión | Sin destino no se pueden comprobar. |
| Base desechable local | Se intentó instalar `@electric-sql/pglite` (PostgreSQL en proceso, desechable) en el directorio temporal de la sesión, fuera del proyecto. **El entorno denegó la instalación** y no se reintentó por otra vía. |

**Conclusión: la migración NO se aplicó en ningún entorno.** Para aplicarla en
desarrollo/pruebas hace falta una de estas dos cosas:

- **(a)** Una base de desarrollo/pruebas identificable (p. ej. un proyecto
  Supabase de staging con nombre inequívoco) con:
  - su URL en un `.env` local que no se sube al repositorio;
  - una copia de seguridad o un punto de restauración previo;
  - el rol que usará Prisma (dueño de las tablas o con BYPASSRLS).
- **(b)** Permiso para instalar PGlite, o un PostgreSQL local o en Docker,
  sólo para las pruebas de §5.

Después se ejecuta la lista de §5 completa.
