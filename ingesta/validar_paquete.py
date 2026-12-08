"""Punto de entrada del validador para el puente TypeScript (T4).

Se ejecuta SIEMPRE en modo aislado:

    python -I -X utf8 ingesta/validar_paquete.py --formato-puente --catalogo=RUTA [opciones]

Por qué este archivo existe: `python -I` (aislado) ignora las variables
`PYTHON*`, el directorio de usuario de site-packages, el directorio actual y
también el directorio del propio script, así que `python -I -m contrato.cli`
no encuentra los paquetes `contrato` y `verificador`. En vez de desactivar el
aislamiento, este lanzador AÑADE AL FINAL de `sys.path` una única ruta fija y
de confianza: la carpeta `ingesta/` donde está él mismo (deducida de
`__file__`, nunca de una entrada, del entorno ni del directorio actual). Al ir
al final, no puede sustituir a ningún módulo de la biblioteca estándar ni de
las dependencias instaladas.

Los procesos hijo de `multiprocessing` (aislamiento de SymPy en T1) heredan
`-I` y esta misma `sys.path`, porque el método `spawn` la transmite.
"""

from __future__ import annotations

import sys
from pathlib import Path

_INGESTA = str(Path(__file__).resolve().parent)

if _INGESTA not in sys.path:
    sys.path.append(_INGESTA)

from contrato.cli import main  # noqa: E402  (tras fijar la ruta)

if __name__ == "__main__":
    sys.exit(main())
