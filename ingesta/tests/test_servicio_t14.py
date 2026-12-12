"""T14 — servicio HTTP del validador (`ingesta/servicio.py`).

Sólo datos SINTÉTICOS (los de T3). La app WSGI se prueba con un `environ`
falso y un entorno inyectado: sin red, sin variables reales.
"""

from __future__ import annotations

import io
import json

import pytest

import servicio
from contrato.validar import MAX_BYTES_PAQUETE
from test_contrato_t3 import CATALOGO, minimo

TOKEN = "t" * 40
BANDERAS = "b=--campos-desconocidos&b=advertir&b=--politica-lote&b=revertir"


@pytest.fixture()
def entorno(tmp_path):
    ruta = tmp_path / "catalogo_sintetico.json"
    ruta.write_text(json.dumps(CATALOGO, ensure_ascii=False), encoding="utf-8")
    return {"INGESTA_VALIDADOR_TOKEN": TOKEN, "INGESTA_CATALOGO_CNEB": str(ruta)}


def llamar(entorno, metodo="POST", ruta="/validar", cuerpo=b"", token=TOKEN, query=BANDERAS, longitud=None):
    environ = {
        "REQUEST_METHOD": metodo,
        "PATH_INFO": ruta,
        "QUERY_STRING": query,
        "CONTENT_LENGTH": str(len(cuerpo)) if longitud is None else longitud,
        "wsgi.input": io.BytesIO(cuerpo),
    }
    if token is not None:
        environ["HTTP_AUTHORIZATION"] = f"Bearer {token}"
    capturado = {}

    def start_response(estado, cabeceras):
        capturado["estado"] = estado
        capturado["cabeceras"] = dict(cabeceras)

    cuerpo_respuesta = b"".join(servicio.crear_app(entorno)(environ, start_response))
    assert capturado["cabeceras"]["Content-Length"] == str(len(cuerpo_respuesta))
    assert capturado["cabeceras"]["Cache-Control"] == "no-store"
    return int(capturado["estado"].split()[0]), capturado["cabeceras"], cuerpo_respuesta


def paquete() -> bytes:
    return json.dumps(minimo(), ensure_ascii=False).encode("utf-8")


# ── /validar ────────────────────────────────────────────────────────────────


def test_paquete_valido_devuelve_el_informe_de_la_cli(entorno):
    estado, cabeceras, cuerpo = llamar(entorno, cuerpo=paquete())
    assert estado == 200 and cabeceras["X-Ingesta-Codigo"] == "0"
    texto = cuerpo.decode("utf-8")
    assert texto.endswith("\n") and texto.count("\n") == 1
    informe = json.loads(texto)
    assert informe["ok"] is True and informe["importable"] is True


def test_paquete_con_errores_sigue_siendo_codigo_0_con_informe(entorno):
    datos = minimo()
    del datos["unidad"]
    estado, cabeceras, cuerpo = llamar(entorno, cuerpo=json.dumps(datos).encode("utf-8"))
    assert estado == 200 and cabeceras["X-Ingesta-Codigo"] == "0"
    informe = json.loads(cuerpo)
    assert informe["ok"] is False and informe["resumen"]["errores"] >= 1


def test_json_roto_se_informa_no_rompe(entorno):
    estado, cabeceras, cuerpo = llamar(entorno, cuerpo=b"{no es json")
    assert estado == 200 and cabeceras["X-Ingesta-Codigo"] == "0"
    assert json.loads(cuerpo)["ok"] is False


def test_banderas_estrictas_admitidas(entorno):
    query = (
        "b=--campos-desconocidos&b=rechazar&b=--politica-lote&b=omitir_items"
        "&b=--desempeno-estricto&b=--exigir-voz-ejercicios&b=--locucion-estricta&b=--conteos-estrictos"
    )
    estado, cabeceras, _ = llamar(entorno, cuerpo=paquete(), query=query)
    assert estado == 200 and cabeceras["X-Ingesta-Codigo"] == "0"


def test_catalogo_invalido_codigo_3_sin_cuerpo(entorno, tmp_path):
    roto = tmp_path / "roto.json"
    roto.write_text("{}", encoding="utf-8")
    estado, cabeceras, cuerpo = llamar({**entorno, "INGESTA_CATALOGO_CNEB": str(roto)}, cuerpo=paquete())
    assert estado == 200 and cabeceras["X-Ingesta-Codigo"] == "3" and cuerpo == b""


@pytest.mark.parametrize("token", [None, "", "x" * 40, TOKEN + "x", TOKEN[:-1]])
def test_token_incorrecto_401(entorno, token):
    estado, _, cuerpo = llamar(entorno, cuerpo=paquete(), token=token)
    assert estado == 401 and json.loads(cuerpo) == {"error": "no_autorizado"}


@pytest.mark.parametrize("token", [None, "", "corto"])
def test_sin_token_configurado_503_aunque_coincida(entorno, token):
    env = {**entorno}
    if token is None:
        del env["INGESTA_VALIDADOR_TOKEN"]
    else:
        env["INGESTA_VALIDADOR_TOKEN"] = token
    estado, _, cuerpo = llamar(env, cuerpo=paquete(), token=token or "")
    assert estado == 503 and json.loads(cuerpo) == {"error": "sin_token"}


def test_sin_catalogo_503(entorno):
    env = {"INGESTA_VALIDADOR_TOKEN": TOKEN}
    estado, _, cuerpo = llamar(env, cuerpo=paquete())
    assert estado == 503 and json.loads(cuerpo) == {"error": "catalogo_no_configurado"}


def test_cuerpo_demasiado_grande_413_sin_leerlo(entorno):
    estado, _, cuerpo = llamar(entorno, cuerpo=b"", longitud=str(MAX_BYTES_PAQUETE + 1))
    assert estado == 413 and json.loads(cuerpo) == {"error": "entrada_demasiado_grande"}


@pytest.mark.parametrize("longitud", ["", "-1", "abc"])
def test_sin_longitud_411(entorno, longitud):
    estado, _, _ = llamar(entorno, cuerpo=b"", longitud=longitud)
    assert estado == 411


@pytest.mark.parametrize(
    "query",
    [
        "",
        "b=--campos-desconocidos&b=advertir",
        "b=--politica-lote&b=revertir&b=--campos-desconocidos&b=advertir",
        "b=--campos-desconocidos&b=otra&b=--politica-lote&b=revertir",
        BANDERAS + "&b=--catalogo=/etc/passwd",
        BANDERAS + "&b=--sin-aislamiento",
        BANDERAS + "&b=--sin-catalogo-advertir",
        BANDERAS + "&b=--conteos-estrictos&b=--conteos-estrictos",
        BANDERAS + "&b=--formato-puente",
    ],
)
def test_banderas_fuera_de_la_lista_cerrada_400(entorno, query):
    estado, _, cuerpo = llamar(entorno, cuerpo=paquete(), query=query)
    assert estado == 400 and json.loads(cuerpo) == {"error": "banderas_no_admitidas"}


def test_error_interno_500_sin_detalles(entorno, monkeypatch):
    def explota(*_a, **_k):
        raise RuntimeError("detalle secreto /ruta/privada")

    monkeypatch.setattr(servicio, "cli_main", explota)
    estado, _, cuerpo = llamar(entorno, cuerpo=paquete())
    assert estado == 500 and json.loads(cuerpo) == {"error": "error_interno"}
    assert b"secreto" not in cuerpo and b"ruta" not in cuerpo


# ── /salud y rutas ──────────────────────────────────────────────────────────


def test_salud_ok_sin_rutas_ni_secretos(entorno):
    estado, _, cuerpo = llamar(entorno, metodo="GET", ruta="/salud", token=None)
    datos = json.loads(cuerpo)
    assert estado == 200
    assert datos == {"ok": True, "contrato": "2.2", "catalogo": "ok", "token": True}
    assert TOKEN.encode() not in cuerpo and b"catalogo_sintetico" not in cuerpo


def test_salud_informa_lo_que_falta(tmp_path):
    estado, _, cuerpo = llamar({}, metodo="GET", ruta="/salud", token=None)
    assert estado == 200
    assert json.loads(cuerpo) == {"ok": False, "contrato": "2.2", "catalogo": "no_configurado", "token": False}
    roto = tmp_path / "roto.json"
    roto.write_text("{}", encoding="utf-8")
    _, _, cuerpo = llamar({"INGESTA_CATALOGO_CNEB": str(roto)}, metodo="GET", ruta="/salud", token=None)
    assert json.loads(cuerpo)["catalogo"] == "invalido"


@pytest.mark.parametrize(
    "metodo, ruta, esperado",
    [("GET", "/validar", 405), ("POST", "/salud", 405), ("GET", "/", 404), ("POST", "/validar/../x", 404)],
)
def test_rutas_y_metodos(entorno, metodo, ruta, esperado):
    estado, _, _ = llamar(entorno, metodo=metodo, ruta=ruta, cuerpo=b"")
    assert estado == esperado


def test_requirements_fija_gunicorn():
    from pathlib import Path

    texto = (Path(servicio.__file__).parent / "requirements.txt").read_text(encoding="utf-8")
    assert "gunicorn==" in texto
