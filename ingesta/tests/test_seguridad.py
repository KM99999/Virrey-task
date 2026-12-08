"""Entradas hostiles: nada se ejecuta, todo falla cerrado y dentro de límites."""

import ast
import time
from pathlib import Path

import pytest

from verificador import ErrorLimite, ErrorVerificacion, Limites, ejecutar_con_limite, verificar_ejercicio
from verificador.normalizar import analizar_enunciado, analizar_respuesta

MALICIOSAS = [
    "__import__('os').system('echo pwned')",
    "os.system('echo pwned')",
    "lambda: 1",
    "exec('x=1')",
    "eval('1+1')",
    "x.__class__",
    "().__class__.__bases__",
    "[c for c in ()]",
    "open('archivo')",
    "1 if x else 2",
    "x; import os",
    "globals()",
    "'texto'",
    "x # comentario",
    "a[0]",
    "Symbol('x')",
    "x\x00",
    "\\input{/etc/passwd}",
    "\\def\\x{1}",
    "$\\immediate\\write18{ls}$",
]


@pytest.mark.parametrize("texto", MALICIOSAS)
def test_entradas_tipo_python_se_rechazan(texto):
    with pytest.raises(ErrorVerificacion):
        analizar_enunciado(texto)
    r = verificar_ejercicio({"enunciado": texto, "respuesta": "1"})
    assert not r.ok


@pytest.mark.parametrize("texto", MALICIOSAS[:6])
def test_respuestas_tipo_python_se_rechazan(texto):
    with pytest.raises(ErrorVerificacion):
        analizar_respuesta(texto)


def test_no_se_ejecuta_codigo(tmp_path, monkeypatch):
    marca = tmp_path / "pwned"
    monkeypatch.chdir(tmp_path)
    verificar_ejercicio({"enunciado": f"__import__('pathlib').Path('{marca.name}').touch()", "respuesta": "1"})
    assert not marca.exists()


def test_el_codigo_no_usa_evaluadores_dinamicos():
    """Ningún módulo llama ni importa evaluadores dinámicos (comprobado en el AST)."""
    # Llamadas directas a builtins peligrosos (`re.compile` sí es legítimo).
    builtins_prohibidos = {"eval", "exec", "compile", "__import__"}
    # Evaluadores de SymPy, se llamen como se llamen.
    prohibidos = {"sympify", "parse_expr", "parse_latex", "S"}
    fuente = Path(__file__).resolve().parents[1] / "verificador"
    for archivo in fuente.glob("*.py"):
        arbol = ast.parse(archivo.read_text(encoding="utf-8"))
        for nodo in ast.walk(arbol):
            if isinstance(nodo, ast.Call):
                funcion = nodo.func
                if isinstance(funcion, ast.Name):
                    assert funcion.id not in builtins_prohibidos | prohibidos, (
                        f"{archivo.name}:{nodo.lineno} llama a {funcion.id}"
                    )
                elif isinstance(funcion, ast.Attribute):
                    assert funcion.attr not in prohibidos, f"{archivo.name}:{nodo.lineno} llama a {funcion.attr}"
            if isinstance(nodo, (ast.Import, ast.ImportFrom)):
                for alias in nodo.names:
                    assert alias.name not in prohibidos, f"{archivo.name} importa {alias.name}"
                assert "parsing" not in (getattr(nodo, "module", "") or ""), f"{archivo.name} importa sympy.parsing"


def test_entrada_demasiado_larga():
    with pytest.raises(ErrorLimite):
        analizar_enunciado("x + " * 200 + "1")


def test_demasiadas_fichas():
    with pytest.raises(ErrorLimite):
        analizar_enunciado("x+" * 240 + "1", Limites(max_longitud=10_000))


def test_anidamiento_excesivo():
    with pytest.raises(ErrorLimite):
        analizar_enunciado("(" * 60 + "x" + ")" * 60)


def test_signos_anidados_excesivos():
    with pytest.raises(ErrorLimite):
        analizar_enunciado("-" * 60 + "x")


def test_latex_anidado_excesivo():
    with pytest.raises(ErrorLimite):
        analizar_enunciado("\\frac{" * 30 + "1" + "}{2}" * 30)


def test_exponente_enorme():
    with pytest.raises(ErrorLimite):
        analizar_enunciado("2^1000")


def test_torre_de_potencias():
    with pytest.raises(ErrorLimite):
        analizar_enunciado("9^9^9")


def test_resultado_de_potencia_enorme():
    with pytest.raises(ErrorLimite):
        analizar_enunciado("(10^30)^90")


def test_literal_con_demasiados_digitos():
    with pytest.raises(ErrorLimite):
        analizar_enunciado("1" * 40)


def test_raiz_de_negativo():
    assert not verificar_ejercicio({"enunciado": "sqrt(-4)", "respuesta": "2"}).ok


def test_tiempo_agotado_mata_el_proceso():
    inicio = time.monotonic()
    with pytest.raises(ErrorLimite):
        ejecutar_con_limite(time.sleep, (30,), 1.0)
    assert time.monotonic() - inicio < 25
