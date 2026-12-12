/**
 * Iniciar sesión contra NextAuth desde una batería de QA.
 *
 * El PMV 1 declaraba que lo que necesita sesión iniciada quedaba fuera del
 * alcance de una batería sin navegador. Desde el MVP 2 no lo está: son dos
 * pasos —pedir el token CSRF, que viene con su cookie, y enviarlo junto con las
 * credenciales al proveedor— y con ellos se pueden probar de verdad las rutas
 * protegidas, que son casi todas las que se han añadido.
 *
 * Vive aparte porque lo usan varias baterías, y una copia por batería es una
 * copia que se queda atrás en cuanto cambie la autenticación.
 */

/** Las cookies de una respuesta, en el formato de la cabecera `cookie`. */
export function leerCookies(respuesta) {
  const crudas = respuesta.headers.getSetCookie?.() ?? [];
  return crudas.map((c) => c.split(";")[0]).join("; ");
}

/**
 * Devuelve la cabecera `cookie` de una sesión abierta, o null si no se pudo.
 *
 * `extraHeaders` es sobre todo para el HITO 4 (bloqueo de login por IP):
 * mandar un `x-forwarded-for` de mentira para probar el bloqueo sin
 * compartir cupo con la IP real de quien corre la batería.
 */
export async function iniciarSesion(base, email, password, extraHeaders = {}) {
  try {
    const rCsrf = await fetch(`${base}/api/auth/csrf`, { headers: extraHeaders });
    const cookiesCsrf = leerCookies(rCsrf);
    const { csrfToken } = await rCsrf.json();

    const cuerpo = new URLSearchParams({
      csrfToken,
      email,
      password,
      callbackUrl: base,
      redirect: "false",
    });

    const rLogin = await fetch(`${base}/api/auth/callback/credentials`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        cookie: cookiesCsrf,
        ...extraHeaders,
      },
      body: cuerpo.toString(),
      redirect: "manual",
    });

    const cookiesSesion = leerCookies(rLogin);
    return /session-token/.test(cookiesSesion) ? `${cookiesCsrf}; ${cookiesSesion}` : null;
  } catch {
    return null;
  }
}

/**
 * Sesión del SUPERADMIN de la semilla, una por servidor y por proceso.
 *
 * T10 cerró el registro público: las baterías ya no pueden darse de alta
 * solas. Crean a sus alumnos por la MISMA vía autorizada que usa un
 * administrador de verdad (`POST /api/admin/usuarios`), con las credenciales
 * de la semilla de desarrollo (`npm run db:seed`), sobrescribibles con
 * SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD. No hay ningún atajo de pruebas en el
 * servidor: si estas credenciales no valen, el alta falla.
 */
const sesionesAdmin = new Map();
export async function sesionAdmin(base) {
  if (!sesionesAdmin.has(base)) {
    sesionesAdmin.set(
      base,
      iniciarSesion(
        base,
        process.env.SEED_ADMIN_EMAIL ?? "admin@mentoriamath.local",
        process.env.SEED_ADMIN_PASSWORD ?? "Admin-2026",
      ),
    );
  }
  const sesion = await sesionesAdmin.get(base);
  if (!sesion) sesionesAdmin.delete(base); // que el siguiente intento reintente
  return sesion;
}

/**
 * Da de alta un alumno (vía administrador) y devuelve su sesión ya iniciada.
 *
 * `etapa`/`curso` son los del alta de administrador; si se omiten, el alumno
 * queda sin curso y el servidor le pedirá configurarlo, como a cualquier alta
 * de administrador sin esos datos.
 *
 * El curso en texto libre (`ciclo`/`grado`) era propio del registro público
 * del PMV 1 y ya no lo crea ninguna vía: se rechaza aquí de forma explícita en
 * vez de traducirlo en silencio, para que ninguna batería crea estar probando
 * una cuenta heredada cuando en realidad prueba una nueva.
 */
export async function registrarAlumno(base, { email, password, nombre, etapa, curso, ciclo, grado }) {
  if (ciclo !== undefined || grado !== undefined) {
    return { ok: false, estado: "curso_en_texto_no_admitido", sesion: null };
  }

  const admin = await sesionAdmin(base);
  if (!admin) return { ok: false, estado: "sin_sesion_admin", sesion: null };

  const alta = await fetch(`${base}/api/admin/usuarios`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: admin },
    body: JSON.stringify({ nombre, email, password, rol: "ESTUDIANTE", etapa, curso }),
  });
  if (!alta.ok) return { ok: false, estado: alta.status, sesion: null };

  const sesion = await iniciarSesion(base, email, password);
  return { ok: Boolean(sesion), estado: alta.status, sesion };
}
