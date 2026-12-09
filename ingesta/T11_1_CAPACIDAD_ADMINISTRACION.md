# T11.1 — Concurrencia en PostgreSQL y administración del tope de alumnos

Continúa `T11_CAPACIDAD_INSTITUCIONAL.md` (reglas de capacidad, migración y
las 5 vías de matrícula). Aquí: verificación de la concurrencia en un
PostgreSQL **real**, pantalla para que el SUPERADMIN edite el tope, revisión
de la transacción del CSV y estado de `fecha_expiracion`.

Leyenda usada abajo:
- **Verificado en PostgreSQL**: probado contra un servidor PostgreSQL real con
  varias conexiones simultáneas.
- **Verificado sólo en PGlite**: probado con PGlite (una sola conexión; las
  transacciones van en fila). Sirve para la lógica, **no** para la concurrencia.
- **No verificado**: no se ha probado.

## 1. Entorno PostgreSQL usado

| | |
|---|---|
| Servidor | PostgreSQL **17.12** (x86_64-windows), binarios portables del paquete npm `@embedded-postgres/windows-x64@17.12.0-beta.19` |
| Instalación | En una carpeta temporal fuera del proyecto, **sin permisos de administrador ni cambios en el sistema** (sin servicio, sin registro) |
| Red | Sólo `127.0.0.1:54330`, autenticación `trust`, sin contraseña |
| Bases | `t11_desechable` (pruebas) y `demo_desechable` (servidor de desarrollo + seed), ambas creadas para esto y con `prisma migrate deploy` (todas las migraciones) |
| Diagnóstico | `log_lock_waits=on`, `deadlock_timeout=200ms` |
| Fuera de alcance | Supabase, staging y producción: **no se tocaron** |

Las pruebas rechazan cualquier URL que no sea `127.0.0.1`/`localhost` y
borran lo que crean (filas marcadas con un sufijo propio).

## 2. Concurrencia — **verificada en PostgreSQL**

`npm run qa:t11-1-concurrencia-pg` con
`T11_PG_URL=postgresql://postgres@127.0.0.1:54330/t11_desechable`.

- Las **rutas reales** (los mismos handlers que usa Next) se ejecutan en el
  mismo proceso, con un Prisma de **16 conexiones** y cada petición con su
  propia sesión simulada (`AsyncLocalStorage`).
- Un segundo cliente (2 conexiones) observa la base: `pg_stat_activity`,
  `pg_locks`, `pg_stat_database`.
- En C0 se vieron **8 conexiones distintas** del pool trabajando a la vez:
  **no** son transacciones en fila.

| # | Escenario | Resultado |
|---|---|---|
| C0 | **Control negativo**: 8 transacciones «contar y luego insertar» contra 3 plazas, sin bloqueo y con bloqueo | Sin bloqueo: **8** matrículas, es decir, la carrera existe y la prueba es capaz de detectarla. Con `FOR UPDATE`: **3** |
| C1 | **Sonda de bloqueo**: otra transacción retiene el colegio | La ruta espera (PostgreSQL la muestra con `wait_event_type = Lock`) y, al soltarse, decide con el tope que dejó la otra transacción (0) → 409, sin crear la cuenta |
| C2 | 8 altas simultáneas contra 3 plazas, ×5 rondas | Cada ronda: exactamente 3 × 201 y 5 × 409; el colegio nunca pasa de su tope |
| C3 | 4 importaciones CSV simultáneas (2 alumnos nuevos cada una) contra 3 plazas | 1 × 200 y 3 × 409, rechazadas enteras; 0 cuentas sobrantes. Después, 2 CSV de 1 alumno contra 1 plaza: exactamente 1 entra |
| C4 | Las 5 vías a la vez (alta del gestor, CSV, matrícula del gestor, matrícula del admin, código de aula) contra 1 plaza | Exactamente 1 vía consigue la plaza; las otras 4 → 409 |
| C5 | Alumno ya del colegio, por varias vías a la vez, con el colegio lleno | Ninguna vía se rechaza por capacidad. Código de aula + admin a la misma aula a la vez: una 201 y otra **409 «ya matriculado»** (antes de T11.1 podía ser un 500). Sin matrículas duplicadas |
| C6 | Alumno de otro colegio | Ocupa plaza en el nuevo colegio (1 plaza, 2 aspirantes → entra 1); su colegio de origen no cambia |
| C7 | Colegio lleno de alumnos suspendidos, 5 altas a la vez | 5 × 409: los suspendidos siguen ocupando plaza |
| C8 | Colegio sin límite, 12 altas a la vez | 12 × 201 |
| C9 | El SUPERADMIN cambia el tope mientras se matricula | El cambio responde 200; todas las altas responden 201 o 409, nunca error; el total es coherente con un orden en serie |
| — | Global, en cada ejecución | 84 respuestas: ningún 5xx, ninguna filtra SQL ni datos internos, `pg_stat_database.deadlocks = 0` |

**Resultado: 30/0 en 4 ejecuciones seguidas.** El log del servidor no
registra ningún `deadlock detected`.

Además, la batería de T11 (`qa:t11-capacidad`) pasa **109/0 contra el mismo
PostgreSQL** y **110/0 en PGlite**. La diferencia es una comprobación que sólo
tiene sentido en PGlite.

## 3. Administración del tope en `/admin/colegios`

**Lo que se ve (verificado en navegador, contra PostgreSQL):**
- Cada colegio muestra «Alumnos: 45 de 100 plazas · quedan 55» o, si no tiene
  tope, «Alumnos: 45 · sin límite de plazas».
- Cuenta alumnos distintos (`ESTUDIANTE` con al menos una matrícula en las
  aulas del colegio), con las mismas reglas que el bloqueo.
- Si el colegio está por encima del tope, la línea se pone en rojo y añade
  «· por encima del tope: matrículas nuevas bloqueadas».

**Cómo se edita:**
- Botón **«Plazas»**: abre un campo numérico y la casilla **«Sin límite»**.
- Permite fijar, subir y bajar el tope, o volver a «sin límite» (NULL).
- El navegador valida antes de enviar: sólo enteros de 0 a 100 000, con un
  mensaje claro.

**Bajar por debajo del uso actual:**
1. Mientras se escribe, aparece un aviso.
2. Al guardar, se pide **confirmación explícita**, que nombra el colegio y el
   número de alumnos.
3. Si se cancela, no se guarda nada.
4. El servidor exige también `confirmarReduccion: true`. Sin ella responde
   409 `confirmar_reduccion`, aunque alguien llame a la API directamente.
5. Si se confirma, el tope **se guarda**:
   - **no se borra ninguna matrícula ni se suspende a nadie**;
   - las matrículas nuevas quedan bloqueadas (409 `capacidad_excedida`) hasta
     que haya plazas;
   - un alumno que ya es del colegio puede seguir moviéndose entre sus aulas
     (no ocupa una plaza nueva);
   - se muestra un aviso claro al guardar.

**El gestor también lo ve:**
- En `/gestor` el gestor ve «Alumnos matriculados: N de M plazas · quedan K»
  y, si está lleno o por encima, el motivo del bloqueo.
- No puede cambiar el tope.
- `GET /api/gestor/resumen` le da sólo sus propias cifras.

**Cómo se guarda:**
- Ruta **`PUT /api/admin/instituciones/[id]/capacidad`**, dentro del panel de
  administración ya existente; **no es un endpoint público**.
- En una sola transacción:
  1. bloquea el colegio (`FOR UPDATE`, el mismo bloqueo que las matrículas);
  2. cuenta los alumnos;
  3. comprueba la confirmación;
  4. actualiza el tope;
  5. escribe la auditoría `CAPACIDAD_MODIFICADA` (valor anterior, valor nuevo
     y alumnos en ese momento), sólo si el valor cambió.
- Gracias al bloqueo, ninguna matrícula se cuela entre el recuento y el
  cambio.

**Pruebas de la API** (`qa:t11-capacidad`, sección «T11.1»; **verificadas
en PGlite y en PostgreSQL**):
- fijar, subir, bajar, bajar por debajo del uso con y sin confirmación,
  volver a NULL y guardar el mismo valor;
- auditoría;
- las matrículas existentes se conservan y las nuevas quedan bloqueadas;
- entradas inválidas → 400: negativo, decimal, texto, falta el campo, más de
  100 000, campo extra, JSON roto;
- colegio inexistente → 404;
- gestor, docente, director y gestor de otro colegio → 403; sin sesión → 401.

**Prueba en navegador** (`qa:t11-1-admin-capacidad-nav`: Chrome headless
contra el servidor de desarrollo en PostgreSQL; **19/0**). Cubre:
- la vista sin límite y con límite, y el cálculo de plazas libres;
- los 4 mensajes de validación;
- editar y guardar;
- el aviso de reducción;
- cancelar la confirmación (no cambia nada) y aceptarla (se guarda, con
  aviso);
- que no se borra ninguna matrícula y que las nuevas quedan bloqueadas;
- la línea del gestor;
- que un gestor que abre `/admin/colegios` acaba fuera de `/admin` y que la
  API le devuelve 403;
- volver a «sin límite» y que las matrículas nuevas se admiten de nuevo.

## 4. Autorización y aislamiento

- Sólo el **SUPERADMIN** edita el tope. Se usa el guard existente
  `exigirSuperadmin`, que comprueba la sesión en el servidor. La ruta no lee
  ningún rol ni identificador de usuario enviado por el navegador.
- El identificador del colegio viene de la URL y sólo sirve para buscarlo: si
  no existe → 404.
- El cuerpo de la petición se valida con un esquema estricto (zod `.strict()`,
  enteros de 0 a 100 000 o `null`). La base añade su propia protección:
  `CHECK max_alumnos >= 0`.
- Los demás roles sólo ven las cifras donde ya tenían acceso: el gestor, las
  de su colegio, en su panel. El director y el docente no ven cifras de
  capacidad.
- El 409 que recibe un alumno al usar un código de aula no incluye cifras
  (mensaje sin números, como en T11).
- No se tocaron el login, el hash de contraseñas, las reglas de DNI ni
  NextAuth.

## 5. Transacción del CSV — revisión

**Se mantiene:**
- todo o nada: si no hay plazas para todo el lote, no se escribe nada;
- el bloqueo de la fila del colegio;
- el **hash bcrypt se calcula fuera del bloqueo**, antes de abrir la
  transacción;
- sin truncados silenciosos: el límite de filas del CSV sigue respondiendo
  400 con su motivo.

**Mejoras:**
- **Escrituras por lotes.** Antes eran unas 6 consultas por fila dentro del
  bloqueo; ahora son unas 10 en total para todo el lote: recuento, matrículas
  existentes, `createManyAndReturn` de usuarios, perfiles en bloque,
  `createManyAndReturn` de matrículas, perfiles existentes por aula y
  auditoría en bloque. La prueba de T11 comprueba que el resultado es igual
  que antes: hash, etapa y curso del perfil, origen GESTOR, filas de
  auditoría y etapa rellenada a un alumno existente.
- **Plazo explícito** para el CSV: `maxWait` 10 s y `timeout` 30 s.
- **Error útil si se agota el plazo.** Responde 503 `tiempo_agotado` con un
  mensaje legible: «La importación tardó demasiado y se deshizo entera…».
  Las 5 vías hacen lo mismo con su propio mensaje, en lugar de un 500
  genérico.
- **Duplicado concurrente** (P2002) en el código de aula y en la matrícula
  del admin: 409 «ya matriculado» en lugar de 500 (escenario C5).

**Hallazgo, documentado y no cambiado (lo exige la especificación):**
- `FOR UPDATE` también entra en conflicto con el `FOR KEY SHARE` que
  PostgreSQL toma al insertar filas que apuntan al colegio, por ejemplo un
  aula o un docente nuevos.
- Mientras un CSV escribe, esas altas en **ese** colegio esperan unos
  milisegundos; los demás colegios no se ven afectados.
- Si en el futuro molestara, `FOR NO KEY UPDATE` evitaría ese choque y
  seguiría serializando las matrículas. Sería un cambio deliberado, con nueva
  verificación.

## 6. `fecha_expiracion`

- **Se muestra** en `/admin/colegios` cuando tiene valor: «Licencia: vence el
  … (registrada; todavía no se aplica)».
- **No se aplica** en ningún sitio y **no tiene pantalla de edición**.
- **Pendiente de una política de producto**, sin inventarla: qué se bloquea,
  periodo de gracia, avisos previos y zona horaria del vencimiento.

## 7. Limitaciones

- **No verificado: el pooler de Supabase (PgBouncer en modo transacción).**
  `SELECT … FOR UPDATE` dentro de una transacción interactiva de Prisma
  funciona con PgBouncer en modo transacción, porque la transacción completa
  usa una misma conexión de servidor. Aun así, no se ha probado aquí.
  Conviene una prueba en un entorno de staging desechable antes de
  producción.
- **Versión:** se probó PostgreSQL 17.12; la versión de producción no se
  comprobó. El comportamiento de `FOR UPDATE` y de `FOR KEY SHARE` es el mismo
  desde PostgreSQL 9.3.
- **Concurrencia de un solo proceso:** las peticiones van por un solo proceso
  Node con un pool de 16 conexiones. Varias instancias de servidor
  coordinarían igual, porque el bloqueo está en la base, pero no se probó con
  varios procesos.
- **Prueba en navegador:** sólo Chrome headless, servidor de desarrollo; no
  se probaron otros navegadores ni la compilación de producción.

## 8. ¿Listo para producción?

**Sí en la lógica**:
- reglas y bloqueo verificados en PostgreSQL real;
- edición con confirmación, auditoría y autorización probadas.

**Antes de activarlo en producción:**
1. aplicar la migración `20261209100000_instituciones_licencia` (aditiva:
   dos columnas que admiten NULL, nada que rellenar), primero en staging;
2. repetir `qa:t11-1-concurrencia-pg` contra una base desechable detrás del
   mismo pooler que producción;
3. decidir la política de `fecha_expiracion`, si se quiere aplicar.

Mientras ningún colegio tenga tope (NULL), el comportamiento es el mismo que
antes de T11.

## 9. Cómo repetirlo

```
# PostgreSQL local desechable ya migrado:
T11_PG_URL=postgresql://postgres@127.0.0.1:54330/<base> npm run qa:t11-1-concurrencia-pg
T11_PG_URL=postgresql://postgres@127.0.0.1:54330/<base> npm run qa:t11-capacidad
# PGlite:
INGESTA_PGLITE_DIR=<carpeta fuera del proyecto> npm run qa:t11-capacidad
# Navegador (servidor levantado; QA_CHROME si Chrome no está en la ruta habitual):
npm run qa:t11-1-admin-capacidad-nav
```

Sin `T11_PG_URL`, la prueba de concurrencia imprime «NO VERIFICADA» y no
falla. Así nunca se confunde un resultado de PGlite con uno de PostgreSQL.

## 10. Resultados de regresión (2026-12-09)

Servidor de desarrollo sobre `demo_desechable` (PostgreSQL 17.12 local). Las
baterías «en proceso» usan PGlite. Los números son comprobaciones superadas
/ fallidas.

| Batería | Base | Resultado |
|---|---|---|
| typecheck (`tsc --noEmit`), `prisma validate`, `prisma generate` | — | OK |
| `t11-1-concurrencia-pg` | PostgreSQL | 30/0 (×4) |
| `t11-capacidad` | PostgreSQL / PGlite | 109/0 · 110/0 |
| `t11-1-admin-capacidad-nav` (Chrome) | PostgreSQL | 19/0 |
| `t10-registro-cerrado` | PostgreSQL | 54/0 |
| `paso1` | PostgreSQL | 94/0 |
| `hito4` · `-admin-usuarios` · `-seguridad` · `-admin-aulas` · `-aislamiento-institucional` · `-purga` · `-reinicio` | PostgreSQL | 28/0 · 47/0 · 34/0 · 49/0 · 42/0 · 12/0 · 18/0 |
| `pmv3-colegios` | PostgreSQL | 41/0 |
| `diagnostico-nivel` | PostgreSQL | 92/0, 1 omitida (cuenta heredada sin vía HTTP desde T10, ya documentada) |
| `sesiones` | PostgreSQL | 126/0 |
| `s1-autorizacion` | PGlite | 145/0 |
| `revision-curricular` | PGlite | 163/0 |
| `ingesta-bd-pglite` | PGlite | 109/0 |
| `pmv3-ronda6` · `pmv3-ayuda` · `pmv3-hito1` (abren su propio Prisma: antes no corrían con PGlite) | PostgreSQL | 104/0 · 42/0 · 76/0 |
