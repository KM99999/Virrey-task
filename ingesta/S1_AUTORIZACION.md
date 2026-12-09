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
internos (p. ej. `DELETE` del tema, que borra en bloque, R7) conservan su
propia consulta.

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
Con el código anterior a la corrección, la prueba falla en ambos hallazgos.
