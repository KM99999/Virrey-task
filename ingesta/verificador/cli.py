"""Interfaz de línea de órdenes: JSON por stdin → JSON por stdout.

Uso (desde la carpeta `ingesta/`):

    python -m verificador.cli < items.json
    python -m verificador.cli --paquete < paquete_v2_2.json

Entrada:
    · un ítem             {"enunciado": "5x - 10 = 20", "respuesta": "6"}
    · una lista de ítems  {"items": [ {...}, {...} ]}
    · con --paquete       un paquete curricular v2.2 (se verifican sus
                          ejercicios y los «ahora_tu» de sus procedimientos;
                          NO se valida el resto del contrato: eso es la T3)

Salida (stdout, UTF-8):
    {"version": 1, "ok": bool,
     "resumen": {"total": n, "verificados": n, "fallidos": n},
     "resultados": [{"id": ..., "ok": bool, "motivo": str,
                     "respuesta_normalizada": str|null,
                     "combinaciones_verificadas": n,
                     "combinaciones_totales": n, "detalle": {...}}]}

Código de salida: 0 todo verificado · 1 algún ítem no se verifica ·
2 entrada inválida o error de uso. Los diagnósticos van a stderr y nunca
incluyen enunciados ni respuestas. La entrada no se modifica.
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any, BinaryIO, TextIO

from .base import Limites
from .verificar import Resultado, verificar_ejercicio, verificar_lote

VERSION_SALIDA = 1
MAX_BYTES_ENTRADA = 2 * 1024 * 1024
MAX_ITEMS = 500


class _ErrorEntrada(Exception):
    pass


def items_desde_paquete(paquete: Any) -> list[dict[str, Any]]:
    """Extrae los ítems verificables de un paquete v2.2 (sin validar el contrato)."""
    if not isinstance(paquete, dict):
        raise _ErrorEntrada("el paquete debe ser un objeto JSON")
    items: list[dict[str, Any]] = []
    for posicion, ejercicio in enumerate(paquete.get("ejercicios") or [], start=1):
        if not isinstance(ejercicio, dict):
            items.append({"id": f"ejercicio:{posicion}"})
            continue
        orden = ejercicio.get("orden", posicion)
        item: dict[str, Any] = {
            "id": f"ejercicio:{orden}",
            "enunciado": ejercicio.get("enunciado_katex"),
            "es_plantilla": ejercicio.get("es_plantilla", False),
            "verificado_sympy": ejercicio.get("verificado_sympy"),
        }
        if ejercicio.get("es_plantilla") is True:
            item["variables"] = ejercicio.get("variables")
            item["formula_respuesta"] = ejercicio.get("formula_respuesta")
        else:
            item["respuesta"] = ejercicio.get("respuesta_correcta")
        items.append(item)
    for posicion, procedimiento in enumerate(paquete.get("procedimientos") or [], start=1):
        ahora = procedimiento.get("ahora_tu") if isinstance(procedimiento, dict) else None
        orden = procedimiento.get("orden", posicion) if isinstance(procedimiento, dict) else posicion
        if isinstance(ahora, dict):
            items.append(
                {
                    "id": f"procedimiento:{orden}:ahora_tu",
                    "enunciado": ahora.get("enunciado_katex"),
                    "respuesta": ahora.get("respuesta_correcta"),
                }
            )
    return items


def _leer_items(datos: Any, paquete: bool) -> list[Any]:
    if paquete:
        items = items_desde_paquete(datos)
    elif isinstance(datos, dict) and "items" in datos:
        items = datos["items"]
        if not isinstance(items, list):
            raise _ErrorEntrada("«items» debe ser una lista")
    elif isinstance(datos, dict):
        items = [datos]
    else:
        raise _ErrorEntrada("la entrada debe ser un objeto JSON")
    if not items:
        raise _ErrorEntrada("no hay ítems que verificar")
    if len(items) > MAX_ITEMS:
        raise _ErrorEntrada(f"más de {MAX_ITEMS} ítems")
    return items


def _identificador(item: Any, posicion: int) -> str:
    if isinstance(item, dict) and isinstance(item.get("id"), (str, int)) and not isinstance(item.get("id"), bool):
        return str(item["id"])[:64]
    return str(posicion)


def _escribir(salida: TextIO, documento: dict[str, Any]) -> None:
    json.dump(documento, salida, ensure_ascii=False)
    salida.write("\n")
    salida.flush()


def main(
    argv: list[str] | None = None,
    entrada: BinaryIO | None = None,
    salida: TextIO | None = None,
    errores: TextIO | None = None,
) -> int:
    salida = salida or sys.stdout
    errores = errores or sys.stderr
    if salida is sys.stdout and hasattr(salida, "reconfigure"):
        salida.reconfigure(encoding="utf-8")

    analizador = argparse.ArgumentParser(prog="verificador", description="Verificador matemático SymPy")
    analizador.add_argument("--paquete", action="store_true", help="la entrada es un paquete curricular v2.2")
    analizador.add_argument("--max-combinaciones", type=int, default=Limites.max_combinaciones)
    analizador.add_argument("--tiempo", type=float, default=Limites.tiempo_maximo_s, help="segundos por ítem")
    analizador.add_argument(
        "--sin-aislamiento",
        action="store_true",
        help="verifica en el propio proceso, sin límite de tiempo (sólo pruebas)",
    )
    try:
        args = analizador.parse_args(argv)
    except SystemExit:
        return 2
    if args.max_combinaciones < 1 or args.tiempo <= 0:
        print("[verificador] límites no válidos", file=errores)
        return 2
    limites = Limites(max_combinaciones=args.max_combinaciones, tiempo_maximo_s=args.tiempo)

    try:
        crudo = (entrada or sys.stdin.buffer).read(MAX_BYTES_ENTRADA + 1)
        if len(crudo) > MAX_BYTES_ENTRADA:
            raise _ErrorEntrada(f"la entrada supera {MAX_BYTES_ENTRADA} bytes")
        try:
            datos = json.loads(crudo.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise _ErrorEntrada("la entrada no es JSON UTF-8 válido") from None
        items = _leer_items(datos, args.paquete)
    except _ErrorEntrada as error:
        print(f"[verificador] entrada inválida: {error}", file=errores)
        _escribir(salida, {"version": VERSION_SALIDA, "ok": False, "error": str(error), "resultados": []})
        return 2

    if args.sin_aislamiento:
        resultados: list[Resultado] = [verificar_ejercicio(item, limites) for item in items]
    else:
        resultados = verificar_lote(items, limites)

    verificados = sum(r.ok for r in resultados)
    documento = {
        "version": VERSION_SALIDA,
        "ok": verificados == len(resultados),
        "resumen": {
            "total": len(resultados),
            "verificados": verificados,
            "fallidos": len(resultados) - verificados,
        },
        "resultados": [
            {"id": _identificador(item, posicion), **resultado.a_dict()}
            for posicion, (item, resultado) in enumerate(zip(items, resultados), start=1)
        ],
    }
    _escribir(salida, documento)
    print(
        f"[verificador] {verificados}/{len(resultados)} ítems verificados",
        file=errores,
    )
    return 0 if documento["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
