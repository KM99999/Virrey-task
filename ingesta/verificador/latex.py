"""LaTeX/KaTeX restringido: comprobación estructural, normalización, huecos de
plantilla, cadenas de implicaciones y validación de la locución del avatar.

No es un intérprete de LaTeX: es un traductor de LISTA BLANCA. Cada comando que
reconoce tiene una traducción fija a la notación plana que entiende
`normalizar.py`; cualquier otro comando se rechaza. Nada se evalúa aquí: el
resultado pasa después por el analizador léxico y sintáctico restringido.

Convenciones (sólo cuando el texto contiene una barra invertida):
  · `{` `}` sueltos son AGRUPACIÓN y se traducen a `(` `)`.
  · `\\{` `\\}` y `\\lbrace` `\\rbrace` son las LLAVES DE CONJUNTO.
En notación plana (sin barras invertidas) `{1, 2}` es un conjunto.

Huecos de plantilla: `{nombre}` (letra inicial, hasta 16 caracteres) es un HUECO
salvo que sea el argumento de un comando (`\\frac{x}{2}`, `\\sqrt{x}`, `^{x}`,
`}{x}`). Dentro de un comando, un hueco se escribe con doble llave:
`\\frac{x}{{a}}`.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Mapping

from .base import (
    ErrorComandoNoAdmitido,
    ErrorHuecoSinResolver,
    ErrorLatexMalFormado,
    ErrorLimite,
    ErrorTextoNoAdmitido,
    ErrorVerificacion,
    Limites,
)

# ── Lista blanca ─────────────────────────────────────────────────────────────

# Comando → traducción directa a notación plana.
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

# Texto dentro de una fórmula: sólo conectores con significado matemático.
_TEXTO = frozenset({"text", "mbox"})
_CONECTORES_TEXTO = {"o": " o ", "ó": " o "}
_RE_TEXTO_PLANO = re.compile(r"^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ ]*$")

# Implicación: separa enunciados (sólo en cadenas, nunca dentro de uno).
_IMPLICACIONES = frozenset({"implies", "Rightarrow", "Longrightarrow"})

# Escapes de un carácter: `\{` `\}` (llaves de conjunto) y espacios finos.
_ESCAPES: dict[str, str] = {"{": "{", "}": "}", ",": " ", ";": " ", ":": " ", "!": "", " ": " "}

#: Todos los comandos con nombre que se aceptan en una fórmula.
COMANDOS_ADMITIDOS = frozenset(
    set(_SIMBOLOS) | _SIN_EFECTO | _FRACCIONES | _TEXTO | _IMPLICACIONES | {"sqrt", "mathbb"}
)

# Alias → forma canónica (para `normalizar_latex`).
_CANONICO = {
    "dfrac": "frac",
    "tfrac": "frac",
    "leq": "le",
    "geq": "ge",
    "varnothing": "emptyset",
    "mbox": "text",
    "Rightarrow": "implies",
    "Longrightarrow": "implies",
}

# ── Huecos de plantilla ──────────────────────────────────────────────────────

_RE_HUECO = re.compile(r"\{([a-z][a-z0-9_]{0,15})\}")
#: Nombres que nunca son huecos (palabras de la gramática).
NOMBRES_RESERVADOS = frozenset({"pi", "sqrt", "raiz", "inf", "o"})
_RE_VALOR_SEGURO = re.compile(r"^[0-9a-z/+\-*^(). ]{1,120}$")


@dataclass(frozen=True)
class Hueco:
    nombre: str
    inicio: int
    fin: int
    #: ¿Está como argumento de un comando (`\frac{a}…`) en vez de suelto?
    es_argumento: bool


_CON_ARGUMENTOS = _FRACCIONES | _TEXTO | {"sqrt", "mathbb"}


def _es_argumento_de_comando(texto: str, inicio: int) -> bool:
    """¿La llave en `texto[inicio]` abre el argumento de un comando?

    Sólo en LaTeX (sin barra invertida no hay comandos). Cuenta como argumento
    lo que sigue a `^`/`_`, a `}` (segundo argumento de `\\frac`) o a un comando
    que toma argumentos (`\\frac`, `\\sqrt`, `\\text`…), con espacios opcionales.
    """
    if "\\" not in texto:
        return False
    j = inicio - 1
    while j >= 0 and texto[j] == " ":
        j -= 1
    if j < 0:
        return False
    if texto[j] in "}^_":
        return True
    k = j
    while k >= 0 and texto[k].isalpha():
        k -= 1
    return k < j and k >= 0 and texto[k] == "\\" and texto[k + 1 : j + 1] in _CON_ARGUMENTOS


def ubicar_huecos(texto: str) -> list[Hueco]:
    """Todos los `{nombre}` del texto, indicando si son argumento de comando."""
    huecos = []
    for m in _RE_HUECO.finditer(texto):
        if m.group(1) in NOMBRES_RESERVADOS:
            continue
        if m.start() > 0 and texto[m.start() - 1] == "\\":
            continue  # `\{a\}` es una llave de conjunto escapada, no un hueco
        huecos.append(Hueco(m.group(1), m.start(), m.end(), _es_argumento_de_comando(texto, m.start())))
    return huecos


def huecos_sueltos(texto: str) -> list[str]:
    """Nombres de los huecos que quedan por sustituir (no argumentos de comando)."""
    return [h.nombre for h in ubicar_huecos(texto) if not h.es_argumento]


def _tras_circunflejo(texto: str, inicio: int) -> bool:
    """¿La llave en `texto[inicio]` sigue a `^` (con espacios opcionales)?"""
    j = inicio - 1
    while j >= 0 and texto[j] == " ":
        j -= 1
    return j >= 0 and texto[j] == "^"


def comprobar_sin_huecos(texto: str) -> None:
    """Falla si queda un hueco `{nombre}` sin sustituir.

    `^{x}` es siempre un EXPONENTE, también en notación plana (`2^{x} = 8`):
    cuando se llega aquí, los huecos declarados de una plantilla ya se
    sustituyeron y los no declarados ya se rechazaron (`hueco_no_declarado`).
    """
    pendientes = [h for h in ubicar_huecos(texto) if not h.es_argumento and not _tras_circunflejo(texto, h.inicio)]
    if pendientes:
        primero = pendientes[0]
        raise ErrorHuecoSinResolver(
            "queda un hueco de plantilla sin sustituir: {" + primero.nombre + "}",
            posicion=primero.inicio,
        )


def sustituir_huecos(texto: str, valores: Mapping[str, str]) -> str:
    """Sustituye los huecos SUELTOS declarados por su valor, entre paréntesis.

    Los valores ya vienen en forma canónica (números, fracciones, `sqrt(2)`,
    `pi`); se comprueban contra un patrón conservador y, después, el texto
    resultante pasa entero por el analizador restringido. Un hueco declarado
    que aparece como argumento de comando (`\\frac{a}{2}`) es un error
    explícito: debe escribirse `\\frac{{a}}{2}`.
    """
    salida: list[str] = []
    ultimo = 0
    for hueco in ubicar_huecos(texto):
        if hueco.nombre not in valores:
            continue
        if hueco.es_argumento:
            raise ErrorHuecoSinResolver(
                "el hueco {" + hueco.nombre + "} es el argumento de un comando LaTeX: "
                "escríbalo con doble llave, p. ej. \\frac{x}{{" + hueco.nombre + "}}",
                posicion=hueco.inicio,
            )
        valor = valores[hueco.nombre]
        if not _RE_VALOR_SEGURO.match(valor):
            raise ErrorHuecoSinResolver("valor de plantilla con caracteres no admitidos")
        salida.append(texto[ultimo : hueco.inicio])
        salida.append(f"({valor})")
        ultimo = hueco.fin
    salida.append(texto[ultimo:])
    return "".join(salida)


# ── Estructura ───────────────────────────────────────────────────────────────


def comprobar_estructura(texto: str) -> None:
    r"""Llaves de agrupación, llaves de conjunto y \left/\right equilibrados.

    Agrupación `{ }` y conjunto `\{ \}` / `\lbrace \rbrace` comparten UNA pila:
    no pueden cruzarse (`{\{ 1 }\}` es mal formado).
    """
    pila: list[str] = []
    izquierdos = 0
    i, n = 0, len(texto)

    def cerrar(tipo: str, posicion: int) -> None:
        if not pila:
            raise ErrorLatexMalFormado(
                "llave de cierre sin abrir" if tipo == "g" else "llave de conjunto \\} sin abrir",
                posicion=posicion,
            )
        if pila[-1] != tipo:
            raise ErrorLatexMalFormado("llaves de agrupación y de conjunto cruzadas", posicion=posicion)
        pila.pop()

    while i < n:
        c = texto[i]
        if c == "\\":
            if i + 1 >= n:
                raise ErrorLatexMalFormado("barra invertida al final de la fórmula", posicion=i)
            siguiente = texto[i + 1]
            if siguiente in "{}":
                pila.append("c") if siguiente == "{" else cerrar("c", i)
                i += 2
                continue
            j = i + 1
            while j < n and texto[j].isalpha():
                j += 1
            nombre = texto[i + 1 : j]
            if nombre == "lbrace":
                pila.append("c")
            elif nombre == "rbrace":
                cerrar("c", i)
            elif nombre == "left":
                izquierdos += 1
            elif nombre == "right":
                izquierdos -= 1
                if izquierdos < 0:
                    raise ErrorLatexMalFormado("\\right sin \\left previo", posicion=i)
            i = max(j, i + 2)
            continue
        if c == "{":
            pila.append("g")
        elif c == "}":
            cerrar("g", i)
        i += 1
    if pila:
        raise ErrorLatexMalFormado(
            "llave sin cerrar" if pila[-1] == "g" else "llave de conjunto (\\{ o \\lbrace) sin cerrar"
        )
    if izquierdos:
        raise ErrorLatexMalFormado("\\left sin su \\right")


# ── Conversión a notación plana ─────────────────────────────────────────────


def exponentes_a_parentesis(texto: str) -> str:
    """En notación PLANA, `^{…}` es un exponente agrupado: `x^{2a}` → `x^(2a)`.

    Tras `^` una llave nunca abre un conjunto, así que la conversión no es
    ambigua. El resto de llaves no se toca (`{1, 2}` sigue siendo un conjunto).
    Unas llaves desequilibradas se dejan tal cual: el analizador las rechaza.
    """
    if "^" not in texto or "{" not in texto:
        return texto
    caracteres = list(texto)
    pila: list[tuple[int, bool]] = []  # (posición de la llave, ¿es de exponente?)
    for i, c in enumerate(caracteres):
        if c == "{":
            pila.append((i, _tras_circunflejo(texto, i)))
        elif c == "}" and pila:
            abre, es_exponente = pila.pop()
            if es_exponente:
                caracteres[abre], caracteres[i] = "(", ")"
    return "".join(caracteres)


def latex_a_plano(texto: str, limites: Limites | None = None) -> str:
    """Traduce `texto` (subconjunto de LaTeX) a notación plana.

    Lanza errores tipificados (`latex_mal_formado`, `comando_no_admitido`,
    `texto_no_admitido`, `limite_excedido`) ante cualquier cosa fuera de la
    lista blanca. Nunca evalúa nada.
    """
    lim = limites or Limites()
    if len(texto) > lim.max_longitud:
        raise ErrorLimite(f"la entrada supera {lim.max_longitud} caracteres")
    texto = texto.replace("$", "")
    comprobar_estructura(texto)
    return _convertir(texto, lim, 0)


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
                grupo, i = _leer_grupo(texto, j, "^")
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
            raise ErrorComandoNoAdmitido(f"el carácter LaTeX '{c}' no está admitido", posicion=i)
        else:
            salida.append(c)
        i += 1
    return "".join(salida)


def _comando(texto: str, i: int, lim: Limites, profundidad: int, salida: list[str]) -> int:
    """Procesa el comando que empieza en `texto[i]` (tras la barra). Devuelve el nuevo índice."""
    n = len(texto)
    if i >= n:
        raise ErrorLatexMalFormado("barra invertida al final de la fórmula", posicion=i - 1)
    if not texto[i].isalpha():
        simbolo = texto[i]
        if simbolo in _ESCAPES:
            salida.append(_ESCAPES[simbolo])
            return i + 1
        raise ErrorComandoNoAdmitido(f"el escape LaTeX '\\{simbolo}' no está admitido", posicion=i - 1)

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
        num, j = _leer_grupo(texto, _saltar_espacios(texto, j), nombre)
        den, j = _leer_grupo(texto, _saltar_espacios(texto, j), nombre)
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
            raise ErrorComandoNoAdmitido("la raíz n-ésima no está admitida", posicion=i - 1)
        radicando, j = _leer_grupo(texto, k, nombre)
        salida.append(" sqrt(" + _convertir(radicando, lim, profundidad + 1) + ")")
        return j
    if nombre == "mathbb":
        grupo, j = _leer_grupo(texto, _saltar_espacios(texto, j), nombre)
        if grupo.strip() != "R":
            raise ErrorComandoNoAdmitido("sólo se admite \\mathbb{R}", posicion=i - 1)
        salida.append(" ℝ ")
        return j
    if nombre in _TEXTO:
        contenido, j = _leer_grupo(texto, _saltar_espacios(texto, j), nombre, vacio_valido=True)
        salida.append(_texto_en_formula(contenido, i - 1))
        return j
    if nombre in _IMPLICACIONES:
        raise ErrorComandoNoAdmitido(
            f"\\{nombre} separa enunciados: sólo se admite en una cadena de implicaciones",
            posicion=i - 1,
        )
    raise ErrorComandoNoAdmitido(f"el comando LaTeX '\\{nombre}' no está admitido", posicion=i - 1)


def _texto_en_formula(contenido: str, posicion: int) -> str:
    """`\\text{…}`: sólo conectores matemáticos («o») o vacío; lo demás, a la locución."""
    if not _RE_TEXTO_PLANO.match(contenido):
        raise ErrorTextoNoAdmitido(
            "\\text/\\mbox sólo admite letras y espacios (sin comandos ni símbolos)",
            posicion=posicion,
        )
    palabra = contenido.strip().lower()
    if not palabra:
        return " "
    if palabra in _CONECTORES_TEXTO:
        return _CONECTORES_TEXTO[palabra]
    raise ErrorTextoNoAdmitido(
        "texto no matemático dentro de una fórmula: sólo se admite el conector «o»; "
        "las explicaciones van en la locución",
        posicion=posicion,
    )


def _saltar_espacios(texto: str, i: int) -> int:
    while i < len(texto) and texto[i].isspace():
        i += 1
    return i


def _leer_grupo(texto: str, i: int, comando: str, vacio_valido: bool = False) -> tuple[str, int]:
    """Lee `{...}` a partir de `texto[i]` respetando anidamiento y escapes."""
    if i >= len(texto) or texto[i] in "}":
        raise ErrorLatexMalFormado(f"a \\{comando} le falta un argumento", posicion=i)
    if texto[i] != "{":
        raise ErrorComandoNoAdmitido(
            f"el argumento de \\{comando} debe ir entre llaves (forma abreviada no admitida)",
            posicion=i,
        )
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
                contenido = texto[i + 1 : j]
                if not contenido.strip() and not vacio_valido:
                    raise ErrorLatexMalFormado(f"argumento vacío en \\{comando}", posicion=i)
                return contenido, j + 1
        j += 1
    raise ErrorLatexMalFormado("llave sin cerrar en LaTeX", posicion=i)


# ── Normalización canónica ──────────────────────────────────────────────────

_RE_COMANDO = re.compile(r"\\([A-Za-z]+)")


def normalizar_latex(texto: str, limites: Limites | None = None) -> str:
    """Forma canónica de una fórmula ya validada estructuralmente.

    Unifica alias (`\\dfrac`/`\\tfrac`→`\\frac`, `\\leq`→`\\le`, `\\geq`→`\\ge`,
    `\\lbrace`/`\\rbrace`→`\\{`/`\\}`, `\\mbox`→`\\text`, `\\varnothing`→
    `\\emptyset`, `\\Rightarrow`/`\\Longrightarrow`→`\\implies`), quita `$` y
    compacta los espacios. No cambia el significado ni el aspecto matemático.
    """
    lim = limites or Limites()
    if len(texto) > lim.max_longitud:
        raise ErrorLimite(f"la entrada supera {lim.max_longitud} caracteres")
    texto = texto.replace("$", "")
    comprobar_estructura(texto)

    def canonico(m: re.Match[str]) -> str:
        nombre = m.group(1)
        if nombre not in COMANDOS_ADMITIDOS:
            raise ErrorComandoNoAdmitido(f"el comando LaTeX '\\{nombre}' no está admitido", posicion=m.start())
        if nombre == "lbrace":
            return "\\{"
        if nombre == "rbrace":
            return "\\}"
        return "\\" + _CANONICO.get(nombre, nombre)

    texto = _RE_COMANDO.sub(canonico, texto)
    return re.sub(r"\s+", " ", texto).strip()


# ── Cadenas de implicaciones ────────────────────────────────────────────────


@dataclass(frozen=True)
class Enunciado:
    texto: str
    #: Índice del comienzo del enunciado en el texto original.
    inicio: int


def dividir_implicaciones(texto: str, limites: Limites | None = None) -> list[Enunciado]:
    """Parte una fórmula por `\\implies` (y alias, y `⇒`) de nivel superior.

    Un enunciado vacío (`\\implies` al principio, al final o dos seguidos) es
    `latex_mal_formado`. Sin implicaciones devuelve un único enunciado.
    """
    lim = limites or Limites()
    if not isinstance(texto, str):
        raise ErrorLatexMalFormado("la fórmula debe ser un texto")
    if len(texto) > lim.max_longitud:
        raise ErrorLimite(f"la entrada supera {lim.max_longitud} caracteres")
    comprobar_estructura(texto.replace("$", ""))

    cortes: list[tuple[int, int]] = []
    nivel = 0
    i, n = 0, len(texto)
    while i < n:
        c = texto[i]
        if c == "\\" and i + 1 < n and texto[i + 1] in "{}":
            i += 2
            continue
        if c == "\\":
            j = i + 1
            while j < n and texto[j].isalpha():
                j += 1
            if texto[i + 1 : j] in _IMPLICACIONES:
                if nivel != 0:
                    raise ErrorLatexMalFormado("\\implies dentro de un grupo de llaves", posicion=i)
                cortes.append((i, j))
            i = max(j, i + 1)
            continue
        if c == "⇒":
            if nivel != 0:
                raise ErrorLatexMalFormado("⇒ dentro de un grupo de llaves", posicion=i)
            cortes.append((i, i + 1))
        elif c == "{":
            nivel += 1
        elif c == "}":
            nivel -= 1
        i += 1

    enunciados: list[Enunciado] = []
    inicio = 0
    for desde, hasta in [*cortes, (n, n)]:
        trozo = texto[inicio:desde]
        if not trozo.replace("$", "").strip():
            raise ErrorLatexMalFormado(
                f"enunciado vacío en la cadena de implicaciones (posición {len(enunciados) + 1})",
                posicion=inicio,
            )
        enunciados.append(Enunciado(trozo.strip(), inicio))
        inicio = hasta
    if len(enunciados) > lim.max_enunciados_cadena:
        raise ErrorLimite(f"la cadena supera {lim.max_enunciados_cadena} enunciados")
    return enunciados


# ── Informe de validación de una fórmula ────────────────────────────────────


@dataclass
class InformeLatex:
    ok: bool
    normalizado: str | None
    errores: list[dict] = field(default_factory=list)


def error_a_dict(error: ErrorVerificacion) -> dict:
    datos = {"codigo": error.codigo, "motivo": error.motivo}
    if error.posicion is not None:
        datos["posicion"] = error.posicion
    return datos


def validar_latex(texto: str, limites: Limites | None = None) -> InformeLatex:
    """Valida una fórmula (sin huecos pendientes) y devuelve su forma canónica.

    Comprueba estructura, lista blanca de comandos, `\\text` y huecos; no
    resuelve nada matemáticamente (eso lo hace `verificar_cadena`).
    """
    lim = limites or Limites()
    try:
        if not isinstance(texto, str) or not texto.strip():
            raise ErrorLatexMalFormado("fórmula vacía")
        normalizado = normalizar_latex(texto, lim)
        comprobar_sin_huecos(texto)
        for enunciado in dividir_implicaciones(texto, lim):
            latex_a_plano(enunciado.texto, lim)
        return InformeLatex(True, normalizado)
    except ErrorVerificacion as error:
        return InformeLatex(False, None, [error_a_dict(error)])


# ── Locución del avatar ─────────────────────────────────────────────────────


@dataclass
class InformeLocucion:
    ok: bool
    errores: list[dict] = field(default_factory=list)
    avisos: list[dict] = field(default_factory=list)


_RE_COMANDO_LOCUCION = re.compile(r"\\[A-Za-z]+|\\[^A-Za-z\s]")
_RE_SUPER_SUB = re.compile(r"[\^_]")
_RE_NOTACION = re.compile(r"[=<>+*/√²³^]|\d[a-zA-Z]\b")
_RE_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def validar_locucion(
    texto: object,
    huecos: frozenset[str] | set[str] = frozenset(),
    limites: Limites | None = None,
    estricto: bool = False,
) -> InformeLocucion:
    """El guion del avatar es español hablado: CERO marcado LaTeX.

    Errores (`latex_en_locucion`): comandos `\\…`, `$`, llaves (salvo huecos de
    plantilla declarados en `huecos`), `^` y `_`. También texto vacío, caracteres
    de control o exceso de longitud.

    Avisos (`notacion_en_locucion`, no bloquean salvo `estricto=True`):
    símbolos matemáticos sueltos (`=`, `+`, `/`, `2x`…) que el TTS leería
    literalmente. La puntuación ordinaria (`. , ; : ¿ ? ¡ ! ( ) - « » " ' … %`)
    es válida.
    """
    lim = limites or Limites()
    errores: list[dict] = []
    avisos: list[dict] = []
    if not isinstance(texto, str) or not texto.strip():
        return InformeLocucion(False, [{"codigo": "locucion_vacia", "motivo": "la locución está vacía"}])
    if len(texto) > lim.max_longitud_locucion:
        return InformeLocucion(
            False,
            [{"codigo": "limite_excedido", "motivo": f"la locución supera {lim.max_longitud_locucion} caracteres"}],
        )
    if (m := _RE_CONTROL.search(texto)) is not None:
        errores.append({"codigo": "caracter_no_admitido", "motivo": "carácter de control", "posicion": m.start()})

    def latex(motivo: str, posicion: int) -> None:
        errores.append({"codigo": "latex_en_locucion", "motivo": motivo, "posicion": posicion})

    if (m := _RE_COMANDO_LOCUCION.search(texto)) is not None:
        latex("comando LaTeX en la locución: la fórmula va en formula_katex", m.start())
    if (posicion := texto.find("$")) >= 0:
        latex("delimitador $ de LaTeX en la locución", posicion)
    # Llaves: sólo se toleran los huecos declarados `{nombre}` (se tapan con
    # espacios de la misma longitud para conservar las posiciones).
    sin_huecos = _RE_HUECO.sub(lambda m: " " * len(m.group(0)) if m.group(1) in huecos else m.group(0), texto)
    for indice, c in enumerate(sin_huecos):
        if c in "{}":
            latex("llaves en la locución (marcado LaTeX o hueco no declarado)", indice)
            break
    if (m := _RE_SUPER_SUB.search(texto)) is not None:
        latex("superíndice o subíndice (^ o _) en la locución: dígalo con palabras", m.start())
    if (m := _RE_NOTACION.search(sin_huecos)) is not None:
        aviso = {
            "codigo": "notacion_en_locucion",
            "motivo": "notación matemática en la locución: el TTS la leerá literalmente",
            "posicion": m.start(),
        }
        (errores if estricto else avisos).append(aviso)
    return InformeLocucion(not errores, errores, avisos)
