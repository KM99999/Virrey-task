"""T2 — normalización y validación LaTeX, huecos, cadenas, locución y errores.

Todos los textos son sintéticos (no hay contenido de libros ni del cliente).
"""

import ast
import json
from pathlib import Path

import pytest
import sympy as sp

from verificador.base import (
    ErrorComandoNoAdmitido,
    ErrorHuecoSinResolver,
    ErrorLatexMalFormado,
    ErrorLimite,
    ErrorNoSoportado,
    ErrorSintaxis,
    ErrorTextoNoAdmitido,
    ErrorVerificacion,
    Limites,
)
from verificador.latex import (
    comprobar_estructura,
    dividir_implicaciones,
    huecos_sueltos,
    latex_a_plano,
    normalizar_latex,
    sustituir_huecos,
    ubicar_huecos,
    validar_latex,
    validar_locucion,
)
from verificador.normalizar import analizar_enunciado, analizar_proposicion, analizar_respuesta
from verificador.verificar import verificar_cadena, verificar_ejercicio, verificar_locucion

X = sp.Symbol("x", real=True)


# ── A. Normalización ────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "entrada, esperado",
    [
        (r"\lbrace 1, 2 \rbrace", r"\{ 1, 2 \}"),
        (r"\left\lbrace 3 \right\rbrace", r"\left\{ 3 \right\}"),
        (r"x \leq 3", r"x \le 3"),
        (r"x \geq 3", r"x \ge 3"),
        (r"\varnothing", r"\emptyset"),
        (r"\dfrac{1}{2}", r"\frac{1}{2}"),
        (r"\tfrac{1}{2}", r"\frac{1}{2}"),
        ("x   +\t 1", "x + 1"),
        (r"$x + 1$", "x + 1"),
    ],
)
def test_normalizar_latex_forma_canonica(entrada, esperado):
    assert normalizar_latex(entrada) == esperado


def test_normalizar_es_idempotente():
    texto = r"\left\lbrace \dfrac{1}{2} \right\rbrace \cup \varnothing"
    una = normalizar_latex(texto)
    assert normalizar_latex(una) == una


@pytest.mark.parametrize(
    "conjunto",
    [r"\lbrace 2, 3 \rbrace", r"\{2, 3\}", r"\left\lbrace 2, 3 \right\rbrace", r"\left\{ 2 , 3 \right\}"],
)
def test_lbrace_equivale_a_llave_de_conjunto(conjunto):
    assert analizar_respuesta(conjunto) == sp.FiniteSet(2, 3)


def test_lbrace_vacio_es_conjunto_vacio():
    assert analizar_respuesta(r"\lbrace \rbrace") == sp.S.EmptySet


@pytest.mark.parametrize("texto", [r"x = 2 \text{ o } x = 3", r"x = 2 \mbox{o} x = 3", r"x=2 \text{ ó } x=3"])
def test_text_con_conector_o(texto):
    assert analizar_respuesta(texto) == sp.FiniteSet(2, 3)


def test_text_vacio_se_ignora():
    assert latex_a_plano(r"x \text{} + 1").replace(" ", "") == "x+1"


@pytest.mark.parametrize(
    "texto",
    [r"\text{hola}", r"x = 2 \text{ porque sí}", r"\mbox{y} x", r"\text{x + 1}", r"\text{\frac{1}{2}}"],
)
def test_text_con_otra_cosa_se_rechaza(texto):
    with pytest.raises(ErrorTextoNoAdmitido):
        latex_a_plano(texto)


@pytest.mark.parametrize(
    "texto",
    [
        r"\frac{1}{2",          # llave sin cerrar
        r"\frac{1}}{2}",        # llave sin abrir
        r"\{1, 2",              # conjunto sin cerrar
        r"\lbrace 1, 2",        # ídem con alias
        r"1, 2 \rbrace",        # cierre sin apertura
        r"\left( x",            # \left sin \right
        r"x \right)",           # \right sin \left
        "x + 1 \\",             # barra final
        r"\frac{}{2}",          # argumento vacío
        r"\frac{1}",            # falta un argumento
        r"\sqrt{}",             # raíz vacía
        r"{\{ 1 }\}",           # cruce de llaves
    ],
)
def test_latex_mal_formado(texto):
    with pytest.raises(ErrorLatexMalFormado):
        latex_a_plano(texto)


@pytest.mark.parametrize(
    "texto",
    [
        r"\int x",
        r"\sum 1",
        r"\sqrt[3]{8}",
        r"\mathbb{N}",
        r"\begin{matrix}",
        r"\input{x}",
        r"\def\a{1}",
        r"\frac12",             # argumento sin llaves
        "x_1",
        r"a \& b",
        "x # 1",
        "x % 1",
        "x ~ 1",
    ],
)
def test_comando_no_admitido(texto):
    with pytest.raises(ErrorComandoNoAdmitido):
        latex_a_plano(texto)


def test_normalizar_rechaza_comando_desconocido():
    with pytest.raises(ErrorComandoNoAdmitido):
        normalizar_latex(r"\alpha + 1")


def test_estructura_valida_no_lanza():
    comprobar_estructura(r"\left\{ \frac{1}{2}, \sqrt{4} \right\}")


def test_anidamiento_profundo_limitado():
    with pytest.raises((ErrorLimite, ErrorSintaxis)):
        latex_a_plano(r"\frac{" * 200 + "1" + "}{2}" * 200)


def test_longitud_limitada():
    with pytest.raises(ErrorLimite):
        latex_a_plano("1+" * 5000 + "1")


# ── B. Huecos de plantilla ──────────────────────────────────────────────────


def test_ubicar_huecos_distingue_argumentos():
    texto = r"\frac{a}{2} + {b} = {x_sol}"
    nombres = [(h.nombre, h.es_argumento) for h in ubicar_huecos(texto)]
    assert ("a", True) in nombres
    assert ("b", False) in nombres
    assert ("x_sol", False) in nombres
    assert huecos_sueltos(texto) == ["b", "x_sol"]


def test_huecos_reservados_no_cuentan():
    assert huecos_sueltos("{pi} + {sqrt}") == []


def test_llaves_de_conjunto_no_son_hueco():
    assert huecos_sueltos(r"\{a\}") == []


def test_texto_plano_sin_barra_son_huecos():
    assert huecos_sueltos("{a}x + {b} = {c}") == ["a", "b", "c"]


def test_sustituir_huecos_entre_parentesis():
    assert sustituir_huecos("{a}x + {b} = {c}", {"a": "2", "b": "-3", "c": "5"}) == "(2)x + (-3) = (5)"


def test_sustituir_deja_argumentos_de_comando():
    assert sustituir_huecos(r"\frac{x}{2} = {c}", {"c": "4"}) == r"\frac{x}{2} = (4)"


def test_sustituir_hueco_declarado_como_argumento_pide_doble_llave():
    with pytest.raises(ErrorHuecoSinResolver):
        sustituir_huecos(r"\frac{a}{2}", {"a": "4"})


def test_sustituir_doble_llave_en_argumento():
    assert sustituir_huecos(r"\frac{{a}}{2}", {"a": "4"}) == r"\frac{(4)}{2}"


@pytest.mark.parametrize("valor", ["__import__('os')", "1; 2", "x\\y", "a" * 200, "", "1)+(2*"])
def test_valor_de_hueco_inseguro(valor):
    if valor == "1)+(2*":
        # caracteres admitidos: se sustituye, pero el resultado se valida después.
        texto = sustituir_huecos("{a} + 1", {"a": valor})
        with pytest.raises(ErrorVerificacion):
            analizar_enunciado(texto)
        return
    with pytest.raises(ErrorHuecoSinResolver):
        sustituir_huecos("{a} + 1", {"a": valor})


@pytest.mark.parametrize("texto", ["{a} + 1 = 3", "x + {b} = 2", "{x_sol}"])
def test_hueco_sin_resolver_nunca_se_evalua(texto):
    with pytest.raises(ErrorHuecoSinResolver):
        analizar_enunciado(texto) if "=" in texto else analizar_respuesta(texto)


def test_hueco_sin_resolver_en_ejercicio():
    r = verificar_ejercicio({"enunciado": "x + {a} = 5", "respuesta": "3"})
    assert not r.ok and r.codigo == "hueco_sin_resolver"


def _plantilla(enunciado, formula, variables, **extra):
    return {"es_plantilla": True, "enunciado": enunciado, "formula_respuesta": formula, "variables": variables, **extra}


def test_plantilla_con_cuatro_huecos_incluido_x_sol():
    item = _plantilla(
        "{a}x + {b} = {c}",
        "{x_sol}",
        {"a": [2, 3], "x_sol": [1, 4], "b": [1, -2], "c": "{a}*{x_sol} + {b}"},
    )
    r = verificar_ejercicio(item)
    assert r.ok, r.motivo
    assert r.combinaciones_verificadas == r.combinaciones_totales == 8


def test_plantilla_latex_con_hueco_suelto_y_argumento():
    item = _plantilla(r"\frac{x}{2} + {a} = {b}", "2*({b} - {a})", {"a": [1, 2], "b": [5, 9]})
    r = verificar_ejercicio(item)
    assert r.ok, r.motivo
    assert r.combinaciones_totales == 4


def test_plantilla_hueco_no_declarado():
    r = verificar_ejercicio(_plantilla("x + {a} = {z}", "{z} - {a}", {"a": [1]}))
    assert not r.ok and r.codigo == "hueco_sin_resolver"


def test_plantilla_nombre_reservado():
    r = verificar_ejercicio(_plantilla("x + {pi} = 3", "3 - {pi}", {"pi": [1]}))
    assert not r.ok and r.codigo == "expresion_invalida"


def test_plantilla_formula_incorrecta_informa_codigo_por_combinacion():
    r = verificar_ejercicio(_plantilla("x + {a} = {b}", "{b} + {a}", {"a": [0, 1], "b": [3]}))
    assert not r.ok and r.codigo == "combinaciones_fallidas"
    assert r.combinaciones_verificadas == 1 and r.combinaciones_totales == 2
    assert r.detalle["fallos"][0]["codigo"] == "respuesta_incorrecta"


def test_plantilla_division_por_cero_en_combinacion():
    r = verificar_ejercicio(_plantilla("{a}x = 6", "6/{a}", {"a": [0, 2]}))
    assert not r.ok and r.combinaciones_verificadas == 1
    assert r.detalle["fallos"][0]["codigo"] is not None


# ── C. Cadenas de implicaciones ─────────────────────────────────────────────


def test_dividir_implicaciones():
    partes = dividir_implicaciones(r"3x = 12 \implies x = 4 \Rightarrow x - 4 = 0 ⇒ x = 4")
    assert [p.texto.strip() for p in partes] == ["3x = 12", "x = 4", "x - 4 = 0", "x = 4"]


def test_dividir_sin_implicacion_es_un_enunciado():
    assert len(dividir_implicaciones("x = 4")) == 1


@pytest.mark.parametrize("texto", [r"\implies x = 1", r"x = 1 \implies", r"x = 1 \implies \implies x = 1", "   "])
def test_enunciado_vacio_es_mal_formado(texto):
    with pytest.raises(ErrorLatexMalFormado):
        dividir_implicaciones(texto)


def test_implicacion_dentro_de_llaves_mal_formada():
    with pytest.raises(ErrorLatexMalFormado):
        dividir_implicaciones(r"\frac{x \implies 1}{2}")


def test_implicacion_dentro_de_un_enunciado_no_admitida():
    with pytest.raises(ErrorComandoNoAdmitido):
        latex_a_plano(r"x = 1 \implies x = 1")


def test_cadena_demasiado_larga():
    with pytest.raises(ErrorLimite):
        dividir_implicaciones(r" \implies ".join(["x = 1"] * 13))


@pytest.mark.parametrize(
    "formula, normalizada",
    [
        (r"x - a = b \implies x = a + b", "{a + b}"),
        (r"x + 6 = 14 \implies x = 14 - 6 = 8", "{8}"),
        (r"3x = 12 \implies x = 4", "{4}"),
        (r"3x + 3 = 15 \implies 3x = 12 \implies x = 4", "{4}"),
        (r"2x > 6 \Rightarrow x > 3", "(3, ∞)"),
        (r"x = 2 \implies x^2 = 4", "{-2, 2}"),
        (r"\frac{x}{2} = 3 \implies x = 6", "{6}"),
        (r"a(x + 1) = a \implies x = 0", "{0}"),
    ],
)
def test_cadena_valida(formula, normalizada):
    r = verificar_cadena(formula)
    assert r.ok, (r.codigo, r.motivo)
    assert r.respuesta_normalizada == normalizada
    assert all(e["ok"] for e in r.detalle["enunciados"])


def test_un_enunciado_falso_invalida_la_cadena():
    r = verificar_cadena(r"3x + 3 = 15 \implies 3x = 12 \implies x = 5")
    assert not r.ok and r.codigo == "implicacion_invalida"
    assert r.detalle["enunciado_fallido"] == 3
    assert [e["ok"] for e in r.detalle["enunciados"]] == [True, True, False]
    assert "enunciado 3 de 3" in r.motivo


def test_igualdad_encadenada_falsa():
    r = verificar_cadena(r"x + 6 = 14 \implies x = 14 - 6 = 9")
    assert not r.ok and r.codigo == "enunciado_falso" and r.detalle["enunciado_fallido"] == 2


def test_implicacion_que_pierde_soluciones():
    r = verificar_cadena(r"x^2 = 4 \implies x = 2")
    assert not r.ok and r.codigo == "implicacion_invalida"


def test_identidad_numerica_falsa():
    r = verificar_cadena(r"2 + 2 = 5")
    assert not r.ok and r.codigo == "enunciado_falso"


def test_identidad_algebraica():
    # Limitación heredada de T1: `ab` sería un identificador; el producto se escribe explícito.
    assert verificar_cadena(r"(a + b)^2 = a^2 + 2 \cdot a \cdot b + b^2").ok


def test_identidad_algebraica_falsa():
    r = verificar_cadena(r"(a + b)^2 = a^2 + b^2")
    assert not r.ok and r.codigo == "enunciado_falso"


def test_desigualdad_numerica():
    assert verificar_cadena(r"3 < 5").ok
    assert verificar_cadena(r"5 \le 3").codigo == "enunciado_falso"


def test_desigualdad_con_parametros_no_soportada():
    assert verificar_cadena(r"a < b").codigo == "no_soportado"
    assert verificar_cadena(r"x + a > b").codigo == "no_soportado"


def test_regla_parametrica_incorrecta():
    r = verificar_cadena(r"x - a = b \implies x = b - a")
    assert not r.ok and r.codigo == "implicacion_invalida"


def test_enunciado_sin_relacion():
    r = verificar_cadena(r"2x + 3 \implies x = 4")
    assert not r.ok and r.codigo == "no_soportado" and r.detalle["enunciado_fallido"] == 1


def test_enunciado_mal_formado_en_medio():
    r = verificar_cadena(r"3x = 12 \implies \frac{x}{ = 4 \implies x = 4")
    assert not r.ok
    assert r.codigo == "latex_mal_formado"


def test_comando_no_admitido_en_cadena_marca_enunciado():
    r = verificar_cadena(r"3x = 12 \implies x = \sqrt[3]{64}")
    assert not r.ok and r.codigo == "comando_no_admitido"
    assert r.detalle["enunciados"][1]["ok"] is False
    assert r.detalle["enunciados"][0]["ok"] is True


def test_varios_errores_se_informan_todos():
    r = verificar_cadena(r"2 + 2 = 5 \implies x = \int x \implies x = 1")
    estados = [e["ok"] for e in r.detalle["enunciados"]]
    assert estados == [False, False, True]
    assert r.detalle["enunciado_fallido"] == 1


def test_cadena_con_conjuntos_rechazada():
    r = verificar_cadena(r"x = \{1, 2\}")
    assert not r.ok


def test_cadena_no_texto():
    assert verificar_cadena(None).ok is False
    assert verificar_cadena(42).ok is False


def test_cadena_division_por_cero():
    r = verificar_cadena(r"\frac{1}{0} = 1")
    assert not r.ok and r.codigo == "matematica_indefinida"


def test_cadena_via_item():
    r = verificar_ejercicio({"tipo": "cadena", "formula": r"3x = 9 \implies x = 3"})
    assert r.ok and r.respuesta_normalizada == "{3}"


def test_cadena_variable_distinta():
    r = verificar_ejercicio({"tipo": "cadena", "formula": r"2y = 8 \implies y = 4", "variable": "y"})
    assert r.ok


def test_tipo_desconocido():
    r = verificar_ejercicio({"tipo": "otro"})
    assert not r.ok and r.codigo == "expresion_invalida"


def test_analizar_proposicion():
    p = analizar_proposicion("1 + 1 = 2 = 4 - 2")
    assert p.op == "=" and len(p.terminos) == 3
    with pytest.raises(ErrorNoSoportado):
        analizar_proposicion("1 < 2 < 3")


# ── D. Locución del avatar ──────────────────────────────────────────────────


@pytest.mark.parametrize(
    "texto",
    [
        "Restamos siete a ambos lados. ¿Lo ves? ¡Muy bien!",
        "Primero: despejamos la equis; después, comprobamos (con calma).",
        "El resultado es 8, o sea, ocho — y el 50 % de 16 también.",
        "«Ahora tú»: intenta el siguiente ejercicio…",
        "Paso 2 - restar",
    ],
)
def test_locucion_puntuacion_inofensiva(texto):
    informe = validar_locucion(texto)
    assert informe.ok, informe.errores


@pytest.mark.parametrize(
    "texto",
    [
        r"Restamos \frac{1}{2}",
        r"Usamos $x + 1$",
        r"El conjunto \{1\}",
        "Elevamos x^2",
        "El índice x_1",
        r"Calculamos \sqrt{4}",
        "La llave {sola}",
        r"Fin \\",
    ],
)
def test_locucion_rechaza_latex(texto):
    informe = validar_locucion(texto)
    assert not informe.ok
    assert informe.errores[0]["codigo"] == "latex_en_locucion"


def test_locucion_huecos_declarados_permitidos():
    assert validar_locucion("Sumamos {a} a ambos lados", frozenset({"a"})).ok
    assert not validar_locucion("Sumamos {b} a ambos lados", frozenset({"a"})).ok


def test_locucion_notacion_es_aviso_y_estricto_es_error():
    blando = validar_locucion("Si x = 8, listo")
    assert blando.ok and blando.avisos[0]["codigo"] == "notacion_en_locucion"
    estricto = validar_locucion("Si x = 8, listo", estricto=True)
    assert not estricto.ok


@pytest.mark.parametrize("texto, codigo", [("", "locucion_vacia"), ("   ", "locucion_vacia"), ("hola\x00", "caracter_no_admitido")])
def test_locucion_errores_basicos(texto, codigo):
    informe = validar_locucion(texto)
    assert not informe.ok and informe.errores[0]["codigo"] == codigo


def test_locucion_no_texto():
    assert not validar_locucion(None).ok  # type: ignore[arg-type]


def test_locucion_longitud():
    informe = validar_locucion("a" * 3000)
    assert not informe.ok and informe.errores[0]["codigo"] == "limite_excedido"


def test_locucion_via_item():
    ok = verificar_ejercicio({"tipo": "locucion", "texto": "Muy bien, sigamos."})
    mal = verificar_ejercicio({"tipo": "locucion", "texto": r"Vale \pi"})
    assert ok.ok and ok.codigo is None
    assert not mal.ok and mal.codigo == "latex_en_locucion"
    assert verificar_locucion("Hola {a}", ["a"]).ok


# ── E. Errores estructurados ────────────────────────────────────────────────


@pytest.mark.parametrize(
    "texto, codigo",
    [
        (r"\frac{1}{2", "latex_mal_formado"),
        (r"\int x", "comando_no_admitido"),
        (r"\text{hola}", "texto_no_admitido"),
        ("{a} + 1", "hueco_sin_resolver"),
        (r"\lbrace 1 \rbrace", None),
    ],
)
def test_validar_latex_codigos(texto, codigo):
    informe = validar_latex(texto)
    if codigo is None:
        assert informe.ok and informe.normalizado
    else:
        assert not informe.ok and informe.errores[0]["codigo"] == codigo
        assert informe.normalizado is None


def test_errores_llevan_posicion():
    informe = validar_latex(r"1 + \int x")
    assert informe.errores[0]["posicion"] == 4


@pytest.mark.parametrize(
    "item, codigo",
    [
        ({"enunciado": "2x = 4", "respuesta": "3"}, "respuesta_incorrecta"),
        ({"enunciado": r"\frac{x}{2 = 1", "respuesta": "2"}, "latex_mal_formado"),
        ({"enunciado": r"\int x = 1", "respuesta": "2"}, "comando_no_admitido"),
        ({"enunciado": "x + {a} = 1", "respuesta": "2"}, "hueco_sin_resolver"),
        ({"enunciado": "x/0 = 1", "respuesta": "2"}, "matematica_indefinida"),
        ({"enunciado": "x^999 = 1", "respuesta": "1"}, "limite_excedido"),
        ({"enunciado": "2x = 4", "respuesta": "2"}, None),
        ("no es objeto", "expresion_invalida"),
    ],
)
def test_codigo_en_resultado(item, codigo):
    r = verificar_ejercicio(item)
    assert r.codigo == codigo
    assert r.ok is (codigo is None)


def test_resultado_serializable_con_codigo():
    r = verificar_ejercicio({"tipo": "cadena", "formula": r"3x = 12 \implies x = 5"})
    datos = json.loads(json.dumps(r.a_dict(), ensure_ascii=False))
    assert datos["codigo"] == "implicacion_invalida"
    assert datos["detalle"]["enunciados"][1]["codigo"] == "implicacion_invalida"


def test_limites_no_se_debilitan():
    lim = Limites()
    assert lim.max_combinaciones == 1000
    assert lim.max_enunciados_cadena == 12
    assert lim.max_longitud_locucion == 2000


# ── Seguridad: ninguna evaluación dinámica en el código T2 ──────────────────


def test_latex_no_usa_evaluacion_dinamica():
    raiz = Path(__file__).resolve().parents[1] / "verificador"
    prohibidos_nombre = {"eval", "exec", "compile", "__import__"}
    prohibidos_atributo = {"sympify", "parse_expr", "parse_latex", "S"}
    for archivo in ("latex.py", "verificar.py", "normalizar.py"):
        arbol = ast.parse((raiz / archivo).read_text(encoding="utf-8"))
        for nodo in ast.walk(arbol):
            if isinstance(nodo, ast.Call):
                f = nodo.func
                if isinstance(f, ast.Name):
                    assert f.id not in prohibidos_nombre | {"sympify", "parse_expr", "parse_latex"}, archivo
                if isinstance(f, ast.Attribute):
                    assert f.attr not in prohibidos_atributo, archivo


@pytest.mark.parametrize(
    "texto",
    [
        r"\text{__import__('os')}",
        r"\frac{__import__}{1}",
        r"\mathrm{exec}",
        "{__class__}",
        r"\def\x{1}",
        r"\csname x\endcsname",
        r"\input{/etc/passwd}",
    ],
)
def test_entradas_hostiles_fallan_cerrado(texto):
    informe = validar_latex(texto)
    assert not informe.ok
    r = verificar_cadena(texto)
    assert not r.ok


def test_regresion_t1_sigue_funcionando():
    assert verificar_ejercicio({"enunciado": "5x - 10 = 20", "respuesta": "6"}).ok
    assert verificar_ejercicio({"enunciado": "x^2 = 9", "respuesta": r"x = 3 \text{ o } x = -3"}).ok
    assert verificar_ejercicio({"enunciado": "2x + 1 > 5", "respuesta": r"\left( 2, \infty \right)"}).ok
