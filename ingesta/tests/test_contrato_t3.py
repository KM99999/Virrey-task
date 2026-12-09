"""T3 — contrato JSON v2.2 y validación de paquetes.

Catálogo y paquetes 100 % SINTÉTICOS (misma forma que los del cliente, otro
contenido). El ejemplo real del cliente sólo se lee si se indica su ruta local
(`MENTORIA_PAQUETE_EJEMPLO` y `MENTORIA_CATALOGO_CNEB`); nunca se copia.
"""

from __future__ import annotations

import ast
import copy
import io
import json
import os
import re
from pathlib import Path

import pytest

from contrato import (
    ADVERTENCIA,
    ERROR,
    ErrorCatalogo,
    Politica,
    ReglaConteo,
    cargar_catalogo,
    catalogo_desde_dict,
    validar_paquete,
    validar_texto_json,
)
from contrato.cli import main as cli_main
from contrato.esquema import PAQUETE, recorrer_campos
from contrato.svg import problemas_svg
from verificador import Limites

INGESTA = Path(__file__).resolve().parents[1]

# ── Datos sintéticos ────────────────────────────────────────────────────────

COMP_ALG = "Resuelve problemas sintéticos de equivalencia"
COMP_NUM = "Resuelve problemas sintéticos de cantidad"
CAP_1, CAP_2, CAP_3 = "Traduce datos sintéticos", "Comunica relaciones sintéticas", "Usa estrategias sintéticas"
CAP_NUM = "Estima cantidades sintéticas"
DESEMPENO = "Desempeño sintético de primer grado."
MARCO = "CNEB - Catálogo sintético de pruebas"

CATALOGO = {
    "marco_curricular": MARCO,
    "nivel": "Educación Secundaria",
    "ciclos": {"Ciclo VI": ["1.º Grado", "2.º Grado"], "Ciclo VII": ["3.º Grado", "4.º Grado", "5.º Grado"]},
    "competencias": [
        {
            "id": "COMP_SINT_ALG",
            "nombre": COMP_ALG,
            "ramas_afines": ["Álgebra", "Trigonometría (funciones)"],
            "capacidades": [CAP_1, CAP_2, CAP_3],
            "desempenos_referenciales_por_grado": {
                "1.º Grado": [DESEMPENO, "Otro desempeño sintético."],
                "3.º Grado": ["Desempeño sintético de tercer grado."],
            },
        },
        {
            "id": "COMP_SINT_NUM",
            "nombre": COMP_NUM,
            "ramas_afines": ["Aritmética"],
            "capacidades": [CAP_NUM],
            "desempenos_referenciales_por_grado": {"1.º Grado": ["Desempeño numérico sintético."]},
        },
    ],
    "instrucciones_para_llm_ingesta": ["texto sintético"],
}


def _ejercicio(orden, dificultad, enunciado, respuesta=None, plantilla=None, capacidad=CAP_3):
    base = {
        "orden": orden,
        "dificultad": dificultad,
        "capacidad_asociada": capacidad,
        "es_plantilla": plantilla is not None,
        "enunciado_katex": enunciado,
        "grafico_svg": None,
        "verificado_sympy": True,
        "pistas": [
            "Observa qué operación acompaña a la incógnita.",
            "Aplica la operación inversa en ambos lados.",
            "Comprueba el resultado en la ecuación original.",
        ],
        "formula_katex": enunciado,
        "locucion_avatar": "Resolvemos paso a paso y comprobamos el resultado.",
    }
    if plantilla is None:
        base["respuesta_correcta"] = respuesta
    else:
        base["variables"], base["formula_respuesta"] = plantilla
    return base


def _procedimiento(orden, dificultad, enunciado, pasos, ahora):
    return {
        "orden": orden,
        "titulo": f"Procedimiento sintético {orden}",
        "dificultad": dificultad,
        "capacidad_asociada": CAP_3,
        "enunciado_katex": enunciado,
        "grafico_svg": None,
        "introduccion_avatar": "Vamos a resolver este ejercicio con calma.",
        "pasos": [
            {"orden": k, "titulo": f"Paso {k}", "formula_katex": f, "locucion_avatar": "Aplicamos la operación inversa."}
            for k, f in enumerate(pasos, start=1)
        ],
        "ahora_tu": {"enunciado_katex": ahora[0], "respuesta_correcta": ahora[1], "pista": "Haz lo mismo que en el ejemplo."},
    }


PAQUETE_COMPLETO = {
    "metadata_catalogo": {
        "es_catalogo_maestro": True,
        "institucion_id": None,
        "codigo_paquete": "SEC-1-ALG-CAP07-V2_2",
        "version": "2.2",
        "marco_curricular": MARCO,
    },
    "unidad": {
        "rama_disciplinaria": "Álgebra",
        "competencia_minedu": COMP_ALG,
        "capacidades_minedu": [CAP_1, CAP_2, CAP_3],
        "desempeno_minedu": DESEMPENO,
        "etapa": "Secundaria",
        "grado_minimo": "1.º Grado",
        "tema": "Tema sintético de ecuaciones",
        "activo_por_defecto": True,
        "tiene_motor": True,
        "motor_id": "motor_sintetico_v1",
    },
    "metodos": [
        {
            "orden": 1,
            "titulo": "Método sintético de despeje",
            "explicacion_avatar": "Cuando un número resta en un lado, pasa sumando al otro. Así la igualdad se mantiene.",
            "formula_katex": r"x - a = b \implies x = a + b",
            "ejemplo_katex": r"x - 4 = 6 \implies x = 6 + 4 = 10",
            "locucion_avatar": "Si a equis le quitamos cuatro y queda seis, sumamos cuatro y equis vale diez.",
            "grafico_svg": None,
        }
    ],
    "procedimientos": [
        _procedimiento(1, "Básico", "3(x - 1) = 9", ["3x - 3 = 9", r"3x = 12 \implies x = 4"], ("4(x + 1) = 20", "4")),
        _procedimiento(2, "Intermedio", "5x + 2 = 17", ["5x = 15", "x = 3"], ("2x + 5 = 11", "3")),
        _procedimiento(3, "Avanzado", "2x - 7 > 1", ["2x > 8", "x > 4"], ("3x > 12", "x > 4")),
    ],
    "ejercicios": [
        _ejercicio(1, "Básico", "x + 5 = 12", "7"),
        _ejercicio(2, "Básico", "4x = 28", "7"),
        _ejercicio(3, "Básico", "{a}x = {a}({s})", plantilla=({"a": [2, 3], "s": [1, 4]}, "{s}")),
        _ejercicio(4, "Intermedio", "2x - 3 = 9", "6"),
        _ejercicio(5, "Intermedio", "x^2 = 49", r"\{-7, 7\}"),
        _ejercicio(6, "Intermedio", "x + {a} = {b}", plantilla=({"a": [1, 2], "b": [10, 20]}, "{b} - {a}")),
        _ejercicio(7, "Avanzado", "x^2 - 5x + 6 = 0", "2, 3"),
        _ejercicio(8, "Avanzado", r"3x + 1 \le 10", r"x \le 3"),
        _ejercicio(9, "Avanzado", "{a}x - {b} = {c}",
                   plantilla=({"a": [2, 4], "b": [1, 3], "c": [5, 7]}, "({c} + {b})/{a}")),
    ],
}


@pytest.fixture(scope="module")
def catalogo():
    return catalogo_desde_dict(CATALOGO)


def paquete():
    return copy.deepcopy(PAQUETE_COMPLETO)


def minimo():
    """Forma del ejemplo del cliente: 1 método, 1 procedimiento, 2 ejercicios, sin voz en ejercicios."""
    p = paquete()
    p["procedimientos"] = p["procedimientos"][:1]
    p["ejercicios"] = [p["ejercicios"][0], p["ejercicios"][5]]
    p["ejercicios"][1]["orden"] = 2
    for e in p["ejercicios"]:
        del e["formula_katex"], e["locucion_avatar"]
    return p


RAPIDA = Politica(aislamiento=False)


def validar(p, cat, politica=RAPIDA):
    return validar_paquete(p, cat, politica)


def codigos(informe, severidad=None):
    return [h.codigo for h in informe.hallazgos if severidad is None or h.severidad == severidad]


def hallazgo(informe, codigo, ruta=None):
    for h in informe.hallazgos:
        if h.codigo == codigo and (ruta is None or h.ruta == ruta):
            return h
    raise AssertionError(f"no hay {codigo} en {ruta}: {[(h.codigo, h.ruta) for h in informe.hallazgos]}")


# ── Paquetes válidos ────────────────────────────────────────────────────────


def test_paquete_completo_sin_hallazgos(catalogo):
    informe = validar(paquete(), catalogo)
    assert informe.hallazgos == [], [(h.codigo, h.ruta, h.mensaje) for h in informe.hallazgos]
    assert informe.ok and informe.importable
    assert informe.identificacion == {
        "codigo_paquete": "SEC-1-ALG-CAP07-V2_2", "version": "2.2", "capitulo": 7, "etapa": "Secundaria",
        "grado": "1.º Grado", "ciclo": "Ciclo VI", "rama": "Álgebra", "competencia_id": "COMP_SINT_ALG",
    }
    assert informe.resumen["plantillas"] == 3
    assert informe.resumen["combinaciones_verificadas"] >= 4 + 4 + 8


def test_paquete_con_forma_del_ejemplo_solo_advierte(catalogo):
    informe = validar(minimo(), catalogo)
    assert informe.ok and informe.importable
    assert set(codigos(informe)) == {"conteo_insuficiente", "voz_ejercicio_ausente"}
    assert all(h.severidad == ADVERTENCIA and h.decision for h in informe.hallazgos)


def test_aislamiento_de_proceso_real(catalogo):
    informe = validar_paquete(minimo(), catalogo, Politica())
    assert informe.ok and informe.resumen["verificaciones_matematicas"] > 0


def test_tercer_grado_es_ciclo_vii(catalogo):
    p = paquete()
    p["unidad"]["grado_minimo"] = "3.º Grado"
    p["unidad"]["desempeno_minedu"] = "Desempeño sintético de tercer grado."
    informe = validar(p, catalogo)
    assert informe.identificacion["ciclo"] == "Ciclo VII"
    assert "codigo_paquete_inconsistente" in codigos(informe, ADVERTENCIA)  # el código dice grado 1


# ── JSON en bruto ───────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "crudo, codigo",
    [
        (b'{"metadata_catalogo": ', "json_invalido"),
        (b"\xff\xfe{}", "json_invalido"),
        (b'{"a": NaN}', "json_invalido"),
        (b'{"a": Infinity}', "json_invalido"),
        (b'{"unidad": {}, "unidad": {}}', "clave_duplicada"),
        (b"[" * 100000 + b"]" * 100000, "json_invalido"),
    ],
)
def test_json_mal_formado(catalogo, crudo, codigo):
    informe = validar_texto_json(crudo, catalogo, RAPIDA)
    assert not informe.ok and not informe.importable
    assert codigos(informe) == [codigo]
    assert informe.hallazgos[0].ruta == "$"
    assert informe.sha256 and len(informe.sha256) == 64


def test_json_demasiado_grande(catalogo):
    informe = validar_texto_json(b" " * (2 * 1024 * 1024 + 1), catalogo, RAPIDA)
    assert codigos(informe) == ["limite_excedido"]


def test_raiz_no_objeto(catalogo):
    informe = validar_texto_json(b"[]", catalogo, RAPIDA)
    assert hallazgo(informe, "tipo_invalido", "$").esperado == "object"


def test_texto_json_valido_y_hash_estable(catalogo):
    crudo = json.dumps(paquete(), ensure_ascii=False).encode("utf-8")
    a = validar_texto_json(crudo, catalogo, RAPIDA)
    b = validar_texto_json(crudo, catalogo, RAPIDA)
    assert a.ok and a.sha256 == b.sha256


# ── Estructura: ausente, nulo, vacío, tipo, formato ─────────────────────────


@pytest.mark.parametrize(
    "mutar, codigo, ruta",
    [
        (lambda p: p["metadata_catalogo"].pop("codigo_paquete"), "campo_requerido_ausente", "$.metadata_catalogo.codigo_paquete"),
        (lambda p: p["metadata_catalogo"].__setitem__("codigo_paquete", None), "campo_nulo", "$.metadata_catalogo.codigo_paquete"),
        (lambda p: p["metadata_catalogo"].__setitem__("codigo_paquete", "  "), "campo_vacio", "$.metadata_catalogo.codigo_paquete"),
        (lambda p: p["metadata_catalogo"].__setitem__("codigo_paquete", 12), "tipo_invalido", "$.metadata_catalogo.codigo_paquete"),
        (lambda p: p["metadata_catalogo"].__setitem__("codigo_paquete", "sec 1 alg"), "formato_invalido", "$.metadata_catalogo.codigo_paquete"),
        (lambda p: p.pop("metadata_catalogo"), "campo_requerido_ausente", "$.metadata_catalogo"),
        (lambda p: p.__setitem__("unidad", []), "tipo_invalido", "$.unidad"),
        (lambda p: p["metadata_catalogo"].__setitem__("version", "2.1"), "valor_no_admitido", "$.metadata_catalogo.version"),
        (lambda p: p["metadata_catalogo"].__setitem__("version", 2.2), "tipo_invalido", "$.metadata_catalogo.version"),
        (lambda p: p["metadata_catalogo"].__setitem__("es_catalogo_maestro", False), "valor_no_admitido", "$.metadata_catalogo.es_catalogo_maestro"),
        (lambda p: p["metadata_catalogo"].__setitem__("institucion_id", "colegio-1"), "valor_no_admitido", "$.metadata_catalogo.institucion_id"),
        (lambda p: p["metadata_catalogo"].pop("institucion_id"), "campo_requerido_ausente", "$.metadata_catalogo.institucion_id"),
        (lambda p: p["unidad"].__setitem__("activo_por_defecto", "true"), "tipo_invalido", "$.unidad.activo_por_defecto"),
        (lambda p: p["unidad"].__setitem__("capacidades_minedu", CAP_1), "tipo_invalido", "$.unidad.capacidades_minedu"),
        (lambda p: p["unidad"].__setitem__("tema", "x" * 201), "limite_excedido", "$.unidad.tema"),
        (lambda p: p["unidad"].__setitem__("tema", "tema\x00"), "caracter_no_admitido", "$.unidad.tema"),
        (lambda p: p["metodos"][0].__setitem__("orden", 0), "valor_no_admitido", "$.metodos[0].orden"),
        (lambda p: p["metodos"][0].__setitem__("orden", True), "tipo_invalido", "$.metodos[0].orden"),
        (lambda p: p["ejercicios"][0].__setitem__("dificultad", "Fácil"), "valor_no_admitido", "$.ejercicios[0].dificultad"),
        (lambda p: p["ejercicios"][0].__setitem__("pistas", None), "campo_nulo", "$.ejercicios[0].pistas"),
        (lambda p: p["ejercicios"][0]["pistas"].__setitem__(1, None), "campo_nulo", "$.ejercicios[0].pistas[1]"),
        (lambda p: p["procedimientos"][0].pop("ahora_tu"), "campo_requerido_ausente", "$.procedimientos[0].ahora_tu"),
        (lambda p: p["procedimientos"][0]["pasos"][1].pop("locucion_avatar"), "campo_requerido_ausente", "$.procedimientos[0].pasos[1].locucion_avatar"),
        (lambda p: p.__setitem__("ejercicios", [7]), "tipo_invalido", "$.ejercicios[0]"),
    ],
)
def test_errores_estructurales(catalogo, mutar, codigo, ruta):
    p = paquete()
    mutar(p)
    informe = validar(p, catalogo)
    assert not informe.ok
    h = hallazgo(informe, codigo, ruta)
    assert h.severidad == ERROR


def test_tipo_invalido_informa_esperado_y_encontrado(catalogo):
    p = paquete()
    p["metadata_catalogo"]["es_catalogo_maestro"] = "sí"
    h = hallazgo(validar(p, catalogo), "tipo_invalido", "$.metadata_catalogo.es_catalogo_maestro")
    assert (h.esperado, h.encontrado) == ("boolean", "string")


def test_valor_no_admitido_cita_valor_de_metadatos(catalogo):
    p = paquete()
    p["ejercicios"][0]["dificultad"] = "Fácil"
    h = hallazgo(validar(p, catalogo), "valor_no_admitido", "$.ejercicios[0].dificultad")
    assert h.encontrado == "Fácil" and "Básico" in h.esperado


def test_lista_demasiado_larga(catalogo):
    p = paquete()
    p["ejercicios"][0]["pistas"] = ["Una pista sencilla."] * 11
    assert hallazgo(validar(p, catalogo), "limite_excedido", "$.ejercicios[0].pistas").encontrado == "11"


# ── Curricular ──────────────────────────────────────────────────────────────


def test_etapa_no_cubierta(catalogo):
    p = paquete()
    p["unidad"]["etapa"] = "Primaria"
    h = hallazgo(validar(p, catalogo), "etapa_no_cubierta_por_catalogo", "$.unidad.etapa")
    assert h.esperado == "Secundaria" and h.encontrado == "Primaria"


@pytest.mark.parametrize("grado, codigo", [("7.º Grado", "grado_no_admitido"), ("primero", "formato_invalido"), ("1° Grado", "formato_invalido")])
def test_grado_invalido(catalogo, grado, codigo):
    p = paquete()
    p["unidad"]["grado_minimo"] = grado
    informe = validar(p, catalogo)
    assert hallazgo(informe, codigo, "$.unidad.grado_minimo").severidad == ERROR
    assert informe.identificacion["ciclo"] is None


def test_rama_invalida(catalogo):
    p = paquete()
    p["unidad"]["rama_disciplinaria"] = "Estadística"
    assert hallazgo(validar(p, catalogo), "valor_no_admitido", "$.unidad.rama_disciplinaria").severidad == ERROR


def test_rama_no_afin_advierte(catalogo):
    p = paquete()
    p["unidad"]["rama_disciplinaria"] = "Aritmética"
    p["metadata_catalogo"]["codigo_paquete"] = "SEC-1-ARI-CAP07-V2_2"
    informe = validar(p, catalogo)
    assert informe.ok
    assert hallazgo(informe, "rama_no_afin_a_competencia").severidad == ADVERTENCIA


def test_trigonometria_afin_por_rama_base(catalogo):
    p = paquete()
    p["unidad"]["rama_disciplinaria"] = "Trigonometría"
    assert "rama_no_afin_a_competencia" not in codigos(validar(p, catalogo))


def test_competencia_desconocida(catalogo):
    p = paquete()
    p["unidad"]["competencia_minedu"] = "Resuelve problemas inventados"
    informe = validar(p, catalogo)
    h = hallazgo(informe, "competencia_desconocida", "$.unidad.competencia_minedu")
    assert COMP_ALG in h.esperado and not informe.ok


@pytest.mark.parametrize(
    "redaccion",
    [COMP_ALG.lower(), COMP_ALG.replace("é", "e"), COMP_ALG + ".", "  " + COMP_ALG.replace(" ", "  ")],
)
def test_competencia_redaccion_distinta_no_se_aprueba(catalogo, redaccion):
    p = paquete()
    p["unidad"]["competencia_minedu"] = redaccion
    informe = validar(p, catalogo)
    h = hallazgo(informe, "competencia_redaccion_distinta", "$.unidad.competencia_minedu")
    assert h.severidad == ERROR and h.esperado == COMP_ALG
    assert not informe.ok
    assert informe.identificacion["competencia_id"] is None


def test_capacidad_de_otra_competencia(catalogo):
    p = paquete()
    p["unidad"]["capacidades_minedu"].append(CAP_NUM)
    h = hallazgo(validar(p, catalogo), "capacidad_de_otra_competencia", "$.unidad.capacidades_minedu[3]")
    assert h.decision == "PENDING_CLIENT_DECISION:D4" and h.encontrado == COMP_NUM


def test_capacidad_redaccion_y_desconocida_y_duplicada(catalogo):
    p = paquete()
    p["unidad"]["capacidades_minedu"] = [CAP_1.upper(), "Capacidad inventada", CAP_2, CAP_2]
    informe = validar(p, catalogo)
    assert hallazgo(informe, "capacidad_redaccion_distinta", "$.unidad.capacidades_minedu[0]").esperado == CAP_1
    hallazgo(informe, "capacidad_desconocida", "$.unidad.capacidades_minedu[1]")
    hallazgo(informe, "elemento_duplicado", "$.unidad.capacidades_minedu[3]")


def test_capacidades_vacias(catalogo):
    p = paquete()
    p["unidad"]["capacidades_minedu"] = []
    assert hallazgo(validar(p, catalogo), "conteo_insuficiente", "$.unidad.capacidades_minedu").severidad == ERROR


def test_capacidad_asociada_no_declarada(catalogo):
    p = paquete()
    p["ejercicios"][3]["capacidad_asociada"] = CAP_NUM
    p["procedimientos"][1]["capacidad_asociada"] = "Otra"
    informe = validar(p, catalogo)
    hallazgo(informe, "capacidad_asociada_no_declarada", "$.ejercicios[3].capacidad_asociada")
    hallazgo(informe, "capacidad_asociada_no_declarada", "$.procedimientos[1].capacidad_asociada")


def test_desempeno_distinto_advierte_por_defecto_y_es_error_en_estricto(catalogo):
    p = paquete()
    p["unidad"]["desempeno_minedu"] = "Desempeño redactado por el autor del paquete."
    blando = validar(p, catalogo)
    assert blando.ok
    h = hallazgo(blando, "desempeno_no_coincide_catalogo", "$.unidad.desempeno_minedu")
    assert h.severidad == ADVERTENCIA and h.decision == "PENDING_CLIENT_DECISION:D3"
    estricto = validar(p, catalogo, Politica(aislamiento=False, desempeno_estricto=True))
    assert not estricto.ok
    assert hallazgo(estricto, "desempeno_no_coincide_catalogo").severidad == ERROR


def test_desempeno_que_difiere_solo_en_redaccion(catalogo):
    p = paquete()
    p["unidad"]["desempeno_minedu"] = DESEMPENO.rstrip(".")
    h = hallazgo(validar(p, catalogo), "desempeno_no_coincide_catalogo")
    assert h.esperado == DESEMPENO and "redacción" in h.mensaje


def test_marco_curricular(catalogo):
    p = paquete()
    p["metadata_catalogo"]["marco_curricular"] = "CNEB - MINEDU"
    assert hallazgo(validar(p, catalogo), "marco_curricular_distinto").severidad == ADVERTENCIA
    p["metadata_catalogo"]["marco_curricular"] = "Otro marco"
    assert hallazgo(validar(p, catalogo), "marco_curricular_no_admitido").severidad == ERROR


def test_sin_catalogo_falla_cerrado():
    informe = validar(paquete(), None)
    assert not informe.ok
    assert hallazgo(informe, "catalogo_no_disponible", "$.unidad").severidad == ERROR
    blando = validar_paquete(paquete(), None, Politica(aislamiento=False, exigir_catalogo=False))
    assert blando.ok and hallazgo(blando, "catalogo_no_disponible").severidad == ADVERTENCIA


def test_motor_y_activacion(catalogo):
    p = paquete()
    p["unidad"]["motor_id"] = None
    p["unidad"]["activo_por_defecto"] = False
    informe = validar(p, catalogo)
    assert hallazgo(informe, "campo_nulo", "$.unidad.motor_id").severidad == ERROR
    assert hallazgo(informe, "activo_por_defecto_falso").severidad == ADVERTENCIA
    p = paquete()
    p["unidad"]["tiene_motor"] = False
    p["unidad"]["motor_id"] = None
    assert validar(p, catalogo).ok


# ── Identificación del capítulo ─────────────────────────────────────────────


def test_capitulo_no_identificado(catalogo):
    p = paquete()
    p["metadata_catalogo"]["codigo_paquete"] = "PAQUETE-PRUEBA-7"
    informe = validar(p, catalogo)
    assert informe.ok and informe.identificacion["capitulo"] is None
    assert hallazgo(informe, "capitulo_no_identificado").decision == "PENDING_CLIENT_DECISION:D2"
    assert hallazgo(informe, "codigo_paquete_formato_no_confirmado").severidad == ADVERTENCIA


def test_codigo_paquete_version_inconsistente(catalogo):
    p = paquete()
    p["metadata_catalogo"]["codigo_paquete"] = "SEC-1-ALG-CAP07-V2_1"
    assert hallazgo(validar(p, catalogo), "codigo_paquete_inconsistente").esperado == "2.2"


# ── Ejercicios y respuestas ─────────────────────────────────────────────────


def test_falta_respuesta(catalogo):
    p = paquete()
    del p["ejercicios"][0]["respuesta_correcta"]
    p["ejercicios"][1]["respuesta_correcta"] = None
    informe = validar(p, catalogo)
    hallazgo(informe, "campo_requerido_ausente", "$.ejercicios[0].respuesta_correcta")
    hallazgo(informe, "campo_nulo", "$.ejercicios[1].respuesta_correcta")
    assert informe.items_invalidos == ["$.ejercicios[0]", "$.ejercicios[1]"]


@pytest.mark.parametrize("respuesta", ["7 +", "siete", "{7", "x = = 7", r"\int 7"])
def test_formato_de_respuesta_invalido(catalogo, respuesta):
    p = paquete()
    p["ejercicios"][0]["respuesta_correcta"] = respuesta
    h = hallazgo(validar(p, catalogo), "formato_respuesta_invalido", "$.ejercicios[0].respuesta_correcta")
    assert h.origen == "T1" and h.severidad == ERROR


def test_respuesta_numerica_no_es_texto(catalogo):
    p = paquete()
    p["ejercicios"][0]["respuesta_correcta"] = 7
    assert hallazgo(validar(p, catalogo), "tipo_invalido", "$.ejercicios[0].respuesta_correcta").esperado == "string"


def test_respuesta_incorrecta(catalogo):
    p = paquete()
    p["ejercicios"][4]["respuesta_correcta"] = "7"  # falta la raíz -7
    h = hallazgo(validar(p, catalogo), "respuesta_incorrecta", "$.ejercicios[4].respuesta_correcta")
    assert h.origen == "T1" and "verificado_sympy=true" in h.mensaje


def test_ahora_tu_incorrecto(catalogo):
    p = paquete()
    p["procedimientos"][2]["ahora_tu"]["respuesta_correcta"] = "x > 3"
    hallazgo(validar(p, catalogo), "respuesta_incorrecta", "$.procedimientos[2].ahora_tu.respuesta_correcta")


def test_verificado_sympy_false_pero_correcto(catalogo):
    p = paquete()
    p["ejercicios"][0]["verificado_sympy"] = False
    informe = validar(p, catalogo)
    assert informe.ok
    assert hallazgo(informe, "verificado_sympy_desactualizado").severidad == ADVERTENCIA


def test_hueco_sin_resolver_en_ejercicio_normal(catalogo):
    p = paquete()
    p["ejercicios"][0]["enunciado_katex"] = "x + {a} = 12"
    p["ejercicios"][0]["formula_katex"] = "x + 5 = 12"
    h = hallazgo(validar(p, catalogo), "hueco_sin_resolver", "$.ejercicios[0].enunciado_katex")
    assert h.origen == "T2"


# ── Plantillas ──────────────────────────────────────────────────────────────


def test_plantilla_hueco_no_declarado(catalogo):
    p = paquete()
    p["ejercicios"][5]["enunciado_katex"] = "x + {a} = {c}"
    h = hallazgo(validar(p, catalogo), "hueco_no_declarado", "$.ejercicios[5].enunciado_katex")
    assert h.encontrado == "{c}"


def test_plantilla_variable_no_usada(catalogo):
    p = paquete()
    p["ejercicios"][5]["variables"]["z"] = [1, 2]
    informe = validar(p, catalogo)
    assert hallazgo(informe, "variable_no_usada", "$.ejercicios[5].variables.z").severidad == ADVERTENCIA


@pytest.mark.parametrize(
    "variables, codigo, ruta",
    [
        ({"a": [1, 2.5], "b": [10]}, "tipo_invalido", "$.ejercicios[5].variables.a[1]"),
        ({"a": [1, True], "b": [10]}, "tipo_invalido", "$.ejercicios[5].variables.a[1]"),
        ({"a": [], "b": [10]}, "campo_vacio", "$.ejercicios[5].variables.a"),
        ({"a": [1, 1], "b": [10]}, "elemento_duplicado", "$.ejercicios[5].variables.a"),
        ({"pi": [1], "a": [1], "b": [10]}, "formato_invalido", "$.ejercicios[5].variables.pi"),
        ({"A": [1], "a": [1], "b": [10]}, "formato_invalido", "$.ejercicios[5].variables.A"),
        ({}, "campo_vacio", "$.ejercicios[5].variables"),
        ([1, 2], "tipo_invalido", "$.ejercicios[5].variables"),
    ],
)
def test_declaraciones_de_plantilla_invalidas(catalogo, variables, codigo, ruta):
    p = paquete()
    p["ejercicios"][5]["variables"] = variables
    informe = validar(p, catalogo)
    assert hallazgo(informe, codigo, ruta).severidad == ERROR
    assert "$.ejercicios[5]" in informe.items_invalidos


def test_plantilla_con_campos_incompatibles(catalogo):
    p = paquete()
    p["ejercicios"][5]["respuesta_correcta"] = "9"
    p["ejercicios"][0]["formula_respuesta"] = "{a}"
    informe = validar(p, catalogo)
    hallazgo(informe, "campo_incompatible", "$.ejercicios[5].respuesta_correcta")
    hallazgo(informe, "campo_incompatible", "$.ejercicios[0].formula_respuesta")


def test_plantilla_sin_formula(catalogo):
    p = paquete()
    del p["ejercicios"][5]["formula_respuesta"]
    hallazgo(validar(p, catalogo), "campo_requerido_ausente", "$.ejercicios[5].formula_respuesta")


def test_plantilla_formula_incorrecta(catalogo):
    p = paquete()
    p["ejercicios"][5]["formula_respuesta"] = "{b} + {a}"
    h = hallazgo(validar(p, catalogo), "combinaciones_fallidas", "$.ejercicios[5].formula_respuesta")
    assert h.encontrado == "0/4 combinaciones" and h.origen == "T1"


def test_plantilla_demasiadas_combinaciones(catalogo):
    p = paquete()
    p["ejercicios"][5]["variables"] = {"a": list(range(1, 41)), "b": list(range(100, 140))}
    politica = Politica(aislamiento=False, limites=Limites(max_combinaciones=1000))
    h = hallazgo(validar(p, catalogo, politica), "limite_excedido", "$.ejercicios[5].variables")
    assert h.encontrado == "0/1600 combinaciones"


def test_variable_derivada_es_extension(catalogo):
    p = paquete()
    p["ejercicios"][5]["variables"]["c"] = "{a} + {b}"
    p["ejercicios"][5]["enunciado_katex"] = "x + {a} = {b}"
    h = hallazgo(validar(p, catalogo), "extension_no_contractual")
    assert h.severidad == ADVERTENCIA


# ── Fórmulas (T2) y procedimientos ──────────────────────────────────────────


@pytest.mark.parametrize(
    "formula, codigo",
    [
        (r"\frac{1}{2", "latex_mal_formado"),
        (r"x = \int 2", "comando_no_admitido"),
        (r"x - a = b \implies x = b - a", "implicacion_invalida"),
        (r"x - 4 = 6 \implies x = 6 + 4 = 11", "enunciado_falso"),
        (r"x - 4 = 6 \implies", "latex_mal_formado"),
        (r"\text{regla} x = 1", "texto_no_admitido"),
    ],
)
def test_formula_de_metodo_invalida(catalogo, formula, codigo):
    p = paquete()
    p["metodos"][0]["formula_katex"] = formula
    informe = validar(p, catalogo)
    h = hallazgo(informe, codigo, "$.metodos[0].formula_katex")
    assert h.origen == "T2" and h.severidad == ERROR
    assert informe.items_invalidos == ["$.metodos[0]"]


def test_paso_que_no_se_deduce_del_anterior(catalogo):
    p = paquete()
    p["procedimientos"][0]["pasos"][1]["formula_katex"] = r"3x = 12 \implies x = 5"
    informe = validar(p, catalogo)
    h = hallazgo(informe, "implicacion_invalida", "$.procedimientos[0].pasos[1].formula_katex")
    assert h.mensaje.startswith("enunciado 2:")
    assert not any(x.ruta.startswith("$.procedimientos[0].pasos[0]") for x in informe.errores)


def test_primer_paso_desligado_del_enunciado(catalogo):
    p = paquete()
    p["procedimientos"][1]["pasos"][0]["formula_katex"] = "5x = 10"  # 5x + 2 = 17 no implica 5x = 10
    informe = validar(p, catalogo)
    hallazgo(informe, "implicacion_invalida", "$.procedimientos[1].pasos[0].formula_katex")


def test_enunciado_de_procedimiento_mal_formado(catalogo):
    p = paquete()
    p["procedimientos"][0]["enunciado_katex"] = r"3(x - 1) = \frac{9}"
    informe = validar(p, catalogo)
    hallazgo(informe, "latex_mal_formado", "$.procedimientos[0].enunciado_katex")
    # el paso 1 no hereda el error del enunciado (se informa una sola vez)
    assert not any(h.ruta == "$.procedimientos[0].pasos[0].formula_katex" for h in informe.errores)


def test_pasos_vacios(catalogo):
    p = paquete()
    p["procedimientos"][0]["pasos"] = []
    assert hallazgo(validar(p, catalogo), "conteo_insuficiente", "$.procedimientos[0].pasos").severidad == ERROR


def test_formula_katex_de_ejercicio_validada(catalogo):
    p = paquete()
    p["ejercicios"][0]["formula_katex"] = r"\frac{x}{"
    p["ejercicios"][2]["formula_katex"] = r"\frac{{a}}{2} x = {s}"  # huecos declarados: válido
    informe = validar(p, catalogo)
    hallazgo(informe, "latex_mal_formado", "$.ejercicios[0].formula_katex")
    assert not any(h.ruta.startswith("$.ejercicios[2]") for h in informe.hallazgos)


# ── Locuciones (T2) ─────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "ruta_mutacion, ruta",
    [
        (("metodos", 0, "locucion_avatar"), "$.metodos[0].locucion_avatar"),
        (("metodos", 0, "explicacion_avatar"), "$.metodos[0].explicacion_avatar"),
        (("procedimientos", 1, "introduccion_avatar"), "$.procedimientos[1].introduccion_avatar"),
        (("ejercicios", 3, "locucion_avatar"), "$.ejercicios[3].locucion_avatar"),
    ],
)
def test_locucion_con_latex(catalogo, ruta_mutacion, ruta):
    p = paquete()
    lista, i, clave = ruta_mutacion
    p[lista][i][clave] = r"Dividimos \frac{12}{3} y listo."
    h = hallazgo(validar(p, catalogo), "latex_en_locucion", ruta)
    assert h.origen == "T2" and h.severidad == ERROR


def test_locucion_de_paso_y_pistas(catalogo):
    p = paquete()
    p["procedimientos"][0]["pasos"][0]["locucion_avatar"] = "Restamos $3$ en ambos lados."
    p["procedimientos"][0]["ahora_tu"]["pista"] = "Usa x^2."
    p["ejercicios"][1]["pistas"][2] = r"Mira el \sqrt{4}."
    informe = validar(p, catalogo)
    hallazgo(informe, "latex_en_locucion", "$.procedimientos[0].pasos[0].locucion_avatar")
    hallazgo(informe, "latex_en_locucion", "$.procedimientos[0].ahora_tu.pista")
    hallazgo(informe, "latex_en_locucion", "$.ejercicios[1].pistas[2]")


def test_pista_de_plantilla_admite_huecos_declarados(catalogo):
    p = paquete()
    p["ejercicios"][5]["pistas"][0] = "Resta {a} en ambos lados."
    p["ejercicios"][5]["pistas"][1] = "Resta {z} en ambos lados."
    informe = validar(p, catalogo)
    assert not any(h.ruta == "$.ejercicios[5].pistas[0]" for h in informe.hallazgos)
    hallazgo(informe, "latex_en_locucion", "$.ejercicios[5].pistas[1]")


def test_notacion_en_locucion_advierte_y_estricta_falla(catalogo):
    p = paquete()
    p["metodos"][0]["locucion_avatar"] = "Entonces x = 10, así de simple."
    assert hallazgo(validar(p, catalogo), "notacion_en_locucion").severidad == ADVERTENCIA
    estricta = validar(p, catalogo, Politica(aislamiento=False, locucion_estricta=True))
    assert hallazgo(estricta, "notacion_en_locucion").severidad == ERROR


def test_formula_y_voz_siguen_separadas(catalogo):
    """La pizarra admite LaTeX; la voz no. El mismo texto da resultados opuestos."""
    p = paquete()
    p["metodos"][0]["ejemplo_katex"] = r"\frac{x}{2} = 5 \implies x = 10"
    p["metodos"][0]["locucion_avatar"] = r"\frac{x}{2} = 5"
    informe = validar(p, catalogo)
    assert not any(h.ruta == "$.metodos[0].ejemplo_katex" for h in informe.hallazgos)
    hallazgo(informe, "latex_en_locucion", "$.metodos[0].locucion_avatar")


def test_exigir_voz_en_ejercicios(catalogo):
    informe = validar(minimo(), catalogo, Politica(aislamiento=False, exigir_voz_en_ejercicios=True))
    h = hallazgo(informe, "campo_requerido_ausente", "$.ejercicios[0].locucion_avatar")
    assert h.decision == "PENDING_CLIENT_DECISION:D1"
    hallazgo(informe, "campo_requerido_ausente", "$.ejercicios[1].formula_katex")


# ── SVG ─────────────────────────────────────────────────────────────────────

SVG_OK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><marker id="m"/></defs><line x1="0" y1="0" x2="5" y2="5" marker-end="url(#m)"/><text x="1" y="9">x</text></svg>'


@pytest.mark.parametrize(
    "svg",
    [
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
        '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect/></a></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="http://x/y.png"/></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(http://x/y)"/></svg>',
        '<!DOCTYPE svg [<!ENTITY a "b">]><svg>&a;</svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div/></foreignObject></svg>',
        "<html><svg/></html>",
        "<svg",
        '<svg xmlns="http://www.w3.org/2000/svg">' + "<g/>" * 1500 + "</svg>",
    ],
)
def test_svg_peligroso_o_invalido(catalogo, svg):
    assert problemas_svg(svg) is not None
    p = paquete()
    p["metodos"][0]["grafico_svg"] = svg
    hallazgo(validar(p, catalogo), "svg_no_admitido" if len(svg) <= 5120 else "limite_excedido", "$.metodos[0].grafico_svg")


def test_svg_valido_y_clave_opcional(catalogo):
    assert problemas_svg(SVG_OK) is None
    p = paquete()
    p["ejercicios"][0]["grafico_svg"] = SVG_OK
    del p["ejercicios"][1]["grafico_svg"]
    assert validar(p, catalogo).hallazgos == []


# ── Conteos: errores de contrato vs advertencias de calidad ─────────────────


@pytest.mark.parametrize("lista", ["metodos", "procedimientos", "ejercicios"])
def test_listas_vacias_son_error(catalogo, lista):
    p = paquete()
    p[lista] = []
    informe = validar(p, catalogo)
    h = hallazgo(informe, "conteo_insuficiente", f"$.{lista}")
    assert h.severidad == ERROR and h.categoria == "contrato" and not informe.ok


def test_conteos_recomendados_son_advertencias(catalogo):
    p = paquete()
    p["procedimientos"] = p["procedimientos"] + copy.deepcopy(p["procedimientos"])
    for i, proc in enumerate(p["procedimientos"], start=1):
        proc["orden"] = i
    p["ejercicios"][0]["pistas"] = p["ejercicios"][0]["pistas"][:1]
    p["metodos"][0]["explicacion_avatar"] = "Una sola oración."
    informe = validar(p, catalogo)
    assert informe.ok
    for ruta in ("$.procedimientos", "$.ejercicios[0].pistas", "$.metodos[0].explicacion_avatar"):
        h = next(h for h in informe.hallazgos if h.ruta == ruta and h.codigo.startswith("conteo_"))
        assert h.severidad == ADVERTENCIA and h.categoria == "calidad" and h.decision == "PENDING_CLIENT_DECISION:D5"
    assert hallazgo(informe, "conteo_excesivo", "$.procedimientos").encontrado == "6"


def test_conteos_estrictos_y_configurables(catalogo):
    estricto = validar(minimo(), catalogo, Politica(aislamiento=False).con_conteos_estrictos())
    assert not estricto.ok
    assert {h.severidad for h in estricto.hallazgos if h.codigo == "conteo_insuficiente"} == {ERROR}
    reglas = {"ejercicios": ReglaConteo(1, None, ERROR, "al menos uno"),
              "ejercicios_recomendados": ReglaConteo(2, 2, ERROR, "exactamente dos")}
    a_medida = validar(minimo(), catalogo, Politica(aislamiento=False, conteos=reglas))
    assert a_medida.ok and not any(h.codigo.startswith("conteo_") for h in a_medida.hallazgos)


def test_orden_duplicado_y_no_consecutivo(catalogo):
    p = paquete()
    p["ejercicios"][1]["orden"] = 1
    p["metodos"][0]["orden"] = 3
    informe = validar(p, catalogo)
    assert hallazgo(informe, "orden_duplicado", "$.ejercicios[1].orden").severidad == ERROR
    assert hallazgo(informe, "orden_no_consecutivo", "$.metodos").severidad == ADVERTENCIA


# ── Campos desconocidos ─────────────────────────────────────────────────────


def test_campos_desconocidos_advierten_por_defecto(catalogo):
    p = paquete()
    p["ejercicios"][0]["comentario_interno"] = "x"
    p["metadata_catalogo"]["clave rara"] = 1
    informe = validar(p, catalogo)
    assert informe.ok
    assert hallazgo(informe, "campo_desconocido", "$.ejercicios[0].comentario_interno").severidad == ADVERTENCIA
    hallazgo(informe, "campo_desconocido", '$.metadata_catalogo["clave rara"]')


def test_campos_desconocidos_rechazados_si_la_politica_lo_dice(catalogo):
    p = paquete()
    p["unidad"]["requiere_revision_docente"] = True
    informe = validar(p, catalogo, Politica(aislamiento=False, campos_desconocidos="rechazar"))
    assert hallazgo(informe, "campo_desconocido", "$.unidad.requiere_revision_docente").severidad == ERROR


def test_audio_cdn_url_pendiente_de_decision(catalogo):
    p = paquete()
    p["metodos"][0]["audio_cdn_url"] = "https://cdn.example/a.mp3"
    h = hallazgo(validar(p, catalogo), "campo_pendiente_decision", "$.metodos[0].audio_cdn_url")
    assert h.decision == "PENDING_CLIENT_DECISION:D7" and h.severidad == ADVERTENCIA


def test_politica_invalida():
    with pytest.raises(ValueError):
        Politica(lote="a_medias")
    with pytest.raises(ValueError):
        Politica(campos_desconocidos="ignorar")


# ── Varios errores, rutas y política de lote ────────────────────────────────


def test_varios_errores_simultaneos(catalogo):
    p = paquete()
    p["metadata_catalogo"]["version"] = "3.0"
    p["unidad"]["grado_minimo"] = "9.º Grado"
    p["metodos"][0]["formula_katex"] = r"\frac{1}{"
    p["procedimientos"][2]["ahora_tu"]["respuesta_correcta"] = "x > 5"
    p["ejercicios"][6]["respuesta_correcta"] = "2, 4"
    p["ejercicios"][8]["pistas"][0] = r"\pi"
    informe = validar(p, catalogo)
    esperados = {
        ("valor_no_admitido", "$.metadata_catalogo.version"),
        ("grado_no_admitido", "$.unidad.grado_minimo"),
        ("latex_mal_formado", "$.metodos[0].formula_katex"),
        ("respuesta_incorrecta", "$.procedimientos[2].ahora_tu.respuesta_correcta"),
        ("respuesta_incorrecta", "$.ejercicios[6].respuesta_correcta"),
        ("latex_en_locucion", "$.ejercicios[8].pistas[0]"),
    }
    assert esperados <= {(h.codigo, h.ruta) for h in informe.errores}
    assert informe.resumen["errores"] == len(informe.errores) >= 6
    assert informe.items_invalidos == ["$.metodos[0]", "$.procedimientos[2]", "$.ejercicios[6]", "$.ejercicios[8]"]


def test_un_campo_con_error_estructural_no_se_diagnostica_dos_veces(catalogo):
    p = paquete()
    p["metodos"][0]["locucion_avatar"] = "Texto con control\x07."
    p["metodos"][0]["ejemplo_katex"] = "x = " + "1 + " * 200 + "1"
    p["ejercicios"][0]["respuesta_correcta"] = "7" * 501
    informe = validar(p, catalogo)
    for ruta in ("$.metodos[0].locucion_avatar", "$.metodos[0].ejemplo_katex", "$.ejercicios[0].respuesta_correcta"):
        assert len([h for h in informe.errores if h.ruta == ruta]) == 1, ruta


def test_rutas_json_validas(catalogo):
    p = paquete()
    p["procedimientos"][1]["pasos"][1]["formula_katex"] = "x = 4"
    p["ejercicios"][2]["pistas"][1] = "Usa $a$."
    informe = validar(p, catalogo)
    rutas = {h.ruta for h in informe.hallazgos}
    assert "$.procedimientos[1].pasos[1].formula_katex" in rutas
    assert "$.ejercicios[2].pistas[1]" in rutas
    patron = re.compile(r'^\$(\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\]|\["[^"]*"\])*$')
    assert all(patron.match(h.ruta) for h in informe.hallazgos)


def test_politica_de_lote(catalogo):
    p = paquete()
    p["ejercicios"][0]["respuesta_correcta"] = "8"
    revertir = validar(p, catalogo)
    assert not revertir.ok and not revertir.importable and revertir.politica_lote == "revertir"
    omitir = validar(p, catalogo, Politica(aislamiento=False, lote="omitir_items"))
    assert not omitir.ok and omitir.importable and omitir.items_invalidos == ["$.ejercicios[0]"]
    p["unidad"]["etapa"] = "Primaria"  # error fuera de los ítems: nada es importable
    assert not validar(p, catalogo, Politica(aislamiento=False, lote="omitir_items")).importable


def test_omitir_items_sin_items_validos_no_importa(catalogo):
    p = minimo()
    p["metodos"][0]["formula_katex"] = r"\int"
    assert not validar(p, catalogo, Politica(aislamiento=False, lote="omitir_items")).importable


# ── Seguridad y falla cerrada ───────────────────────────────────────────────


def test_el_informe_no_copia_contenido(catalogo):
    p = paquete()
    secreto = "Frase secreta de locución con \\frac{1}{2}"
    p["metodos"][0]["locucion_avatar"] = secreto
    p["ejercicios"][0]["enunciado_katex"] = "x + 5 = 99"
    p["ejercicios"][0]["formula_katex"] = "x + 5 = 99"
    texto = json.dumps(validar(p, catalogo).a_dict(), ensure_ascii=False)
    assert "Frase secreta" not in texto and "x + 5 = 99" not in texto


@pytest.mark.parametrize(
    "hostil",
    ["__import__('os').system('x')", "eval(1)", r"\input{/etc/passwd}", "{__class__}", "lambda: 1", "x" * 600],
)
def test_entradas_hostiles_fallan_cerrado(catalogo, hostil):
    p = paquete()
    p["ejercicios"][0]["enunciado_katex"] = hostil
    p["ejercicios"][0]["formula_katex"] = "x = 1"
    p["ejercicios"][3]["respuesta_correcta"] = hostil
    p["metodos"][0]["ejemplo_katex"] = hostil
    informe = validar(p, catalogo)
    assert not informe.ok
    for ambito in ("$.ejercicios[0]", "$.ejercicios[3]", "$.metodos[0]"):
        assert ambito in informe.items_invalidos


def test_error_interno_falla_cerrado(catalogo, monkeypatch):
    import contrato.validar as modulo

    def roto(self, lista):
        raise RuntimeError("fallo simulado")

    monkeypatch.setattr(modulo._Validador, "ejercicios", roto)
    informe = validar(paquete(), catalogo)
    assert not informe.ok and not informe.importable
    assert hallazgo(informe, "error_interno", "$").mensaje.endswith("(RuntimeError)")


def test_contrato_no_usa_evaluacion_dinamica():
    prohibidos_nombre = {"eval", "exec", "compile", "__import__", "sympify", "parse_expr", "parse_latex"}
    prohibidos_atributo = {"sympify", "parse_expr", "parse_latex", "S", "system", "popen"}
    for archivo in sorted((INGESTA / "contrato").glob("*.py")):
        arbol = ast.parse(archivo.read_text(encoding="utf-8"))
        for nodo in ast.walk(arbol):
            if isinstance(nodo, ast.Call):
                f = nodo.func
                if isinstance(f, ast.Name):
                    assert f.id not in prohibidos_nombre, archivo.name
                if isinstance(f, ast.Attribute):
                    assert f.attr not in prohibidos_atributo, archivo.name
            if isinstance(nodo, (ast.Import, ast.ImportFrom)):
                modulos = [a.name for a in nodo.names] + ([nodo.module] if isinstance(nodo, ast.ImportFrom) and nodo.module else [])
                assert not {"subprocess", "pickle", "marshal", "ctypes"} & set(modulos), archivo.name


def test_t3_no_cambia_interfaces_publicas_de_t1_t2():
    import verificador
    from verificador import latex, verificar

    for nombre in ("verificar_ejercicio", "verificar_lote", "Resultado", "Limites", "analizar_respuesta"):
        assert hasattr(verificador, nombre)
    for nombre in ("validar_latex", "validar_locucion", "dividir_implicaciones", "huecos_sueltos", "sustituir_huecos"):
        assert hasattr(latex, nombre)
    assert hasattr(verificar, "verificar_cadena")


# ── Catálogo ────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "mutar",
    [
        lambda c: c.pop("competencias"),
        lambda c: c.__setitem__("ciclos", {}),
        lambda c: c["ciclos"]["Ciclo VII"].append("1.º Grado"),
        lambda c: c["competencias"][0].__setitem__("capacidades", []),
        lambda c: c["competencias"][1].__setitem__("nombre", COMP_ALG),
        lambda c: c["competencias"][0].__setitem__("desempenos_referenciales_por_grado", []),
        lambda c: c.__setitem__("nivel", ""),
    ],
)
def test_catalogo_mal_formado(mutar):
    datos = copy.deepcopy(CATALOGO)
    mutar(datos)
    with pytest.raises(ErrorCatalogo):
        catalogo_desde_dict(datos)


def test_cargar_catalogo_desde_archivo(tmp_path):
    ruta = tmp_path / "catalogo.json"
    ruta.write_text(json.dumps(CATALOGO, ensure_ascii=False), encoding="utf-8")
    cat = cargar_catalogo(ruta)
    assert cat.etapa == "Secundaria" and cat.ciclo_por_grado["4.º Grado"] == "Ciclo VII"
    (tmp_path / "roto.json").write_text("{", encoding="utf-8")
    with pytest.raises(ErrorCatalogo):
        cargar_catalogo(tmp_path / "roto.json")
    with pytest.raises(ErrorCatalogo):
        cargar_catalogo(tmp_path / "no_existe.json")


# ── CLI ─────────────────────────────────────────────────────────────────────


def _cli(datos, *argumentos, catalogo_ruta=None, crudo=None):
    entrada = io.BytesIO(crudo if crudo is not None else json.dumps(datos, ensure_ascii=False).encode("utf-8"))
    salida, errores = io.StringIO(), io.StringIO()
    extra = ["--catalogo", str(catalogo_ruta)] if catalogo_ruta else []
    codigo = cli_main(["--sin-aislamiento", *extra, *argumentos], entrada, salida, errores)
    return codigo, json.loads(salida.getvalue()) if salida.getvalue() else None, errores.getvalue()


@pytest.fixture()
def ruta_catalogo(tmp_path):
    ruta = tmp_path / "catalogo.json"
    ruta.write_text(json.dumps(CATALOGO, ensure_ascii=False), encoding="utf-8")
    return ruta


def test_cli_codigos_de_salida(ruta_catalogo, tmp_path, monkeypatch):
    monkeypatch.delenv("MENTORIA_CATALOGO_CNEB", raising=False)
    codigo, informe, errores = _cli(paquete(), catalogo_ruta=ruta_catalogo)
    assert codigo == 0 and informe["ok"] and informe["contrato"] == "2.2" and "errores: 0" in errores
    malo = paquete()
    malo["ejercicios"][0]["respuesta_correcta"] = "8"
    codigo, informe, _ = _cli(malo, catalogo_ruta=ruta_catalogo)
    assert codigo == 1 and informe["items_invalidos"] == ["$.ejercicios[0]"]
    codigo, informe, _ = _cli(None, catalogo_ruta=ruta_catalogo, crudo=b"{roto")
    assert codigo == 2 and informe["hallazgos"][0]["codigo"] == "json_invalido"
    (tmp_path / "roto.json").write_text("[]", encoding="utf-8")
    assert _cli(paquete(), catalogo_ruta=tmp_path / "roto.json")[0] == 2
    codigo, informe, _ = _cli(paquete())  # sin catálogo: falla cerrada
    assert codigo == 1 and informe["hallazgos"][0]["codigo"] == "catalogo_no_disponible"
    assert _cli(paquete(), "--sin-catalogo-advertir")[0] == 0
    assert _cli(paquete(), "--opcion-inexistente")[0] == 2


def test_cli_opciones_de_politica(ruta_catalogo):
    codigo, informe, _ = _cli(minimo(), "--conteos-estrictos", "--exigir-voz-ejercicios", catalogo_ruta=ruta_catalogo)
    assert codigo == 1 and informe["resumen"]["advertencias"] == 0
    malo = paquete()
    malo["ejercicios"][0]["respuesta_correcta"] = "8"
    codigo, informe, _ = _cli(malo, "--politica-lote", "omitir_items", catalogo_ruta=ruta_catalogo)
    assert codigo == 1 and informe["importable"] and informe["politica_lote"] == "omitir_items"


# ── Documentación coherente con el código ───────────────────────────────────


def test_documentacion_cubre_todos_los_campos_y_decisiones():
    contrato_md = (INGESTA / "CONTRATO_V2_2.md").read_text(encoding="utf-8")
    decisiones_md = (INGESTA / "T3_CLIENT_DECISIONS.md").read_text(encoding="utf-8")
    for ruta, _ in recorrer_campos(PAQUETE):
        nombre = ruta.rstrip("[]").rsplit(".", 1)[-1]
        if nombre != "$":
            assert f"`{nombre}`" in contrato_md, nombre
    codigo_fuente = "".join(p.read_text(encoding="utf-8") for p in (INGESTA / "contrato").glob("*.py"))
    for decision in sorted(set(re.findall(r"\bD[1-9]\b", codigo_fuente))):
        assert f"## {decision}" in decisiones_md, decision
    for codigo in sorted(set(re.findall(r'"([a-z]+(?:_[a-z]+)+)"', codigo_fuente))):
        if codigo in {"campo_desconocido", "conteo_insuficiente"} or codigo.endswith(("_no_admitido", "_distinta")):
            assert f"`{codigo}`" in contrato_md, codigo


# ── Ejemplo real del cliente (sólo lectura, ruta local) ─────────────────────


@pytest.mark.skipif(
    not (os.environ.get("MENTORIA_PAQUETE_EJEMPLO") and os.environ.get("MENTORIA_CATALOGO_CNEB")),
    reason="rutas locales del ejemplo y del catálogo del cliente no indicadas",
)
def test_ejemplo_real_del_cliente():
    catalogo_real = cargar_catalogo(os.environ["MENTORIA_CATALOGO_CNEB"])
    crudo = Path(os.environ["MENTORIA_PAQUETE_EJEMPLO"]).read_bytes()
    informe = validar_texto_json(crudo, catalogo_real, Politica())
    assert informe.ok, [(h.codigo, h.ruta) for h in informe.errores]
    assert informe.identificacion["ciclo"] == "Ciclo VI" and informe.identificacion["capitulo"] == 1
    assert all(h.decision for h in informe.advertencias)


# ── T6.2 · Decisión del cliente: unidades SIN motor (tiene_motor=false) ─────
#
# Virrey: un paquete con `tiene_motor: false` y `motor_id: null` se importa con
# normalidad y pasa la MISMA validación (contenido, LaTeX, SymPy). El motor sólo
# decide si hay corrector interactivo en tiempo de ejecución. La lista de
# `motor_id` admitidos es de la app (lib/ingesta/motores.ts); T3 no la conoce.


def _sin_motor(p):
    p["unidad"]["tiene_motor"] = False
    p["unidad"]["motor_id"] = None
    return p


def test_sin_motor_se_valida_igual_que_con_motor(catalogo):
    con = validar(paquete(), catalogo)
    sin = validar(_sin_motor(paquete()), catalogo)
    assert sin.ok and sin.importable and sin.hallazgos == []
    # Las verificaciones matemáticas NO se saltan por no tener motor.
    for clave in ("verificaciones_matematicas", "combinaciones_verificadas", "plantillas"):
        assert sin.resumen[clave] == con.resumen[clave] > 0, clave


def test_sin_motor_sigue_detectando_errores_de_contenido(catalogo):
    mal = _sin_motor(paquete())
    mal["ejercicios"][0]["respuesta_correcta"] = "999"
    assert "respuesta_incorrecta" in codigos(validar(mal, catalogo), ERROR)
    latex = _sin_motor(paquete())
    latex["ejercicios"][0]["enunciado_katex"] = r"x + \frac{5 = 12"
    informe = validar(latex, catalogo)
    assert not informe.ok and any(h.origen == "T2" for h in informe.errores)


@pytest.mark.parametrize("motor_id", ["ecuaciones_lineales", "algebra_simbolica_v1"])
def test_sin_motor_con_motor_id_es_incoherente(catalogo, motor_id):
    p = paquete()
    p["unidad"]["tiene_motor"] = False
    p["unidad"]["motor_id"] = motor_id
    # T3 lo informa (advertencia de contrato); el importador lo RECHAZA (`motor_incoherente`).
    assert hallazgo(validar(p, catalogo), "campo_incompatible", "$.unidad.motor_id").severidad == ADVERTENCIA


def test_t3_no_decide_que_motor_admite_la_app(catalogo):
    # `algebra_simbolica_v1` cumple el formato del contrato; quien lo rechaza es
    # el importador (`motor_sin_correspondencia`), que conoce los motores de la app.
    p = paquete()
    p["unidad"]["motor_id"] = "algebra_simbolica_v1"
    assert validar(p, catalogo).ok


@pytest.mark.skipif(
    not (os.environ.get("MENTORIA_PAQUETE_EJEMPLO") and os.environ.get("MENTORIA_CATALOGO_CNEB")),
    reason="rutas locales del ejemplo y del catálogo del cliente no indicadas",
)
def test_ejemplo_real_del_cliente_sin_motor():
    # Copia EN MEMORIA: el archivo del cliente no se modifica.
    catalogo_real = cargar_catalogo(os.environ["MENTORIA_CATALOGO_CNEB"])
    p = _sin_motor(json.loads(Path(os.environ["MENTORIA_PAQUETE_EJEMPLO"]).read_text(encoding="utf-8")))
    informe = validar_paquete(p, catalogo_real, Politica())
    assert informe.ok and informe.importable, [(h.codigo, h.ruta) for h in informe.errores]
    assert informe.resumen["verificaciones_matematicas"] > 0
