"""Errores y límites compartidos por todo el verificador.

Cada error lleva un `motivo` legible y SIN contenido del ejercicio: el motivo
viaja hasta el informe de importación y no debe reproducir enunciados.
"""

from __future__ import annotations

from dataclasses import dataclass


class ErrorVerificacion(Exception):
    """Base: cualquier entrada que no se puede verificar con garantías.

    `codigo` es estable y legible por máquina (lo usará el informe de
    importación); `motivo` es la explicación para la persona que corrige.
    """

    codigo = "no_verificable"

    def __init__(self, motivo: str, posicion: int | None = None) -> None:
        super().__init__(motivo)
        self.motivo = motivo
        #: Índice (0-based) en el texto original, cuando se conoce.
        self.posicion = posicion


class ErrorSintaxis(ErrorVerificacion):
    """La entrada no pertenece a la gramática matemática admitida."""

    codigo = "expresion_invalida"


class ErrorLimite(ErrorVerificacion):
    """La entrada supera un límite de tamaño, profundidad, cálculo o tiempo."""

    codigo = "limite_excedido"


class ErrorNoSoportado(ErrorVerificacion):
    """Construcción válida en matemáticas pero que el verificador no cubre."""

    codigo = "no_soportado"


class ErrorMatematico(ErrorVerificacion):
    """La expresión es indefinida (división entre cero, raíz de un negativo…)."""

    codigo = "matematica_indefinida"


# ── Categorías LaTeX (T2) ────────────────────────────────────────────────────
# Heredan de las de T1 para que todo `except` existente siga funcionando.


class ErrorLatexMalFormado(ErrorSintaxis):
    """LaTeX estructuralmente roto: llaves o \\left/\\right desequilibrados,
    argumentos ausentes o vacíos, barra invertida final, enunciado vacío."""

    codigo = "latex_mal_formado"


class ErrorComandoNoAdmitido(ErrorNoSoportado):
    """Comando o construcción LaTeX fuera de la lista blanca."""

    codigo = "comando_no_admitido"


class ErrorHuecoSinResolver(ErrorSintaxis):
    """Queda un hueco de plantilla `{nombre}` sin sustituir, o está mal ubicado."""

    codigo = "hueco_sin_resolver"


class ErrorTextoNoAdmitido(ErrorNoSoportado):
    """`\\text{…}`/`\\mbox{…}` con contenido que no es un conector matemático."""

    codigo = "texto_no_admitido"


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
    #: Enunciados en una cadena de implicaciones.
    max_enunciados_cadena: int = 12
    #: Caracteres de un texto de locución del avatar.
    max_longitud_locucion: int = 2000
