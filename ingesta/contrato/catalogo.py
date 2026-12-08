"""Catálogo CNEB (MINEDU) suministrado por el cliente.

El catálogo NO se incluye en el repositorio: se carga en tiempo de ejecución
desde una ruta local (`--catalogo` o la variable `MENTORIA_CATALOGO_CNEB`). Su
estructura se valida de forma estricta; un catálogo mal formado se rechaza
(no se valida un paquete contra un catálogo dudoso).

Las comparaciones contra el catálogo son EXACTAS. `clave_diagnostico` sólo
sirve para explicar una diferencia de redacción (mayúsculas, tildes,
espacios, punto final); nunca para aprobar un nombre que no coincide.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any

MAX_BYTES_CATALOGO = 1024 * 1024
_RE_PARENTESIS = re.compile(r"\s*\(.*\)\s*$")


class ErrorCatalogo(Exception):
    """El catálogo no se puede leer o no tiene la estructura esperada."""


@dataclass(frozen=True)
class Competencia:
    id: str
    nombre: str
    #: Ramas afines tal como figuran (`"Trigonometría (funciones trigonométricas)"`).
    ramas_afines: tuple[str, ...]
    capacidades: tuple[str, ...]
    desempenos_por_grado: dict[str, tuple[str, ...]]

    @property
    def ramas_base(self) -> frozenset[str]:
        """Ramas sin la acotación entre paréntesis: `Trigonometría`."""
        return frozenset(_RE_PARENTESIS.sub("", r) for r in self.ramas_afines)


@dataclass(frozen=True)
class CatalogoCNEB:
    marco_curricular: str
    nivel: str
    #: grado (`"1.º Grado"`) → ciclo (`"Ciclo VI"`).
    ciclo_por_grado: dict[str, str]
    competencias: tuple[Competencia, ...]

    @property
    def etapa(self) -> str:
        """`"Educación Secundaria"` → `"Secundaria"` (valor de `unidad.etapa`)."""
        return self.nivel.removeprefix("Educación ").strip()

    def competencia(self, nombre: str) -> Competencia | None:
        return next((c for c in self.competencias if c.nombre == nombre), None)

    def competencia_parecida(self, nombre: str) -> Competencia | None:
        clave = clave_diagnostico(nombre)
        return next((c for c in self.competencias if clave_diagnostico(c.nombre) == clave), None)

    def competencia_de_capacidad(self, capacidad: str) -> Competencia | None:
        return next((c for c in self.competencias if capacidad in c.capacidades), None)


def clave_diagnostico(texto: str) -> str:
    """Forma de comparación SÓLO para diagnosticar una diferencia de redacción."""
    sin_tildes = "".join(
        c for c in unicodedata.normalize("NFKD", texto) if not unicodedata.combining(c)
    )
    return " ".join(sin_tildes.casefold().split()).rstrip(" .")


def _texto(valor: Any, donde: str) -> str:
    if not isinstance(valor, str) or not valor.strip():
        raise ErrorCatalogo(f"{donde}: se esperaba un texto no vacío")
    return valor


def _lista_textos(valor: Any, donde: str) -> tuple[str, ...]:
    if not isinstance(valor, list) or not valor:
        raise ErrorCatalogo(f"{donde}: se esperaba una lista no vacía")
    textos = tuple(_texto(v, donde) for v in valor)
    if len(set(textos)) != len(textos):
        raise ErrorCatalogo(f"{donde}: elementos repetidos")
    return textos


def catalogo_desde_dict(datos: Any) -> CatalogoCNEB:
    if not isinstance(datos, dict):
        raise ErrorCatalogo("el catálogo debe ser un objeto JSON")
    marco = _texto(datos.get("marco_curricular"), "marco_curricular")
    nivel = _texto(datos.get("nivel"), "nivel")
    ciclos = datos.get("ciclos")
    if not isinstance(ciclos, dict) or not ciclos:
        raise ErrorCatalogo("ciclos: se esperaba un objeto no vacío")
    ciclo_por_grado: dict[str, str] = {}
    for ciclo, grados in ciclos.items():
        for grado in _lista_textos(grados, f"ciclos.{ciclo}"):
            if grado in ciclo_por_grado:
                raise ErrorCatalogo(f"el grado {grado!r} figura en dos ciclos")
            ciclo_por_grado[grado] = _texto(ciclo, "ciclos")
    competencias_crudas = datos.get("competencias")
    if not isinstance(competencias_crudas, list) or not competencias_crudas:
        raise ErrorCatalogo("competencias: se esperaba una lista no vacía")
    competencias: list[Competencia] = []
    for i, comp in enumerate(competencias_crudas):
        donde = f"competencias[{i}]"
        if not isinstance(comp, dict):
            raise ErrorCatalogo(f"{donde}: se esperaba un objeto")
        desempenos = comp.get("desempenos_referenciales_por_grado")
        if not isinstance(desempenos, dict):
            raise ErrorCatalogo(f"{donde}.desempenos_referenciales_por_grado: se esperaba un objeto")
        por_grado = {
            _texto(g, donde): _lista_textos(lista, f"{donde}.desempenos[{g}]") for g, lista in desempenos.items()
        }
        competencias.append(
            Competencia(
                id=_texto(comp.get("id"), f"{donde}.id"),
                nombre=_texto(comp.get("nombre"), f"{donde}.nombre"),
                ramas_afines=_lista_textos(comp.get("ramas_afines"), f"{donde}.ramas_afines"),
                capacidades=_lista_textos(comp.get("capacidades"), f"{donde}.capacidades"),
                desempenos_por_grado=por_grado,
            )
        )
    nombres = [c.nombre for c in competencias]
    ids = [c.id for c in competencias]
    if len(set(nombres)) != len(nombres) or len(set(ids)) != len(ids):
        raise ErrorCatalogo("competencias repetidas")
    return CatalogoCNEB(marco, nivel, ciclo_por_grado, tuple(competencias))


def cargar_catalogo(ruta: str | Path) -> CatalogoCNEB:
    """Lee y valida el catálogo desde un archivo local (sólo lectura)."""
    camino = Path(ruta)
    try:
        if camino.stat().st_size > MAX_BYTES_CATALOGO:
            raise ErrorCatalogo("el catálogo supera 1 MiB")
        datos = json.loads(camino.read_text(encoding="utf-8"))
    except OSError:
        raise ErrorCatalogo("no se pudo leer el catálogo") from None
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise ErrorCatalogo("el catálogo no es JSON UTF-8 válido") from None
    return catalogo_desde_dict(datos)
