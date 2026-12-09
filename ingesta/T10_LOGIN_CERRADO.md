# T10 — Login cerrado y alta de cuentas sólo autorizada

Documento interno. Requisito: IC §D «Login Cerrado (Cero Autocreación)» e
historial del cliente («el login debe quedar 100 % cerrado»). Corresponde al
requisito 33 de `T9_MATRIZ_REQUISITOS.md`.

## 1. Auditoría: las cuatro cosas que había que separar

| Qué | Dónde | Antes de T10 | Después de T10 |
|---|---|---|---|
| **Autorregistro público** | `app/registro/page.tsx` + `components/formulario-registro.tsx` → `POST /api/registro` | Abierto: cualquiera creaba un ESTUDIANTE | **Cerrado** (ver §2) |
| **Alta autorizada por administrador** | `POST /api/admin/usuarios` (`exigirSuperadmin`) — UI `/admin/usuarios` | SUPERADMIN crea ESTUDIANTE, DOCENTE, DIRECTOR, GESTOR (no SUPERADMIN) | Sin cambios |
| **Alta autorizada por gestor del colegio** | `POST /api/gestor/docentes`, `/api/gestor/estudiantes` (crea + matricula), `/api/gestor/importar` (CSV) — `exigirGestor` (relee rol, activo e institución en BD) | GESTOR (o SUPERADMIN con colegio) en SU institución | Sin cambios |
| **Matrícula / asignación** (no crea cuentas) | `POST /api/estudiante/unirse` (código de aula), `/api/gestor/matriculas`, `/api/admin/matriculas`, `PATCH /api/admin/usuarios/[id]` (rol, activo, institución) | Sólo vincula cuentas existentes | Sin cambios |
| **Semilla local de desarrollo** | `prisma/seed.ts` (`npm run db:seed`): upsert de SUPERADMIN, DIRECTOR y DOCENTE de demostración | — | Sin cambios (sólo el texto que mandaba al alumno a `/registro`) |

Búsqueda exhaustiva de `usuario.create` / `usuario.upsert` / `createMany` de
usuarios en `app/` y `lib/`: sólo aparecen las vías de la tabla. No hay otro
endpoint público de alta. NextAuth sólo tiene el proveedor Credentials
(`authorize` busca la cuenta; no crea ninguna) y no hay adaptador que cree
usuarios al iniciar sesión.

## 2. Lo que se cerró

- **API** `app/api/registro/route.ts`: responde **410** `{"error":"registro_cerrado", "mensaje": …}`
  a GET, POST, PUT, PATCH y DELETE. No lee el cuerpo, no importa Prisma ni
  bcrypt, no tiene modo, cabecera, parámetro ni variable de entorno que lo
  reabra. Se conserva (en vez de borrarla, que daría 404) para que un
  formulario en caché reciba un motivo claro.
- **Pantalla** `/registro` (y cualquier `/registro/...`): el middleware
  redirige a `/login?aviso=registro-cerrado` con o sin sesión (con sesión, el
  login reenvía a la zona del rol). `app/registro/page.tsx` es sólo un
  `redirect` como segunda barrera. `components/formulario-registro.tsx` se
  eliminó.
- **UI**: el login ya no enlaza a «Regístrate como estudiante»; muestra «¿No
  tienes cuenta? Pide acceso a tu docente o coordinador» y, si se llega desde
  `/registro`, un aviso de registro cerrado. La portada perdió el botón
  «Crear cuenta de estudiante» y su texto.

No se tocó: hash de contraseñas, diseño de sesión de NextAuth, bloqueo de
login del HITO 4, RBAC, reglas de institución ni permisos de HITO 4.

## 3. Cómo se crean ahora los usuarios de prueba

`qa/sesion.mjs` → `registrarAlumno(base, {email, password, nombre, etapa?, curso?})`
inicia sesión una vez como el SUPERADMIN de la semilla (credenciales
`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`, por defecto las de demostración)
y crea al alumno con `POST /api/admin/usuarios` — la misma vía que usa un
administrador real. No hay atajo de pruebas en el servidor: si la semilla no
está cargada, el alta falla.

- Las baterías que pasaban `ciclo: "Secundaria", grado: "3"` pasan ahora
  `etapa: "SECUNDARIA", curso: 3` (mismo resultado: `cursoDelPerfil` resuelve
  ambos a Secundaria 3).
- `ciclo`/`grado` (curso en texto libre del PMV 1) se rechazan
  explícitamente: ninguna vía los crea ya. El caso de extremo a extremo
  «cuenta heredada» de `qa/diagnostico-nivel.mjs` se declara **OMITIDO**
  con su motivo; la interpretación del texto heredado sigue cubierta por la
  prueba pura de `cursoDelPerfil`.
- Úsese sólo contra bases desechables o de desarrollo.

## 4. Pruebas

- `qa/paso1.mjs` §C (reescrita): `/api/registro` → 410 con cuerpo válido,
  pidiendo SUPERADMIN, con `?test=1`, con cabeceras «de prueba», vacío, mal
  formado y con los demás métodos; sin detalles internos en la respuesta; la
  cuenta no existe después (login falla); `/registro`, `/registro/` y
  `/registro/x` acaban en el login con el aviso; login y portada sin enlace ni
  texto de autorregistro.
- `qa/t10-registro-cerrado.mjs` (`npm run qa:t10-registro-cerrado`):
  semilla entra con su rol; registro cerrado para anónimo, alumno, docente,
  director y SUPERADMIN; anónimo (401) y alumno/docente/director (403) no
  crean por ninguna vía de alta (admin ni gestor) y la cuenta no existe;
  SUPERADMIN crea los cuatro roles (que inician sesión con su rol) y no crea
  SUPERADMIN; GESTOR sin colegio → 409; GESTOR con colegio crea docente y
  alumno matriculado; cuentas recién creadas no dan altas. Limpieza:
  suspende lo creado (no hay borrado de usuarios por HTTP). Las comprobaciones
  «no existe» usan IPs de mentira aleatorias por ejecución y un control
  positivo, para que el bloqueo del HITO 4 no las haga pasar en vacío.

## 5. Limitaciones que quedan

- **Login por DNI**: IC pide «DNI / Correo y Contraseña»; hoy sólo correo. No
  hay columna DNI: requiere migración y decisión sobre identidad. Fuera de T10.
- **Enlace «Mira los tutoriales» en el login**: IC §D pide quitarlo, pero el
  propio cliente recibió después (commit `da2d32f`, capacitación con
  videotutoriales) ese enlace como entregable y `qa/pmv3-ayuda.mjs` lo exige.
  No crea cuentas, así que no afecta al login cerrado. Se mantiene a la espera
  de que el cliente confirme qué prevalece.
- **No hay invitaciones ni restablecimiento de contraseña por correo**: las
  contraseñas iniciales las fija quien da el alta. No se inventó un sistema
  de invitación.
- **Cuentas creadas antes de T10 por autorregistro** siguen existiendo y
  entrando; no se han tocado. Si el cliente quiere depurarlas, es una
  decisión de datos aparte.
- `/admin/usuarios` no permite crear SUPERADMIN (sin cambios, a propósito).
- Cuentas `qa.t10.*` de las baterías quedan suspendidas en la base de
  pruebas, no borradas.
