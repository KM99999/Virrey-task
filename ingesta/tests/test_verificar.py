"""Verificación de ejercicios no parametrizados."""

import sympy as sp

from verificador import verificar_ejercicio
from verificador import verificar as modulo_verificar


def ok(enunciado, respuesta, **extra):
    return verificar_ejercicio({"enunciado": enunciado, "respuesta": respuesta, **extra})


def test_ecuacion_lineal_correcta():
    r = ok("5x - 10 = 20", "6")
    assert r.ok and r.respuesta_normalizada == "{6}"
    assert (r.combinaciones_verificadas, r.combinaciones_totales) == (1, 1)


def test_ecuacion_lineal_respuesta_incorrecta():
    r = ok("5x - 10 = 20", "5")
    assert not r.ok and "no coincide" in r.motivo
    assert r.combinaciones_verificadas == 0


def test_ecuacion_con_parentesis():
    assert ok("3(x - 2) = 12", "6").ok


def test_respuesta_en_forma_de_igualdad():
    assert ok("2x + 6 = 14", "x = 4").ok


def test_ecuacion_con_fracciones():
    assert ok("x/3 + 1/2 = 2", "9/2").ok
    assert ok("x/3 + 1/2 = 2", "4.5").ok


def test_cuadratica_dos_raices_sin_orden():
    assert ok("x^2 - 5x + 6 = 0", "3, 2").ok


def test_cuadratica_con_una_raiz_falta():
    assert not ok("x^2 - 5x + 6 = 0", "2").ok


def test_raiz_doble():
    assert ok("x^2 - 6x + 9 = 0", "3").ok


def test_raices_irracionales():
    assert ok("x^2 = 2", "x = -√2 o x = √2").ok


def test_sin_solucion_real():
    assert ok("x^2 + 1 = 0", "∅").ok


def test_identidad_todos_los_reales():
    assert ok("2(x + 1) = 2x + 2", "ℝ").ok


def test_ecuacion_sin_solucion():
    assert ok("x = x + 1", "∅").ok
    assert not ok("x = x + 1", "0").ok


def test_inecuacion_lineal():
    assert ok("2x - 4 > 0", "x > 2").ok
    assert ok("2x - 4 > 0", "(2, ∞)").ok
    assert not ok("2x - 4 > 0", "[2, ∞)").ok


def test_inecuacion_cuadratica_union():
    assert ok("x^2 - 5x + 6 > 0", "(-∞, 2) ∪ (3, ∞)").ok


def test_ecuacion_con_raiz():
    assert ok("sqrt(x) = 3", "9").ok


def test_ecuacion_racional():
    assert ok("1/x = 2", "1/2").ok


def test_expresion_numerica():
    r = ok("3^2 + 1", "10")
    assert r.ok and r.respuesta_normalizada == "10"


def test_expresion_equivalente():
    assert ok("(x + 1)^2", "x^2 + 2x + 1").ok
    assert not ok("(x + 1)^2", "x^2 + 1").ok


def test_otra_incognita():
    assert ok("3y = 12", "4", variable="y").ok


def test_dos_variables_se_rechaza():
    r = ok("x + y = 3", "1")
    assert not r.ok and "una incógnita" in r.motivo


def test_enunciado_sin_incognita_se_rechaza():
    assert not ok("2 = 2", "2").ok


def test_division_entre_cero_se_rechaza():
    r = ok("1/0", "0")
    assert not r.ok and "cero" in r.motivo


def test_funcion_no_admitida_se_rechaza():
    assert not ok("sin(x) = 0", "0").ok


def test_verificado_sympy_declarado_no_se_cree():
    r = ok("5x - 10 = 20", "7", verificado_sympy=True)
    assert not r.ok and "aviso" in r.detalle


def test_campos_obligatorios():
    assert not verificar_ejercicio({"enunciado": "x = 1"}).ok
    assert not verificar_ejercicio("no es un objeto").ok


def test_fallo_de_calculo_falla_cerrado(monkeypatch):
    def explota(*_args, **_kwargs):
        raise RuntimeError("fallo simulado")

    monkeypatch.setattr(modulo_verificar, "resolver_relacion", explota)
    r = ok("5x - 10 = 20", "6")
    assert not r.ok and r.motivo == "error interno del verificador"


def test_resultado_tiene_estructura_estable():
    claves = set(ok("x = 1", "1").a_dict())
    assert {
        "ok",
        "motivo",
        "respuesta_normalizada",
        "combinaciones_verificadas",
        "combinaciones_totales",
    } <= claves


def test_no_altera_la_entrada():
    item = {"enunciado": "5x - 10 = 20", "respuesta": "6"}
    copia = dict(item)
    verificar_ejercicio(item)
    assert item == copia


def test_sympy_es_la_version_fijada():
    assert sp.__version__ == "1.14.0"
