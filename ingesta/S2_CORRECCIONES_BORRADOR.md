# S2: las correcciones de una unidad publicada quedan en borrador

Regla (T8.0, R3; fijada por el dueño del proyecto en el Hito 1):
**una corrección de un capítulo curricular ya publicado entra como borrador.
No sustituye ni modifica la versión publicada que ven los alumnos.**

Sin cambios de esquema, migraciones, banderas ni rutas nuevas.

## Causa

`lib/ingesta/importador.ts` (T6, diseño «sin hueco»). Al reimportar una
unidad, la versión nueva **heredaba el estado del tema**. Si estaba
publicada, en la misma transacción:

- reescribía en su sitio los ejercicios publicados (respuesta y pistas nuevas,
  visibles al momento);
- archivaba los ejercicios que la versión nueva ya no traía;
- archivaba los procedimientos publicados y creaba los nuevos ya
  `PUBLICADO`;
- cambiaba el título del tema y la versión vigente.

Todo sin revisión.

## Comportamiento nuevo

**Corrección de una unidad con el tema `PUBLICADO`:**

| Qué | Antes | Ahora |
|---|---|---|
| Versión nueva (`paquetes_curriculares`) | vigente al momento | `IMPORTADO`, **no vigente, sin reemplazo**: «pendiente» |
| Ejercicios existentes corregidos | reescritos en su sitio | **intactos**. La copia validada queda en `paquete_curricular_ejercicios.contenido` con la versión que tendrán |
| Ejercicios nuevos | `PUBLICADO` | filas nuevas en `BORRADOR` |
| Ejercicios que ya no vienen | archivados | intactos (se archivan al publicar) |
| Procedimientos | los viejos archivados, los nuevos `PUBLICADO` | los viejos intactos, los nuevos en `BORRADOR` |
| Título del tema, versión vigente | cambiados | intactos |
| Respuesta | `importado` | `importado` + `pendientePublicacion: true` |
| Vista previa | `nueva_version` | `correccion_en_borrador` |

Lo que está en `BORRADOR` no llega al alumno. Las tareas sólo admiten
contenido `PUBLICADO` (`app/api/docente/tareas/route.ts:105,138`), igual que
el diagnóstico y los repasos. Las tareas ya asignadas llevan una copia
congelada.

- **Una pendiente a la vez.** Otra corrección de la misma unidad se rechaza
  (`correccion_pendiente`, HTTP 409 en la ruta de administración; la vista
  previa dice `bloqueado_correccion_pendiente`). Nada se apila en silencio.
- **Una unidad en `BORRADOR`** (nadie la ve) se sigue corrigiendo
  directamente, como en T6. Una unidad **nueva** entra en `BORRADOR`, como
  antes.

## Publicar: `publicarCorreccionPendiente(unidad, contexto, deps)`

- **Quién:** sólo SUPERADMIN sin colegio (las mismas reglas de contexto que
  la importación).
- **Qué:** se nombra la versión exacta (`capituloId`, `competenciaId`,
  `paqueteId`). Nada se elige solo.
- **Qué se publica:** exactamente lo validado al importar, la copia de cada
  ejercicio que registró la versión. La importación sólo se confirma con el
  informe del validador correcto, y ese informe queda guardado en la versión.
- **Desfase:** se reconcilia de nuevo con la unidad tal como está. Si algo
  cambió desde la importación (alguien editó un ejercicio, o el resultado
  difiere de lo registrado), **no publica nada**
  (`correccion_desactualizada`): hay que volver a importar.
- **En UNA transacción con el bloqueo de la unidad, todo o nada:**
  - ejercicios corregidos, en su misma fila y con su versión anterior en
    `ejercicio_versiones` (como hasta ahora);
  - los nuevos pasan al estado de la unidad;
  - los retirados se archivan;
  - los procedimientos viejos se archivan y los nuevos se publican;
  - el título se actualiza;
  - cambia la vigencia;
  - auditoría `publicar_correccion`.

## Descartar: `descartarCorreccionPendiente(unidad, contexto, deps)`

Sólo SUPERADMIN.

- La versión pasa a `RECHAZADO`, lo que libera su sha256 y su número de
  versión.
- Lo que creó (ejercicios y procedimientos en `BORRADOR`) se **archiva**, no
  se borra.
- La versión publicada no se toca.
- Auditoría `descartar_correccion`.

## Historial y auditoría

Se conservan las tablas y reglas de T6: versiones inmutables, una sola
vigente, pertenencia con copia exacta, historial de ejercicios y auditoría.
La importación pendiente se audita con `publicacion: "pendiente"`.

Restricciones del borrador de esquema (`ingesta/bd_t5`) que lo admiten sin
cambios:

- `vigente_importado`: no vigente y sin reemplazo vale en cualquier estado.
- `version_unica` y `sha256_importado`: sólo cuentan las filas `IMPORTADO`.
- `vigente_unico`.

## Archivos

- `lib/ingesta/importador.ts`: la regla, publicar, descartar y la vista
  previa.
- `lib/ingesta/importacion-tipos.ts`: tipos, códigos y cuatro operaciones del
  almacén.
- `lib/ingesta/almacen-prisma.ts`: esas operaciones en Prisma. Firmas únicas:
  Prisma no encaja con firmas sobrecargadas, lo comprueba
  `qa:ingesta-tipos-prisma`.
- `lib/ingesta/admin-importacion.ts`: `pendientePublicacion` y 409.
- QA: `qa/ingesta-almacen-memoria.mjs`, `qa/ingesta-importador.mjs`,
  `qa/ingesta-bd-pglite.mjs` (con Prisma y PostgreSQL reales) y
  `qa/ingesta-admin.mjs`.

## Cierre del Hito 1: lo importado y publicado no se edita en su sitio

Decisión provisional (sustituye al bloqueo 1 de la versión anterior de este
documento): **el contenido curricular importado y PUBLICADO no se modifica en
su sitio desde el editor**. El flujo de edición por versiones (Copy-on-Write)
se estudia en el Hito 2.

- **Qué se reconoce como importado, sin heurísticas de texto**
  (`lib/docente/importado.ts`):
  - ejercicios y procedimientos (los «métodos» importados también son
    procedimientos, tipo `METODO`) con la marca `metadatos.ingesta`. Sólo la
    escribe el importador: ninguna ruta del panel escribe `metadatos`. O, tras
    adoptar el esquema, `paqueteId`. Es la misma regla que la semilla;
  - temas del catálogo base con clave `cneb:`, espacio que el panel no puede
    generar (`generarClave` sólo produce `[a-z0-9-]`) y que la semilla tiene
    vetado.
  - Las fichas de método no las crea el importador: no hay fichas importadas.
- **Qué se rechaza:** **409 `importado_publicado`**, antes de cualquier
  escritura y con un mensaje que explica la salida:
  - `PATCH` que cambie algo más que el estado (ejercicio, procedimiento o
    tema);
  - `DELETE` de un ejercicio, procedimiento o tema importado publicado.
- **Qué sigue permitido:**
  - cambiar **sólo** el estado (despublicar o archivar), que es una acción
    explícita y visible;
  - editar lo importado en **BORRADOR**;
  - todo el contenido no importado, como siempre.
- **Permisos:** lo importado es catálogo base, que sólo escribe SUPERADMIN,
  así que el HITO 4 (catálogo de cada colegio) no cambia.
- **Pruebas:** `qa/s1-autorizacion.mjs`, sección F2.

## Trabajo pendiente para hitos siguientes (no implementado)

1. **Rutas HTTP de publicar y descartar.** Existen en la capa de servicio, no
   como rutas. Deben llegar **junto con** el cableado de la importación en
   T8.7. Si no, una corrección pendiente bloquearía las siguientes de esa
   unidad.
2. **Procedimientos editados después de importar.** Un procedimiento en
   borrador de una corrección pendiente se puede editar en el panel y se
   publicaría tal como quedó. Hace falta protegerlo frente a cambios que se
   salten la validación (copia en la pertenencia o comprobación al publicar),
   como ya ocurre con los ejercicios (`correccion_desactualizada`).
3. **Validación fresca al publicar.** Hoy se publica lo validado al importar.
   La publicación debe validar de nuevo el contenido EXACTO que se publica
   (registro de validación con huella, T8.1/T8.7), no fiarse de la validación
   de la importación.
4. **Editor completo y Copy-on-Write.** La edición por versiones del contenido
   publicado (y de las copias de colegio o docente) es trabajo futuro, con
   decisión y migración propias. La restricción de arriba es provisional.
   Despublicar y editar en borrador sigue siendo posible y visible.
5. **Supabase staging.** La migración real del esquema del borrador y la
   verificación de permisos (RLS, roles) en staging **no** se han hecho. Todas
   las pruebas son locales (PGlite en memoria).
6. **Validación en Python e ingesta de PDF/Gemini.** El alojamiento del
   servicio de validación en Python y la integración PDF/Gemini siguen
   pendientes.

**Entorno de pruebas.** `qa/pmv3-hito5a-fichas.mjs` y
`qa/pmv3-h4-habilidades.mjs` necesitan servidor y consultas directas a la base
a la vez. El PostgreSQL local en memoria acepta una sola conexión, así que se
detienen en su primera consulta directa (no es un fallo de la aplicación).
Deben ejecutarse contra un PostgreSQL real desechable: un contenedor local o
la base de staging de Supabase en la aceptación final.
