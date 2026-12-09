# T8.1 — Flujo de validación y publicación del currículo (diseño)

> **Estado: DISEÑO.** Nada de lo que se describe aquí está implementado salvo
> lo que se marca como «existe». No se ha aplicado ninguna migración, no se ha
> activado la bandera de la ingesta curricular y ninguna decisión pendiente del
> cliente se da por tomada.
>
> Punto de partida verificado: rama `feat/ingesta-curriculo-b2b`, después de
> `ee0608d` (F2: lo importado y publicado no se edita en su sitio) y de la
> corrección R7 (borrar un tema no arrastra contenido ajeno).
>
> Complementa, sin repetirlos, a `T8_PLAN_TECNICO.md` (bloqueos A–F),
> `T8_0_ARQUITECTURA_INVENTARIO.md` (§7–§9) y `T8_0_DEPENDENCIAS.md`
> (etapas T8.1–T8.8). La propuesta de flujo al cliente es
> `DECISIONES_CLIENTE_T7_1.md` §6.

Marcas usadas en todo el documento:

| Marca | Significado |
|---|---|
| **[Ahora]** | Se puede implementar ya, sin migración ni decisión del cliente. |
| **[Migración]** | Necesita adoptar el esquema del borrador (`ingesta/bd_t5`) u otra tabla nueva, aprobado y aplicado en staging (decisión 3 de T7.1). |
| **[CoW]** | Depende de la decisión final de Copy-on-Write (decisión 1 de T7.1 / §4 del inventario). |
| **[Virrey]** | Requiere una decisión explícita del cliente. |

---

## 0. Hechos del código que condicionan el diseño

| # | Hecho | Dónde |
|---|---|---|
| H1 | Los estados de contenido son `BORRADOR`, `PUBLICADO` y `ARCHIVADO`, **por fila**. No existe un estado de unidad (capítulo). | `EstadoContenido` en `prisma/schema.prisma` |
| H2 | La versión de una unidad importada vive en el borrador de esquema (`paquetes_curriculares`: `sha256`, `estado`, `vigente`, `reemplazadoEn`; miembros con `contenido` por ejercicio). **No adoptado** (`ALMACEN = null`). | `ingesta/bd_t5/A_paquetes_curriculares.sql` |
| H3 | Una corrección de una unidad publicada entra **pendiente** (S2): el contenido corregido queda en la instantánea de la versión; lo nuevo, en `BORRADOR`. `publicarCorreccionPendiente` lo publica en **una** transacción y lo rechaza (`correccion_desactualizada`) si la unidad cambió desde la importación. No hay ruta HTTP para publicar ni descartar. | `lib/ingesta/importador.ts:648,737` |
| H4 | La publicación S2 publica lo que se validó **al importar**: no vuelve a ejecutar el validador. | `importador.ts:648` |
| H5 | El panel no edita en su sitio lo importado y publicado (409 `importado_publicado`), pero **sí** permite cambiar sólo el estado: un SUPERADMIN puede despublicar, editar el borrador y volver a publicar **sin pasar por el validador**. Es una capacidad de recuperación provisional. | `lib/docente/importado.ts` |
| H6 | `informeValidacion` / `informeVerificacion` y los booleanos `validado` / `verificado` **no** están ligados al contenido: editar una fila no los invalida. | `Ejercicio`, `Procedimiento` |
| H7 | Pistas: la app admite 0–5 (`z.array(...).max(5)`); el contrato sólo **advierte** si no son 3 (`ReglaConteo(3,3, ADVERTENCIA)`). El requisito del cliente es **exactamente 3**. | `lib/docente/curriculo.ts:274`, `ingesta/contrato/validar.py:84` |
| H8 | Historial: ejercicios sí (`EjercicioVersion`, guarda el contenido **anterior**); fichas sí, con restauración (`FichaMetodoVersion`); procedimientos y metadatos de tema **no**. | inventario §2.3 |
| H9 | Auditoría: existe `LogAuditoria` (acción de texto libre, entidad, id, `datosPrevios`/`datosNuevos`), sin migración. El importador ya audita (`publicar_correccion`, `descartar_correccion`, `INGESTA_*`). Crear/editar/borrar ejercicios y temas desde el panel **no** se audita. | `prisma/schema.prisma` `LogAuditoria` |
| H10 | Rutas de administración: `exigirSuperadmin()` (401/403). T7 ya ofrece `POST /api/admin/ingesta/previsualizar` e `/importar`, tras la bandera. | `lib/admin/api.ts:28`, `app/api/admin/ingesta/*` |
| H11 | El único validador completo (T1–T3 + SymPy + lint LaTeX) es el de Python, alcanzado por el puente **con un paquete v2.2 completo**. No hay servicio de Python en producción (bloqueo A). | `lib/ingesta/puente.ts:450` |
| H12 | Las escrituras de `/api/docente/*` siguen las reglas de HITO 1/HITO 4 (banco privado, catálogo de colegio). No hay que tocarlas para este flujo. | `lib/docente/bancos.ts`, `lib/docente/api.ts` |

---

## 1. Principio central: se edita la versión en borrador, no las filas publicadas

La **unidad** es el capítulo importado: (`capituloId`, `competenciaId`), como
en el importador. Cada unidad tiene, como mucho:

- **una versión vigente** (publicada; la que ven los alumnos), y
- **una versión en borrador** (la de trabajo; la ve sólo SUPERADMIN).

La versión en borrador es una **instantánea del paquete v2.2 completo**
(metadatos CNEB + métodos/procedimientos + ejercicios). Es la fuente de verdad
de lo que se edita y de lo que se valida; las filas que ven los alumnos sólo
cambian al **publicar**, materializando esa instantánea con la ruta de
persistencia del importador (que ya está probada) en una transacción.

Por qué así, y no editando filas y reconstruyendo el paquete:

- El validador de Python necesita el paquete completo (H11). Si la fuente de
  verdad son las filas, hace falta el inverso de `mapeo.ts` sin pérdidas, y
  hoy hay campos que sólo viven en `metadatos.ingesta` o en `pasos[].explica`
  (inventario §8). Con la instantánea, lo validado **son los mismos bytes**
  que se publican.
- Es el modelo que ya usa S2: la corrección pendiente guarda su contenido en
  la versión, no en las filas publicadas (H3).
- Hace imposible, por construcción, «modificar en su sitio» lo publicado.

Alternativa descartada salvo que staging demuestre lo contrario: filas como
fuente de verdad + reconstrucción. Sólo sería preferible si el inverso de
`mapeo.ts` pasa una prueba de ida y vuelta por propiedades (paquete → importar
→ reconstruir → mismo sha256 canónico) sobre todos los paquetes de ejemplo.

---

## 2. Máquina de estados

### 2.1 Estado de una versión de unidad

```
                importar (unidad nueva) / crear borrador / importar corrección
                                     │
                                     ▼
            ┌──────────────── BORRADOR ◄──────────────┐
            │  (editar fila: nueva revisión,         │ editar (cualquier
            │   validación de fila automática)       │  cambio de contenido)
            │                    │                   │
            │             validar unidad             │
            │                    ▼                   │
            │      VALIDADO(huella H, validador V) ──┘
            │                    │
            │   publicar (revalida y exige huella actual = H, ok)
            │                    ▼
  descartar │                VIGENTE ──── se publica otra versión ───► REEMPLAZADA
            ▼                    │
       DESCARTADA                └── retirar la unidad (motivo obligatorio) ──► RETIRADA
```

- `VALIDADO` **no es un estado guardado a mano**: es una propiedad derivada.
  Una versión está validada si y sólo si existe un registro de validación con
  `ok = true`, `huella` = huella canónica **actual** de la instantánea y
  `versionValidador` = la versión actual del validador (§4). Así no hay
  ningún indicador que «olvidar» limpiar.
- `VIGENTE`, `REEMPLAZADA` y `DESCARTADA` corresponden a `vigente`,
  `reemplazadoEn` y al estado `RECHAZADO`/descartado del borrador de esquema
  (H2). `RETIRADA` es nueva (§6.3).

### 2.2 Transiciones permitidas

| Desde | Acción | Hacia | Quién | Condición |
|---|---|---|---|---|
| — | importar unidad nueva | BORRADOR | SUPERADMIN | Contrato y validador al importar (T7). Por defecto entra en BORRADOR (`estadoInicial`, `importador.ts:60`), pero la opción admite `PUBLICADO`: **[Virrey]** decidir si se elimina esa opción (D7, §11). |
| VIGENTE | crear borrador (desde la vigente o desde una versión anterior k) | BORRADOR (nueva) | SUPERADMIN | No existe otro borrador de la unidad. |
| VIGENTE | importar corrección | BORRADOR (nueva) | SUPERADMIN | Igual que S2. Si ya hay un borrador: 409 `correccion_pendiente` (existe). |
| BORRADOR | editar fila | BORRADOR | SUPERADMIN | `revision` esperada = actual (§9). Nunca publica. |
| BORRADOR | validar unidad | BORRADOR (+ registro de validación) | SUPERADMIN | Validador disponible. |
| BORRADOR | publicar | VIGENTE; la anterior → REEMPLAZADA | SUPERADMIN | Validación **en esa misma petición** ok y huella sin cambios (§5). |
| BORRADOR | descartar | DESCARTADA | SUPERADMIN | La vigente no cambia (existe en S2). |
| VIGENTE | retirar | RETIRADA (filas ARCHIVADAS) | SUPERADMIN | Motivo obligatorio. Reemplaza la vía provisional de H5. |
| RETIRADA / REEMPLAZADA | restaurar versión k | BORRADOR (nueva, copia de k) | SUPERADMIN | Pasa por validar y publicar como cualquier borrador. |

Transiciones **prohibidas** (todas responden 409 y no cambian nada):

- editar una versión VIGENTE, REEMPLAZADA, DESCARTADA o RETIRADA;
- publicar sin validar, o con una validación de otra huella;
- publicar una versión que no es el borrador actual de la unidad;
- reactivar directamente una versión antigua (se restaura como borrador).

### 2.3 Estados de fila durante el flujo

| Versión | Filas que ven los alumnos | Filas nuevas de la versión |
|---|---|---|
| BORRADOR | Las de la vigente, sin cambios | `BORRADOR` (no visibles al alumnado) |
| Publicación | Las corregidas se actualizan (historial en `EjercicioVersion`); las que la versión ya no trae → `ARCHIVADO`; las nuevas → `PUBLICADO` | — |
| Retirada | Todas las filas de la unidad → `ARCHIVADO` (patrón `archivarTema`) | — |

---

## 3. Roles y autorización

### 3.1 Matriz

| Acción (rutas `/api/admin/curriculo/*`) | SUPERADMIN | DIRECTOR | GESTOR | DOCENTE | ESTUDIANTE | Anónimo |
|---|---|---|---|---|---|---|
| Listar y leer unidades, versiones, informes | ✓ | 403 | 403 | 403 | 403 | 401 |
| Crear, editar, descartar borrador | ✓ | 403 | 403 | 403 | 403 | 401 |
| Validar | ✓ | 403 | 403 | 403 | 403 | 401 |
| Publicar, retirar, restaurar | ✓ (**[Virrey]**: ¿segundo aprobador?) | 403 | 403 | 403 | 403 | 401 |

Reglas:

1. **Todas** las rutas nuevas empiezan por `exigirSuperadmin()` (existe) y,
   además, comprueban la bandera de la ingesta curricular como las de
   T7. No reutilizan `exigirDocente`.
2. Sólo operan sobre el **catálogo base importado**: unidad con tema
   `institucionId = null` y clave `cneb:` (`esTemaImportado`). Un id de una
   fila de colegio o de un banco privado responde **404**, aunque quien llame
   sea SUPERADMIN: este flujo no es una puerta trasera al contenido de los
   colegios.
3. Las rutas de administración **no** llaman a los manejadores de
   `/api/docente/*` ni comparten sus esquemas de escritura (que admiten
   `estado` libre y 0–5 pistas). Usan esquemas propios y servicios en
   `lib/revision/*`.
4. `/api/docente/*` no cambia para DOCENTE ni DIRECTOR: HITO 4 (cada colegio
   edita su catálogo) y HITO 1 (banco privado) quedan igual. Lo que sí cambia
   cuando el flujo exista (fase 3, §12) es para **SUPERADMIN sobre lo
   importado**: el guard de F2 se amplía a lo importado **en cualquier
   estado** y a los cambios de estado, porque editar las filas en borrador de
   una versión por el panel desincronizaría la instantánea. **[Virrey]**:
   confirmar el cierre de la vía provisional H5 (§11).
5. Ningún dato de un colegio ni de un banco privado aparece en las respuestas
   ni en los informes de estas rutas.

### 3.2 Copias de docentes y colegios **[CoW]**

Hoy no existe vínculo entre una fila del catálogo y las «copias» de docentes
o colegios (son filas aparte). Este diseño garantiza sólo lo que se puede
garantizar sin esa decisión:

- publicar una versión **nunca** escribe en filas con `institucionId` no
  nulo ni en filas `ambito = DOCENTE`;
- la publicación sólo toca filas de la unidad (`nodoId` del tema `cneb:` y
  `paqueteId`/`metadatos.ingesta` de la unidad).

Lo que dependa de un vínculo de origen (avisar a quien tiene una copia,
ofrecer actualizarla) se diseña con la decisión de Copy-on-Write.

---

## 4. Validación: de fila y de unidad

### 4.1 Validación de fila (al guardar) **[Ahora]** como servicio puro

Se ejecuta en cada `PATCH` de fila, **sobre el elemento ya editado** dentro
de la instantánea. No publica, no bloquea el guardado (salvo forma inválida,
400) y deja un informe por fila:

| Pestaña | Comprobaciones de fila |
|---|---|
| Metadatos CNEB | Campos obligatorios del contrato; identificadores con el patrón del contrato; catálogo CNEB si está instalado (bloqueo B). |
| Métodos / procedimientos | Lint KaTeX de cada paso (extraer `renderiza` de `lib/docente/verificar-pasos.ts`); verificación de pasos con el motor TS si el tema tiene motor; longitud de narración (`locucion_avatar` ≤ 400). |
| Ejercicios | Lint KaTeX de enunciado, respuesta y cada pista; **exactamente 3 pistas**; respuesta con el motor TS (`validarEjercicio`) y, si hay servicio, SymPy sobre ese ejercicio; explicación y narración del avatar presentes. |

Resultado: `{ ok, errores[], advertencias[], huellaFila }`. Se guarda junto a
la revisión de la fila. Es **orientativo**: la publicación nunca se basa en
él, sino en la validación de unidad.

### 4.2 Validación de unidad (antes de publicar)

1. Serializar la instantánea del borrador en forma **canónica** (claves
   ordenadas, sin espacios variables, normalización Unicode NFC, números sin
   ceros de relleno). `huella = sha256(canónica)`.
2. `validarPaqueteCurricular({ paquete: bytes })` por el puente: el **mismo**
   validador que la importación (H11). No hay un segundo validador.
3. Reglas que la revisión eleva de advertencia a **error**: exactamente 3
   pistas por ejercicio (H7). El contrato de importación no cambia salvo
   decisión **[Virrey]** (§11).
4. Guardar el registro: `{ versionId, huella, versionValidador, ok, informe,
   usuarioId, creadoEn }`. **[Migración]**: tabla o columnas nuevas en el
   borrador de esquema.

### 4.3 Reglas de invalidación

| Evento | Efecto en la validación de unidad |
|---|---|
| Cualquier cambio en la instantánea (contenido, orden, metadatos) | La huella cambia → el registro anterior ya no coincide → **no validado**. Sin borrar nada: el registro queda en el historial. |
| Cambio en la versión del validador o del contrato | `versionValidador` distinto → no validado. |
| Cambio del catálogo CNEB instalado | Igual: el identificador del catálogo forma parte de `versionValidador`. |
| Crear un borrador desde una versión anterior | Versión nueva, sin registro → no validado. |
| Validar otra vez sin cambios | Registro nuevo; el anterior se conserva. |

El informe por fila (`informeValidacion` de las filas actuales) **no** se usa
para decidir nada en este flujo (H6). Al materializar una versión publicada,
cada fila recibe en `informeValidacion.ingesta` la huella y el id del registro
de validación de unidad, de modo que la fila publicada se pueda rastrear al
informe exacto que la avaló.

---

## 5. Publicación atómica

`POST .../borrador/publicar` con `{ revisionEsperada, huellaEsperada }`:

1. **Fuera de la transacción** (el validador es externo y lento):
   - leer la instantánea actual y calcular su huella `H`;
   - si `H ≠ huellaEsperada` → 409 `borrador_cambiado` (lo que se revisó en
     pantalla no es lo que se publicaría);
   - ejecutar la validación de unidad sobre esos bytes y guardar el registro
     (§4.2). Si falla → 422 `validacion_fallida` con el informe. Así, **la
     publicación valida siempre el contenido actual**: nunca confía en una
     validación anterior (corrige H4).
2. **Dentro de una transacción interactiva**:
   - `pg_advisory_xact_lock` de la unidad (mismo patrón y clave que el
     almacén del importador: `hashtextextended(clave, 0)`) y `FOR UPDATE`
     sobre la fila de la versión en borrador;
   - releer la instantánea, recalcular la huella y exigir `= H` y el registro
     del paso 1 `ok` (si alguien editó entre 1 y 2 → 409 `borrador_cambiado`,
     sin publicar nada);
   - exigir que sigue siendo el borrador de la unidad y que la vigente es la
     misma que al empezar (si no → 409 `publicacion_concurrente`);
   - materializar con la persistencia del importador (`persistir` /
     `publicarCorreccionPendiente`): ejercicios corregidos con historial,
     nuevos publicados, ausentes archivados, procedimientos de la versión
     publicados y los de la anterior archivados, metadatos del tema;
   - retirar la vigencia de la anterior (`reemplazadoEn`) y marcar la nueva
     vigente (índice único parcial `vigente`: dos publicaciones simultáneas
     no pueden dejar dos vigentes);
   - escribir la auditoría (§7) **en la misma transacción**.
3. Cualquier error en el paso 2 revierte todo: **o se publica la unidad
   entera o nada**. No hay publicación por fila en este flujo.
   **[Virrey]**: ¿se necesita publicar ejercicios sueltos? (T7.1 §6). Si la
   respuesta es sí, sería «una versión que sólo cambia esa fila», con el mismo
   camino, nunca una escritura directa.

Lo que hoy existe y se reutiliza: la transacción y las comprobaciones de
desactualización de `publicarCorreccionPendiente` (H3). Lo que falta: el paso
1 (revalidar) y que la fuente sea la instantánea **editada**.

---

## 6. Versiones y recuperación

### 6.1 Qué se conserva

- Cada versión de unidad es **inmutable** una vez publicada, reemplazada o
  descartada: su instantánea, su huella y sus registros de validación.
  **[Migración]** (borrador de esquema, H2).
- Las filas mantienen su propio historial: `EjercicioVersion` (existe);
  procedimientos y metadatos de tema no lo tienen (H8): con la instantánea por
  versión de unidad no hace falta un historial por fila para recuperar
  contenido oficial. **[Migración]** sólo si se quiere historial por fila de
  procedimientos fuera del flujo curricular.

### 6.2 Restaurar

Restaurar la versión k crea un **borrador nuevo** con la instantánea de k,
que se valida y se publica por el camino normal. No hay «reactivar» directo:
el validador o el catálogo pueden haber cambiado desde k.

### 6.3 Retirar (recuperación de emergencia)

Si una versión publicada resulta ser errónea y no hay tiempo de corregirla:
`POST .../retirar` con motivo obligatorio archiva todas las filas de la
unidad en una transacción (patrón `archivarTema`) y deja auditoría. Es la
sustitución explícita de la vía provisional H5 (despublicar fila a fila y
editar). La restauración posterior pasa por §6.2.

### 6.4 Retención

Ninguna versión se borra desde la aplicación. **[Virrey]**: si hay una
política de retención o de borrado (p. ej. borradores descartados antiguos).

---

## 7. Auditoría **[Ahora]** (la tabla existe)

Cada acción escribe **una** fila de `LogAuditoria` en la **misma
transacción** que el cambio (si el cambio se revierte, la auditoría también;
los rechazos se auditan aparte, fuera de la transacción revertida).

| `accion` | `entidad` / `entidadId` | `datosPrevios` → `datosNuevos` |
|---|---|---|
| `CURRICULO_BORRADOR_CREADO` | `UnidadCurricular` / `capituloId:competenciaId` | origen (vigente, versión k, importación) → versión nueva |
| `CURRICULO_FILA_EDITADA` | `VersionUnidad` / id | sólo los campos cambiados de esa fila (con su ruta en el paquete) y revisión n → n+1 |
| `CURRICULO_VALIDADO` | `VersionUnidad` / id | → `{ ok, huella, versionValidador, errores: n, advertencias: n }` |
| `CURRICULO_PUBLICADO` | `VersionUnidad` / id | versión vigente anterior → nueva, huella, recuento de cambios |
| `CURRICULO_PUBLICACION_RECHAZADA` | `VersionUnidad` / id | → código (`validacion_fallida`, `borrador_cambiado`…) |
| `CURRICULO_BORRADOR_DESCARTADO` | `VersionUnidad` / id | — |
| `CURRICULO_RETIRADO` | `UnidadCurricular` / id | versión retirada, motivo |
| `CURRICULO_RESTAURADO` | `VersionUnidad` / id | versión k → borrador nuevo |

`usuarioId` es siempre quien tiene la sesión (nunca un valor del cuerpo) y
`creadoEn` lo pone la base. Nunca se guardan credenciales ni el paquete
entero (la instantánea ya está versionada).

---

## 8. Rutas propuestas y contratos

Todas bajo `/api/admin/curriculo/unidades`, `exigirSuperadmin()`, bandera de
ingesta, JSON, `runtime = "nodejs"`. `:u` = `capituloId:competenciaId`
codificado. **[Migración]** para todas salvo donde se indica.

| Método y ruta | Cuerpo | 2xx | Errores |
|---|---|---|---|
| `GET /` | — | `{ unidades: [{ u, titulo, vigente: {version, publicadaEn} \| null, borrador: {version, revision, validado} \| null }] }` | 401, 403 |
| `GET /:u` | — | vigente + borrador (instantánea), informes de fila, último registro de validación y si coincide con la huella actual | 404 |
| `POST /:u/borrador` | `{ desde: "vigente" \| { version: k } }` | 201 `{ version, revision: 1, huella }` | 409 `borrador_existente`, 404 |
| `PATCH /:u/borrador/metadatos` | `{ revisionEsperada, cambios }` | 200 `{ revision, huella, validacionFila, validado: false }` | 400 forma, 409 `revision_desactualizada`, 409 `sin_borrador` |
| `PATCH /:u/borrador/procedimientos/:ruta` | idem | idem | idem + 404 ruta |
| `PATCH /:u/borrador/ejercicios/:ruta` | idem (`enunciado`, `respuestaCorrecta`, `pistas` (3), `explicacionAvatar`, `locucionAvatar`, LaTeX crudo) | idem | idem |
| `POST /:u/borrador/validar` | `{ huellaEsperada }` | 200 `{ ok, huella, versionValidador, informe }` (ok = false también es 200: validar no es un error) | 409 `borrador_cambiado`, 503 `validador_no_disponible` |
| `POST /:u/borrador/publicar` | `{ revisionEsperada, huellaEsperada }` | 200 `{ version, versionAnterior, cambios }` | 409 `borrador_cambiado` / `publicacion_concurrente` / `sin_borrador`, 422 `validacion_fallida` + informe, 503 `validador_no_disponible` |
| `DELETE /:u/borrador` | `{ revisionEsperada }` | 200 `{ descartado: true }` | 409 `revision_desactualizada`, 404 |
| `GET /:u/versiones` y `/:u/versiones/:n` | — | lista / instantánea + registros de validación | 404 |
| `POST /:u/retirar` | `{ motivo }` (obligatorio) | 200 `{ retirada: version, archivados }` | 400, 409 `sin_vigente` |

Notas:

- **Guardar nunca publica**: los `PATCH` no aceptan `estado` (un campo
  desconocido es 400: esquema zod con `.strict()`).
- `:ruta` es la ruta del elemento dentro del paquete (`$.ejercicios[3]`),
  la misma que ya usan los informes del validador y `metadatos.ingesta.ruta`.
- Las rutas de publicar y descartar **sustituyen** a las rutas de S2 que
  faltaban (T8.7): una corrección importada es un borrador más.
- Formato de error común: `{ error, codigo, informe? }`, como `importado_publicado`.

---

## 9. Errores y concurrencia

| Situación | Mecanismo | Respuesta |
|---|---|---|
| Dos pestañas editan el mismo borrador | `revision` entera por versión, comprobada y subida en un `UPDATE ... WHERE revision = n` (concurrencia optimista) | 409 `revision_desactualizada` con la revisión actual; nada se pierde en silencio |
| Edición durante una validación | La validación devuelve la huella que validó; publicar exige esa huella | 409 `borrador_cambiado` |
| Edición entre validar y publicar | Recalculo de huella dentro de la transacción (§5.2) | 409, nada publicado |
| Dos publicaciones simultáneas | Bloqueo consultivo de unidad + índice único parcial de `vigente` | Una publica; la otra 409 `publicacion_concurrente` |
| Importar una corrección con un borrador abierto | Lo que ya hace S2 | 409 `correccion_pendiente` |
| Validador caído o con tiempo agotado | Tiempo máximo en el puente (existe: `tiempoMaximoMs`) | 503 `validador_no_disponible`; nada publicado; se puede reintentar |
| Fallo a mitad de la materialización | Transacción interactiva | Todo se revierte; auditoría del rechazo fuera de la transacción |
| Petición repetida de publicar | Tras publicar, el borrador ya no existe | 409 `sin_borrador` (idempotencia segura: nunca publica dos veces) |
| Borrar el tema de una unidad desde el panel | R7 (existe): se rechaza si hay contenido importado | 409 |

---

## 10. Pruebas necesarias antes de implementar

Con la infraestructura actual (PGlite en memoria, manejadores reales como
`qa/s1-autorizacion.mjs`, almacén en memoria del importador). Ninguna usa una
base compartida.

1. **Máquina de estados** (pura): todas las transiciones de §2.2 permitidas y
   todas las prohibidas, exhaustivamente.
2. **Huella canónica** (pura): estable ante el orden de claves y espacios;
   cambia ante cualquier cambio de contenido; NFC.
3. **Ida y vuelta**: paquete → instantánea → materializar → leer → misma
   huella, sobre todos los paquetes de ejemplo de `ingesta/contrato`.
4. **Autorización**: cada ruta × cada rol (§3.1); 404 para ids de colegio o
   de banco privado aunque llame SUPERADMIN; ninguna respuesta contiene datos
   ajenos.
5. **Guardar no publica**: tras cualquier `PATCH`, las filas visibles al
   alumnado son idénticas (huella de la base) y `estado` en el cuerpo → 400.
6. **Invalidación**: validar → editar → publicar = 409; validar → cambiar
   `versionValidador` → publicar revalida.
7. **Revalidación al publicar**: un validador de prueba que pasa en `validar`
   y falla en `publicar` → 422 y nada publicado.
8. **Atomicidad**: fallo inyectado en cada paso de la materialización → la
   base queda igual (patrón de las pruebas PGlite de S2).
9. **Concurrencia**: dos publicaciones; publicar con una edición intercalada
   (con dos clientes, necesita un PostgreSQL desechable con varias conexiones:
   PGlite admite una sola).
10. **Exactamente 3 pistas**: 2 y 4 bloquean la publicación; las rutas del
    docente siguen admitiendo 0–5 (regresión HITO 1).
11. **Recuperación**: restaurar k crea un borrador; retirar archiva toda la
    unidad; nada se borra.
12. **Auditoría**: una fila por acción, en la misma transacción (si la
    transacción se revierte, no queda auditoría de éxito).
13. **Regresión**: `qa:s1-autorizacion` (F2, R7), HITO 4, suites
    `qa:ingesta-*`, la semilla no toca lo importado.

---

## 11. Dependencias de decisiones no resueltas

| # | Decisión | De quién | Qué bloquea |
|---|---|---|---|
| D1 | Aprobar el flujo guardar → validar → publicar por capítulo (T7.1 §6) | **[Virrey]** | Todo el flujo (fase 2 en adelante) |
| D2 | ¿Sólo capítulo completo o también ejercicios sueltos? | **[Virrey]** | §5.3 |
| D3 | ¿Un segundo aprobador además de SUPERADMIN? (relacionado con R2 para el catálogo de colegio, que **no** cambia sin decisión) | **[Virrey]** | Matriz §3.1 |
| D4 | Aprobación del esquema y base de staging (T7.1 §3) | **[Virrey]** + infraestructura | §1, §4.2, §6, §8 **[Migración]** |
| D5 | Servicio de Python (dónde y con qué presupuesto, T7.1 §2) | **[Virrey]** + infraestructura | Validación de unidad en producción |
| D6 | Copy-on-Write: copia del docente o del colegio (T7.1 §1) | **[Virrey]** | §3.2 |
| D7 | Una unidad **nueva** importada, ¿entra siempre en BORRADOR? (por defecto sí; la opción `estadoInicial: "PUBLICADO"` sigue existiendo) | **[Virrey]** | §2.2 primera fila |
| D8 | ¿Pistas ≠ 3 deben **rechazar** la importación o sólo bloquear la publicación? | **[Virrey]** | §4.2.3 (este diseño: sólo la publicación) |
| D9 | Cerrar la vía provisional H5 (despublicar-editar-republicar lo importado) cuando exista la retirada (§6.3) | Dueño del proyecto, informando a **[Virrey]** | Fase 3 |
| D10 | Retención de versiones y borradores descartados | **[Virrey]** | §6.4 |
| D11 | Catálogo CNEB y SVG (T7.1 §4 y §5) | **[Virrey]** | Validación de metadatos; ejercicios con gráficos |

Ninguna de estas decisiones se ha tomado. Este diseño indica qué cambia según
la respuesta, no la presupone.

---

## 12. Plan por fases

| Fase | Contenido | Marca | Archivos previstos |
|---|---|---|---|
| **0** | Servicios puros y sus pruebas: huella canónica; máquina de estados; validación de fila (lint KaTeX extraído de `verificar-pasos.ts`, exactamente 3 pistas, motor TS); catálogo de acciones de auditoría y ayudante que escribe en `LogAuditoria`. Cerrar las limitaciones ya conocidas que no dependen de esquema: la vía `confirmarSinVerificar` en procedimientos importados (S2, pendiente 2). | **[Ahora]** | `lib/revision/{huella,estados,fila,auditoria}.ts`, `qa/revision-*.mjs` |
| **1** | Diseño de migración: tabla de versiones de unidad (adoptar `paquetes_curriculares`), `revision`, registros de validación, estado `RETIRADA`. Probado en PGlite; **sin** tocar `prisma/migrations/`. | **[Migración]** (diseño ya; aplicación tras D4) | `ingesta/bd_t5/*` |
| **2** | Rutas de lectura y de borrador (crear, editar, descartar) + validación de unidad. Sin publicar. | **[Migración]**, D1, D5 para la validación real | `app/api/admin/curriculo/**`, `lib/revision/*` |
| **3** | Publicar, retirar, restaurar (T8.7). Ampliar el guard F2 de `/api/docente/*` a lo importado en cualquier estado y cerrar H5. | **[Migración]**, D1–D3, D7, D9 | idem, `lib/docente/importado.ts` |
| **4** | Interfaz de tres pestañas (T8.4–T8.6) sobre estas rutas: vista previa KaTeX (`components/math.tsx`), avisos de revisión desactualizada. | D1, D11 | `app/admin/curriculo/**` |
| **5** | Copias de docentes y colegios. | **[CoW]** D6 | — |
| **6** | Integración y staging (T8.8). | D4, D5 | — |

Qué **no** cambia en ninguna fase sin decisión del cliente: permisos de HITO
4 y HITO 1, `/api/docente/*` para DOCENTE y DIRECTOR, la bandera de ingesta
(se activa a mano, por entorno, tras la aprobación final).
