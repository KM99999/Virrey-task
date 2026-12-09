# T6.2 — Decisiones del cliente, verificación de la migración e integración

> **Alcance:**
>
> - alinear el importador con las decisiones de Virrey (motores, unidades sin
>   motor, identidad por capítulo y competencia, versiones);
> - verificar el borrador de migración en un PostgreSQL **desechable**;
> - diseñar (sin implementar) la interfaz de revisión curricular del
>   administrador.
>
> **No** empieza T7 ni T8, y no implementa la interfaz.
>
> **No se tocó producción ni ninguna base identificable:**
>
> - la única base usada es PGlite, **en memoria**, dentro del proceso de
>   prueba, y desaparece al terminar;
> - no se aplicó ninguna migración en otro sitio ni se desplegó nada;
> - `prisma/schema.prisma` y `prisma/migrations/` no cambian, y el borrador
>   sigue en `ingesta/bd_t5/`.

**Cómo leer las verificaciones** (cada afirmación lleva una de estas marcas):

| Marca | Significa |
|---|---|
| 🟢 **PG** | Verificado contra PostgreSQL. Aquí siempre es **PGlite** (PostgreSQL compilado a WebAssembly) con Prisma real por el protocolo de PostgreSQL; **no** es Supabase. |
| 🟡 **MEM** | Verificado sólo con el almacén en memoria o con dobles (mocks) |
| ⚪ **NO** | No verificado |

Documentos relacionados: [`T6_1_INTEGRACION.md`](T6_1_INTEGRACION.md) (§10:
D2, motores, N2) · [`T6_IMPORTADOR.md`](T6_IMPORTADOR.md) ·
[`ESQUEMA_BD_T5.md`](ESQUEMA_BD_T5.md).

---

## 1. Decisiones confirmadas por el cliente (Virrey)

| Tema | Decisión | Estado |
|---|---|---|
| `motor_id` | Cinco ids canónicos: `ecuaciones_lineales`, `derivadas`, `factorizacion`, `fracciones` y `aritmetica`. `lineales` es alias de `ecuaciones_lineales`. `algebra_simbolica_v1` era **ilustrativo** y no se asigna a ningún motor. | ✅ Implementado (§2) |
| Unidades sin motor | `tiene_motor: false` + `motor_id: null` se importa **con normalidad** al catálogo maestro y pasa la misma validación (contenido, KaTeX, SymPy). Sólo no tendrá corrector interactivo. | ✅ Implementado y probado (§2.2) |
| Varias competencias | Un paquete por cada **(capítulo estable, competencia CNEB)**. El id del capítulo es distinto del sha256 del archivo. | ✅ Es el modelo implementado (D2/D4, §3) |
| Versiones | Conservar versiones, referencias y copias de colegio. Una revisión aceptada pasa a ser la vigente sin borrar la historia. | ✅ Implementado. 🟢 PG para todo salvo la concurrencia real (§4) |
| Revisión del administrador | Tabla editable de tres pestañas antes de publicar | 📐 **Sólo diseño** (§7) |
| Copy-on-Write para docentes | La edición de un docente nunca modifica el catálogo maestro | 📐 Hallazgos y diseño (§8) |

## 2. Motores

### 2.1 Comportamiento implementado (`lib/ingesta/motores.ts`)

| `tiene_motor` | `motor_id` | Resultado | Código |
|---|---|---|---|
| true | `ecuaciones_lineales` | se importa con `ECUACIONES_LINEALES` | — |
| true | `lineales` | ídem (alias) | — |
| true | `derivadas` / `factorizacion` / `fracciones` / `aritmetica` | se admite el id; se importa con su motor si el motor reproduce las respuestas | (`motor_no_reproduce` si el contenido no cuadra con el motor) |
| true | `algebra_simbolica_v1` u otro | rechazo | `motor_sin_correspondencia` |
| true | `null` | rechazo | `motor_incoherente` (T3 ya da el error `campo_nulo`) |
| false | `null` | **se importa sin motor** (`motor = null`) | — |
| false | cualquier id (admitido o no) | rechazo | `motor_incoherente` (T3 lo advierte con `campo_incompatible`) |

- **Ninguna sustitución:** un id no admitido nunca se cambia por otro motor.
  Tampoco hay coincidencias aproximadas: `Lineales`, `lineal` y
  `ECUACIONES_LINEALES` se rechazan.
- **Mensajes accionables:** listan los ids admitidos y la forma «sin motor»
  (`tiene_motor: false`, `motor_id: null`). No repiten el valor recibido.
- **Dónde se decide:**
  - T3 (Python) valida el **contrato**: formato del id y coherencia de
    `tiene_motor`/`motor_id`.
  - La **lista** de motores es de la app (enum `Tema`), así que la aplica el
    importador.
  - Así hay una sola fuente: `MOTORES_CANONICOS` + `ALIAS_MOTOR`, comprobada
    contra la tabla que se construye del enum (`tablaMotores`).
- `MOTORES_EXTERNOS_PENDIENTES` pasa a llamarse `MOTORES_EXTERNOS_RECHAZADOS`,
  porque ya no está pendiente: el cliente lo decidió.

### 2.2 Unidades sin motor

- **Validación:** la misma. Prueba en Python:
  `test_sin_motor_se_valida_igual_que_con_motor`. Las verificaciones
  matemáticas, las combinaciones de plantilla y las plantillas son **idénticas**
  con y sin motor. Además, sin motor se siguen detectando una respuesta
  incorrecta (T1) y un LaTeX inválido (T2).
- **Importación:** tema, métodos, procedimientos y ejercicios entran al
  catálogo maestro con `motor = null` y se versionan igual.
  - 🟡 MEM: `qa/ingesta-importador.mjs` M.
  - 🟢 PG: `qa/ingesta-bd-pglite.mjs` P4.
- **Tiempo de ejecución:** la app ya trata `motor = null`, porque los docentes
  ya crean temas sin motor:
  - el diagnóstico (`lib/diagnostico/prueba.ts:82`) y las lecciones
    (`lib/leccion/disponibles.ts:42`) filtran `motor: { not: null }`;
  - la corrección cae en `SOLVERS_SIN_TEMA` (`lib/leccion/correccion.ts:167`);
  - el validador de la app no exige que el motor reproduzca la respuesta si
    `motor = null` (`lib/ingesta/mapeo.ts:273`).

  No se invoca ningún corrector interactivo para esas unidades. No hizo falta
  cambiar código de la app.

### 2.3 Ejemplo real del cliente

Se prueba en memoria, sin modificar el archivo
(`test_ejemplo_real_del_cliente_sin_motor` y `qa/ingesta-importador.mjs` M2,
con Python real y el catálogo real):

| Variante | Resultado |
|---|---|
| Tal cual (`algebra_simbolica_v1`) | `motor_sin_correspondencia` |
| `tiene_motor: false`, `motor_id: null` | **importado**, `motor = null`, clave derivada `der.secundaria-1.algebra.ecuaciones-lineales-de-primer-grado` |
| `motor_id: "ecuaciones_lineales"` | **importado** con `ECUACIONES_LINEALES` (el motor reproduce sus respuestas) |

## 3. D2 — identidad: se conserva

Sin cambios de algoritmo respecto a `T6_1_INTEGRACION.md` §10.2. Se volvió a
comprobar:

| Garantía | Evidencia |
|---|---|
| Id oficial si el catálogo trae `capitulos[]` | 🟡 MEM (L) · 🟢 PG (P4, `origenCapitulo = CATALOGO`) |
| La clave derivada nunca pasa por oficial | CHECK `origen_capitulo` 🟢 PG (P2: `DERIVADA` sin `der.`, `CATALOGO` con `der.`/`DER.` → 23514). Prefijo reservado en T3 (pytest). |
| El sha256 no es identidad | Mismo archivo → `duplicado`; otro archivo de la misma unidad → versión nueva (🟢 PG) |
| La competencia forma parte de la identidad | La misma versión en otra competencia se admite (🟢 PG). Otra competencia del mismo capítulo es otra unidad (🟡 MEM). |
| Normalización y hash de temas largos deterministas, sin colisión al recortar | 🟡 MEM (L: tildes, mayúsculas y puntuación; dos temas largos que sólo difieren al final) |
| Renombrar el tema no sobrescribe | Otra unidad v1, y la anterior sigue vigente (🟢 PG) |
| De derivado a oficial no duplica | `unidad_con_clave_derivada` con ROLLBACK (🟢 PG). **No** hay migración automática de derivado a oficial (ver §3.1). |

### 3.1 Procedimiento futuro para pasar de clave derivada a id oficial (no implementado)

Cuando el catálogo traiga `capitulos[]`:

1. **Correspondencia explícita.** El administrador la prepara y aprueba:
   cada `der.…` existente se empareja con su id oficial. Nunca se deduce
   automáticamente.
2. **Una transacción por unidad,** con el bloqueo de las dos claves:
   - `UPDATE paquetes_curriculares SET "capituloId" = <oficial>, "origenCapitulo" = 'CATALOGO'`
     en **todas** las versiones de la unidad (los ids de fila no cambian);
   - `UPDATE nodos_conocimiento SET clave = 'cneb:<oficial>:<competencia>'`;
   - una entrada de auditoría con la clave anterior.
3. **Antes, comprobar** que no exista ya una unidad oficial con esa
   (capítulo, competencia). Si existe, fusionar es otra decisión.
4. **Después,** las importaciones con id oficial encuentran la unidad y crean
   la versión siguiente.

## 4. N2 — versiones: se conserva

| Garantía | Evidencia |
|---|---|
| Reimportar lo idéntico no hace nada | 🟢 PG: `duplicado` y conteos idénticos |
| Una corrección crea versión nueva | 🟢 PG: v2 y v3; los ejercicios son las **mismas filas** (B6), con instantánea en `ejercicio_versiones` |
| Las versiones anteriores se pueden consultar y no cambian | 🟢 PG: la fila de v1 es idéntica salvo `vigente`/`reemplazadoEn`; su pertenencia y su copia de `contenido` siguen |
| Una sola vigente por identidad | 🟢 PG: índice parcial (23505) y estado tras cada importación |
| Una corrección que falla no sustituye a la vigente | 🟢 PG: fallo inyectado **después** de escribir todo → ROLLBACK real, mismos conteos y v2 sigue vigente; el intento queda FALLIDO |
| Las copias de colegio son independientes | 🟢 PG: una versión nueva del maestro no toca filas con `institucionId`. Ver el hallazgo §5.4. |

## 5. Verificación de la migración

### 5.1 Entorno usado

- **PGlite 0.6.3** (`@electric-sql/pglite`, Apache-2.0), que informa
  PostgreSQL **19.0**, más `@electric-sql/pglite-socket` 0.3.3.
- **Instalación:** en el directorio temporal de la sesión, **fuera del
  proyecto**, con `npm install` normal y sin saltarse ninguna restricción. No
  se añadió ninguna dependencia al repositorio.
- **Aislamiento:**
  - la base es **en memoria**;
  - el servidor de protocolo escucha sólo en `127.0.0.1`, con un puerto
    efímero;
  - la URL de conexión se construye en la prueba, que **nunca** lee
    `DATABASE_URL` ni ningún secreto.
- **Roles de Supabase EMULADOS:**
  - `app_owner`: el rol que migra y con el que se conecta Prisma; sin
    superusuario ni BYPASSRLS; con `CREATE` en la base porque la primera
    migración hace `CREATE SCHEMA IF NOT EXISTS`;
  - `anon` y `authenticated`, con los privilegios por defecto que concede
    Supabase en `public`;
  - `service_role`, con BYPASSRLS;
  - un rol cualquiera sin BYPASSRLS.
- **Cómo repetirlo:** `INGESTA_PGLITE_DIR=<carpeta con pglite> npm run qa:ingesta-bd-pglite`.
  Sin la variable, la prueba se **omite** y lo dice.

**Límites de este entorno:**

1. **No es Supabase:**
   - la versión de PostgreSQL es otra (Supabase usa la suya);
   - no hay pooler (PgBouncer/Supavisor);
   - los roles son una emulación.
2. **Una sola sesión:** todas las conexiones comparten un único backend de
   PGlite. Por eso **no** se pudo probar la concurrencia real entre sesiones
   (bloqueo consultivo entre dos transacciones, aislamiento).
3. Los tiempos no son representativos.

### 5.2 Resultados (`qa/ingesta-bd-pglite.mjs`: **77 correctas, 0 fallidas**)

**P1 · Migración**

- 🟢 Las 25 migraciones existentes se aplican en una base vacía, como rol no
  superusuario.
- 🟢 El borrador se aplica encima, **con datos previos**.
- Comparando el catálogo del sistema antes y después:
  - `ejercicios_maestro_unico` queda **idéntico** (`(motor, nivel, enunciado) WHERE ambito = 'MAESTRO'`);
  - ningún índice, restricción ni columna existente cambia ni desaparece;
  - las únicas columnas nuevas en tablas existentes son `paqueteId`/`capacidadCneb`,
    todas NULL y sin DEFAULT;
  - los datos previos quedan intactos.
- 🟢 Las 2 tablas nuevas:
  - columnas exactamente las del borrador;
  - 3 enums con sus valores;
  - RLS activada **sin FORCE** y sin políticas;
  - dueño `app_owner`.

**P2 · Restricciones (SQL directo)**

🟢 Se comprueba que:

- `sha256_importado`: 23505 entre IMPORTADO; dos RECHAZADO sí se admiten;
- `vigente_unico` y `version_unica`: 23505 (la misma versión en otra
  competencia sí se admite);
- `importado_completo`, `origen_capitulo`, `capitulo_formato`,
  `sha256_formato`, `version_positiva`, `grado_rango` y `vigente_importado`
  fallan con 23514;
- FK: borrar una versión con contenido da **23001** (`restrict_violation`, por
  `ON DELETE RESTRICT`), y un `paqueteId` inexistente da 23503.

**P4 · Importador real + adaptador Prisma real**

🟢 Ver §2, §3 y §4. Además:

- **P2002 real:** `meta.target` es la **lista de columnas**, no el nombre del
  índice:

  | Restricción | `meta.target` |
  |---|---|
  | `sha256_importado` | `["sha256"]` |
  | `version_unica` | `["capituloId","competenciaId","version"]` |
  | `vigente_unico` | `["capituloId","competenciaId"]` |
  | `clave_tema` | `["clave"]` |
  | `ejercicio_maestro` | `["motor","nivel","enunciado"]` |

  `restriccionDeP2002` traduce bien los cinco, y el importador traduce el
  choque real con `ejercicios_maestro_unico` a `colision_ejercicio_maestro`,
  con ROLLBACK. Esto cierra la fila 3 de la lista de `T6_1_INTEGRACION.md` §5
  **en PGlite**; falta repetirlo en Supabase.
- **Python real (T1–T3) + Prisma → PostgreSQL:** importado.
- **FK con datos reales:** no se puede borrar una versión con contenido. Al
  borrar un ejercicio, su pertenencia queda con `ejercicioId` NULL y conserva
  `contenido`.

**P5 · Prisma frente a la base migrada**

🟢 `prisma migrate diff --from-url <PGlite> --to-schema-datamodel <esquema del borrador>`:

- **0 diferencias** de tablas, columnas, enums ni FK;
- **0 sentencias** que Prisma propusiera quitar.

**Defecto encontrado y corregido:** la primera ejecución proponía
`DROP INDEX "paquete_curricular_ejercicios_ejercicio_unico"`. Es un índice
único **no parcial** creado a mano en el SQL que el modelo Prisma no
declaraba, así que un futuro `migrate dev` lo habría borrado. El borrador lo
declara ahora con
`@@unique([paqueteId, ejercicioId], map: "paquete_curricular_ejercicios_ejercicio_unico")`.

Los índices parciales y los CHECK escritos a mano (como
`ejercicios_maestro_unico` desde el HITO 1) no aparecen en el diff: Prisma no
los modela ni propone quitarlos.

**Tipos:** 🟢 `qa:ingesta-tipos-prisma` (4/4): el cliente generado del borrador
encaja en `ClientePrismaImportacion`.

### 5.3 Concurrencia y reversión

- **Reversión:** 🟢 PG en tres casos:
  - fallo inyectado tras escribir;
  - P2002 real de `ejercicios_maestro_unico` a mitad;
  - `unidad_con_clave_derivada`.

  En todos, los conteos son idénticos antes y después.
- **Concurrencia:**
  - 🟡 MEM: con y sin bloqueo, en `qa/ingesta-importador.mjs` E.
  - En PGlite, dos importaciones simultáneas de la misma unidad acaban en v1 y
    v2 con una vigente, pero **quedan serializadas por el pool de una
    conexión**: no prueban el bloqueo.
  - ⚪ **NO verificado:** `pg_advisory_xact_lock` entre dos sesiones reales y
    a través del pooler de Supabase en modo transacción. Requiere un
    PostgreSQL con varias sesiones (staging). Es la fila 4 de §5 de
    `T6_1_INTEGRACION.md`.
  - La red de seguridad (el índice `vigente_unico`) sí está 🟢 PG.

### 5.4 Hallazgos que ya existían (no los introduce la migración; no se cambian)

1. **Copias de colegio con el mismo enunciado** (🟢 PG).
   - El catálogo propio de un colegio usa `ambito = MAESTRO` con
     `institucionId`.
   - Una copia de colegio con el **mismo** (motor, nivel, enunciado) que un
     ejercicio maestro choca con `ejercicios_maestro_unico` (P2002).
   - Al revés, un paquete cuyo ejercicio coincide con uno de un colegio se
     rechaza (`colision_ejercicio_maestro`).
   - Es el punto 4–5 de `ESQUEMA_BD_T5.md` §6.1. Resolverlo exige cambiar el
     índice, lo que **no** se hace aquí (no debilitar restricciones), y bloquea
     un Copy-on-Write que conserve el enunciado (§8).
2. **Exposición de tablas existentes por la Data API** (🟢 PG, emulado).
   - Con los privilegios por defecto de Supabase, `anon` **sí** lee tablas
     existentes como `ejercicios`, porque ninguna tabla del proyecto tiene RLS.
   - Las tablas **nuevas** no tienen ese problema (REVOKE + RLS).
   - Es real sólo si el esquema `public` está expuesto por la Data API del
     proyecto. ⚪ No verificado en Supabase.

## 6. RLS, permisos y roles

| Pregunta | Respuesta |
|---|---|
| ¿Con qué rol se conecta Prisma? | Con el usuario de `DATABASE_URL`/`DIRECT_URL` (`.env.example` sólo trae marcadores). En Supabase suele ser `postgres` (o `postgres.<ref>` por el pooler), pero **en este proyecto ⚪ no se ha verificado**: no hay credenciales ni base de desarrollo identificada. |
| ¿Es dueño o tiene BYPASSRLS? | Las tablas nuevas pertenecen al rol que ejecuta `migrate deploy` (🟢 PG: dueño = rol que migró). Si Prisma usa **ese mismo rol**, RLS sin políticas no le afecta (🟢 PG: el importador funciona como dueño sin BYPASSRLS). |
| ¿Y si no fuera el mismo rol? | 🟢 PG: con un rol que no es dueño ni tiene BYPASSRLS, el importador **no puede** escribir (RLS sin políticas lo bloquea), aunque tenga GRANT. Lo correcto es usar el rol dueño, no añadir políticas permisivas. |
| ¿Acceso por las API de Supabase? | `anon`/`authenticated`: **42501** en las dos tablas nuevas (REVOKE), 🟢 PG emulado. `service_role` (BYPASSRLS) **sí** lee: su clave sólo debe vivir en el servidor (ya es la regla del proyecto: nunca `NEXT_PUBLIC_*`). |
| ¿Coherente con la arquitectura? | Sí. La app accede a la base **sólo** por Prisma en el servidor, y la autorización está en la aplicación (`lib/rbac.ts`). Las tablas nuevas niegan todo por defecto a la Data API sin cambiar ninguna tabla existente. |

**Recomendación de mínimo privilegio para el despliegue:**

1. **Migrar y operar con el mismo rol dueño,** el de `DIRECT_URL`/`DATABASE_URL`,
   **sin** FORCE RLS. No dar BYPASSRLS a ningún rol nuevo.
2. **No añadir políticas** a `paquetes_curriculares` ni a
   `paquete_curricular_ejercicios`. Nadie fuera del servidor debe leerlas.
3. **Clave `service_role`:** la app ya la usa **sólo en el servidor**, y sólo
   para Storage (`lib/imagenes/almacen.ts:29`, `SUPABASE_SERVICE_ROLE_KEY` sin
   `NEXT_PUBLIC_`). No hay cliente de Supabase en el navegador: la base se usa
   sólo por Prisma. La ingesta no necesita esa clave.
4. **Antes de aplicar en staging,** comprobar con `SELECT current_user,
   rolbypassrls FROM pg_roles WHERE rolname = current_user` y
   `pg_get_userbyid(relowner)` que el rol de Prisma es el dueño. Comprobar con
   `has_table_privilege('anon', …)` que el REVOKE surtió efecto.
5. **Fuera de T6:** decidir si se activa RLS (o se revocan privilegios a
   `anon`/`authenticated`) en las tablas **existentes**, o si se deja de exponer
   `public` en la Data API (hallazgo §5.4.2).

**Lo que falta verificar en una base real ⚪:** el rol y el dueño reales; el
REVOKE con los roles reales de Supabase; el pooler en modo transacción con el
bloqueo consultivo; el `meta.target` de P2002 a través del pooler; y la versión
de PostgreSQL de Supabase.

## 7. Interfaz de revisión curricular del administrador (diseño, no implementado)

### 7.1 Lo que ya existe (inspección del código)

**Zona de administración:**

- `/admin` exige SUPERADMIN: `middleware.ts:35` + `ZONAS` en `lib/rbac.ts:33-45`,
  y otra vez en cada página (p. ej. `app/admin/ejercicios/page.tsx:37`).
- Las API de administración usan `exigirSuperadmin()` (`lib/admin/api.ts:28-49`).
- Hay páginas para colegios, usuarios, ejercicios, temas, aulas y auditoría.
  **No** hay páginas para procedimientos, paquetes ni revisión.

**Editores:** todos son rutas `/api/docente/*`, que reutilizan las pantallas
de administración:

- `GestorEjercicios` en `app/admin/ejercicios`;
- `GestorCurriculo` en `app/admin/temas`.

La escritura la decide `puedeEditarCurriculo` (DOCENTE o SUPERADMIN,
`rbac.ts:81-83`). DIRECTOR sólo lee y GESTOR no entra.

| Contenido | Ruta / esquema | Versiones al guardar |
|---|---|---|
| Tema | `temas/[id]` PATCH · `temaSchema` (`lib/docente/curriculo.ts:215-241`) | **Ninguna**. Si cambia el motor, revalida **todos** los ejercicios del tema. |
| Ejercicio | `ejercicios/[id]` PATCH · `ejercicioActualizacionSchema` (`curriculo.ts:248-294`) | `EjercicioVersion` + `version` + 1 si cambia el enunciado, la respuesta, las pistas o la imagen. 422 si `validarEjercicio` no lo acepta. |
| Procedimiento / método | `procedimientos/[id]` PATCH · `procedimientoSchema` (`lib/docente/procedimientos.ts:72-92`) | **Ninguna** (no hay tabla de versiones). Publicar exige `informe.valido` y registra `PROCEDIMIENTO_PUBLICADO`. |

**Validación reutilizable:**

| Comprobación | Dónde | Por fila |
|---|---|---|
| Campos, longitud, delimitadores, plantillas, motor | `validarEjercicio` (`lib/docente/validador.ts:117-341`) y `ejercicios/validar` (prueba sin guardar) | ✅ |
| KaTeX | Sólo en pasos de procedimiento: `katex.renderToString(…, {throwOnError: true})` (`lib/docente/verificar-pasos.ts:136-145`) | ✅ procedimientos; ❌ ejercicios |
| SymPy + LaTeX (T1–T2) + contrato (T3) | Python por el puente (`lib/ingesta/servidor.ts`), **sólo para el paquete entero** | ❌ No hay validación por fila |

**Componentes:**

- `components/math.tsx` (`Math`, `TextoMatematico`) para la vista previa
  KaTeX, y `components/docente/campo-latex.tsx` (`CampoLatex`).
- Pestañas hechas a mano, con `role="tablist"` (`components/gestor/panel-gestor.tsx:84-104`).
- Tablas `<table>` simples y primitivas de `components/ui/` (Tailwind + Radix).
- Patrón de página: una página de servidor (autorización + Prisma) y un
  gestor `"use client"` con `useTransition` y `pedir()`.

### 7.2 Choques entre el pedido del cliente y lo que existe

1. **Metadatos CNEB.** No hay columnas CNEB en tema ni en ejercicio:
   competencia, capacidades, desempeño, rama y grado sólo existen en
   `paquetes_curriculares` (borrador) y `capacidadCneb` en procedimiento y
   ejercicio (borrador).
2. **Narración del avatar y fórmula de los ejercicios.** Se guardan en
   `Ejercicio.metadatos` (`locucionAvatar`, `formulaKatex`; decisión D1
   pendiente). Ninguna ruta los lee ni los edita, y el PATCH no escribe
   `metadatos`.
3. **«Tres pistas».** Hoy son de 0 a 5 en ejercicios (`curriculo.ts:274`). El
   contrato v2.2 exige 3.
4. **Publicación sin cascada.** Lo que ve el alumno se filtra por el `estado`
   **de cada fila**, nunca por el del tema:
   - diagnóstico: `lib/diagnostico/prueba.ts:76-86`;
   - tareas: `app/api/docente/tareas/route.ts`;
   - tutoría: `lib/tutoria/servidor.ts:174-176`;
   - procedimientos: `lib/docente/procedimientos-servidor.ts:76-95`.

   Un ejercicio PUBLICADO dentro de un tema en BORRADOR **llega a los alumnos**.
   No existe ninguna comprobación de «capítulo completo».
5. **Los PATCH actuales pierden datos del importado.** El PATCH de ejercicio
   **reescribe** `informeValidacion` (pierde el bloque `ingesta`) y `pasos`.
   Las filas importadas son `origen = DETERMINISTA`, así que no pasan por la
   revisión obligatoria de IA y nunca reciben `revisadoPorId`.
6. **Editar un enunciado rompe la identidad de B6.** La reconciliación empareja
   por (nivel, enunciado): un enunciado corregido a mano en la revisión se
   trataría como otro ejercicio en la siguiente importación (archivar + crear).
   Además, `ejercicios_maestro_unico` rechaza (409) un enunciado igual al de
   **cualquier** fila MAESTRO, incluidas las archivadas y las de colegios.
7. **Semilla** (`prisma/seed.ts:338-348`, en cada despliegue).
   - Busca ejercicios MAESTRO por (motor, nivel, enunciado), **sin** mirar
     `paqueteId`, y si encuentra uno lo actualiza: `PUBLICADO`, `validado`,
     otro `nodoId` y `metadatos` reemplazados.
   - Hoy un paquete no puede repetir un enunciado de la semilla (el índice lo
     impide: `colision_ejercicio_maestro`).
   - Pero si una semilla **futura** añade un enunciado que ya existe importado,
     esa fila importada se publicaría y se movería sola.
   - **Recomendación (T7):** que la semilla excluya `paqueteId IS NOT NULL`.

### 7.3 Arquitectura propuesta (mínima, con el stack actual)

**Navegación:**

- `app/admin/revision/page.tsx` (servidor): `exigirSuperadmin` y la lista de
  **unidades importadas** (`paquetes_curriculares` vigentes), con capítulo,
  origen (CATALOGO/DERIVADA), competencia, versión, estado y número de
  problemas.
- `app/admin/revision/[paqueteId]/page.tsx`: una versión concreta (la vigente
  o una histórica, ésta sólo de lectura).
- Se añade «Revisión» a `components/admin/navegacion.tsx`.

**Tres pestañas,** con el patrón de `panel-gestor.tsx` y un gestor cliente
`components/admin/revision/gestor-revision.tsx`:

| Pestaña | Filas | Campos editables | Fuente de verdad |
|---|---|---|---|
| **A · Metadatos CNEB** | 1 (la unidad) | Rama, etapa/grado, tema, competencia, capacidades, desempeño. **Sólo valores del catálogo CNEB** (selectores alimentados por el catálogo, nunca texto libre). Capítulo y competencia **no** se editan: son la identidad (D2/D4). Corregirlos es otra unidad. | `paquetes_curriculares` (borrador) |
| **B · Métodos/Procedimientos** | Una por método o procedimiento | Título; explicación/introducción del avatar (`descripcion`); fórmula y ejemplo KaTeX; pasos (`explica` = locución, `escribe` = KaTeX); «Ahora tú» (`preguntas`); pistas | `Procedimiento` (tipo METODO/PROCEDIMIENTO) |
| **C · Ejercicios** | Una por ejercicio | Enunciado con **vista previa KaTeX** (`Math`), respuesta correcta, **exactamente 3 pistas** y locución del avatar | `Ejercicio` + `metadatos.locucionAvatar` |

**Guardar una fila = borrador** (nunca publica). Una ruta nueva
`PATCH /api/admin/revision/filas/{tipo}/{id}`, sólo SUPERADMIN:

1. **zod** con los esquemas existentes (`ejercicioActualizacionSchema`,
   `procedimientoSchema`), más «3 pistas» y la locución.
2. **KaTeX:** se generaliza `verificar-pasos.ts:136` a un `lintKatex(texto)`
   compartido. No se duplica: se extrae.
3. **Validador de la app:** `validarEjercicio` / `verificarPasos`.
4. **SymPy, por fila,** donde aplique (ejercicio con respuesta o fórmula):
   - hace falta un **punto de entrada nuevo en Python** que reutilice T1
     (`ingesta/verificador`) sobre un solo ítem, expuesto por el mismo puente;
   - **no** se reimplementa en TypeScript;
   - hasta tenerlo, la fila queda «pendiente de SymPy» y la validación completa
     del paso siguiente lo cubre.
5. **Errores accionables:** por campo, con la ruta y el mensaje de T1–T3 o
   del validador. Una fila inválida **se guarda como borrador** (para no
   perder trabajo) pero con `validado = false` e informe de errores. **Nunca**
   se marca como validada.
6. **Escritura** con la arquitectura actual:
   - `EjercicioVersion` + `version` al cambiar el contenido, como el PATCH
     existente;
   - conservando `informeValidacion.ingesta` y escribiendo `metadatos`
     (locución) por fusión, no por reemplazo;
   - `revisadoPorId`/`revisadoEn` = quien guarda.

   Para procedimientos, que no tienen versiones, ver «Versiones» más abajo.

**Validar el capítulo entero** (`POST …/revision/{paqueteId}/validar`):

- reconstruye el paquete v2.2 desde las filas editadas y lo pasa por el **mismo**
  puente T1–T3;
- muestra el informe por pestaña y fila.

**Publicar una versión** (`POST …/revision/{paqueteId}/publicar`):

- sólo si la validación completa no tiene errores **y** todas las filas están
  revisadas;
- en **una transacción**, pasa a `PUBLICADO` el tema y **todas** sus filas
  vigentes (es la cascada que hoy no existe);
- se registra en `LogAuditoria`.

Ni guardar una fila ni validar publica nada.

**Versiones:**

- **Recomendado:** una corrección del administrador crea una **versión nueva**
  de la unidad: una fila `paquetes_curriculares` con origen «revisión», con su
  pertenencia y la copia de `contenido`. Así se aplica N2 también a las
  ediciones, y la historia de métodos y procedimientos (que no tienen tabla de
  versiones) queda en la copia.
- **Pendiente de decisión** (§11 #7): el borrador de esquema necesitaría un
  campo de origen de la versión (importación/revisión).
- Las versiones históricas se ven en modo lectura, con su `contenido`.

**Estados de carga y error:** los mismos de los gestores actuales: `ocupado`
de `useTransition`, `role="alert"` para errores y `role="status"` para
confirmaciones. Las filas sin guardar se marcan como «sin guardar».

**Permisos:** SUPERADMIN edita, valida y publica. DIRECTOR, GESTOR y DOCENTE
no ven esta zona.

## 8. Copy-on-Write y permisos (hallazgos)

| Pregunta | Hallazgo |
|---|---|
| ¿Cómo se representa el maestro? | `institucionId = null` (+ `ambito = MAESTRO` en ejercicio, procedimiento y ficha; **`NodoConocimiento` no tiene `ambito`**). El catálogo propio de un colegio usa `ambito = MAESTRO` **con** `institucionId`. |
| ¿Existe clonado? | Sólo `POST /api/docente/ejercicios/[id]/copiar`: un DOCENTE copia un ejercicio MAESTRO PUBLICADO a una fila **nueva** (`ambito = DOCENTE`, `BORRADOR`, `metadatos = {copiadoDe}`). **No** copia `metadatos` (se pierden la locución y la fórmula importadas). No hay clonado de temas, procedimientos ni catálogos de colegio, ni columna `origenMaestroId`. |
| ¿Un docente puede modificar el maestro? | **No**, por las guardas: `puedeEscribirEnInstitucion` (`lib/docente/api.ts:168-172`) devuelve `false` con `institucionId = null` salvo para SUPERADMIN, y `puedeEscribirEjercicio` (`lib/docente/bancos.ts:126-130`) se usa en los PATCH/DELETE de ejercicios y procedimientos y en el archivo. Todo lo que crea un docente es `ambito = DOCENTE`. |
| ¿Referencias históricas? | Las tareas congelan su copia (`TareaEjercicio`). Las versiones de ejercicio quedan en `EjercicioVersion`, y las de unidad importada en `paquetes_curriculares` + la pertenencia (🟢 PG). |
| ¿Quién edita, valida, aprueba y publica? | **Maestro:** sólo SUPERADMIN. **Colegio** (`institucionId` = el suyo): DOCENTE y SUPERADMIN. **Banco privado:** su autor. **DIRECTOR:** sólo lectura. **GESTOR:** sin acceso. No existe un rol «aprobador» distinto de SUPERADMIN. |
| Observación menor (ya existía) | `app/api/docente/habilidades/[id]/ejercicios/route.ts:29` filtra sólo por `autorId` para asignar `habilidadId`. Como un docente sólo es autor de sus filas DOCENTE, no alcanza al maestro, pero no comprueba `ambito`. |

**Conclusión:**

- Hoy el Copy-on-Write **sólo existe para ejercicios sueltos** y es seguro
  (una fila nueva; el maestro no se toca).
- Para el Copy-on-Write que pide el cliente (un colegio que adapta un capítulo
  entero conservando su historia) **faltan cambios de esquema**, y no se
  implementan aquí:
  1. `origenMaestroId` (+ la versión de origen) en tema, procedimiento y
     ejercicio;
  2. copiar también `metadatos`;
  3. **resolver el choque con `ejercicios_maestro_unico`:** una copia de colegio
     con el mismo enunciado y `ambito = MAESTRO` es imposible (🟢 PG §5.4.1).
     Las opciones son que las copias de colegio usen otro `ambito`, o un índice
     que incluya `institucionId` (que exige crearlo antes de quitar el actual).
     Es una decisión, no un arreglo;
  4. una ruta de clonado por unidad, transaccional y auditada.

## 9. SVG

Sin cambios de código respecto a `T6_1_INTEGRACION.md` §2. Hallazgos
revisados:

- **Almacén actual:** `lib/imagenes/almacen.ts` y `lib/imagenes/validar.ts`
  sólo admiten PNG, JPEG y WebP. El bucket público `imagenes` de Supabase
  rechaza `image/svg+xml`, y la tabla `imagenes_contenido` se sirve por
  `GET /api/imagenes/{id}` con CSP `sandbox`. **No hay una abstracción segura
  para SVG**, así que no se inventa un destino:
  - un SVG **seguro** sigue rechazado con `svg_no_soportado`;
  - uno **peligroso**, con `svg_inseguro`.
- **Seguridad (implementada, 🟡 pruebas puras):** `lib/ingesta/svg.ts` aplica
  una lista blanca y **rechaza**, sin limpiar:
  - sin `script`, manejadores `on*`, `href`/`xlink:*`, `foreignObject`,
    `image`, `use`, `style` ni `data:`/`javascript:`;
  - sólo `url(#id)`;
  - sin DOCTYPE/ENTITY;
  - menos de 5 KB.

  29 rechazos y 2 casos válidos probados.
- **Versiones** (requisito nuevo), en el diseño propuesto (§2.3 de T6.1):
  - el SVG se guarda en la base, **direccionado por sha256** y dentro de la
    transacción de importación;
  - el ejercicio enlaza `imagenUrl`;
  - como B6 reutiliza la misma fila de ejercicio entre versiones, la copia
    `contenido` de `paquete_curricular_ejercicios` debe guardar también la
    referencia (sha256) del gráfico de **esa** versión;
  - `borrarSiHuerfanas` debe considerar esa tabla para no borrar el gráfico de
    una versión antigua.

  Sin esas dos adiciones, una versión antigua **perdería** su gráfico al
  cambiarlo en la nueva.
- **Para mostrarlo:** sólo con `<img src>`, servido con
  `Content-Type: image/svg+xml`, `nosniff` y CSP `default-src 'none'; sandbox`.
  Nunca con `dangerouslySetInnerHTML`.
- **Aprobación pendiente:** destino (tabla en la base frente a bucket privado
  con URL firmada), ruta de servicio y límite por paquete.

## 10. Servicio de validación en Python

Sin despliegue ni cambio del puente. Requisitos:

- Python 3.12 con `sympy==1.14.0` y `mpmath==1.3.0` (`ingesta/requirements.txt`);
- ejecutar **el mismo** `ingesta/validar_paquete.py --formato-puente`;
- devolver el **mismo** informe JSON v1 que ya lee `interpretarInforme`.

| Criterio | A · Render Web Service (Python) | B · Contenedor gestionado (Cloud Run, Fly.io…) | C · Función Python en Vercel |
|---|---|---|---|
| Python 3.12 + SymPy fijado | ✅ `runtime: python` o Docker | ✅ Docker `python:3.12-slim` | ⚠ Depende del runtime y del límite de tamaño del paquete de la plataforma: **verificar** con la documentación vigente |
| Encaje con el proyecto | ✅ Ya hay `render.yaml` y una cuenta | ⚠ Proveedor nuevo | ✅ Mismo proveedor que la app |
| Tiempo por validación (hasta 120 s con `INGESTA_TIEMPO_MAXIMO_MS`) | ✅ Sin límite corto de petición | ✅ Configurable | ⚠ Límite de duración por plan: **verificar** |
| Proceso hijo con `-I` por validación (aislamiento) | ✅ | ✅ | ⚠ Posible, con un modelo de ejecución distinto |
| Arranque en frío | ⚠ El plan gratuito duerme (30–50 s) | ⚠ Según la configuración de instancias mínimas | ✅/⚠ Según el plan |
| Coste y operación | Bajo, conocido | Medio | Bajo |

**Recomendación: A (Render, servicio aparte),** con el contrato de
`T6_1_INTEGRACION.md` §4.2:

- **Autenticación:** HMAC-SHA256 servidor a servidor sobre `marca de tiempo +
  sha256(cuerpo)`, ventana de ±300 s y caché de repeticiones. Secreto
  `INGESTA_SERVICIO_SECRETO` sólo en el servidor (nunca `NEXT_PUBLIC_*`) y
  distinto por entorno.
- **Compatibilidad:**
  - `POST /v1/validar` con los bytes exactos del paquete;
  - la respuesta es el informe actual, sin cambios, que ya incluye
    `catalogo.capitulos` (D2);
  - el importador sigue comprobando el sha256 (`sha256_discrepante`).
- **Límites:**
  - 2 MiB de entrada (en los dos lados);
  - 120 s por validación;
  - 8 MiB de informe;
  - 1–2 validaciones simultáneas por instancia; si está lleno, `429`, que el
    puente traduce a `ocupado`.
- **Fallos:**
  - conexión 5 s;
  - `ocupado`/`tiempo_agotado`/`servicio_no_disponible` son reintentables y
    **no** se registran como intento;
  - sin reintentos automáticos dentro de una importación;
  - una respuesta mal formada o sin firma es un fallo de ejecución.
- **Registros:** sólo sha256, duración, código y tamaño. **Nunca** contenido
  curricular ni el cuerpo.
- **Entornos:** URL, secreto y catálogo distintos para desarrollo/staging y
  producción. En local se sigue usando el proceso hijo actual.
- **Navegador:** nunca llama al servicio. Sólo lo llama el servidor de Next,
  tras la autorización de SUPERADMIN.

El **cambio de código** (un transporte remoto en el puente que reutilice
`interpretarInforme`, y una capa HTTP mínima en Python) es **T7**. Requiere
aprobar el servicio, el plan y los secretos.

## 11. Decisiones del cliente pendientes

| # | Decisión | Bloquea |
|---|---|---|
| 1 | Catálogo con `capitulos[]` (ids oficiales). Sin él se usa la clave derivada, que funciona. | — (deseable) |
| 2 | Destino de los SVG y su aprobación (§9) | Paquetes con gráficos |
| 3 | Servicio de Python: proveedor, plan y secretos (§10) | Validar en producción |
| 4 | D6 (política de lote; por defecto `revertir`) y N3 (estado inicial; por defecto `BORRADOR`) | — (hay valor seguro) |
| 5 | Aprobación del borrador de esquema y de su migración, y una base de **staging** identificada | Usar el importador contra la base real |
| 6 | Copy-on-Write de los colegios frente a `ejercicios_maestro_unico` (§5.4.1, §8) | Copias de colegio que conserven el enunciado |
| 7 | Revisión del administrador: confirmar el flujo guardar → validar → publicar (§7) | T8 (interfaz) |

## 12. Bloqueos antes de T7 y recomendación

**Bloqueos técnicos que quedan:**

1. ⚪ Verificación en una base **Supabase de staging** identificada:
   - el rol y el dueño reales;
   - el REVOKE con los roles reales;
   - el pooler con el bloqueo consultivo entre sesiones;
   - P2002 a través del pooler;
   - la semilla (`vercel-build`) después de importar.
2. Aprobación del borrador de esquema (ahora con `origenCapitulo` y el
   `@@unique` de pertenencia).
3. El servicio de Python para producción (§10).
4. La semilla debe excluir los ejercicios importados (`paqueteId IS NOT NULL`)
   antes de activar la importación en un entorno donde corra `vercel-build`
   (§7.2.7). Es un cambio pequeño, pero toca `prisma/seed.ts` y queda para T7.
   **Hecho en T7** (por la marca `ingesta`; ver `T7_IMPORTACION_ADMIN.md` §6).
5. Publicación sin cascada (§7.2.4): hasta que exista la operación «publicar
   versión», el estado inicial de lo importado debe seguir siendo `BORRADOR`
   (N3) y **no** se deben publicar filas sueltas de una unidad importada.

**Recomendación T7 (ruta de importación del SUPERADMIN): GO condicionado.**

- Se puede **empezar** T7 en código: la ruta de servidor con
  `exigirSuperadmin()`, el envío de bytes, la presentación del informe y la
  confirmación antes de crear una versión ≥ 2 en modo derivado.
- Se prueba contra PGlite y contra el almacén en memoria.
- **No** se debe **activar** en producción hasta cerrar los bloqueos 1–3.

**T8 (interfaz de revisión):** NO-GO para implementar hasta que el cliente
confirme el flujo de §7 y se decida §8 (Copy-on-Write frente al índice).
