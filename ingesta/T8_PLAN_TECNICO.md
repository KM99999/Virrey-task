# T7.1 / T8 — Revisión de preparación técnica y plan de implementación

> **Qué es:**
>
> - auditoría del estado real tras T7 (`f0ecd17`);
> - análisis de los seis bloqueos;
> - arquitectura propuesta para la interfaz de revisión curricular (T8);
> - plan por etapas con condiciones de go/no-go.
>
> **Qué no es:** no implementa nada y no cambia el esquema. Ninguna decisión de
> aquí está aprobada por el cliente: las preguntas están en
> `DECISIONES_CLIENTE_T7_1.md`.
>
> Leyenda:
>
> - 🟢 comprobado ejecutando (PGlite/pruebas);
> - 🟡 comprobado leyendo el código;
> - ⚪ sin verificar (requiere staging o al proveedor).

## 0. Estado verificado (T7.1)

| Comprobación | Resultado |
|---|---|
| Rama / HEAD | `feat/ingesta-curriculo-b2b` @ `f0ecd17`; árbol limpio; 13 commits por delante de `origin/feat/pmv3-staging`, **sin push** |
| Bandera | `INGESTA_CURRICULAR_HABILITADA` sólo aparece en código y documentación de T7. No está en `.env.example` ni activada en ningún archivo (🟢 `qa/ingesta-admin.mjs` §H) |
| Importar sin persistencia | `ALMACEN = null` (`lib/ingesta/admin-servidor.ts:38`) → 503 `persistencia_no_disponible` antes de validar (🟢 `qa/ingesta-admin.mjs` §E) |
| Migraciones | La última en `prisma/migrations/` es `20261206100000_gestor_archivado_imagenes`. El borrador vive **fuera**, en `ingesta/bd_t5/` (no aplicado). `git apply --check` del diff del esquema sigue limpio (🟢) |
| Base real | Nunca se ha conectado ninguna prueba a Supabase. Todas las bases fueron PGlite en memoria |

## 1. Hallazgos nuevos de esta revisión

1. 🟢 **`ejercicios_maestro_unico` no protege los ejercicios sin motor.**
   - El índice es `(motor, nivel, enunciado) WHERE ambito = 'MAESTRO'` y
     `motor` admite NULL. En PostgreSQL, dos NULL son distintos en un índice
     único.
   - Probado en PGlite (PostgreSQL 19): dos filas MAESTRO idénticas con
     `motor = NULL` se insertan las dos.
   - Las unidades importadas «sin motor» (`tiene_motor:false`) caen ahí. B6 evita
     duplicados **dentro** de una unidad, pero no entre unidades.
   - Con motor, la misma situación da `colision_ejercicio_maestro`: el
     comportamiento es incoherente.
2. 🟢 **Una copia de colegio (`MAESTRO` + `institucionId`) con el mismo
   enunciado que una oficial da 23505.** Es el conflicto de Copy-on-Write (§F).
3. 🟡 **El despliegue aplica migraciones solo.** `vercel-build` ejecuta
   `prisma migrate deploy`, y lo usan tanto `vercel.json` como `render.yaml`.
   Meter el borrador en `prisma/migrations/` lo aplica en el siguiente
   despliegue de **cualquier** entorno conectado a esa rama.
4. 🟡 **No se registra qué catálogo validó cada versión.**
   - El informe sólo trae `catalogo.capitulos` (booleano).
   - Si el catálogo cambia, no se puede saber contra cuál se importó una
     versión.
5. 🟡 **`enUso` (`lib/imagenes/almacen.ts:85`) no mira las instantáneas de
   versión de paquete.** Si los SVG se guardaran en el almacén de imágenes,
   `borrarSiHuerfanas` podría borrar un gráfico que sólo usa una versión
   histórica.
6. 🟡 **Duración de la ruta de importación.**
   - La validación puede tardar hasta 120 s (`INGESTA_TIEMPO_MAXIMO_MS`) y la
     transacción, hasta 30 s (`OPCIONES_TRANSACCION`, `almacen-prisma.ts:170`).
   - Las rutas no exportan `maxDuration`, así que en una plataforma serverless
     manda el límite del plan (⚪).
7. 🟡 **Permisos del contenido en la app actual (relevante para T8):**
   - `estado` es un campo libre en el PATCH de ejercicios
     (`lib/docente/curriculo.ts:275`). No hay máquina de estados ni publicación
     por grupo.
   - Las pistas admiten hasta 5 (`:274`). «Exactamente 3» sólo es una
     ADVERTENCIA del contrato (`ingesta/contrato/validar.py:84`).
   - Editar, publicar o borrar ejercicios **no** deja auditoría.

## 2. Los seis bloqueos

### A. Dónde se ejecuta Python/SymPy

**Estado (🟡):**

- `lib/ingesta/puente.ts` lanza `python -I -X utf8 ingesta/validar_paquete.py
  --formato-puente --catalogo=<ruta>` con `spawn`, sin shell.
- Límites: entrada de 2 MiB, salida de 8 MiB, 120 s, 2 procesos simultáneos y
  8 en cola.
- Dependencias: `sympy==1.14.0`, `mpmath==1.3.0`.
- La aplicación se publica con `vercel-build` en Vercel y también hay un
  `render.yaml` (runtime `node`). Ninguno instala Python ni `.venv`.
- Con la bandera activada, el resultado hoy es un 5xx `validacion_no_disponible`
  con mensaje fijo (🟢 probado con el puente real sin configurar).

**Afectados:**

- `lib/ingesta/puente.ts`, `configuracion.ts` y `servidor.ts`;
- `ingesta/validar_paquete.py`, `ingesta/contrato/*` e `ingesta/verificador/*`;
- `ingesta/requirements.txt`.

| Opción | A favor | En contra |
|---|---|---|
| 1. Servicio HTTP de Python aparte (Render web service u otro proveedor de contenedores) | Mismo código Python y mismo informe (`interpretarInforme` no cambia); aislamiento real; ya hay cuenta en Render | Un servicio más que operar; arranque en frío en planes gratuitos; hace falta firma servidor a servidor |
| 2. Función Python en el mismo proveedor de la app | Un solo proveedor | ⚪ Hay que verificar con el plan vigente el tamaño del paquete (SymPy), la duración máxima y el aislamiento por proceso; el modelo de ejecución cambia |
| 3. SymPy en WebAssembly (Pyodide) dentro de Node | Sin servicio aparte | Arranque y memoria altos, otro entorno que validar contra el Python actual y riesgo de diferencias de resultado; no recomendada |
| 4. Validación local + subir el informe | Sin infraestructura | Habría que confiar en un informe externo, lo que rompe la garantía «el servidor valida los mismos bytes»; no recomendada |

**Requisitos de la opción 1 (contrato de `T6_1_INTEGRACION.md` §4.2):**

- **Autenticación:** `X-Firma: HMAC-SHA256(secreto, marcaDeTiempo + "\n" +
  sha256(cuerpo))`, `X-Marca-Tiempo` con una ventana de ±300 s y caché de
  firmas vistas.
  - Secreto `INGESTA_SERVICIO_SECRETO`, distinto por entorno, sólo en
    variables de servidor.
  - El servicio también firma la respuesta, o como mínimo devuelve el sha256
    de la entrada, que el importador ya compara (`sha256_discrepante`).
- **Exposición:**
  - sólo `POST /v1/validar` y `GET /salud`;
  - sin CORS;
  - el navegador nunca lo llama;
  - si el proveedor lo permite, restringir el origen por red.
- **Límites:**
  - 2 MiB de entrada, 8 MiB de informe, 120 s;
  - 1–2 validaciones por instancia; `429` si está lleno, que el puente traduce
    a `ocupado` (reintentable y no registrado).
- **Errores y registros:**
  - el cuerpo y el informe nunca se registran, sólo el sha256, la duración y
    el código;
  - los fallos se traducen a los códigos que el puente ya conoce.
- **Catálogo:** viaja con el servicio (§B).
- **Coste y disponibilidad ⚪:**
  - el plan gratuito de Render duerme (30–50 s en frío). Aceptable para una
    herramienta de administración, no para el alumnado, que no la usa;
  - uno de pago evita el arranque en frío;
  - hay que confirmar los precios vigentes antes de recomendar un plan.

**Necesitamos de Virrey:**

- dónde corre producción;
- el presupuesto;
- la aprobación de un servicio aparte (decisión 2).

**Se puede hacer antes de decidir:**

- el transporte remoto en el puente (`DependenciasPuente.lanzar` ya es
  inyectable), detrás de `INGESTA_SERVICIO_URL`;
- la capa HTTP mínima en Python;
- pruebas con un servidor local.

**Sigue bloqueado:** desplegar el servicio, crear secretos reales y activar la
bandera en cualquier entorno remoto.

### B. Catálogo CNEB (`INGESTA_CATALOGO_CNEB`)

**Estado (🟡):**

- Next **no lee** el catálogo: sólo pasa la ruta a Python
  (`puente.ts:513`).
- Python lo carga con `cargar_catalogo` (`ingesta/contrato/catalogo.py:192`):
  - JSON UTF-8 de 1 MiB como máximo, con validación estricta;
  - campos: `marco_curricular`, `nivel`, `ciclos{ciclo: [grados]}`,
    `competencias[{id, nombre, ramas_afines[], capacidades[],
    desempenos_referenciales_por_grado{}}]` y `capitulos[]` (opcional, D2).
- El catálogo real del cliente pesa 17 KB, tiene 4 competencias y **no trae
  `capitulos[]`**, así que se usa la clave derivada.

**Qué pasa si falla:**

| Situación | Resultado |
|---|---|
| Sin variable | `catalogo_no_configurado` |
| Ilegible o mal formado | `catalogo_invalido` (código de salida propio) |

En los dos casos es un fallo de ejecución: no se escribe nada y la respuesta
es 5xx con mensaje fijo.

**¿Un cambio de catálogo invalida lo importado?**

- No automáticamente: lo importado guarda su identidad (capítulo y
  competencia) y su informe.
- Pero:
  1. una competencia renombrada o retirada hace que la **siguiente**
     importación de esa unidad se rechace;
  2. añadir `capitulos[]` cambia el modo de identidad (CATÁLOGO): las unidades
     importadas con clave derivada quedan bloqueadas
     (`unidad_con_clave_derivada`) hasta re-clavarlas, que es una operación
     explícita pendiente;
  3. no hay forma de saber qué catálogo validó cada versión (hallazgo 4).

**Opciones:**

| Opción | A favor | En contra |
|---|---|---|
| 1. El catálogo empaquetado con el servicio de validación (imagen o repositorio privado del servicio), con versión y sha256 | Cambiarlo exige revisión y despliegue; inmutable en ejecución; Next no lo necesita | Cada cambio implica desplegar el servicio |
| 2. Archivo en el servidor de Next (ruta en una variable) | Simple en local | En serverless no hay un disco persistente fiable; habría que versionarlo con la app, y el material del cliente no debe ir al repositorio público |
| 3. Tabla en la base de datos editable por SUPERADMIN | Flexible | Un cambio accidental altera lo que se acepta; necesita auditoría y su propia validación; más superficie |

**Recomendación:**

- Opción 1.
- El informe añade `catalogo.version` y `catalogo.sha256`, y el importador los
  guarda en `paquetes_curriculares.informe`. Es un cambio aditivo en el
  informe, sin esquema.
- El repositorio del servicio debe ser **privado**: el catálogo es material del
  cliente.

**Necesitamos de Virrey:**

- quién aprueba los cambios del catálogo;
- si entregarán `capitulos[]` (decisión 4).

**Se puede hacer antes de decidir:** la huella del catálogo en el informe
(Python + `interpretarInforme`, con pruebas).

**Sigue bloqueado:** dónde se instala en producción.

### C. Aprobación del esquema

**Contenido del borrador (`ingesta/bd_t5/A_paquetes_curriculares.sql` +
`A_schema_prisma.diff`):**

- **Enums:** `EstadoPaquete` (IMPORTADO/RECHAZADO/FALLIDO), `OrigenCapitulo`
  (CATALOGO/DERIVADA) y `AccionEjercicioPaquete`
  (CREADO/REUTILIZADO/ACTUALIZADO/REACTIVADO).
- **Tablas nuevas:**
  - `paquetes_curriculares`: registro de cada intento y de cada versión
    importada, con identidad, versión, vigente, `reemplazadoEn`, informe e
    importador;
  - `paquete_curricular_ejercicios`: pertenencia de ejercicios por versión,
    con instantánea del contenido.
- **Columnas nuevas, NULL y sin DEFAULT:**
  - `nodos_conocimiento.paqueteId`;
  - `ejercicios.paqueteId` y `capacidadCneb`;
  - `procedimientos.paqueteId` y `capacidadCneb`.
- **FK:** todas `ON DELETE RESTRICT` hacia `paquetes_curriculares`;
  `importadoPorId` → `usuarios` (SET NULL); pertenencia → `ejercicios`
  (SET NULL, conserva la instantánea).
- **Índices únicos parciales:**
  - `sha256_importado`;
  - `vigente_unico (capituloId, competenciaId) WHERE vigente`;
  - `version_unica`;
  - pertenencia `(paqueteId, ruta)` y `(paqueteId, ejercicioId)`.
- **CHECK:** sha256 hexadecimal, coherencia de IMPORTADO, grado 1–10, versión
  ≥ 1, `vigente` sólo si IMPORTADO, formato de `capituloId` y origen
  CATALOGO/DERIVADA frente al prefijo `der.`.
- **Triggers:** ninguno.
- **RLS:**
  - activada **sin políticas** en las dos tablas nuevas, más `REVOKE ALL` a
    `anon` y `authenticated` si existen;
  - las tablas existentes no cambian (ninguna tiene RLS hoy).
- **No toca** `ejercicios_maestro_unico` ni ninguna fila existente.

**Compatibilidad:**

- 🟢 `prisma migrate diff` sobre una base migrada en PGlite: sin deriva de
  tablas, columnas, enums ni FK. Lo único que Prisma no modela son los índices
  parciales y los CHECK manuales, como ya pasa con `ejercicios_maestro_unico`.
- 🟢 El cliente generado del borrador encaja en `ClientePrismaImportacion`; el
  actual no.
- 🟡 Ningún modelo existente pierde campos.

**Orden de despliegue:**

1. Aprobación.
2. `git apply` del diff.
3. Carpeta de migración con una fecha **posterior** a la última migración de la
   rama base en ese momento. Hay que revisarlo justo antes, porque
   `feat/pmv3-staging` puede haber recibido migraciones nuevas.
4. Desplegar en staging (lo aplica `vercel-build`).
5. Verificar (§D).
6. Cambiar `ALMACEN` y añadir `paqueteId` al `select` de la semilla.
7. Producción.

La migración y el código que la usa pueden ir en el mismo despliegue: el
código no lee las tablas hasta que se active la bandera.

**Riesgos y reversión:**

- **Para el contenido existente:** ninguno identificado. La migración es
  aditiva, y las FK van sobre columnas nuevas, todas NULL.
- **Prisma no tiene migraciones «down».** Revertir es SQL manual (FK →
  índices → columnas → tablas → enums), y sólo es limpio **antes** de importar
  nada.
- **Después de importar**, las FK RESTRICT obligan a borrar primero el
  contenido importado. Por eso el plan de reversión real es: copia de
  seguridad y bandera apagada.
- `prisma migrate resolve` también hace falta para retirar la migración del
  historial.

**PGlite frente a Supabase:**

| | PGlite (🟢 hecho) | Supabase staging (⚪) |
|---|---|---|
| Versión | PostgreSQL 19 (WASM) | La del proyecto Supabase |
| Roles | Emulados (`app_owner` sin BYPASSRLS, `anon`, `authenticated`, `service_role`) | Reales: dueño de las tablas, `postgres`, grants por defecto |
| Conexiones | **Una** sesión compartida | Pooler (Supavisor) en modo transacción + conexión directa para migrar |
| Concurrencia | No se puede probar | Bloqueo consultivo entre sesiones reales |
| Extensiones y ajustes | Por defecto | Los de Supabase (`statement_timeout`, etc.) |

**Lista de aprobación:** en `DECISIONES_CLIENTE_T7_1.md` (anexo), más los
puntos técnicos de §D.

### D. Permisos de Supabase y bloqueo consultivo

**Lo que hace el código (🟡):**

- `importarPaqueteCurricular` abre `prisma.$transaction(fn, {maxWait: 10 s,
  timeout: 30 s})`, que es una transacción interactiva.
- Dentro, `pg_advisory_xact_lock(hashtextextended(clave, 0))` por unidad (y
  por la clave derivada en modo CATÁLOGO).
- El bloqueo es **de transacción**: se libera al confirmar o revertir, nunca
  queda colgado y es compatible con el pooler en modo transacción, que fija
  una conexión de servidor durante toda la transacción.
- **Garantía de base de datos aunque el bloqueo fallara:** los índices
  `vigente_unico` y `version_unica` impiden dos vigentes o dos versiones
  iguales (🟢 23505 en PGlite). El peor caso es un error reintentable, nunca
  datos incoherentes.

**Sin verificar (⚪):**

1. Qué rol usa `DATABASE_URL` en staging y producción, y si es el **dueño**
   de las tablas que crea la migración. Si no lo es y no tiene BYPASSRLS, RLS
   sin políticas bloquearía al propio importador (🟢 reproducido en PGlite con
   un rol no dueño).
2. Que `REVOKE` deje a `anon` y `authenticated` sin acceso por la Data API (si
   está expuesta).
3. Que el pooler mantenga la transacción interactiva de Prisma en una sola
   conexión (`pgbouncer=true`, sin sentencias preparadas), y que dos
   importaciones simultáneas de la misma unidad se serialicen.
4. Que `P2002` y `meta.target` lleguen igual a través del pooler (el
   importador traduce los índices por nombre).
5. Que `statement_timeout` o los límites del pooler no corten la transacción
   antes de 30 s.
6. La semilla (`vercel-build`) después de importar contenido real.

**Plan de verificación en staging (con datos desechables y sin datos
personales):**

1. Identificar la base: proyecto Supabase **separado** de producción. Se
   anotan su referencia y quién la autorizó. Nunca se usa la URL de
   producción.
2. Desplegar la rama con la migración en ese entorno. Comprobar en
   `pg_tables` / `pg_class` el dueño de las tablas nuevas, y que RLS esté
   activa.
3. Como `anon` y `authenticated` (por la Data API o con `SET ROLE`):
   `select`/`insert` sobre las tablas nuevas → denegado.
4. Activar la bandera **sólo en staging**. Importar un paquete sintético
   (`SINT-*`, el de `qa/ingesta-bd-pglite.mjs`) → versión 1.
5. Concurrencia: dos peticiones simultáneas con dos versiones distintas de la
   misma unidad, en sesiones distintas → v1 y v2, una sola vigente. Repetirlo
   20 veces.
6. Reimportar los mismos bytes → duplicado. Corrección → v2; la v1 queda
   intacta.
7. Forzar un fallo (un paquete que choque con `ejercicios_maestro_unico`) →
   reversión completa.
8. Volver a desplegar (corre la semilla) → lo importado queda idéntico. Es la
   comprobación §S de PGlite, sobre la base real de staging.
9. Limpieza: el contenido sintético se archiva, o la base de staging se
   recrea. Nada se borra en producción.

Las comprobaciones se automatizan en un script que **exige** una variable
`INGESTA_STAGING_CONFIRMADA=<ref del proyecto>` y se niega a correr si la URL
apunta al proyecto de producción.

**Necesitamos de Virrey:** que exista la base de staging y quién la autoriza
(decisión 3).

**Se puede hacer antes:** el script de verificación, probado contra PGlite.

### E. SVG

**Estado (🟡/🟢):**

- `lib/ingesta/svg.ts` aplica una **lista blanca** y **rechaza**, sin
  limpiar:
  - 5 KiB como máximo;
  - sin `script`, `on*`, `href`/`xlink:*`, `foreignObject`, `image`, `use`,
    `style`, `data:`/`javascript:` ni entidades/DOCTYPE;
  - sólo `url(#id)`.
- Python aplica una comprobación equivalente. Pruebas puras en
  `qa/ingesta-importador.mjs` §K.
- Un SVG **válido** se rechaza igualmente con `svg_no_soportado`
  (`lib/ingesta/mapeo.ts:107`) porque no hay destino. Con la política
  `revertir`, el paquete entero se rechaza.

**Destino actual de imágenes:**

- `lib/imagenes/*`: sólo PNG, JPEG y WebP de 2 MB como máximo.
- Se guardan en el bucket **público** de Supabase, o en `imagenes_contenido`
  servida por `GET /api/imagenes/{id}` con CSP `default-src 'none'; sandbox`
  y `nosniff`.
- `borrarSiHuerfanas` borra lo que `enUso` no encuentra (hallazgo 5).

| Opción | A favor | En contra |
|---|---|---|
| 1. Tabla propia (o `imagenes_contenido` con `tipo = image/svg+xml`) servida por `/api/imagenes/{id}` con la misma CSP; se muestra **siempre** con `<img>` (nunca en línea en el DOM) | Sin exposición pública directa; los scripts no se ejecutan en `<img>`; inmutable por id → las versiones conservan su gráfico | `imagenes_contenido` no tiene esquema de propiedad para contenido maestro; hay que ajustar `enUso`, o no borrar nunca los gráficos importados |
| 2. Rasterizar a PNG al importar | Sin SVG en ejecución | Dependencia nueva (rasterizador); pierde nitidez; cambia los bytes respecto al paquete |
| 3. Bucket público de Supabase | Ya existe | Un SVG público se sirve con su propio tipo y, abierto directamente, es un documento activo; no recomendada |

**Referencias entre versiones:**

- Guardar el gráfico por **contenido** (sha256 → id) y referenciarlo desde el
  ejercicio y desde la instantánea de la versión.
- Nunca reescribir ni borrar un gráfico referenciado por cualquier versión.
- `enUso` debe incluir `paquete_curricular_ejercicios.contenido`, o bien los
  gráficos importados se excluyen de `borrarSiHuerfanas`.

**Recomendación:** opción 1, sólo `<img>` y con la lista blanca actual.

**Necesitamos de Virrey:** si habrá SVG pronto y la aprobación (decisión 5).

**Bloqueado:** persistir SVG (y sólo eso: los paquetes sin gráficos no
dependen de esto).

### F. Copy-on-Write y `ejercicios_maestro_unico`

**Hechos:**

- 🟢 Índices existentes (migración `20261117120000_pmv3_hito1_bancos_docentes`):
  - `ejercicios_maestro_unico (motor, nivel, enunciado) WHERE ambito = 'MAESTRO'`;
  - `ejercicios_banco_docente_unico (autorId, nodoId, enunciado) WHERE ambito = 'DOCENTE'`.
- 🟡 `AmbitoContenido` = {MAESTRO, DOCENTE}. El catálogo **propio de un
  colegio** usa `MAESTRO` + `institucionId`. Por eso comparte el índice con el
  catálogo oficial (`institucionId = null`), y por eso una copia de colegio
  con el mismo enunciado es imposible (🟢 23505).
- 🟢 Con `motor = NULL` el índice no protege nada (hallazgo 1).
- 🟡 Copia existente: `POST /api/docente/ejercicios/[id]/copiar`.
  - Sólo DOCENTE.
  - Copia un MAESTRO **publicado** al banco **privado** del docente
    (`ambito = DOCENTE`, `BORRADOR`, `metadatos = {copiadoDe}`).
  - No copia los `metadatos` del original (se pierden la locución y la fórmula
    importadas).
  - No guarda la versión de origen ni ofrece «volver al original».
- 🟡 Historial:
  - el PATCH de ejercicios guarda el contenido **anterior** en
    `EjercicioVersion` cuando cambian el enunciado, la respuesta, las pistas o
    la imagen;
  - no hay listado ni restauración;
  - las versiones de unidad importada viven en `paquetes_curriculares` + la
    pertenencia.

**Solución 1 — conservar el índice y representar las copias aparte:**

- Nuevo valor de enum (p. ej. `ADAPTACION`, nombre por decidir), o reutilizar
  `DOCENTE` si la copia es por docente.
- Columnas `origenMaestroId` (FK a ejercicios, RESTRICT) y
  `origenMaestroVersion`.
- Índice `(institucionId, origenMaestroId) WHERE ambito = 'ADAPTACION' AND
  estado <> 'ARCHIVADO'`: una adaptación viva por colegio y ejercicio. Si la
  copia es por docente, `(autorId, origenMaestroId)`.

| Criterio | Efecto |
|---|---|
| Registros existentes | Ninguno se reescribe. Los de colegio actuales (`MAESTRO` + `institucionId`) siguen como están; migrarlos sería una decisión aparte |
| Prisma | `ALTER TYPE … ADD VALUE` y columnas nuevas, expresables; el índice parcial es SQL manual (como hoy) |
| Complejidad de la migración | Media-baja, aditiva. `ADD VALUE` no puede usarse en la misma transacción en que se crea: va en una migración propia |
| Unicidad y concurrencia | El catálogo oficial sigue protegido por el índice actual, sin tocarlo. Las adaptaciones, por su índice propio |
| Duplicados maestros | Sin cambio (más el índice adicional para `motor` NULL, ver abajo) |
| Aislamiento entre colegios | Por `institucionId` (o `autorId`) más las guardas actuales (`puedeLeerEjercicio`/`puedeEscribirEjercicio`), que hay que extender al nuevo ámbito y probar |
| Historial | El original no se toca. La adaptación tiene su propio `EjercicioVersion`. `origenMaestroVersion` dice de qué versión salió y permite avisar «el original cambió» |
| Editar y restaurar | Editar = PATCH de la adaptación. «Volver al original» = archivarla (el alumnado vuelve a ver el maestro) o crear una nueva desde la versión vigente |
| Coste | Cada lectura que hoy resuelve «catálogo del colegio» debe preferir la adaptación sobre el original: un cambio de consulta en tutor, tareas y prácticas (hay que inventariarlo) |

**Solución 2 — cambiar la unicidad (ámbito/propiedad + capítulo):**

- Crear **primero** `(COALESCE("institucionId", ''), motor, nivel, enunciado)
  WHERE ambito = 'MAESTRO'` (opcionalmente con `nodoId` o la unidad) y **después**
  retirar `ejercicios_maestro_unico`.

| Criterio | Efecto |
|---|---|
| Registros existentes | Ninguno se reescribe; el índice nuevo puede fallar al crearse si ya hay duplicados por colegio (comprobar antes) |
| Prisma | Índice de expresión = SQL manual; `migrate diff` lo verá como deriva igual que hoy |
| Complejidad | Media. **Sustituye** una protección del catálogo oficial: va contra la restricción de no reemplazar el índice, así que exigiría una aprobación explícita |
| Unicidad y concurrencia | Mientras se crea el índice nuevo, el antiguo sigue: no hay ventana sin protección si se hace en ese orden. Añadir el capítulo a la clave **relaja** la unicidad oficial: el mismo enunciado podría repetirse en dos capítulos |
| Aislamiento entre colegios | Correcto por la clave, pero el colegio sigue en `ambito = MAESTRO`, que confunde «oficial» con «del colegio» |
| Historial y restauración | La copia de colegio es una fila independiente, **sin vínculo** con el original (no hay `origenMaestroId`): no se puede avisar de cambios ni «volver al original» sin añadir también las columnas de la solución 1 |

**Recomendación (requiere aprobación del cliente): Solución 1.**

- No toca el índice que protege el catálogo oficial.
- Es aditiva.
- Da a las adaptaciones su vínculo y su versión de origen, que es lo que hace
  posible «volver al original» e informar de cambios.

**Por separado, y con la misma aprobación:**

- cerrar el hueco de `motor` NULL con un índice **adicional** (sin quitar el
  actual), p. ej. `(nivel, enunciado) WHERE ambito = 'MAESTRO' AND
  "institucionId" IS NULL AND motor IS NULL`;
- antes, consulta de solo lectura en staging para confirmar que no hay
  duplicados;
- `NULLS NOT DISTINCT` también sirve si la versión de Supabase lo admite
  (PostgreSQL ≥ 15; ⚪ verificar la versión del proyecto).

**Pregunta abierta para el cliente:** ¿la copia es **por docente** (ya existe
la base: ámbito DOCENTE) o **por colegio**? Cambia el índice y las guardas,
no el enfoque.

## 3. Arquitectura propuesta para T8 (revisión curricular)

### 3.1 Qué existe, qué se reutiliza y qué falta

| Pieza | Estado |
|---|---|
| Previsualizar/importar paquete (SUPERADMIN, bandera, auditoría) | **Existe** (T7) |
| Render KaTeX: `components/math.tsx` (`Math`, `TextoMatematico`) | **Reutilizable** para la vista previa. No sirve de lint (`throwOnError:false`) |
| Lint KaTeX en el servidor: `renderiza` en `lib/docente/verificar-pasos.ts:136` (`throwOnError:true`) | **Reutilizable con cambios** (extraer y aplicarlo a enunciados) |
| Editores: `components/docente/gestor-ejercicios.tsx`, `gestor-procedimientos.tsx`, `campo-latex.tsx` | **Reutilizables con cambios.** La vista previa de ejercicios trata el enunciado como notación plana (`planoALatex`), no como LaTeX importado. Están atados a `/api/docente/*` |
| Validación al guardar: `validarEjercicio` (`lib/docente/validador.ts:117`, motor TypeScript) | **Reutilizable.** **No** usa SymPy: la revalidación con SymPy por ejercicio necesita una entrada nueva en Python (hoy el puente valida paquetes completos) |
| Historial con restauración: `fichas-metodo/[id]/versiones` (listar + restaurar creando una versión nueva) | **Patrón a copiar** para ejercicios |
| `EjercicioVersion` (guarda el contenido anterior en cada PATCH con cambio) | **Existe**; faltan la lista y la restauración |
| Publicación por capítulo completo | **No existe** (todo es por fila; `estado` es libre en el PATCH) |
| Exactamente 3 pistas | **No existe** en la app (máximo 5; sólo advertencia en el contrato) |
| Metadatos CNEB editables (capacidad, competencia, capítulo) | **Requiere esquema** (`capacidadCneb`, `paquetes_curriculares`; decisión 3) |
| Copy-on-Write de colegio | **Requiere esquema + decisión** (§F, decisión 1) |
| Revalidación SymPy | **Bloqueada** por el servicio de Python (§A, decisión 2) |
| SVG | **Bloqueado** (§E, decisión 5) |
| Auditoría de edición y publicación de ejercicios | **No existe** (sólo procedimientos y fichas auditan la publicación) |

### 3.2 Páginas y componentes

- `app/admin/revision/page.tsx` (servidor):
  - `exigirSuperadmin` en la página, como las demás de `/admin`;
  - lista de unidades: capítulo, competencia, origen, versión vigente, estado
    y nº de problemas.
- `app/admin/revision/[paqueteId]/page.tsx`: versión concreta; las históricas
  son de sólo lectura. Tres pestañas, cada una un componente de cliente que
  sólo habla con `/api/admin/revision/*`:
  1. `PestanaMetadatos`: competencia, capacidades, desempeño, grado, rama,
     tema. Validados contra el catálogo **en el servidor**.
  2. `PestanaMetodos`: métodos y procedimientos con explicación y locución
     del avatar (hoy en `Procedimiento.descripcion` y `pasos[].explica`) y
     vista previa KaTeX.
  3. `PestanaEjercicios`: enunciado LaTeX (multilínea) con vista previa
     KaTeX, respuesta, **exactamente 3** pistas, lint inmediato y estado de
     verificación.
- Componentes nuevos en `components/admin/revision/*`. Se extraen piezas de
  `components/docente/*` en lugar de duplicarlas.

### 3.3 Límites de servidor

- **Rutas nuevas** bajo `/api/admin/revision/*`, cada una con
  `exigirSuperadmin()`. El middleware no cubre `/api/admin`.
- **No** se reutilizan las rutas `/api/docente/*` para el contenido maestro
  importado: también aceptan a DOCENTE (con otras guardas) y tienen
  `estado` libre.
- **Guardar** (`PATCH /api/admin/revision/ejercicios/[id]`):
  - cambia sólo campos de contenido, **nunca** `estado`;
  - transacción con `EjercicioVersion` y `LogAuditoria`;
  - lint KaTeX y `validarEjercicio` síncronos.
- **Validar unidad** (`POST /api/admin/revision/[paqueteId]/validar`):
  - reconstruye el paquete v2.2 desde las filas en BORRADOR y lo pasa por el
    puente (T1–T3 + SymPy) completo;
  - guarda el informe y su sha256;
  - es asíncrono para la UI: devuelve el informe al terminar, en ≤120 s.
- **Publicar unidad** (`POST /api/admin/revision/[paqueteId]/publicar`):
  - exige que el último informe de validación corresponda al contenido
    **actual** (hash de las filas) y sea `ok`;
  - transacción con bloqueo de la unidad;
  - todas las filas de la unidad pasan a PUBLICADO a la vez y se registra la
    versión publicada;
  - auditoría.
- **Historial:** `GET …/versiones` y `POST …/versiones/restaurar`, que crea
  una versión nueva (patrón de las fichas).

### 3.4 Reglas de autorización

| Acción | Quién |
|---|---|
| Ver, editar, validar y publicar contenido maestro | Sólo SUPERADMIN |
| Ver el maestro publicado | Todos los roles, como hoy |
| Adaptar el maestro | DOCENTE (o el colegio), sólo sobre una copia (§F); nunca sobre el maestro |
| DIRECTOR y GESTOR | Sin acceso de escritura |

Toda escritura de contenido maestro deja auditoría.

### 3.5 Flujos

1. **Borrador.** Lo importado entra en BORRADOR (N3). Guardar no cambia el
   estado. Cada guardado con cambio crea una `EjercicioVersion` y una fila de
   auditoría.
2. **Validación.**
   - Inmediata, en el navegador y en el servidor al guardar: KaTeX y la
     estructura (3 pistas).
   - De la unidad, en el servidor: el puente completo. Marca la versión como
     «validada para el hash X».
3. **Publicación.**
   - Unidad completa.
   - Sólo si «validada para el hash actual».
   - Atómica.
   - Crea la versión publicada; la anterior publicada queda en el historial.
4. **Adaptaciones** (después de la decisión 1).
   - Copiar crea la adaptación con `origenMaestroId` y `origenMaestroVersion`.
   - Editar la modifica.
   - «Volver al original» la archiva.
   - Si el maestro publica una versión nueva, la adaptación muestra «el
     original cambió».

## 4. Plan por etapas

Complejidad: B (baja), M (media), A (alta). Sin fechas: dependen de las
respuestas.

| Etapa | Contenido | Depende de | Compl. |
|---|---|---|---|
| T8.0 | Huella del catálogo en el informe (§B). Script de verificación de staging probado en PGlite (§D). Transporte remoto del puente + capa HTTP en Python, con un servidor local (§A) | Nada (no activa nada) | M |
| T8.1 | Adoptar el esquema A en staging y verificar §D. Cambiar `ALMACEN`. `paqueteId` en la semilla | Decisión 3 + staging | M |
| T8.2 | Índice adicional para `motor` NULL (tras confirmar que no hay duplicados) | Decisión 1 + staging | B |
| T8.3 | Página de lista de unidades + versión de sólo lectura (3 pestañas, sin edición) | T8.1 | M |
| T8.4 | Edición en BORRADOR: rutas `/api/admin/revision/*`, lint KaTeX, 3 pistas, `EjercicioVersion`, auditoría | T8.3 | M |
| T8.5 | Validar unidad (reconstruir el paquete → puente). Revalidación SymPy | T8.4 + decisión 2 (servicio desplegado) | A |
| T8.6 | Publicar unidad (atómica, ligada al hash validado) + historial y restauración | T8.5 + decisión 6 | A |
| T8.7 | Adaptaciones (Copy-on-Write) | Decisión 1 + migración propia | A |
| T8.8 | SVG | Decisión 5 + migración/almacén | M |

## 5. Criterios de aceptación y pruebas

**Por etapa, como mínimo:**

1. **Autorización:**
   - cada ruta nueva: sin sesión → 401; DOCENTE, DIRECTOR, GESTOR y
     ESTUDIANTE → 403 (ampliar el patrón de `qa/ingesta-admin.mjs`);
   - comprobación estática de que cada ruta llama a `exigirSuperadmin`.
2. **Guardar:**
   - nunca cambia `estado`;
   - crea una `EjercicioVersion` con el contenido anterior;
   - escribe auditoría sin contenido;
   - rechaza LaTeX que KaTeX no compila y un número de pistas ≠ 3.
3. **Publicar:**
   - con un informe de un hash antiguo → 409;
   - con el informe correcto → todas las filas de la unidad publicadas o
     ninguna (inyección de fallo a mitad → reversión, en PGlite).
4. **Historial:** restaurar crea una versión nueva; ninguna versión se borra
   ni se modifica.
5. **Semilla:** la prueba §S de `qa/ingesta-bd-pglite.mjs` sigue pasando con
   contenido editado y publicado.
6. **Adaptaciones:**
   - el original queda intacto, byte a byte;
   - un colegio no ve ni edita la adaptación de otro;
   - «volver al original» funciona;
   - `ejercicios_maestro_unico` sigue presente (comprobación en PGlite).
7. **Regresión:** typecheck, pytest, todas las `qa:ingesta-*`, `hito1`,
   `matematicas`, `pmv3-tutor-motor`, `pmv3-pizarra-sincronia` y `rigor`.

## 6. Seguridad (requisitos para todas las etapas)

- Rutas sólo de servidor, `exigirSuperadmin()` en cada una, contexto desde la
  sesión, nunca `NEXT_PUBLIC_*`.
- Sin SQL a mano ni `as any` para sortear tipos. Las migraciones, aditivas y
  aprobadas.
- No reemplazar `ejercicios_maestro_unico`.
- Mensajes saneados; registros sin contenido; secretos sólo en variables de
  servidor.
- La bandera `INGESTA_CURRICULAR_HABILITADA` sigue desactivada salvo orden
  explícita por entorno.

## 7. Condiciones de go/no-go

| Paso | GO sólo si |
|---|---|
| Empezar T8.0 | Ya (no cambia el comportamiento ni el esquema) |
| Adoptar el esquema en staging (T8.1) | Decisión 3 aprobada + base de staging identificada y separada de producción |
| Activar la bandera en staging | T8.1 verificado (§D, pasos 2–8) + servicio de validación accesible desde staging (decisión 2) |
| Activar en producción | Todo lo anterior + copia de seguridad verificada + aprobación explícita del cliente |
| Interfaz de edición (T8.4) | T8.1 hecho (las filas importadas existen) |
| Publicación (T8.6) | Decisión 6 + T8.5 |
| Adaptaciones (T8.7) | Decisión 1 + migración aprobada |
| SVG (T8.8) | Decisión 5 |

**Hoy: NO-GO para activar la importación en cualquier entorno remoto y para
T8.4 en adelante.** GO para T8.0.
