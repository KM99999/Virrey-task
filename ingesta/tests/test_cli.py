"""Contrato de la interfaz de línea de órdenes."""

import io
import json
import subprocess
import sys
from pathlib import Path

from verificador.cli import main

INGESTA = Path(__file__).resolve().parents[1]


def ejecutar(datos, *argumentos, crudo=None):
    entrada = io.BytesIO(crudo if crudo is not None else json.dumps(datos).encode("utf-8"))
    salida, errores = io.StringIO(), io.StringIO()
    codigo = main(["--sin-aislamiento", *argumentos], entrada, salida, errores)
    return codigo, json.loads(salida.getvalue()), errores.getvalue()


def test_item_correcto_sale_con_cero():
    codigo, documento, _ = ejecutar({"enunciado": "5x - 10 = 20", "respuesta": "6"})
    assert codigo == 0 and documento["ok"]
    resultado = documento["resultados"][0]
    assert resultado["respuesta_normalizada"] == "{6}"
    assert set(resultado) >= {
        "id",
        "ok",
        "motivo",
        "respuesta_normalizada",
        "combinaciones_verificadas",
        "combinaciones_totales",
        "codigo",
    }
    assert resultado["codigo"] is None


def test_item_incorrecto_sale_con_uno():
    codigo, documento, _ = ejecutar({"items": [{"id": "e1", "enunciado": "x = 1", "respuesta": "2"}]})
    assert codigo == 1 and not documento["ok"]
    assert documento["resumen"] == {"total": 1, "verificados": 0, "fallidos": 1}


def test_json_invalido_sale_con_dos():
    codigo, documento, errores = ejecutar(None, crudo=b"{no es json")
    assert codigo == 2 and not documento["ok"] and "entrada" in errores


def test_entrada_demasiado_grande_sale_con_dos():
    codigo, _, _ = ejecutar(None, crudo=b" " * (2 * 1024 * 1024 + 10))
    assert codigo == 2


def test_la_salida_no_repite_el_enunciado():
    secreto = "7x - 3 = 46"
    _, _, errores = ejecutar({"enunciado": secreto, "respuesta": "7"})
    codigo, documento, _ = ejecutar({"enunciado": secreto, "respuesta": "7"})
    assert secreto not in json.dumps(documento, ensure_ascii=False)
    assert secreto not in errores
    assert codigo == 0


def test_modo_paquete_sintetico():
    paquete = {
        "ejercicios": [
            {"orden": 1, "es_plantilla": False, "enunciado_katex": "4x = 8", "respuesta_correcta": "2"},
            {
                "orden": 2,
                "es_plantilla": True,
                "variables": {"a": [2, 5], "s": [1, 3]},
                "enunciado_katex": "{a}x = {a}*{s}",
                "formula_respuesta": "{s}",
            },
        ],
        "procedimientos": [{"orden": 1, "ahora_tu": {"enunciado_katex": "x + 4 = 9", "respuesta_correcta": "5"}}],
    }
    codigo, documento, _ = ejecutar(paquete, "--paquete")
    assert codigo == 0
    ids = [r["id"] for r in documento["resultados"]]
    assert ids == ["ejercicio:1", "ejercicio:2", "procedimiento:1:ahora_tu"]
    assert documento["resultados"][1]["combinaciones_totales"] == 4


def test_modo_paquete_t2_cadenas_y_locuciones():
    paquete = {
        "procedimientos": [
            {
                "orden": 1,
                "introduccion_avatar": "Vamos a despejar la incógnita.",
                "pasos": [
                    {"orden": 1, "formula_katex": r"3x + 2 = 11 \implies 3x = 9", "locucion_avatar": "Restamos dos."},
                    {"orden": 2, "formula_katex": r"3x = 9 \implies x = 4", "locucion_avatar": r"Dividimos \frac{9}{3}"},
                ],
                "ahora_tu": {"enunciado_katex": "x + 1 = 2", "respuesta_correcta": "1", "pista": "Resta uno."},
            }
        ],
        "metodos": [
            {
                "orden": 1,
                "formula_katex": r"x - a = b \implies x = a + b",
                "ejemplo_katex": r"x + 2 = 5 \implies x = 5 - 2 = 3",
                "explicacion_avatar": "Pasamos el término al otro lado.",
                "locucion_avatar": "Así de fácil.",
            }
        ],
    }
    codigo, documento, _ = ejecutar(paquete, "--paquete")
    assert codigo == 1
    por_id = {r["id"]: r for r in documento["resultados"]}
    assert len(por_id) == 11
    assert por_id["procedimiento:1:paso:1:formula_katex"]["ok"]
    assert por_id["procedimiento:1:paso:2:formula_katex"]["codigo"] == "implicacion_invalida"
    assert por_id["procedimiento:1:paso:2:locucion_avatar"]["codigo"] == "latex_en_locucion"
    assert por_id["metodo:1:formula_katex"]["ok"] and por_id["metodo:1:ejemplo_katex"]["ok"]
    assert documento["resumen"] == {"total": 11, "verificados": 9, "fallidos": 2}
    # La salida nunca repite el texto de las locuciones.
    assert "Restamos dos" not in json.dumps(documento, ensure_ascii=False)


def test_limite_de_combinaciones_por_argumento():
    item = {"es_plantilla": True, "enunciado": "{a}x = {a}", "variables": {"a": [1, 2, 3]}, "formula_respuesta": "1"}
    assert ejecutar(item, "--max-combinaciones", "2")[0] == 1
    assert ejecutar(item, "--max-combinaciones", "3")[0] == 0


def test_proceso_real_con_aislamiento():
    entrada = json.dumps(
        {"items": [{"enunciado": "x^2 - 5x + 6 = 0", "respuesta": "3, 2"}, {"enunciado": "x = 1", "respuesta": "0"}]}
    )
    proceso = subprocess.run(
        [sys.executable, "-m", "verificador.cli", "--tiempo", "60"],
        input=entrada.encode("utf-8"),
        capture_output=True,
        cwd=INGESTA,
        timeout=180,
    )
    documento = json.loads(proceso.stdout.decode("utf-8"))
    assert proceso.returncode == 1
    assert [r["ok"] for r in documento["resultados"]] == [True, False]
    assert documento["resultados"][0]["respuesta_normalizada"] == "{2, 3}"
