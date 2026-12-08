"""Errores y límites compartidos por todo el verificador.

Cada error lleva un `motivo` legible y SIN contenido del ejercicio: el motivo
viaja hasta el informe de importación y no debe reproducir enunciados.
"""

from __future__ import annotations

from dataclasses import dataclass


class ErrorVerificacion(Exception):
    """Base: cualquier entrada que no se puede verificar con garantías."""

    def __init__(self, motivo: str) -> None:
        super().__init__(motivo)
        self.motivo = motivo


class ErrorSintaxis(ErrorVerificacion):
    """La entrada no pertenece a la gramática matemática admitida."""


class ErrorLimite(ErrorVerificacion):
    """La entrada supera un límite de tamaño, profundidad, cálculo o tiempo."""


class ErrorNoSoportado(ErrorVerificacion):
    """Construcción válida en matemáticas pero que el verificador no cubre."""


class ErrorMatematico(ErrorVerificacion):
    """La expresión es indefinida (división entre cero, raíz de un negativo…)."""


@dataclass(frozen=True)
class Limites:
    """Límites configurables. Los valores por defecto son conservadores."""

    #: Caracteres por enunciado o respuesta.
    max_longitud: int = 500
    #: Fichas léxicas por enunciado o respuesta.
    max_tokens: int = 400
    #: Anidamiento de paréntesis, potencias y signos.
    max_profundidad: int = 25
    #: Dígitos de un literal numérico.
    max_digitos: int = 30
    #: Valor absoluto de un exponente numérico.
    max_exponente: int = 100
    #: Dígitos estimados del resultado de una potencia numérica.
    max_digitos_resultado: int = 400
    #: Combinaciones de una plantilla (producto cartesiano completo).
    max_combinaciones: int = 1000
    #: Valores declarados por variable de plantilla.
    max_valores_por_variable: int = 100
    #: Variables declaradas por plantilla.
    max_variables: int = 8
    #: Segundos de cálculo por ejercicio (sólo con aislamiento de proceso).
    tiempo_maximo_s: float = 10.0
