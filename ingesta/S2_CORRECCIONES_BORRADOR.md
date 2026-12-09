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

## Límites y bloqueos (no resueltos en S2)

1. **Ediciones en el editor (bloqueo: requiere modelo nuevo).** Un SUPERADMIN
   que edita en el panel un ejercicio, procedimiento o tema publicado lo
   cambia **al momento**, como cualquier otro contenido del catálogo. Esto
   vale para todo el catálogo, importado o no. Hacer que esas ediciones queden
   en borrador exige una copia de trabajo separada de la publicada
   (Copy-on-Write, T8.0 §4.3), que afecta a una docena de lecturas y necesita
   esquema nuevo (decisión 1 y su migración). Queda fuera de S2 por la regla
   «sin esquema nuevo». **Decisión pendiente:** aceptar el comportamiento
   actual del editor para el contenido importado, bloquear la edición en sitio
   del contenido importado publicado, o aprobar el Copy-on-Write.
2. **Sin ruta HTTP de publicación.** Publicar y descartar existen en la capa
   de servicio, protegidos y probados. La ruta y la interfaz son T8.7. Hoy la
   importación no puede ejecutarse en ningún entorno: almacén `null`, sin
   migración del borrador, bandera apagada. En cuanto se cablee, la ruta de
   publicación debe llegar a la vez: si no, una corrección pendiente
   bloquearía las siguientes de esa unidad.
3. **Procedimientos en borrador editados antes de publicar.** Los
   procedimientos no tienen copia en la pertenencia. Si alguien edita en el
   panel un procedimiento de la corrección pendiente, se publica tal como
   quedó (el editor aplica su propia verificación al guardar). Los
   **ejercicios** sí están protegidos (`correccion_desactualizada`).
4. **Validación al publicar.** Se publica lo validado al importar (informe
   guardado en la versión), no una validación nueva con el servicio de Python.
   El registro de validación con huella es T8.1/T8.7 (necesita esquema y el
   servicio de Python).
