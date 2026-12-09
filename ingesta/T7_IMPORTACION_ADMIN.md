# T7 — Flujo protegido de importación curricular del administrador

> **Alcance:**
>
> - dos rutas de servidor para SUPERADMIN: **previsualizar** un paquete
>   curricular y **importarlo** tras una confirmación explícita;
> - una bandera de servidor, **desactivada por defecto**;
> - auditoría sin contenido;
> - la semilla deja de poder reescribir contenido importado.
>
> **No** incluye la interfaz (`/admin/revision`, T8), ni el servicio de Python
> en producción, ni la adopción del borrador de esquema. **No** se ha activado
> en ningún entorno, desplegado ni aplicado a ninguna base real.

## 1. Resumen

| Pieza | Estado |
|---|---|
| `POST /api/admin/ingesta/previsualizar` | ✅ Funciona (valida y describe, **no escribe**). Responde 503 mientras la bandera esté desactivada. |
| `POST /api/admin/ingesta/importar` | ✅ Implementada. **Hoy responde 503 `persistencia_no_disponible`**: el esquema del borrador no está adoptado (§8). |
| Bandera `INGESTA_CURRICULAR_HABILITADA` | ✅ Desactivada si falta, está vacía o no vale exactamente `true`. No se activa en ningún archivo. |
| Auditoría | ✅ `LogAuditoria` (tabla ya existente), sólo metadatos. |
| Semilla | ✅ No toca ejercicios importados; aborta si una clave suya cayera en `cneb:`. |
| Importación con PostgreSQL | 🟢 Probada en PGlite con el cliente Prisma del borrador (manejador + importador + adaptador reales). ⚪ No probada en Supabase. |

## 2. Archivos

| Archivo | Qué es |
|---|---|
| `lib/ingesta/admin-importacion.ts` | Manejador de las dos rutas, sin Next ni Prisma (inyectable y probable): puerta, lectura de la petición, saneamiento, auditoría. |
| `lib/ingesta/admin-servidor.ts` | Cableado `server-only`: bandera desde `process.env`, validador T4, almacén (`null` hoy), auditoría con Prisma. |
| `app/api/admin/ingesta/previsualizar/route.ts`, `…/importar/route.ts` | Rutas: `exigirSuperadmin()` y después el manejador. Sólo `POST`. |
| `lib/ingesta/importador.ts` | Los pasos 1–8 se extraen a `preparar()`, compartido por `importarPaqueteCurricular` (sin cambios de comportamiento) y la nueva `previsualizarPaqueteCurricular`. |
| `lib/ingesta/importacion-tipos.ts` | `ResultadoPrevisualizacion`, `EfectoPrevisualizacion`. |
| `lib/ingesta/semilla.ts` | `esEjercicioImportado`, `esClaveImportada` (puro). |
| `prisma/seed.ts` | Protección del contenido importado (§6). |
| `qa/ingesta-admin.mjs` | Pruebas del manejador (`npm run qa:ingesta-admin`). |
| `qa/ingesta-bd-pglite.mjs` | Nuevas: el manejador con Prisma real (P4) y la semilla real (§S). |

## 3. Rutas

Ambas: `POST`, `runtime = "nodejs"`, `dynamic = "force-dynamic"`,
`Cache-Control: no-store`.

**Petición:** el cuerpo es el **archivo JSON del paquete, tal cual**, con
`Content-Type: application/json`. No hay más campos: ni opciones, ni rol, ni
colegio, ni ámbito, ni ids. Así el sha256 es el de los bytes del archivo, y no
existe ningún campo de propiedad que la petición pueda falsear.

| Cabecera | Ruta | Uso |
|---|---|---|
| `Content-Type: application/json` | ambas | Obligatoria (415 si no). |
| `x-ingesta-confirmacion: <sha256>` | importar | Obligatoria: el sha256 que mostró la previsualización. |

**Orden de las comprobaciones (cada una corta):**

| # | Comprobación | Respuesta si falla |
|---|---|---|
| 1 | Sesión (`exigirSuperadmin()` en la ruta + otra vez en el manejador) | 401 `no_autenticado` |
| 2 | Rol `SUPERADMIN` (de la sesión) | 403 `no_autorizado` |
| 3 | Bandera activada | 503 `ingesta_desactivada` |
| 4 | `Content-Type` | 415 `tipo_no_admitido` |
| 5 | Tamaño ≤ 2 MiB (`Content-Length` y lectura con tope) | 413 `entrada_demasiado_grande` |
| 6 | Cuerpo no vacío, UTF-8 válido, JSON con objeto en la raíz | 400 `cuerpo_vacio` / `json_invalido` |
| 7 | (importar) persistencia disponible | 503 `persistencia_no_disponible` |
| 8 | (importar) confirmación presente / igual al sha256 del cuerpo | 428 `confirmacion_requerida` / 409 `confirmacion_no_coincide` |
| 9 | Importador T6 (vuelve a validar de cero con el puente T4) | ver abajo |

La bandera se comprueba **después** del rol: a quien no es SUPERADMIN no se le
dice si la función existe o está activa.

**Respuestas del paso 9:**

| Ruta | Resultado | HTTP |
|---|---|---|
| previsualizar | `importable`, `duplicado`, `rechazado` | 200 (el informe **es** el resultado) |
| previsualizar | `fallido` | 503 si es reintentable, 500 si no |
| importar | `importado` | 201 |
| importar | `duplicado` (mismo archivo) | 200 |
| importar | `rechazado` | 422 |
| importar | `fallido` | 503 / 500 |
| ambas | error no previsto | 500 `error_interno`, mensaje fijo |

**Cuerpo de la previsualización** (`{ previsualizacion: … }`):

- `estado`, `codigo`, `mensaje`, `sha256`, `reintentable`;
- `identidad`: `capituloId`, `competenciaId`, `origen` (CATALOGO/DERIVADA),
  `clave`;
- `unidad`: `codigoPaquete`, `etapa`, `grado`, `ciclo`, `rama`, `tema`;
- `motor`: `tieneMotor`, `motorId` (el del paquete), `motor` (el de la app);
- `conteos`: métodos, procedimientos, ejercicios, plantillas…;
- `validacion`: `ejecutada`, `ok`, `importable`, nº de `errores` y
  `advertencias`;
- `efecto`: `nueva_unidad` | `nueva_version` (con `versionVigente` y
  `versionSiguiente`) | `identico` | `bloqueado_clave_derivada` |
  `desconocido` (sin persistencia disponible);
- `errores`, `advertencias`: como máximo 50 cada una, con `erroresOmitidos` /
  `advertenciasOmitidas`.

El cuerpo de la importación (`{ importacion: … }`) trae `estado`, `codigo`,
`mensaje`, `sha256`, `paqueteId`, `identidad`, `version`, `versionAnteriorId`,
`motor`, `conteos`, `cambiosEjercicios`, `errores`, `advertencias` y
`reintentable`.

## 4. Autorización y bandera

- **Quién:** sólo `SUPERADMIN`. El middleware no cubre `/api/admin`, así que la
  puerta es `exigirSuperadmin()` en cada ruta (el patrón de las demás rutas de
  `/api/admin`). El manejador vuelve a comprobar el rol (defensa en
  profundidad). DIRECTOR, GESTOR, DOCENTE y ESTUDIANTE reciben 403, también con
  la bandera activada.
- **Nada viene de la petición:** el usuario sale de la sesión
  (`permiso.quien.usuarioId`). El contexto de importación lo fija el servidor:
  `{ rol: "SUPERADMIN", institucionId: null }`. El importador crea siempre
  `ambito = MAESTRO` e `institucionId = null`, y rechaza el paquete si su
  `metadata_catalogo` no es de catálogo maestro (`es_catalogo_maestro: true`,
  `institucion_id: null`). Las opciones son las de por defecto: política de
  lote `revertir`, estado inicial `BORRADOR`, 2 MiB.
- **Bandera:** `INGESTA_CURRICULAR_HABILITADA`, variable del **servidor**. Está
  activada sólo si vale `true` (sin distinguir mayúsculas ni espacios
  alrededor). Ausente, vacía, `1`, `yes`, `on`… → desactivada. Se lee en cada
  petición. No hay `NEXT_PUBLIC_*`: el navegador no la ve ni la cambia.
- **No está activada en ningún sitio:** ni en `.env.example` ni en ningún otro
  archivo del repositorio (lo comprueba `qa/ingesta-admin.mjs` §H).

## 5. Flujo previsualizar → importar

1. El SUPERADMIN envía el archivo a `previsualizar`. El servidor:
   - lo valida con el puente T4 (no hay un segundo validador);
   - lo lee y resuelve identidad, motor y conteos con el mismo código que el
     importador;
   - si hay persistencia, mira **sólo leyendo** qué haría (unidad nueva, nueva
     versión, idéntico, bloqueo por clave derivada).

   No escribe nada: ni contenido ni el registro de intentos.
2. La interfaz (T8) muestra el informe y el **sha256**.
3. Para importar, envía **el mismo archivo** a `importar` con
   `x-ingesta-confirmacion: <sha256>`. Si el archivo cambió, 409, y hay que
   volver a previsualizarlo.
4. El importador T6 **vuelve a validar desde cero** (no se fía de la
   previsualización) y, en una transacción:
   - mismo archivo ya importado → `duplicado`, no se escribe nada;
   - corrección de una unidad → **nueva versión**: la anterior queda intacta
     (sólo deja de ser la vigente y anota `reemplazadoEn`); nada se borra;
   - cualquier fallo → **reversión completa**. Sólo queda el registro del
     intento (`FALLIDO`/`RECHAZADO`), sin contenido, como en T6.
   - Una unidad **nueva** entra en `BORRADOR`. Publicarla es otra operación
     (T8, §7 de `T6_2_INTEGRACION_BD.md`).
   - **Corrección (T8.0):** una nueva versión de una unidad que **ya está
     publicada** hereda el estado del tema (`lib/ingesta/importador.ts:513-515`).
     Sus ejercicios y procedimientos nuevos o reactivados entran
     **publicados**, sin pasar por revisión. Es diseño de T6 («sin hueco»),
     pendiente de decisión: ver `T8_0_ARQUITECTURA_INVENTARIO.md` §9.2, R3.

## 6. Protección frente a la semilla

`prisma/seed.ts` corre en **cada despliegue** (`vercel-build`). Antes de T7, si
un ejercicio MAESTRO importado coincidía en (motor, nivel, enunciado) con uno
del banco de la semilla, la semilla lo **actualizaba**:

- lo publicaba;
- le cambiaba la respuesta, el tema (`nodoId`), el alcance y los metadatos.

🟢 La prueba con PGlite lo reproduce: sin la protección fallan tres
comprobaciones de §S.

**Cambio (mínimo):**

1. La búsqueda del ejercicio selecciona también `metadatos` e
   `informeValidacion`.
   - Si el ejercicio es importado (`esEjercicioImportado`: trae la marca
     `ingesta` que pone el importador, o `paqueteId` cuando el esquema esté
     adoptado), la semilla lo **salta**: no lo actualiza ni crea un duplicado.
   - Lo cuenta en el resumen: «N ya importados desde un paquete curricular: no
     se tocan».
2. Antes de escribir temas, la semilla **aborta** si alguna de sus claves
   empieza por `cneb:` (el espacio de los temas importados).
   - Hoy ninguna lo hace, así que el `upsert` de temas no puede alcanzar uno
     importado.

**Impacto:**

- Sin contenido importado, la semilla hace exactamente lo mismo que antes. Lo
  comprueba la fila de control de §S: un ejercicio de la semilla alterado sin
  marca se sigue restaurando.
- Con contenido importado, no publica borradores importados, no reescribe su
  contenido, no reinicia versiones, no borra historia, no lo sustituye por un
  ejercicio de la semilla y no lo cambia de ámbito.
- El resto de la semilla no toca lo que escribe el importador:
  - materia: `upsert` con `update: {}`;
  - preguntas de diagnóstico, reglas, colegio y usuarios: tablas que el
    importador no escribe.

  La semilla tampoco borra ejercicios, temas ni paquetes (comprobación
  estática en `qa/ingesta-admin.mjs` §G).
- **Cuando se adopte el esquema**, conviene añadir `paqueteId` al `select` de
  la semilla: `esEjercicioImportado` ya lo tiene en cuenta. Hoy no se puede,
  porque el cliente actual no tiene esa columna.

## 7. Auditoría

Cada operación que pasa la puerta (pasos 1–6) escribe una fila en
`LogAuditoria`:

| Campo | Valor |
|---|---|
| `usuarioId` | el SUPERADMIN de la sesión |
| `accion` | `INGESTA_PREVISUALIZADA`, `INGESTA_IMPORTADA`, `INGESTA_SIN_CAMBIOS` (duplicado), `INGESTA_RECHAZADA` o `INGESTA_FALLIDA` |
| `entidad` / `entidadId` | `PaqueteCurricular` / sha256 del archivo |
| `datosNuevos` | `operacion`, `estado`, `codigo` (categoría saneada), `sha256`, `codigoPaquete`, `capituloId`, `competenciaId`, `origenCapitulo`, `version`, `cuando` |

- **Nunca** el contenido del paquete, los errores completos ni ningún secreto.
- Los rechazos de la puerta (401, 403, 503 de la bandera, 4xx de la petición)
  **no** se auditan: quien no es SUPERADMIN no puede llenar la tabla.
- La auditoría es «mejor esfuerzo»: si falla, la respuesta no cambia (una
  importación ya confirmada no se desdice) y queda un registro operativo
  `auditoria_ingesta_fallida` sin detalles.
- El registro operativo (`console.info`) sólo lleva evento, código y sha256.

**Saneamiento de las respuestas:**

- mensajes sin rutas de archivo (Windows, UNC, POSIX) ni líneas de traza;
- 300 caracteres como máximo, 50 hallazgos por lista;
- los fallos de ejecución (Python, base de datos) se sustituyen por un texto
  fijo;
- un error no previsto da `error_interno` sin su mensaje;
- el error de JSON no cita el analizador ni el contenido.

## 8. Persistencia: por qué la importación responde 503 hoy

El importador necesita las tablas y columnas del borrador:

- `PaqueteCurricular`, `PaqueteEjercicio`;
- `paqueteId` y `capacidadCneb`.

Ese borrador **no** está en `prisma/schema.prisma`, y el cliente Prisma
generado no las tiene. `crearAlmacenPrisma(prisma)` no compila contra el
cliente actual (lo comprueba `qa/ingesta-tipos-prisma.mjs`). Como pedía la
tarea, **no** se fuerzan los tipos, **no** se escribe SQL a mano y **no** se
aplica la migración.

Por eso `admin-servidor.ts` usa `almacen = null`:

- la previsualización funciona (efecto `desconocido`);
- la importación responde 503 `persistencia_no_disponible` antes de validar.

La persistencia **sí** está probada:

- con el almacén en memoria;
- con el cliente Prisma **del borrador** contra PGlite: el manejador real
  previsualiza sin escribir, importa con confirmación y detecta el duplicado.

## 9. Activación (pasos y aprobaciones)

En este orden; cada paso necesita la aprobación indicada:

1. **Esquema** (aprobación del cliente):
   - aplicar el diff del borrador a `prisma/schema.prisma`;
   - crear la migración en `prisma/migrations/`;
   - probarla en PGlite (`npm run qa:ingesta-bd-pglite`) y en una base
     **Supabase de staging** identificada: rol y dueño reales, REVOKE, pooler
     con el bloqueo consultivo, P2002 por el pooler, y la semilla después de
     importar.
2. **Cableado:** en `lib/ingesta/admin-servidor.ts`, cambiar `ALMACEN` por
   `crearAlmacenPrisma(prisma)` (una línea). `npm run typecheck` debe pasar
   **sin** `as any`. Añadir `paqueteId: true` al `select` de la semilla.
3. **Validación en el servidor:** el puente T4 lanza Python
   (`.venv` + `ingesta/validar_paquete.py`). En Vercel no hay Python:
   - hace falta el servicio aparte de `T6_2_INTEGRACION_BD.md` §10 y su
     transporte en el puente;
   - **o** activar la función sólo en un entorno con Python.

   Sin eso, con la bandera activada, previsualizar e importar responden 5xx
   `validacion_no_disponible`, con un mensaje fijo y sin escribir nada
   (probado con el puente real sin configurar: sin catálogo ni Python).
4. **Catálogo:** `INGESTA_CATALOGO_CNEB` con la ruta del catálogo en el
   servidor (o en el servicio). El catálogo del cliente vive en `docs/`, que no
   se versiona: hay que decidir dónde se instala.
5. **Bandera:** en las variables de entorno **del servidor** del entorno
   elegido (primero staging), `INGESTA_CURRICULAR_HABILITADA=true`. Nunca
   `NEXT_PUBLIC_*`, nunca en un archivo versionado. Para desactivarla, quitar
   la variable (o darle cualquier otro valor) y volver a desplegar.
6. **Interfaz:** T8 (`/admin/revision`), con el flujo de §5.

## 10. Pruebas

Sin Supabase ni ninguna base real. Los números son los de la ejecución de esta
tarea.

| Prueba | Resultado |
|---|---|
| `qa/ingesta-admin.mjs` (manejador, almacén en memoria) | **180 correctas, 0 fallidas** |
| `qa/ingesta-bd-pglite.mjs` (PGlite, Prisma del borrador, semilla real) | **97 correctas, 0 fallidas** (77 de T6.2 + 8 del manejador con Prisma + 12 de la semilla); se omite sin `INGESTA_PGLITE_DIR` |
| `qa/ingesta-importador.mjs` | 247/0 (250/0 con las rutas del ejemplo del cliente): sin cambios tras extraer `preparar()` |

Correspondencia con las pruebas pedidas (`A` = `qa/ingesta-admin.mjs`,
`P` = `qa/ingesta-bd-pglite.mjs`):

| # | Prueba | Dónde |
|---|---|---|
| 1 | Sin sesión → rechazado | A §A |
| 2 | No SUPERADMIN → rechazado | A §A (4 roles × 2 rutas) |
| 3 | SUPERADMIN sólo con la bandera | A §A |
| 4 | Bandera ausente o inválida → desactivada | A §A (15 valores), §H (ningún archivo la activa) |
| 5 | Escalada de rol en la petición | A §B (cuerpo, cabeceras, consulta, cookie), §H (la ruta no lee la petición para eso) |
| 6 | Colegio en la petición | A §B (campos ignorados; paquete con colegio → 422) |
| 7 | JSON mal formado | A §C (8 formas × 2 rutas, vacío, Content-Type) |
| 8 | Cuerpo demasiado grande | A §C (Content-Length, flujo sin Content-Length, Content-Length que miente) |
| 9 | Paquete inválido no se importa | A §E |
| 10 | Con errores de validación no se escribe | A §D, §E |
| 11 | Previsualizar no persiste | A §D (memoria), P P4 (Prisma real) |
| 12 | Reimportar idéntico = sin cambios | A §E, P P4 |
| 13 | Corrección = nueva versión | A §E |
| 14 | Versiones anteriores intactas | A §E |
| 15 | Fallo → reversión | A §E (3 puntos de fallo + fallo al final de una corrección) |
| 16 | La semilla no sobrescribe lo importado | P §S (semilla **real**), A §G (pura y estática) |
| 17 | Ningún rol ordinario invoca la importación | A §A, §H |
| 18 | Sin rutas, trazas, credenciales ni contenido en errores | A §F (validador, puente real sin configurar y almacén con textos sensibles; respuesta, auditoría y registro) |

Se comprobó por mutación que las pruebas detectan los fallos:

- quitar la comprobación de rol → 30 fallos;
- quitar la del almacén y la de confirmación → 3;
- quitar la protección de la semilla → 1 en `A` y 3 en `P` §S.

## 11. Bloqueos (siguen abiertos)

1. **Python en Vercel:** el validador necesita Python 3.12 + SymPy. No está en
   Vercel; falta decidir y aprobar el servicio (§9.3).
2. **Ubicación del catálogo** (`INGESTA_CATALOGO_CNEB`) en el servidor o en el
   servicio (§9.4).
3. **Aprobación del esquema** del borrador y su migración (§8, §9.1).
4. **Permisos de Supabase y bloqueo consultivo:** verificar en staging el rol
   dueño frente a RLS, y que `pg_advisory_xact_lock` serializa de verdad entre
   sesiones a través del pooler. PGlite tiene una sola sesión y no lo prueba.
5. **SVG:** sin destino aprobado; los paquetes con gráficos se siguen
   rechazando (`svg_no_soportado`).
6. **Copy-on-Write frente a `ejercicios_maestro_unico`:** decisión pendiente
   (`T6_2_INTEGRACION_BD.md` §8).
7. **Publicación:** hasta que exista «publicar versión» (T8), lo importado
   queda en `BORRADOR`.

## 12. Fuera del alcance

- `/admin/revision` y cualquier interfaz (T8).
- Activar la bandera en cualquier entorno, desplegar o migrar.
- El transporte remoto hacia el servicio de Python.
- Cambios en `prisma/schema.prisma` o `prisma/migrations/`.
