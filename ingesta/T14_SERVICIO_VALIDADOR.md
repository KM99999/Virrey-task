# T14 — Servicio HTTP del validador curricular (Render) y modo remoto del puente

## Problema

Vercel no ejecuta Python. El validador (T1–T3, SymPy) corría sólo como proceso
local lanzado por el puente (`lib/ingesta/puente.ts`), así que en staging
«Revisión curricular» respondía *«No se pudo completar la operación»*.

## Solución

```
Vercel (Next.js)                         Render (Python 3.12)
lib/ingesta/puente.ts  ── HTTPS POST ──▶  ingesta/servicio.py  (gunicorn)
  modo remoto si                           └─ contrato.cli --formato-puente
  INGESTA_VALIDADOR_URL                       (la MISMA CLI que en local)
```

- El servicio ejecuta exactamente el mismo punto de entrada que el modo local:
  mismas reglas, mismo informe, mismos códigos de salida.
- El puente aplica los mismos límites y la misma lectura estricta del informe
  en los dos modos; sólo cambia el transporte.
- Sin `INGESTA_VALIDADOR_URL` todo sigue igual que antes (proceso local).
- La demostración con catálogo sintético (`/admin/revision`, botón de
  demostración) sigue siendo sólo local: el servicio valida con el catálogo
  real del cliente, nunca con el sintético.

## Configuración en Render (Web Service, Python)

| Campo | Valor |
|---|---|
| Repository / Branch | `vladimirgds/docenteia` · `feat/pmv3-staging` |
| Root Directory | `ingesta` |
| Build Command | `pip install -r requirements.txt` |
| Start Command | `gunicorn servicio:app --bind 0.0.0.0:$PORT --workers 2 --timeout 180` |
| Health Check Path | `/salud` |

Variables de entorno:

| Variable | Valor |
|---|---|
| `PYTHON_VERSION` | `3.12.10` |
| `INGESTA_VALIDADOR_TOKEN` | clave aleatoria de ≥ 32 caracteres (la misma que en Vercel) |
| `INGESTA_CATALOGO_CNEB` | `/etc/secrets/catalogo_cneb.json` |

Secret File: `catalogo_cneb.json` con el contenido de
`catalogo_cneb_secundaria_minedu_v2.json`. El catálogo no va en el repositorio.

Generar la clave, por ejemplo:
`python -c "import secrets; print(secrets.token_hex(32))"`.

## Configuración en Vercel (Preview de `feat/pmv3-staging`)

| Variable | Valor |
|---|---|
| `INGESTA_VALIDADOR_URL` | `https://<servicio>.onrender.com` (sin `/validar`) |
| `INGESTA_VALIDADOR_TOKEN` | la misma clave que en Render |

Hace falta volver a desplegar en Vercel para que lea las variables.

## API del servicio

- `GET /salud` → `{"ok", "contrato": "2.2", "catalogo": "ok|no_configurado|invalido", "token": bool}`.
  No incluye rutas ni secretos. `ok: true` sólo si el catálogo carga y la clave
  está configurada.
- `POST /validar?b=…` con `Authorization: Bearer <clave>` y el paquete JSON en
  el cuerpo (≤ 2 MiB). Responde 200 con el informe (una línea JSON) y la
  cabecera `X-Ingesta-Codigo` (0 informe · 2 uso · 3 catálogo · 4 interno).

| Respuesta del servicio | Fallo que ve la aplicación |
|---|---|
| 401 · 503 `sin_token` · 400 banderas | `configuracion_invalida` |
| 503 `catalogo_no_configurado` | `catalogo_no_configurado` |
| código 3 | `catalogo_invalido` |
| 413 | `entrada_demasiado_grande` |
| 429 | `ocupado` |
| red caída, 5xx, página de proxy | `arranque_fallido` |
| sin respuesta en `INGESTA_TIEMPO_MAXIMO_MS` | `tiempo_agotado` (reintentable) |
| informe mayor que `INGESTA_MAX_SALIDA_BYTES` | `salida_excesiva` |

## Seguridad

- La clave se compara en tiempo constante. Viaja sólo en `Authorization`,
  nunca en la URL ni en los registros, y sin ella el servicio no valida (503).
- La URL tiene que ser `https` (se admite `http` sólo para localhost). No se
  aceptan credenciales, consulta ni fragmento, ni redirecciones.
- Las banderas sólo pueden tener la forma exacta que produce
  `banderasDePolitica`. Ninguna ruta de archivo llega de la petición, y
  `--catalogo`, `--sin-aislamiento` y similares se rechazan.
- El tamaño del cuerpo se comprueba antes de leerlo. El contenido del paquete
  no se registra.

## Puntos a revisar en el despliegue

1. **Arranque en frío.** En el plan gratuito de Render el servicio se duerme y
   tarda cerca de un minuto en despertar. Si eso pasa, la primera validación
   puede dar `tiempo_agotado` (se puede reintentar). Para staging basta con
   abrir `/salud` antes de probar; en producción conviene una instancia que no
   se duerma.
2. **Duración máxima de la función en Vercel.** La validación espera hasta
   `INGESTA_TIEMPO_MAXIMO_MS` (120 s por defecto). Si el plan o proyecto de
   Vercel corta antes (60 s sin Fluid compute en Hobby), hay que bajar
   `INGESTA_TIEMPO_MAXIMO_MS` por debajo de ese límite. No se fijó
   `maxDuration` en el código porque un valor mayor que el del plan rompe la
   compilación.
3. **Concurrencia.** Con `--workers 2`, Render atiende dos validaciones a la
   vez; el puente ya limita a `INGESTA_MAX_CONCURRENCIA` (2) por instancia de
   Vercel.

## Pruebas

- `ingesta/tests/test_servicio_t14.py` (pytest): autorización, catálogo, tamaños,
  lista cerrada de banderas, errores internos sin detalles, `/salud` y rutas.
- `npm run qa:ingesta-remoto` (63 comprobaciones):
  - configuración, traducción de cada respuesta, red caída, tiempo agotado y
    límites, con un cliente HTTP falso;
  - de punta a punta con el servicio Python real en 127.0.0.1 (wsgiref), con
    catálogo y paquete sintéticos.
- gunicorn no corre en Windows, así que el arranque con gunicorn se comprueba
  en Render. La app WSGI es la misma que prueba wsgiref.
