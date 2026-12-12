"""Formatos de respuesta, comparación y forma canónica."""

import pytest
import sympy as sp

from verificador import ErrorVerificacion
from verificador.normalizar import analizar_expresion, analizar_respuesta, coinciden, formatear


def iguales(a: str, b: str) -> bool:
    return coinciden(analizar_respuesta(a), analizar_respuesta(b))


# ── Números ──────────────────────────────────────────────────────────────────


def test_entero():
    assert analizar_respuesta("6") == 6


def test_fraccion_equivale_a_decimal():
    assert iguales("7/2", "3.5")


def test_decimal_es_exacto():
    assert analizar_respuesta("0.1") == sp.Rational(1, 10)


def test_decimal_truncado_no_equivale_a_tercio():
    assert not iguales("0.33", "1/3")


def test_negativos_y_signos():
    assert iguales("-3/4", "-0.75")
    assert iguales("--2", "2")


def test_entero_como_numero_json():
    assert analizar_respuesta(6) == 6


# ── Expresiones ──────────────────────────────────────────────────────────────


def test_producto_implicito():
    x = sp.Symbol("x")
    assert analizar_expresion("2x") == 2 * x
    assert analizar_expresion("x(x+1)") == x * (x + 1)


def test_producto_de_parentesis_equivale_a_desarrollo():
    assert iguales("(x+1)(x-1)", "x^2 - 1")


def test_menos_unario_y_potencia():
    x = sp.Symbol("x")
    assert analizar_expresion("-x^2") == -(x**2)


def test_potencia_asociativa_por_la_derecha():
    assert analizar_expresion("2^3^2") == 512


def test_potencia_bien_evaluada():
    # El motor TypeScript actual devuelve 3 aquí (defecto conocido, fuera de alcance).
    assert analizar_expresion("3^2 + 1") == 10


def test_raiz_y_pi():
    assert analizar_expresion("sqrt(9)") == 3
    assert analizar_expresion("√16") == 4
    assert analizar_expresion("2pi") == 2 * sp.pi


def test_operadores_unicode():
    assert iguales("6 ÷ 4", "3/2")
    assert iguales("2 × 3 − 1", "5")


# ── Conjuntos ────────────────────────────────────────────────────────────────


def test_conjunto_sin_orden():
    assert iguales("{1,2}", "{2,1}")


def test_conjunto_distinto():
    assert not iguales("{1,2}", "{1,3}")


def test_conjunto_ignora_repetidos():
    assert iguales("{1, 1, 2}", "{1, 2}")


def test_conjunto_vacio_en_tres_notaciones():
    assert iguales("∅", "{}")
    assert iguales("\\emptyset", "∅")


def test_reales():
    assert iguales("ℝ", "(-∞, ∞)")
    assert iguales("\\mathbb{R}", "ℝ")


# ── Intervalos ───────────────────────────────────────────────────────────────


def test_intervalo_respeta_extremos_abiertos_y_cerrados():
    assert not iguales("[2,5)", "(2,5]")


def test_intervalo_igual():
    assert iguales("[2,5)", "[2, 5)")


def test_intervalo_con_infinito():
    assert analizar_respuesta("(-∞, 3]") == sp.Interval(-sp.oo, 3, True, False)


def test_infinito_cerrado_se_rechaza():
    with pytest.raises(ErrorVerificacion):
        analizar_respuesta("[-∞, 3]")


def test_intervalo_invertido_se_rechaza():
    with pytest.raises(ErrorVerificacion):
        analizar_respuesta("[5, 2]")


def test_union_de_intervalos():
    assert iguales("(-∞, 2) ∪ (3, ∞)", "(3, ∞) ∪ (-∞, 2)")


def test_inecuacion_como_respuesta():
    assert iguales("x > 2", "(2, ∞)")
    assert not iguales("x >= 2", "(2, ∞)")


# ── Raíces múltiples ─────────────────────────────────────────────────────────


def test_raices_sin_orden():
    assert iguales("2, 3", "3, 2")


def test_raices_en_distintas_notaciones():
    assert iguales("x = 2 o x = 3", "{2, 3}")
    assert iguales("x=2; x=3", "{3, 2}")
    assert iguales("x = 2 ó x = 3", "2, 3")


def test_raices_irracionales():
    assert iguales("-sqrt(2), sqrt(2)", "{√2, -√2}")


def test_coma_decimal_es_ambigua():
    with pytest.raises(ErrorVerificacion):
        analizar_respuesta("1,5")


# ── LaTeX restringido ────────────────────────────────────────────────────────


def test_latex_fraccion_y_raiz():
    assert iguales("\\frac{7}{2}", "3.5")
    assert iguales("\\sqrt{9}", "3")
    assert iguales("\\dfrac{1}{\\sqrt{4}}", "1/2")


def test_latex_delimitadores_y_potencia():
    assert iguales("\\left(x+1\\right)^{2}", "x^2 + 2x + 1")
    assert iguales("2 \\cdot 3", "6")


def test_latex_conjunto_con_llaves_escapadas():
    assert iguales("\\{1, 2\\}", "{2, 1}")


@pytest.mark.parametrize(
    ("latex", "plano"),
    [
        ("\\lbrace 1, 2 \\rbrace", "{1, 2}"),
        ("x \\le 3", "(-∞, 3]"),
        ("x \\geq 3", "[3, ∞)"),
        ("6 \\div 4 \\times 2", "3"),
        ("\\left[2, \\infty\\right)", "[2, ∞)"),
        ("\\varnothing", "∅"),
        ("(-\\infty, 2) \\cup (3, \\infty)", "(-∞, 2) ∪ (3, ∞)"),
        ("\\tfrac{3}{4}\\,\\pi", "3pi/4"),
    ],
)
def test_latex_comandos_admitidos(latex, plano):
    assert iguales(latex, plano)


@pytest.mark.parametrize("texto", ["\\text{hola}", "\\sqrt[3]{8}", "x_1", "\\implies", "\\frac12"])
def test_latex_no_admitido_se_rechaza(texto):
    with pytest.raises(ErrorVerificacion):
        analizar_respuesta(texto)


# ── Ambigüedades rechazadas ──────────────────────────────────────────────────


@pytest.mark.parametrize("texto", ["1/2x", "2 3", "x2", "xy", "1e5"])
def test_ambiguedades_se_rechazan(texto):
    with pytest.raises(ErrorVerificacion):
        analizar_expresion(texto)


# ── Forma canónica ───────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("texto", "canonico"),
    [
        ("3.5", "7/2"),
        ("{3, 1, 2}", "{1, 2, 3}"),
        ("[2,5)", "[2, 5)"),
        ("(-∞, 3]", "(-∞, 3]"),
        ("∅", "∅"),
        ("x = 2 o x = 3", "{2, 3}"),
    ],
)
def test_forma_canonica(texto, canonico):
    assert formatear(analizar_respuesta(texto)) == canonico
