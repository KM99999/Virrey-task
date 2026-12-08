"""Valida un paquete v2.2: JSON por stdin → informe JSON por stdout.

Uso (desde `ingesta/`):

    python -m contrato.cli --catalogo RUTA/catalogo_cneb.json < paquete.json

El catálogo también puede indicarse con la variable `MENTORIA_CATALOGO_CNEB`.
Nunca se copia ni se modifica: sólo se lee.

Código de salida (modo normal): 0 sin errores · 1 con errores de contrato o
contenido · 2 error de uso, catálogo ilegible o entrada que no es JSON válido.

Modo `--formato-puente` (T4, lo usa el puente TypeScript): el código de salida
sólo refleja la EJECUCIÓN, no el resultado de la validación, que va en el JSON:
  0  se emitió un informe (válido o no; también para JSON de entrada inválido)
  2  error de uso (argumentos)
  3  catálogo ausente, ilegible o mal formado
  4  error interno inesperado (stdout queda vacío)
En este modo stdout lleva EXACTAMENTE una línea JSON y nada más: cualquier
`print` accidental durante la validación se desvía a stderr.

stderr sólo lleva un resumen o un diagnóstico breve; ningún canal repite el
contenido del paquete.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import BinaryIO, TextIO

from .catalogo import ErrorCatalogo, cargar_catalogo
from .validar import MAX_BYTES_PAQUETE, Politica, validar_texto_json

_CODIGOS_ENTRADA = {"json_invalido", "clave_duplicada"}

SALIDA_PUENTE_INFORME = 0
SALIDA_PUENTE_USO = 2
SALIDA_PUENTE_CATALOGO = 3
SALIDA_PUENTE_INTERNO = 4


def _analizador() -> argparse.ArgumentParser:
    analizador = argparse.ArgumentParser(prog="contrato", description="Validador del contrato JSON v2.2")
    analizador.add_argument("--catalogo", help="ruta local del catálogo CNEB (o MENTORIA_CATALOGO_CNEB)")
    analizador.add_argument("--sin-catalogo-advertir", action="store_true",
                            help="sin catálogo: advertencia en vez de error (NO recomendado)")
    analizador.add_argument("--campos-desconocidos", choices=("advertir", "rechazar"), default="advertir")
    analizador.add_argument("--politica-lote", choices=("revertir", "omitir_items"), default="revertir")
    analizador.add_argument("--desempeno-estricto", action="store_true")
    analizador.add_argument("--exigir-voz-ejercicios", action="store_true")
    analizador.add_argument("--locucion-estricta", action="store_true")
    analizador.add_argument("--conteos-estrictos", action="store_true",
                            help="las recomendaciones de conteo pasan a ser errores")
    analizador.add_argument("--sin-aislamiento", action="store_true", help="SymPy en el propio proceso (sólo pruebas)")
    analizador.add_argument("--formato-puente", action="store_true",
                            help="salida para el puente TypeScript (T4): el código de salida sólo refleja la ejecución")
    return analizador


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

    try:
        args = _analizador().parse_args(argv)
    except SystemExit:
        return SALIDA_PUENTE_USO
    if args.formato_puente:
        return _main_puente(args, entrada, salida, errores)
    return _main_normal(args, entrada, salida, errores)


def _politica(args: argparse.Namespace) -> Politica:
    politica = Politica(
        campos_desconocidos=args.campos_desconocidos,
        lote=args.politica_lote,
        desempeno_estricto=args.desempeno_estricto,
        exigir_voz_en_ejercicios=args.exigir_voz_ejercicios,
        exigir_catalogo=not args.sin_catalogo_advertir,
        locucion_estricta=args.locucion_estricta,
        aislamiento=not args.sin_aislamiento,
    )
    return politica.con_conteos_estrictos() if args.conteos_estrictos else politica


def _resumen(informe, errores: TextIO) -> None:
    r = informe.resumen
    print(f"[contrato] errores: {r['errores']} · advertencias: {r['advertencias']} · "
          f"importable: {'sí' if informe.importable else 'no'}", file=errores)


def _main_normal(args: argparse.Namespace, entrada: BinaryIO | None, salida: TextIO, errores: TextIO) -> int:
    ruta_catalogo = args.catalogo or os.environ.get("MENTORIA_CATALOGO_CNEB")
    catalogo = None
    if ruta_catalogo:
        try:
            catalogo = cargar_catalogo(ruta_catalogo)
        except ErrorCatalogo as error:
            print(f"[contrato] catálogo no válido: {error}", file=errores)
            return 2

    crudo = (entrada or sys.stdin.buffer).read(MAX_BYTES_PAQUETE + 1)
    informe = validar_texto_json(crudo, catalogo, _politica(args))
    json.dump(informe.a_dict(), salida, ensure_ascii=False)
    salida.write("\n")
    salida.flush()
    _resumen(informe, errores)
    if any(h.codigo in _CODIGOS_ENTRADA and h.ruta == "$" for h in informe.errores):
        return 2
    return 0 if informe.ok else 1


def _main_puente(args: argparse.Namespace, entrada: BinaryIO | None, salida: TextIO, errores: TextIO) -> int:
    # El puente siempre indica el catálogo por argumento: no se lee del entorno.
    if not args.catalogo:
        print("[contrato] falta --catalogo", file=errores)
        return SALIDA_PUENTE_CATALOGO
    try:
        catalogo = cargar_catalogo(args.catalogo)
    except ErrorCatalogo as error:
        print(f"[contrato] catálogo no válido: {error}", file=errores)
        return SALIDA_PUENTE_CATALOGO

    stdout_original = sys.stdout
    try:
        # Nada que no sea el informe puede llegar a stdout.
        sys.stdout = sys.stderr
        crudo = (entrada or sys.stdin.buffer).read(MAX_BYTES_PAQUETE + 1)
        informe = validar_texto_json(crudo, catalogo, _politica(args))
        documento = json.dumps(informe.a_dict(), ensure_ascii=False)
    except Exception as error:  # falla cerrada: sin informe, código 4
        print(f"[contrato] error interno: {type(error).__name__}", file=errores)
        return SALIDA_PUENTE_INTERNO
    finally:
        sys.stdout = stdout_original
    salida.write(documento)
    salida.write("\n")
    salida.flush()
    _resumen(informe, errores)
    return SALIDA_PUENTE_INFORME


if __name__ == "__main__":
    sys.exit(main())
