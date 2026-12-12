"""Servicio HTTP del validador curricular (T14) — para desplegar aparte (Render).

La aplicación web (Vercel) no puede ejecutar Python: cuando tiene
`INGESTA_VALIDADOR_URL`, el puente TypeScript (`lib/ingesta/puente.ts`) envía
el paquete aquí en lugar de lanzar `validar_paquete.py`. Este servicio corre
EXACTAMENTE el mismo punto de entrada (`contrato.cli`, modo `--formato-puente`):
la validación es idéntica a la local.

Arranque (desde `ingesta/`):

    gunicorn servicio:app --bind 0.0.0.0:$PORT --workers 2 --timeout 180

Variables de entorno:
    INGESTA_VALIDADOR_TOKEN  OBLIGATORIA (≥ 32 caracteres). Clave compartida con
                             la aplicación; sin ella /validar responde 503.
    INGESTA_CATALOGO_CNEB    OBLIGATORIA. Ruta del catálogo CNEB del cliente
                             (en Render, un Secret File: /etc/secrets/…).

Rutas:
    GET  /salud     estado (sin rutas ni secretos): {"ok", "contrato", "catalogo"}
    POST /validar   cuerpo = el paquete JSON (≤ 2 MiB); `Authorization: Bearer
                    <token>`; banderas de política en `?b=…` (lista cerrada).
                    200 con el informe y la cabecera `X-Ingesta-Codigo` (0 informe,
                    2 uso, 3 catálogo, 4 error interno; igual que la CLI).

Seguridad: comparación del token en tiempo constante; tamaño del cuerpo
comprobado antes de leerlo; las banderas sólo pueden tener la forma que
produce `banderasDePolitica`; ninguna ruta de archivo llega de la petición; el
contenido del paquete no se registra.
"""

from __future__ import annotations

import hmac
import io
import json
import os
import sys
from pathlib import Path
from typing import Callable, Iterable
from urllib.parse import parse_qs

_INGESTA = str(Path(__file__).resolve().parent)
if _INGESTA not in sys.path:
    sys.path.append(_INGESTA)

from contrato.catalogo import ErrorCatalogo, cargar_catalogo  # noqa: E402
from contrato.cli import main as cli_main  # noqa: E402
from contrato.validar import MAX_BYTES_PAQUETE  # noqa: E402

VERSION_CONTRATO = "2.2"
MIN_TOKEN = 32

_VALORES = {
    "--campos-desconocidos": ("advertir", "rechazar"),
    "--politica-lote": ("revertir", "omitir_items"),
}
_INTERRUPTORES = ("--desempeno-estricto", "--exigir-voz-ejercicios", "--locucion-estricta", "--conteos-estrictos")

Respuesta = tuple[str, list[tuple[str, str]], bytes]


def banderas_validas(banderas: list[str]) -> bool:
    """Sólo la forma exacta de `banderasDePolitica` (puente.ts): los dos
    valores obligatorios en orden y, después, interruptores sin repetir."""
    if len(banderas) < 4:
        return False
    for i, (bandera, admitidos) in enumerate(_VALORES.items()):
        if banderas[2 * i] != bandera or banderas[2 * i + 1] not in admitidos:
            return False
    resto = banderas[4:]
    return len(set(resto)) == len(resto) and all(b in _INTERRUPTORES for b in resto)


def _json(estado: str, datos: dict) -> Respuesta:
    cuerpo = json.dumps(datos, ensure_ascii=False).encode("utf-8")
    return estado, [("Content-Type", "application/json; charset=utf-8")], cuerpo


def _estado_catalogo(ruta: str | None) -> str:
    if not ruta:
        return "no_configurado"
    try:
        cargar_catalogo(ruta)
        return "ok"
    except ErrorCatalogo:
        return "invalido"


def _salud(entorno: dict) -> Respuesta:
    catalogo = _estado_catalogo(entorno.get("INGESTA_CATALOGO_CNEB"))
    token = len(entorno.get("INGESTA_VALIDADOR_TOKEN", "")) >= MIN_TOKEN
    return _json("200 OK", {"ok": catalogo == "ok" and token, "contrato": VERSION_CONTRATO, "catalogo": catalogo, "token": token})


def _validar(environ: dict, entorno: dict) -> Respuesta:
    token = entorno.get("INGESTA_VALIDADOR_TOKEN", "")
    if len(token) < MIN_TOKEN:
        return _json("503 Service Unavailable", {"error": "sin_token"})
    autorizacion = environ.get("HTTP_AUTHORIZATION", "")
    if not hmac.compare_digest(autorizacion.encode("utf-8"), f"Bearer {token}".encode("utf-8")):
        return _json("401 Unauthorized", {"error": "no_autorizado"})
    catalogo = entorno.get("INGESTA_CATALOGO_CNEB")
    if not catalogo:
        return _json("503 Service Unavailable", {"error": "catalogo_no_configurado"})

    longitud = environ.get("CONTENT_LENGTH", "")
    if not longitud.isdigit():
        return _json("411 Length Required", {"error": "longitud_requerida"})
    if int(longitud) > MAX_BYTES_PAQUETE:
        return _json("413 Payload Too Large", {"error": "entrada_demasiado_grande"})
    banderas = parse_qs(environ.get("QUERY_STRING", ""), keep_blank_values=True).get("b", [])
    if not banderas_validas(banderas):
        return _json("400 Bad Request", {"error": "banderas_no_admitidas"})

    cuerpo = environ["wsgi.input"].read(int(longitud))
    salida, errores = io.StringIO(), io.StringIO()
    codigo = cli_main(
        ["--formato-puente", f"--catalogo={catalogo}", *banderas],
        entrada=io.BytesIO(cuerpo),
        salida=salida,
        errores=errores,
    )
    # stderr de la CLI: sólo un resumen (recuentos) o un diagnóstico breve, sin contenido.
    diagnostico = errores.getvalue().strip()
    if diagnostico:
        print(f"[servicio] codigo={codigo} {diagnostico[:300]}", file=sys.stderr)
    informe = salida.getvalue().encode("utf-8") if codigo == 0 else b""
    return "200 OK", [("Content-Type", "application/json; charset=utf-8"), ("X-Ingesta-Codigo", str(codigo))], informe


def crear_app(entorno: dict | None = None) -> Callable:
    """App WSGI. `entorno` sustituye a `os.environ` en las pruebas."""

    def app(environ: dict, start_response: Callable) -> Iterable[bytes]:
        env = os.environ if entorno is None else entorno
        ruta = environ.get("PATH_INFO", "")
        metodo = environ.get("REQUEST_METHOD", "GET")
        if ruta == "/salud" and metodo in ("GET", "HEAD"):
            estado, cabeceras, cuerpo = _salud(env)
        elif ruta == "/validar" and metodo == "POST":
            try:
                estado, cabeceras, cuerpo = _validar(environ, env)
            except Exception as error:  # falla cerrada, sin filtrar detalles
                print(f"[servicio] error interno: {type(error).__name__}", file=sys.stderr)
                estado, cabeceras, cuerpo = _json("500 Internal Server Error", {"error": "error_interno"})
        elif ruta in ("/salud", "/validar"):
            estado, cabeceras, cuerpo = _json("405 Method Not Allowed", {"error": "metodo_no_admitido"})
        else:
            estado, cabeceras, cuerpo = _json("404 Not Found", {"error": "no_encontrado"})
        start_response(estado, [*cabeceras, ("Content-Length", str(len(cuerpo))), ("Cache-Control", "no-store")])
        return [cuerpo]

    return app


app = crear_app()
