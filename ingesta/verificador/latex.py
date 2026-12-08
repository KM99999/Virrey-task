"""Conversión RESTRINGIDA de un subconjunto de LaTeX/KaTeX a notación plana.

No es un intérprete de LaTeX: es un traductor de lista blanca. Cada comando que
reconoce tiene una traducción fija a la notación plana que entiende
`normalizar.py`; cualquier otro comando se rechaza. El resultado no se evalúa
aquí: pasa después por el analizador léxico y sintáctico restringido.

Convenciones (sólo cuando el texto contiene una barra invertida):
  · `{` `}` sueltos son AGRUPACIÓN y se traducen a `(` `)`.
  · `\\{` `\\}` y `\\lbrace` `\\rbrace` son las LLAVES DE CONJUNTO.
En notación plana (sin barras invertidas) `{1, 2}` es un conjunto y este módulo
no interviene.

Fuera de alcance de T1 (se rechazan, no se ignoran): `\\text`, `\\mbox`,
`\\implies`, raíces n-ésimas, subíndices, entornos y comandos de formato. El
linter KaTeX completo es la tarea T2.
"""

from __future__ import annotations

from .base import ErrorLimite, ErrorNoSoportado, ErrorSintaxis, Limites

# Comando → traducción directa.
_SIMBOLOS: dict[str, str] = {
    "cdot": "*",
    "times": "*",
    "div": "/",
    "le": "<=",
    "leq": "<=",
    "ge": ">=",
    "geq": ">=",
    "infty": "∞",
    "emptyset": "∅",
    "varnothing": "∅",
    "pi": "pi",
    "cup": "∪",
    "lbrace": "{",
    "rbrace": "}",
    # Espaciado.
    "quad": " ",
    "qquad": " ",
}

# Comandos que no producen nada (sólo ajustan el tamaño del delimitador).
_SIN_EFECTO = frozenset({"left", "right"})

# Comandos de fracción: dos grupos obligatorios.
_FRACCIONES = frozenset({"frac", "dfrac", "tfrac"})

# Escapes de un carácter: `\{` `\}` (llaves de conjunto) y espacios finos.
_ESCAPES: dict[str, str] = {"{": "{", "}": "}", ",": " ", ";": " ", ":": " ", "!": "", " ": " "}


def latex_a_plano(texto: str, limites: Limites | None = None) -> str:
    """Traduce `texto` (subconjunto de LaTeX) a notación plana.

    Lanza `ErrorSintaxis`/`ErrorNoSoportado`/`ErrorLimite` ante cualquier cosa
    fuera de la lista blanca. Nunca evalúa nada.
    """
    lim = limites or Limites()
    if len(texto) > lim.max_longitud:
        raise ErrorLimite(f"la entrada supera {lim.max_longitud} caracteres")
    return _convertir(texto.replace("$", ""), lim, 0)


def _convertir(texto: str, lim: Limites, profundidad: int) -> str:
    if profundidad > lim.max_profundidad:
        raise ErrorLimite("anidamiento LaTeX excesivo")
    salida: list[str] = []
    i, n = 0, len(texto)
    while i < n:
        c = texto[i]
        if c == "\\":
            i = _comando(texto, i + 1, lim, profundidad, salida)
            continue
        if c == "^":
            j = _saltar_espacios(texto, i + 1)
            if j < n and texto[j] == "{":
                grupo, i = _leer_grupo(texto, j)
                salida.append("^(" + _convertir(grupo, lim, profundidad + 1) + ")")
            else:
                salida.append("^")
                i += 1
            continue
        if c == "{":
            salida.append("(")
        elif c == "}":
            salida.append(")")
        elif c in "_&#%~":
            raise ErrorNoSoportado(f"el carácter LaTeX '{c}' no está admitido")
        else:
            salida.append(c)
        i += 1
    return "".join(salida)


def _comando(texto: str, i: int, lim: Limites, profundidad: int, salida: list[str]) -> int:
    """Procesa el comando que empieza en `texto[i]` (tras la barra). Devuelve el nuevo índice."""
    n = len(texto)
    if i >= n:
        raise ErrorSintaxis("barra invertida al final de la entrada")
    if not texto[i].isalpha():
        simbolo = texto[i]
        if simbolo in _ESCAPES:
            salida.append(_ESCAPES[simbolo])
            return i + 1
        raise ErrorNoSoportado(f"el escape LaTeX '\\{simbolo}' no está admitido")

    j = i
    while j < n and texto[j].isalpha():
        j += 1
    nombre = texto[i:j]

    if nombre in _SIMBOLOS:
        salida.append(" " + _SIMBOLOS[nombre] + " ")
        return j
    if nombre in _SIN_EFECTO:
        return j
    if nombre in _FRACCIONES:
        num, j = _leer_grupo(texto, _saltar_espacios(texto, j))
        den, j = _leer_grupo(texto, _saltar_espacios(texto, j))
        salida.append(
            "(("
            + _convertir(num, lim, profundidad + 1)
            + ")/("
            + _convertir(den, lim, profundidad + 1)
            + "))"
        )
        return j
    if nombre == "sqrt":
        k = _saltar_espacios(texto, j)
        if k < n and texto[k] == "[":
            raise ErrorNoSoportado("la raíz n-ésima no está admitida")
        radicando, j = _leer_grupo(texto, k)
        salida.append(" sqrt(" + _convertir(radicando, lim, profundidad + 1) + ")")
        return j
    if nombre == "mathbb":
        grupo, j = _leer_grupo(texto, _saltar_espacios(texto, j))
        if grupo.strip() != "R":
            raise ErrorNoSoportado("sólo se admite \\mathbb{R}")
        salida.append(" ℝ ")
        return j
    raise ErrorNoSoportado(f"el comando LaTeX '\\{nombre}' no está admitido")


def _saltar_espacios(texto: str, i: int) -> int:
    while i < len(texto) and texto[i].isspace():
        i += 1
    return i


def _leer_grupo(texto: str, i: int) -> tuple[str, int]:
    """Lee `{...}` a partir de `texto[i]` respetando anidamiento y escapes."""
    if i >= len(texto) or texto[i] != "{":
        raise ErrorNoSoportado("el argumento de un comando LaTeX debe ir entre llaves")
    nivel = 0
    j = i
    while j < len(texto):
        c = texto[j]
        if c == "\\" and j + 1 < len(texto) and texto[j + 1] in "{}":
            j += 2
            continue
        if c == "{":
            nivel += 1
        elif c == "}":
            nivel -= 1
            if nivel == 0:
                return texto[i + 1 : j], j + 1
        j += 1
    raise ErrorSintaxis("llave sin cerrar en LaTeX")
