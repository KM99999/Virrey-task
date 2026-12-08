"""Verificador matemático independiente (Python 3.12 + SymPy 1.14.0).

Verifica ejercicios y plantillas de los paquetes curriculares sin confiar en las
respuestas ni en el campo `verificado_sympy` que traiga el paquete. Ver
`ingesta/README.md` para el contrato de entrada/salida y el modelo de seguridad.
"""

from .base import (
    ErrorLimite,
    ErrorMatematico,
    ErrorNoSoportado,
    ErrorSintaxis,
    ErrorVerificacion,
    Limites,
)
from .normalizar import analizar_enunciado, analizar_respuesta, coinciden, formatear
from .verificar import Resultado, ejecutar_con_limite, verificar_ejercicio, verificar_lote

__version__ = "0.1.0"

__all__ = [
    "ErrorLimite",
    "ErrorMatematico",
    "ErrorNoSoportado",
    "ErrorSintaxis",
    "ErrorVerificacion",
    "Limites",
    "Resultado",
    "analizar_enunciado",
    "analizar_respuesta",
    "coinciden",
    "ejecutar_con_limite",
    "formatear",
    "verificar_ejercicio",
    "verificar_lote",
]
