"""Contrato JSON v2.2 de los paquetes curriculares y su validación (T3).

Ver `ingesta/CONTRATO_V2_2.md` (especificación campo por campo) y
`ingesta/T3_CLIENT_DECISIONS.md` (decisiones pendientes del cliente).
Reutiliza `verificador` (T1 SymPy, T2 LaTeX y locuciones) sin duplicarlo.
"""

from .catalogo import CatalogoCNEB, ErrorCatalogo, cargar_catalogo, catalogo_desde_dict
from .esquema import VERSION_CONTRATO
from .hallazgos import ADVERTENCIA, ERROR, Hallazgo
from .validar import (
    CONTEOS_POR_DEFECTO,
    InformeValidacion,
    Politica,
    ReglaConteo,
    validar_paquete,
    validar_texto_json,
)

__all__ = [
    "ADVERTENCIA",
    "CONTEOS_POR_DEFECTO",
    "CatalogoCNEB",
    "ERROR",
    "ErrorCatalogo",
    "Hallazgo",
    "InformeValidacion",
    "Politica",
    "ReglaConteo",
    "VERSION_CONTRATO",
    "cargar_catalogo",
    "catalogo_desde_dict",
    "validar_paquete",
    "validar_texto_json",
]
