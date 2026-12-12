# T11 — Capacidad del colegio (`max_alumnos`) y campos de licencia

Documento interno. Requisito: IC §D «Control de Licencias e Importador de
Alumnos: tabla instituciones con max_alumnos, fecha_expiracion … validando no
exceder max_alumnos». Requisito 31 de `T9_MATRIZ_REQUISITOS.md`.

## 1. Esquema y migración

`prisma/migrations/20261209100000_instituciones_licencia/migration.sql`
(aditiva; generada con `prisma migrate diff` sin conectar a ninguna base):

| Columna | Tipo | Prisma | Valor en colegios existentes |
|---|---|---|---|
| `instituciones.max_alumnos` | `INTEGER NULL` + `CHECK (max_alumnos IS NULL OR max_alumnos >= 0)` | `Institucion.maxAlumnos Int?` | NULL (sin límite) |
| `instituciones.fecha_expiracion` | `DATE NULL` | `Institucion.fechaExpiracion DateTime? @db.Date` | NULL |

Sin `DEFAULT`, sin `UPDATE`, sin borrar nada: ningún colegio queda bloqueado
por la migración. Aplicada y probada **sólo** en bases desechables (PGlite en
memoria). No se ha aplicado a Supabase, staging ni producción.

## 2. Semántica de la capacidad

- `max_alumnos` **NULL** → sin límite. **0** → ninguna plaza. **n > 0** →
  como máximo n alumnos distintos.
- Valores inválidos: un negativo lo rechaza la base (CHECK); si apareciera
  igualmente, el código lo trata como 0 (lo seguro). Un decimal no puede
  existir (INTEGER).
- **Alumno que cuenta**: cuenta `ESTUDIANTE` distinta con al menos una
  `Matricula` en un aula del colegio.
  - Varias aulas del mismo colegio → 1 plaza.
  - Matriculado en dos colegios → 1 plaza en cada uno.
  - **Suspendido** (`activo = false`) con matrícula → sigue ocupando plaza.
  - **Borrar la matrícula libera la plaza.** En el esquema no hay «matrícula
    inactiva»: una matrícula existe o no. Hoy se borra al reiniciar la
    actividad (admin), al purgar un alumno o al borrar el aula/colegio.
  - Aula **inactiva**: no admite matrículas nuevas (regla previa), pero las
    que tiene siguen contando.
  - No cuentan docentes, directores, gestores ni administradores.
- Bajar el tope por debajo del uso actual no expulsa a nadie: sólo impide
  matrículas que pidan plazas nuevas.

## 3. Las cinco vías protegidas

Todas llaman a `reservarCupo` (`lib/instituciones/capacidad.ts`) **dentro de
la misma transacción** que escribe, antes de escribir:

| Ruta | Quién | Plazas que pide |
|---|---|---|
| `POST /api/gestor/estudiantes` (crea cuenta + matrícula) | GESTOR | 1 |
| `POST /api/gestor/importar` (CSV) | GESTOR | cuentas nuevas + alumnos existentes que aún no son del colegio |
| `POST /api/gestor/matriculas` (alumno existente) | GESTOR | 0 si ya es del colegio, 1 si no |
| `POST /api/admin/matriculas` | SUPERADMIN | ídem (el SUPERADMIN tampoco se salta el tope) |
| `POST /api/estudiante/unirse` (código de aula) | ESTUDIANTE | ídem |

`qa/t11-capacidad.mjs` comprueba estáticamente que no hay otra escritura de
`matricula.create/createMany/upsert` en `app/` ni `lib/` fuera de esas vías.
`POST /api/admin/usuarios` crea alumnos **sin** matrícula: no ocupan plaza
hasta que se matriculan (por una de las cinco vías).

## 4. Transacción y bloqueo

`reservarCupo(tx, institucionId, { nuevasCuentas, existentes })`:

1. `SELECT "nombre", "max_alumnos" FROM "instituciones" WHERE "id" = $1 FOR UPDATE`
   (mismo patrón `tx.$queryRaw … FOR UPDATE` que ya usa `DELETE /api/docente/temas/[id]`);
2. cuenta los alumnos distintos del colegio;
3. descuenta de `existentes` los que ya son del colegio (y repetidos);
4. si no caben → `CupoAgotadoError` → la transacción se deshace entera;
5. si caben, la ruta escribe cuenta/matrícula/auditoría y hace commit.

El bloqueo dura hasta el commit/rollback: dos operaciones del mismo colegio
se ejecutan en fila y la segunda cuenta con lo que escribió la primera.
Colegios distintos no se bloquean entre sí. `estudiante/unirse` antes
escribía matrícula y grado sin transacción; ahora van juntos en una.

## 5. CSV: todo o nada respecto a la capacidad

1. Se planifica el lote entero sin escribir: aula de cada fila, cuentas
   existentes (una consulta), rol. Las filas imposibles (formato, correo
   repetido en el archivo, aula inexistente/inactiva, correo de otro rol)
   siguen siendo **errores de fila** que no impiden importar las demás — como
   antes.
2. Se cifran las contraseñas fuera de la transacción.
3. Una transacción (`timeout` 50 s, dentro del `maxDuration` de 60 s de la
   ruta) reserva todas las plazas del lote y escribe todas las filas válidas.
4. Si el lote no cabe: **409**, nada escrito (ni cuentas, ni matrículas, ni
   auditoría), con `capacidad {maximo, ocupadas, disponibles, solicitadas}`,
   `filasValidas`, `alumnosNuevosEnElLote` y los errores de fila. No se
   recorta el lote.
5. Cambio respecto a antes: si algo falla durante la escritura (p. ej. un
   correo que otra persona registró mientras tanto → P2002), se deshace el
   lote entero y se responde 409 «vuelve a importar»; antes cada fila iba en
   su propia transacción.

Un correo repetido en el archivo ya era error de fila en `leerCsvAlumnos` y
no cuenta dos veces. Un alumno ya matriculado en otra aula del colegio no
pide plaza; uno de otro colegio sí.

## 6. Error

HTTP **409**, el mismo en las cinco vías:

```json
{ "error": "<texto legible>", "codigo": "capacidad_excedida",
  "capacidad": { "maximo": 5, "ocupadas": 5, "disponibles": 0, "solicitadas": 2 } }
```

`error` es lo que enseñan las pantallas existentes (vía `pedir`). Al
**alumno** que usa un código se le responde sin cifras del colegio: «Esta
aula no admite más alumnos por ahora…». Ninguna respuesta incluye SQL ni
detalles internos.

## 7. Vista del administrador

`/admin/colegios` (SUPERADMIN, sólo lectura): bajo cada colegio, «Alumnos: N
de M plazas · quedan K» o «Alumnos: N · sin límite de plazas». Datos de
`GET /api/admin/instituciones` (`capacidad {alumnos, maximo, disponibles}`).
**No hay pantalla para editar `max_alumnos` ni `fecha_expiracion`**: hoy se
fijan en la base (SQL/Prisma Studio) — siguiente paso natural, con su propia
decisión de UX (p. ej. qué hacer al bajar el tope por debajo del uso).

> **Actualización T11.1:** el SUPERADMIN ya edita el tope desde
> `/admin/colegios` (botón «Plazas»), y la línea del gestor muestra sus
> plazas. `fecha_expiracion` sigue sin pantalla de edición ni aplicación.
> Ver `T11_1_CAPACIDAD_ADMINISTRACION.md`.

## 8. `fecha_expiracion`

Se guarda; **no se aplica** (no bloquea login, altas ni matrículas). Aplicarla
exige decidir la política: qué se bloquea (login de alumnos, de todos,
altas), periodo de gracia, avisos previos, zona horaria del vencimiento.

## 9. Pruebas y lo que NO está verificado

`npm run qa:t11-capacidad` (con `INGESTA_PGLITE_DIR`): 77/0 en PGlite en
memoria con todas las migraciones. Rutas reales, sesión simulada.

**Concurrencia real NO verificada.** Con PGlite hay una sola conexión: Prisma
ejecuta las transacciones en fila, así que la sección I (8 altas simultáneas
contra 3 plazas → exactamente 3) pasa, pero **no prueba** el `FOR UPDATE`
entre transacciones concurrentes. En esta máquina no hay PostgreSQL ni
Docker. La misma batería se ejecuta contra un PostgreSQL real con un pool de
10 conexiones si se le da una base local desechable ya migrada:

```
DATABASE_URL=<url local desechable> npx prisma migrate deploy
T11_PG_URL=<misma url> npm run qa:t11-capacidad
```

(Sólo acepta 127.0.0.1/localhost; borra lo que crea.)

> **Actualización T11.1:** la concurrencia **sí está verificada ya** en un
> PostgreSQL 17.12 real (portable, local, desechable), con conexiones
> independientes, control negativo y sonda de bloqueo:
> `qa/t11-1-concurrencia-pg.mjs`. Resultados y límites en
> `T11_1_CAPACIDAD_ADMINISTRACION.md`. Lo de abajo sobre el CSV también se
> revisó allí (escrituras por lotes, 503 legible si vence el plazo).

Otras limitaciones:
- `qa/pmv3-ronda6.mjs` (gestor + CSV) abre su propio Prisma y no corre con el
  PGlite de una conexión; su caso de CSV mixto se reproduce en
  `t11-capacidad` (sección E) y pasa.
- Un lote CSV grande mantiene bloqueado su colegio mientras escribe; otra
  matrícula de ese colegio espera (hasta el `timeout` por defecto de Prisma,
  5 s, en las vías individuales) y, si no llega, falla con un error genérico.
