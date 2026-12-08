"""Plantillas: producto cartesiano completo, variables derivadas y límites.

Todas las plantillas de este archivo son SINTÉTICAS (propias de las pruebas).
El paquete de ejemplo del cliente sólo se usa si se indica su ruta local en la
variable de entorno MENTORIA_PAQUETE_EJEMPLO; nunca se copia al repositorio.
"""

import json
import os
from pathlib import Path

import pytest

from verificador import Limites, verificar_ejercicio
from verificador.cli import items_desde_paquete


def plantilla(enunciado, variables, formula, **extra):
    return {
        "es_plantilla": True,
        "enunciado": enunciado,
        "variables": variables,
        "formula_respuesta": formula,
        **extra,
    }


def test_producto_cartesiano_completo_36():
    r = verificar_ejercicio(
        plantilla(
            "{a}(x - {x_sol}) + {b} = {b}",
            {"a": [1, 6, 9], "b": [-4, 0, 8], "x_sol": [-1, 0, 2, 7]},
            "{x_sol}",
        )
    )
    assert r.ok
    assert (r.combinaciones_verificadas, r.combinaciones_totales) == (36, 36)


def test_variable_derivada():
    r = verificar_ejercicio(
        plantilla(
            "{a}x - {b} = {c}",
            {"a": [2, 3, 5], "s": [-2, 1, 4], "b": [0, 7], "c": "{a}*{s} - {b}"},
            "{s}",
        )
    )
    assert r.ok and r.combinaciones_totales == 18


def test_una_combinacion_incorrecta_hace_fallar_la_plantilla():
    # Con a = 0 la ecuación deja de tener solución única: esas combinaciones fallan.
    r = verificar_ejercicio(
        plantilla(
            "{a}x - {b} = {c}",
            {"a": [0, 2, 3], "s": [1, 4], "b": [5], "c": "{a}*{s} - {b}"},
            "{s}",
        )
    )
    assert not r.ok
    assert (r.combinaciones_verificadas, r.combinaciones_totales) == (4, 6)
    assert r.detalle["fallos"] and r.detalle["fallos"][0]["valores"]["a"] == "0"


def test_formula_de_respuesta_erronea_falla():
    r = verificar_ejercicio(plantilla("{a}x = {a}*{s}", {"a": [2, 3], "s": [1, 2]}, "{s} + 1"))
    assert not r.ok and r.combinaciones_verificadas == 0


def test_valores_negativos_van_entre_parentesis():
    r = verificar_ejercicio(plantilla("{a}x = 6", {"a": [-3, -2, 2, 3]}, "6/{a}"))
    assert r.ok and r.combinaciones_totales == 4


def test_valores_fraccionarios_y_texto():
    r = verificar_ejercicio(plantilla("{a}x = 1", {"a": ["1/2", 0.25, 4]}, "1/{a}"))
    assert r.ok


def test_limite_de_combinaciones_explicito():
    item = plantilla(
        "{a}x + {b} = {c}",
        {"a": list(range(1, 21)), "b": list(range(10)), "c": list(range(10))},
        "({c} - {b})/{a}",
    )
    r = verificar_ejercicio(item)
    assert not r.ok
    assert r.combinaciones_totales == 2000 and r.combinaciones_verificadas == 0
    assert "límite" in r.motivo and "revisión" in r.motivo


def test_limite_configurable():
    item = plantilla("{a}x = {a}*{s}", {"a": [1, 2, 3], "s": [1, 2, 3, 4]}, "{s}")
    assert not verificar_ejercicio(item, Limites(max_combinaciones=10)).ok
    r = verificar_ejercicio(item, Limites(max_combinaciones=12))
    assert r.ok and r.combinaciones_verificadas == 12


def test_hueco_no_declarado_se_rechaza():
    r = verificar_ejercicio(plantilla("{a}x = {c}", {"a": [1, 2]}, "{c}/{a}"))
    assert not r.ok and "no declarados" in r.motivo


def test_hueco_en_latex_con_doble_llave():
    r = verificar_ejercicio(
        plantilla("\\frac{x}{{a}} = {b}", {"a": [2, 4], "b": [1, 3]}, "{a}*{b}")
    )
    assert r.ok and r.combinaciones_totales == 4


def test_hueco_en_latex_sin_doble_llave_falla_cerrado():
    # \frac{a}{2}: tras sustituir queda «\frac(3){2}», que el conversor rechaza.
    r = verificar_ejercicio(plantilla("\\frac{a}{2} = x", {"a": [2, 4]}, "{a}/2"))
    assert not r.ok


def test_valores_booleanos_se_rechazan():
    assert not verificar_ejercicio(plantilla("{a}x = 1", {"a": [True, 2]}, "1/{a}")).ok


def test_demasiados_valores_por_variable():
    item = plantilla("{a}x = 1", {"a": list(range(1, 102))}, "1/{a}")
    assert not verificar_ejercicio(item).ok


def test_derivada_que_usa_otra_derivada_se_rechaza():
    item = plantilla(
        "x = {d}", {"a": [1], "c": "{a} + 1", "d": "{c} + 1"}, "{d}"
    )
    assert not verificar_ejercicio(item).ok


def test_plantilla_sin_variables_se_rechaza():
    assert not verificar_ejercicio(plantilla("x = 1", {}, "1")).ok


@pytest.mark.skipif(
    not os.environ.get("MENTORIA_PAQUETE_EJEMPLO"),
    reason="ruta local del paquete de ejemplo del cliente no indicada",
)
def test_paquete_de_ejemplo_del_cliente():
    paquete = json.loads(Path(os.environ["MENTORIA_PAQUETE_EJEMPLO"]).read_text(encoding="utf-8"))
    resultados = {item["id"]: verificar_ejercicio(item) for item in items_desde_paquete(paquete)}
    assert all(r.ok for r in resultados.values()), {k: r.motivo for k, r in resultados.items()}
    totales = [r.combinaciones_totales for r in resultados.values() if r.combinaciones_totales > 1]
    assert totales == [36]
