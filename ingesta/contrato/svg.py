"""Comprobación de los campos `grafico_svg` (Anexo 3: < 5 KB, sin scripts ni eventos).

Sólo VALIDA (no genera ni limpia): un SVG que no cumple se rechaza. Se usa una
lista blanca de elementos y se prohíben eventos `on*`, `href`/`xlink:href`,
`url(…)`/`javascript:` en atributos, DTD y entidades. La DTD se rechaza ANTES
de analizar el XML, así que no hay expansión de entidades.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET

MAX_BYTES_SVG = 5120

_ELEMENTOS = frozenset(
    {
        "svg", "g", "path", "line", "polyline", "polygon", "rect", "circle", "ellipse",
        "text", "tspan", "title", "desc", "defs", "marker", "clipPath", "linearGradient",
        "radialGradient", "stop",
    }
)
_RE_PROHIBIDO_CRUDO = re.compile(r"<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|<!\[CDATA\[", re.IGNORECASE)
#: `url(#id)` (marcadores, degradados internos) se admite; cualquier otra URL no.
_RE_VALOR_PELIGROSO = re.compile(
    r"javascript:|vbscript:|data:|expression\s*\(|url\s*\(\s*(?!['\"]?#)", re.IGNORECASE
)


def _local(nombre: str) -> str:
    return nombre.rsplit("}", 1)[-1]


def problemas_svg(texto: str) -> str | None:
    """`None` si el SVG es aceptable; si no, el motivo (sin copiar el contenido)."""
    if len(texto.encode("utf-8")) > MAX_BYTES_SVG:
        return f"el SVG supera {MAX_BYTES_SVG} bytes"
    if _RE_PROHIBIDO_CRUDO.search(texto):
        return "el SVG contiene DTD, entidades, CDATA u hojas de estilo externas"
    try:
        raiz = ET.fromstring(texto)
    except ET.ParseError:
        return "el SVG no es XML bien formado"
    if _local(raiz.tag) != "svg":
        return "el elemento raíz debe ser <svg>"
    for elemento in raiz.iter():
        if not isinstance(elemento.tag, str) or _local(elemento.tag) not in _ELEMENTOS:
            return "el SVG contiene un elemento no admitido"
        for atributo, valor in elemento.attrib.items():
            nombre = _local(atributo).lower()
            if nombre.startswith("on"):
                return "el SVG contiene atributos de evento"
            if nombre == "href":
                return "el SVG contiene referencias (href)"
            if _RE_VALOR_PELIGROSO.search(valor):
                return "el SVG contiene un valor de atributo no admitido"
    return None
