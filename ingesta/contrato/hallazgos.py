"""Hallazgos estructurados de la validación del contrato (errores y advertencias).

Cada hallazgo lleva un código estable, su severidad, una categoría, la ruta
JSON del valor (`$.ejercicios[2].respuesta_correcta`), un mensaje legible y,
cuando es útil y seguro, lo esperado y lo encontrado. El texto de contenido
(enunciados, locuciones, pistas…) NUNCA se copia al informe.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

ERROR = "error"
ADVERTENCIA = "advertencia"

#: Categorías: qué parte del contrato o de la calidad se incumple.
CONTRATO = "contrato"        # estructura, tipos, campos requeridos
CURRICULAR = "curricular"    # nivel, grado, ciclo, rama, competencia, capacidades
CONTENIDO = "contenido"      # LaTeX, locución, matemáticas, plantillas, SVG
CALIDAD = "calidad"          # conteos y recomendaciones pedagógicas

_RE_CLAVE_SIMPLE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_MAX_ENCONTRADO = 80


@dataclass(frozen=True)
class Hallazgo:
    codigo: str
    severidad: str
    categoria: str
    ruta: str
    mensaje: str
    esperado: str | None = None
    encontrado: str | None = None
    #: Referencia a una decisión pendiente del cliente (`T3_CLIENT_DECISIONS.md`).
    decision: str | None = None
    #: Componente que detectó el problema: T1 (SymPy), T2 (LaTeX/locución) o T3.
    origen: str = "T3"

    def a_dict(self) -> dict[str, Any]:
        datos = {
            "codigo": self.codigo,
            "severidad": self.severidad,
            "categoria": self.categoria,
            "ruta": self.ruta,
            "mensaje": self.mensaje,
            "origen": self.origen,
        }
        for nombre in ("esperado", "encontrado", "decision"):
            valor = getattr(self, nombre)
            if valor is not None:
                datos[nombre] = valor
        return datos


def ruta_clave(ruta: str, clave: str) -> str:
    if _RE_CLAVE_SIMPLE.match(clave):
        return f"{ruta}.{clave}"
    seguro = clave[:40].replace("\\", "\\\\").replace('"', '\\"')
    return f'{ruta}["{seguro}"]'


def ruta_indice(ruta: str, indice: int) -> str:
    return f"{ruta}[{indice}]"


def nombre_tipo(valor: Any) -> str:
    """Tipo JSON de un valor, para informar sin copiar su contenido."""
    if valor is None:
        return "null"
    if isinstance(valor, bool):
        return "boolean"
    if isinstance(valor, int):
        return "integer"
    if isinstance(valor, float):
        return "number"
    if isinstance(valor, str):
        return "string"
    if isinstance(valor, list):
        return "array"
    if isinstance(valor, dict):
        return "object"
    return "desconocido"


def valor_seguro(valor: Any) -> str:
    """Representación corta de un valor de metadatos (nunca de contenido)."""
    if isinstance(valor, str):
        texto = valor if len(valor) <= _MAX_ENCONTRADO else valor[: _MAX_ENCONTRADO - 1] + "…"
        return texto
    if valor is None or isinstance(valor, (bool, int)):
        return "null" if valor is None else str(valor).lower() if isinstance(valor, bool) else str(valor)
    return f"<{nombre_tipo(valor)}>"


@dataclass
class Recolector:
    hallazgos: list[Hallazgo] = field(default_factory=list)

    def error(self, codigo: str, categoria: str, ruta: str, mensaje: str, **extra: Any) -> None:
        self.hallazgos.append(Hallazgo(codigo, ERROR, categoria, ruta, mensaje, **extra))

    def aviso(self, codigo: str, categoria: str, ruta: str, mensaje: str, **extra: Any) -> None:
        self.hallazgos.append(Hallazgo(codigo, ADVERTENCIA, categoria, ruta, mensaje, **extra))

    def agregar(self, severidad: str, codigo: str, categoria: str, ruta: str, mensaje: str, **extra: Any) -> None:
        self.hallazgos.append(Hallazgo(codigo, severidad, categoria, ruta, mensaje, **extra))

    def hay_errores_en(self, prefijo: str) -> bool:
        return any(
            h.severidad == ERROR and (h.ruta == prefijo or h.ruta.startswith(prefijo + ".") or h.ruta.startswith(prefijo + "["))
            for h in self.hallazgos
        )
