"""T4 — modo `--formato-puente` de la CLI y lanzador `validar_paquete.py`.

Sólo datos SINTÉTICOS (los de T3). No modifica ninguna prueba anterior: el
modo normal de la CLI se comprueba aquí únicamente para confirmar que sigue
igual.
"""

from __future__ import annotations

import ast
import io
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

import contrato.cli as cli
from test_contrato_t3 import CATALOGO, minimo

INGESTA = Path(__file__).resolve().parents[1]
LANZADOR = INGESTA / "validar_paquete.py"


@pytest.fixture()
def ruta_catalogo(tmp_path):
    ruta = tmp_path / "catalogo_sintetico.json"
    ruta.write_text(json.dumps(CATALOGO, ensure_ascii=False), encoding="utf-8")
    return ruta


def ejecutar(argv, crudo: bytes):
    salida, errores = io.StringIO(), io.StringIO()
    codigo = cli.main(argv, io.BytesIO(crudo), salida, errores)
    return codigo, salida.getvalue(), errores.getvalue()


def puente(ruta_catalogo, *extra):
    return ["--formato-puente", f"--catalogo={ruta_catalogo}", "--sin-aislamiento", *extra]


def una_linea_json(texto: str) -> dict:
    assert texto.endswith("\n") and texto.count("\n") == 1, repr(texto[:200])
    return json.loads(texto)


def bytes_minimo() -> bytes:
    return json.dumps(minimo(), ensure_ascii=False).encode("utf-8")


# ── Códigos de salida del modo puente ───────────────────────────────────────


def test_puente_valido_sale_0_con_una_linea_json(ruta_catalogo):
    codigo, salida, errores = ejecutar(puente(ruta_catalogo), bytes_minimo())
    assert codigo == cli.SALIDA_PUENTE_INFORME == 0
    informe = una_linea_json(salida)
    assert informe["ok"] is True and informe["importable"] is True
    assert informe["contrato"] == "2.2"
    assert "[contrato]" in errores


def test_puente_paquete_con_errores_tambien_sale_0(ruta_catalogo):
    p = minimo()
    p["ejercicios"][0]["respuesta_correcta"] = "999"
    codigo, salida, _ = ejecutar(puente(ruta_catalogo), json.dumps(p).encode())
    assert codigo == 0
    informe = una_linea_json(salida)
    assert informe["ok"] is False and informe["resumen"]["errores"] >= 1


@pytest.mark.parametrize("crudo", [b"{roto", b"", b'{"a": 1, "a": 2}', b"\xff\xfe"])
def test_puente_entrada_no_json_sale_0_con_informe(ruta_catalogo, crudo):
    codigo, salida, _ = ejecutar(puente(ruta_catalogo), crudo)
    assert codigo == 0
    informe = una_linea_json(salida)
    assert informe["ok"] is False
    assert {h["codigo"] for h in informe["hallazgos"]} & {"json_invalido", "clave_duplicada"}


def test_puente_estricto_acepta_todas_las_banderas(ruta_catalogo):
    extra = ["--campos-desconocidos", "rechazar", "--politica-lote", "revertir", "--desempeno-estricto",
             "--exigir-voz-ejercicios", "--locucion-estricta", "--conteos-estrictos"]
    codigo, salida, _ = ejecutar(puente(ruta_catalogo, *extra), bytes_minimo())
    assert codigo == 0
    informe = una_linea_json(salida)
    assert informe["ok"] is False  # el paquete mínimo no cumple la política estricta


def test_puente_sin_catalogo_sale_3_e_ignora_el_entorno(monkeypatch, ruta_catalogo):
    monkeypatch.setenv("MENTORIA_CATALOGO_CNEB", str(ruta_catalogo))
    codigo, salida, errores = ejecutar(["--formato-puente", "--sin-aislamiento"], bytes_minimo())
    assert codigo == cli.SALIDA_PUENTE_CATALOGO == 3
    assert salida == ""
    assert "falta --catalogo" in errores


@pytest.mark.parametrize("contenido", [None, "{roto", "[]", '{"nivel": 1}'])
def test_puente_catalogo_invalido_sale_3(tmp_path, contenido):
    ruta = tmp_path / "cat.json"
    if contenido is not None:
        ruta.write_text(contenido, encoding="utf-8")
    codigo, salida, _ = ejecutar(["--formato-puente", f"--catalogo={ruta}"], bytes_minimo())
    assert codigo == 3 and salida == ""


@pytest.mark.parametrize("argv", [["--formato-puente", "--desconocida"],
                                  ["--formato-puente", "--politica-lote", "borrar"],
                                  ["--formato-puente", "--campos-desconocidos"]])
def test_puente_error_de_uso_sale_2(argv, capsys):
    codigo, salida, _ = ejecutar(argv, b"{}")
    assert codigo == cli.SALIDA_PUENTE_USO == 2
    assert salida == ""


def test_puente_error_interno_sale_4_sin_stdout(monkeypatch, ruta_catalogo):
    def explota(*_a, **_k):
        raise RuntimeError("detalle interno /ruta/secreta")

    monkeypatch.setattr(cli, "validar_texto_json", explota)
    codigo, salida, errores = ejecutar(puente(ruta_catalogo), bytes_minimo())
    assert codigo == cli.SALIDA_PUENTE_INTERNO == 4
    assert salida == ""
    assert "RuntimeError" in errores and "/ruta/secreta" not in errores


def test_puente_print_accidental_no_llega_a_stdout(monkeypatch, ruta_catalogo, capsys):
    original = cli.validar_texto_json

    def ruidoso(*a, **k):
        print("RUIDO-ACCIDENTAL")
        return original(*a, **k)

    monkeypatch.setattr(cli, "validar_texto_json", ruidoso)
    stdout_antes = sys.stdout
    codigo, salida, _ = ejecutar(puente(ruta_catalogo), bytes_minimo())
    assert codigo == 0
    assert "RUIDO" not in salida
    una_linea_json(salida)
    assert sys.stdout is stdout_antes  # se restaura tras validar
    capturado = capsys.readouterr()
    assert "RUIDO" not in capturado.out and "RUIDO-ACCIDENTAL" in capturado.err


def test_puente_salida_no_repite_contenido_del_paquete(ruta_catalogo):
    p = minimo()
    p["ejercicios"][0]["enunciado"] = "MARCADOR_PRIVADO_" + "x" * 20 + " = {a}"
    _, _, errores = ejecutar(puente(ruta_catalogo), json.dumps(p).encode())
    assert "MARCADOR_PRIVADO_" not in errores


# ── El modo normal no cambia ────────────────────────────────────────────────


def test_modo_normal_conserva_codigos_t3(ruta_catalogo):
    base = [f"--catalogo={ruta_catalogo}", "--sin-aislamiento"]
    assert ejecutar(base, bytes_minimo())[0] == 0
    p = minimo()
    p["ejercicios"][0]["respuesta_correcta"] = "999"
    assert ejecutar(base, json.dumps(p).encode())[0] == 1
    assert ejecutar(base, b"{roto")[0] == 2


def test_modo_normal_sigue_leyendo_catalogo_del_entorno(monkeypatch, ruta_catalogo):
    monkeypatch.setenv("MENTORIA_CATALOGO_CNEB", str(ruta_catalogo))
    codigo, salida, _ = ejecutar(["--sin-aislamiento"], bytes_minimo())
    assert codigo == 0 and json.loads(salida)["ok"] is True


# ── Lanzador con `python -I` (proceso real, aislamiento SymPy activo) ───────


def test_lanzador_funciona_aislado_desde_otro_directorio(tmp_path, ruta_catalogo):
    trampa = tmp_path / "trampa"
    trampa.mkdir()
    marca = tmp_path / "marca_trampa.txt"
    codigo_trampa = f"open({str(marca)!r}, 'w').write('x')\n"
    # Módulos señuelo con los nombres que importa el lanzador: con -I no deben cargarse.
    for nombre in ("contrato.py", "verificador.py", "sitecustomize.py", "usercustomize.py"):
        (trampa / nombre).write_text(codigo_trampa, encoding="utf-8")
    inicio = trampa / "inicio.py"
    inicio.write_text(codigo_trampa, encoding="utf-8")
    entorno = {k: v for k, v in os.environ.items() if k.upper() in {"SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR"}}
    entorno.update(PYTHONPATH=str(trampa), PYTHONSTARTUP=str(inicio), PYTHONHOME=str(trampa / "no_existe"))
    # PYTHONHOME también se ignora con -I (-E); si no, el intérprete ni arrancaría.
    proceso = subprocess.run(
        [sys.executable, "-I", "-X", "utf8", str(LANZADOR), "--formato-puente", f"--catalogo={ruta_catalogo}"],
        input=bytes_minimo(), capture_output=True, cwd=trampa, env=entorno, timeout=300,
    )
    assert proceso.returncode == 0, proceso.stderr.decode("utf-8", "replace")[-500:]
    informe = una_linea_json(proceso.stdout.decode("utf-8"))
    assert informe["ok"] is True
    assert informe["resumen"]["verificaciones_matematicas"] > 0  # SymPy corrió en el proceso hijo
    assert not marca.exists()


def test_lanzador_solo_agrega_su_propio_directorio_al_final():
    arbol = ast.parse(LANZADOR.read_text(encoding="utf-8"))
    llamadas = [n for n in ast.walk(arbol) if isinstance(n, ast.Call)]
    nombres = {n.func.id for n in llamadas if isinstance(n.func, ast.Name)}
    atributos = {n.func.attr for n in llamadas if isinstance(n.func, ast.Attribute)}
    assert not {"eval", "exec", "compile", "__import__"} & nombres
    assert "insert" not in atributos and "append" in atributos
    assert not {"system", "popen", "sympify", "parse_expr"} & atributos
    importados = set()
    for n in ast.walk(arbol):
        if isinstance(n, ast.Import):
            importados |= {a.name for a in n.names}
        elif isinstance(n, ast.ImportFrom):
            importados.add(n.module)
    assert importados == {"__future__", "sys", "pathlib", "contrato.cli"}
    assert "environ" not in LANZADOR.read_text(encoding="utf-8")
