# S1 — Corrección de autorización (hallazgos ALTOS de T8.0)

Rama `feat/ingesta-curriculo-b2b`, a partir de `2be0640`. Sin cambios de
esquema, migraciones ni banderas.

## S1-A · Fuga de ejercicios privados en `GET /api/docente/temas/[id]`

**Causa.** La consulta del tema incluía la relación `ejercicios` (con
`enunciado` y `respuestaCorrecta`) **sin filtro**. La única comprobación era
si quien llama puede leer la institución del tema. Un ejercicio privado
(`ambito DOCENTE`) creado sobre un tema del catálogo hereda la institución del
tema, así que cualquier docente o director con acceso al tema recibía los
ejercicios privados de otros docentes, respuestas incluidas.

**Corrección.** La relación anidada se filtra con
`dondeEjerciciosVisibles(permiso.quien)`, la misma regla que ya usan
`GET /api/docente/ejercicios` y las páginas del panel (`lib/docente/bancos.ts`):

| Perfil | Ve en el tema |
|---|---|
| DOCENTE | catálogo base + catálogo de su colegio + **su** banco privado |
| DIRECTOR | catálogo base + catálogo de su colegio (nunca bancos privados, como ya establece `bancos.ts`) |
| SUPERADMIN | todo (sin cambios) |

No se ha inventado ninguna regla nueva para DIRECTOR.

**Recuento (cerrado en el cierre del Hito 1).** `_count.ejercicios` cuenta
ahora con la misma regla (`seleccionTema(quien)` en `lib/docente/bancos.ts`).
Eso vale en el detalle del tema, en la respuesta al editarlo, en el listado
`GET /api/docente/temas` y en la página del currículo del docente, así que el
número no revela cuántos ejercicios privados de otros hay. Los recuentos
internos (p. ej. `DELETE` del tema, ver R7 más abajo) conservan su propia
consulta.

## S1-B · Escritura del catálogo del colegio

**Regla vigente (explícita, no se toca).** Desde el HITO 4, por petición
expresa del cliente, cada colegio gestiona su propio currículo. Los DOCENTE de
un colegio crean, editan, publican y borran el catálogo de **su** colegio
(`ambito MAESTRO` + `institucionId`), y `qa/hito4-aislamiento-institucional.mjs`
lo exige. El catálogo base (`institucionId null`) lo escribe sólo SUPERADMIN.
DIRECTOR no escribe. Otro colegio recibe 404.

**Agujero encontrado (violaba esa regla).** Al editar un **procedimiento** o
una **ficha de método** del catálogo del colegio, el cambio de tema
(`nodoId`) sólo exigía poder *leer* el tema destino. Un tema del catálogo base
es legible por todos, y el contenido toma la institución del tema. Así, un
DOCENTE podía mover el catálogo de su colegio **al catálogo base de la
plataforma** (`institucionId null`), que sólo debe escribir SUPERADMIN. Los
ejercicios ya lo impedían.

**Corrección.** Procedimientos y fichas aplican la misma regla que los
ejercicios. Para mover contenido del catálogo hace falta
`puedeEscribirEnInstitucion` sobre el tema destino. En el banco privado sigue
bastando con poder leerlo. Ningún helper de permisos nuevo. Rechazo: 404 con
el mensaje habitual, antes de cualquier escritura.

**Comprobado en las demás rutas de escritura de `app/api/docente`**
(materias, temas, ejercicios, procedimientos, fichas y sus versiones,
archivo, copiar, aplicar, borradores IA, habilidades y su enlace a
ejercicios). O comprueban escritura de verdad, o sólo crean en el banco
privado, o actúan sobre lo que es del autor.

## R7 · Borrar un tema no arrastra contenido ajeno (corregido)

**Antes.** `DELETE /api/docente/temas/[id]` contaba los ejercicios privados de
otros docentes y, si no había, borraba con `deleteMany({ nodoId })` **todos**
los ejercicios del tema. Tres huecos:

1. la comprobación y el borrado iban por separado: un ejercicio privado creado
   (o movido al tema) entre ambos se borraba sin mirar de quién era;
2. el borrado en bloque se llevaba también ejercicios del **catálogo base**,
   del catálogo de **otro colegio** y **contenido importado** (en cualquier
   estado) que colgaran del tema;
3. procedimientos y fichas de método se quedaban **huérfanos** (la relación
   es `SetNull`, aunque ambos exigen tema al crearse), y las imágenes de los
   ejercicios borrados no salían del almacén.

**Ahora.** Todo ocurre en una transacción interactiva que empieza bloqueando
la fila del tema (`SELECT … FOR UPDATE`, que choca con el `FOR KEY SHARE` de
la clave foránea: nada nuevo puede colgarse del tema mientras tanto). Dentro:
subtemas, ejercicios, procedimientos y fichas se leen otra vez y
`motivoParaNoBorrarTema` (`lib/docente/borrado-tema.ts`) decide. El tema sólo
se borra si quien borra podría borrar **cada** ejercicio por separado
(`puedeEscribirEjercicio`), ninguno es importado y no tiene procedimientos ni
fichas. Si no, responde 409 con un motivo que no cuenta ni nombra el contenido
ajeno, y **no se borra nada**. Los ejercicios se borran por id (los revisados)
y sus imágenes se limpian con `borrarSiHuerfanas`, como al borrar uno suelto.

Sin cambios: el banco propio y el catálogo que quien borra puede escribir (el
de su colegio, HITO 4; todo, si es SUPERADMIN) se borran como antes; las reglas
del tema siguen el `Cascade` del esquema (son del tema); el 404 entre colegios,
el bloqueo por subtemas y el de actividad de alumnos (`usoDeTemas`) siguen
igual. Archivar el tema es la salida que propone el mensaje.

**Pendiente (fuera de este cambio).** La otra mitad de R7 en el inventario de
T8.0: al **cambiar el motor** de un tema, `PATCH` revalida y reescribe
(`motor`, `respuestaCorrecta`, `pasos`, `informeValidacion`) **todos** los
ejercicios del tema, también privados de otros docentes, catálogo que quien
edita no puede escribir y contenido importado. Corregirlo exige elegir entre
rechazar el cambio de motor en ese caso (como el borrado) o dejar esos
ejercicios con el motor anterior; no se ha cambiado sin esa decisión.

## Decisión pendiente del cliente (no se implementa en S1)

El hallazgo R2 de T8.0 pide que un DOCENTE **no** publique, edite ni borre el
catálogo de su colegio **sin revisión**. Hoy eso está autorizado
explícitamente por el HITO 4, y ningún modelo de revisión o aprobación existe
en el código. Cambiarlo retiraría un permiso que el cliente pidió y que la QA
exige, o crearía un flujo de aprobación que S1 excluye. Hace falta decidir:

1. ¿Quién publica el catálogo de un colegio? ¿Cualquier DOCENTE del colegio
   (hoy), un rol revisor o SUPERADMIN?
2. ¿Aplica igual a editar, archivar y borrar?
3. ¿Qué pasa con el contenido de colegio ya publicado por docentes?

`qa/s1-autorizacion.mjs` imprime ese comportamiento como **informativo**, sin
fijarlo como comprobación, para que la decisión no choque con la prueba.

## Pruebas

`npm run qa:s1-autorizacion` ejecuta los manejadores **reales** de las rutas,
con Prisma real sobre PostgreSQL en memoria (PGlite), todas las migraciones y
datos sintéticos. Sólo se sustituye `@/auth` por una sesión fijada por la
prueba. Requiere `INGESTA_PGLITE_DIR`; sin él omite la parte de base de datos.
Con el código anterior a la corrección, la prueba falla en ambos hallazgos;
con la ruta de borrado anterior a R7, falla en 15 comprobaciones de R7.
