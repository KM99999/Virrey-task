"""T13 — Leyes de exponentes en el verificador (T1/T2) e incisos (`subitems`).

Ejercicios SINTÉTICOS con las mismas formas que el capítulo «Leyes de
exponentes I» del cliente: el contenido del libro no se copia al repositorio.
"""

from __future__ import annotations

import pytest

from test_contrato_t3 import CAP_3, _ejercicio, catalogo, codigos, hallazgo, paquete, validar  # noqa: F401
from verificador import verificar_ejercicio
from verificador.latex import comprobar_sin_huecos, exponentes_a_parentesis
from verificador.normalizar import analizar_enunciado, analizar_respuesta


def _verifica(enunciado: str, respuesta: str):
    return verificar_ejercicio({"enunciado": enunciado, "respuesta": respuesta})


# ── Formas que ahora se verifican ───────────────────────────────────────────

CORRECTOS = [
    # Exponentes entre llaves, también en la respuesta y sin LaTeX.
    (r"x^{5} \cdot x^{3}", "x^{8}"),
    ("x^{5} * x^{3}", "x^{8}"),
    ("x^{8}", "x^8"),
    # Exponente cero y negativo.
    ("x^{0}", "1"),
    ("x^{-2}", r"\frac{1}{x^{2}}"),
    (r"3^{2} \cdot 3^{-1}", "3"),
    # Potencias entre paréntesis.
    ("(x^{3})^{2}", "x^{6}"),
    ("(2^{3})^{2}", "64"),
    # Ecuaciones con exponentes.
    ("x^{2} = 16", r"\{-4, 4\}"),
    ("2^{x} = 8", "3"),
    # Exponentes con letras (bases positivas, convención del tema).
    (r"x^{a+b} \cdot x^{a-b}", "x^{2a}"),
    (r"x^{a+b-c} \cdot x^{a-b+c}", "x^{2a}"),
    ("(x^{a})^{b}", "x^{ab}"),
    ("(x^{m})^{n}", "x^{mn}"),
    (r"\frac{x^{m}}{x^{n}}", "x^{m-n}"),
    ("x^{-n}", r"\frac{1}{x^{n}}"),
    ("(x y)^{n}", "x^{n} y^{n}"),
    (r"\left(\frac{x}{y}\right)^{n}", r"\frac{x^{n}}{y^{n}}"),
    (r"\frac{2^{n+3} + 2^{n+2}}{2^{n+2}}", "3"),
    # Letras pegadas en LaTeX: producto.
    (r"ab \cdot ab \cdot ab", "a^3 b^3"),
    # Corchetes y llaves como signos de agrupación (enunciados en LaTeX).
    (r"\frac{\left[(5^2)^3\right]^2}{5^{11}}", "5"),
    (r"\frac{\{(3^2)^2\}^3}{3^{10}}", "9"),
    (r"\frac{[2^3]^4}{2^{10}}", "4"),
]


@pytest.mark.parametrize("enunciado,respuesta", CORRECTOS)
def test_leyes_de_exponentes_se_verifican(enunciado, respuesta):
    resultado = _verifica(enunciado, respuesta)
    assert resultado.ok, (resultado.codigo, resultado.motivo)


INCORRECTOS = [
    (r"x^{5} \cdot x^{3}", "x^{9}"),
    (r"x^{a+b} \cdot x^{a-b}", "x^{2b}"),
    ("(x^{a})^{b}", "x^{a+b}"),
    ("(x y)^{n}", "x^{n} y"),
    ("x^{-2}", "x^{2}"),
    (r"\frac{[2^3]^4}{2^{10}}", "8"),
]


@pytest.mark.parametrize("enunciado,respuesta", INCORRECTOS)
def test_respuesta_distinta_es_incorrecta_no_indecidible(enunciado, respuesta):
    resultado = _verifica(enunciado, respuesta)
    assert not resultado.ok
    assert resultado.codigo == "respuesta_incorrecta", resultado.motivo


# ── Lo que sigue fallando cerrado ───────────────────────────────────────────


def test_sin_exponentes_literales_no_se_asumen_bases_positivas():
    # √(x²) = |x|: nunca se da por buena `x` (incorrecta o indecidible, pero no ok).
    resultado = _verifica(r"\sqrt{x^{2}}", "x")
    assert not resultado.ok and resultado.codigo in {"respuesta_incorrecta", "no_soportado"}


@pytest.mark.parametrize("texto", ["a[0]", "[2^3]^4", "{2^3}^4", "xy + 1"])
def test_notacion_plana_sigue_siendo_estricta(texto):
    with pytest.raises(Exception):
        analizar_enunciado(texto)


@pytest.mark.parametrize("texto", [r"[2^3\}^4 \cdot 2", r"\{2^3]^4 \cdot 2"])
def test_agrupacion_cruzada_se_rechaza(texto):
    with pytest.raises(Exception):
        analizar_enunciado(texto)


def test_puntos_suspensivos_no_se_admiten():
    resultado = _verifica(r"x^1 \cdot x^2 \dots x^{5}", "x^{15}")
    assert not resultado.ok and resultado.codigo == "comando_no_admitido"


def test_respuestas_de_conjunto_e_intervalo_no_cambian():
    assert analizar_respuesta("{1, 2}") == analizar_respuesta("1, 2")
    assert str(analizar_respuesta("[2, 5)")) == "Interval.Ropen(2, 5)"


def test_exponente_tras_circunflejo_no_es_hueco():
    comprobar_sin_huecos("2^{x} = 8")  # no lanza
    with pytest.raises(Exception):
        comprobar_sin_huecos("{x} + 1 = 8")


def test_exponentes_a_parentesis_solo_toca_exponentes():
    assert exponentes_a_parentesis("x^{2a} + {1, 2}") == "x^(2a) + {1, 2}"
    assert exponentes_a_parentesis("(x^{y^{2}})") == "(x^(y^(2)))"


def test_plantilla_con_hueco_en_el_exponente_sigue_funcionando():
    resultado = verificar_ejercicio({
        "es_plantilla": True,
        "enunciado": "x^{n} * x^{m}",
        "formula_respuesta": "x^({n} + {m})",
        "variables": {"n": [2, 3], "m": [4, 5]},
    })
    assert resultado.ok and resultado.combinaciones_verificadas == 4, resultado.motivo


# ── Incisos (`subitems`) en el contrato ─────────────────────────────────────


def _con_incisos(incisos):
    p = paquete()
    ej = _ejercicio(1, "Básico", r"a)\; x^{2} \cdot x^{3}, \quad b)\; (x^{2})^{3}", "a) x^{5}; b) x^{6}")
    ej["subitems"] = incisos
    p["ejercicios"][0] = ej
    return p


INCISOS_OK = [
    {"inciso": "a", "expresion_latex": r"x^{2} \cdot x^{3}", "respuesta_latex": "x^{5}", "validacion_sympy": "x**5"},
    {"inciso": "b", "expresion_latex": "(x^{2})^{3}", "respuesta_latex": "x^{6}"},
]


def test_incisos_validos_no_dan_hallazgos(catalogo):
    informe = validar(_con_incisos(INCISOS_OK), catalogo)
    assert codigos(informe, "error") == []
    assert not any(h.ruta.startswith("$.ejercicios[0]") for h in informe.hallazgos)


def test_inciso_incorrecto_se_atribuye_a_su_ruta(catalogo):
    incisos = [dict(INCISOS_OK[0]), {**INCISOS_OK[1], "respuesta_latex": "x^{5}"}]
    informe = validar(_con_incisos(incisos), catalogo)
    hallazgo(informe, "respuesta_incorrecta", "$.ejercicios[0].subitems[1].respuesta_latex")
    assert "$.ejercicios[0]" in informe.items_invalidos


def test_inciso_repetido(catalogo):
    incisos = [dict(INCISOS_OK[0]), {**INCISOS_OK[1], "inciso": "a"}]
    hallazgo(validar(_con_incisos(incisos), catalogo), "elemento_duplicado", "$.ejercicios[0].subitems[1].inciso")


def test_inciso_con_letra_no_valida(catalogo):
    incisos = [{**INCISOS_OK[0], "inciso": "A)"}]
    hallazgo(validar(_con_incisos(incisos), catalogo), "formato_invalido", "$.ejercicios[0].subitems[0].inciso")


def test_inciso_sin_respuesta(catalogo):
    incisos = [{k: v for k, v in INCISOS_OK[0].items() if k != "respuesta_latex"}]
    hallazgo(validar(_con_incisos(incisos), catalogo), "campo_requerido_ausente",
             "$.ejercicios[0].subitems[0].respuesta_latex")


def test_validacion_sympy_es_informativa_y_no_se_evalua(catalogo):
    incisos = [{**INCISOS_OK[0], "validacion_sympy": "__import__('os').system('x')"}]
    informe = validar(_con_incisos(incisos), catalogo)
    assert codigos(informe, "error") == []


def test_incisos_en_una_plantilla_son_incompatibles(catalogo):
    p = paquete()
    p["ejercicios"][2]["subitems"] = [dict(INCISOS_OK[0])]
    hallazgo(validar(p, catalogo), "campo_incompatible", "$.ejercicios[2].subitems")


def test_sin_incisos_el_ejercicio_se_verifica_como_siempre(catalogo):
    p = paquete()
    p["ejercicios"][0]["subitems"] = []
    p["ejercicios"][0]["respuesta_correcta"] = "8"
    hallazgo(validar(p, catalogo), "respuesta_incorrecta", "$.ejercicios[0].respuesta_correcta")
