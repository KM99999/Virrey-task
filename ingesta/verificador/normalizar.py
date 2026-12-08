"""Analizador matemático RESTRINGIDO y normalizador de respuestas.

MODELO DE SEGURIDAD
-------------------
El texto de un paquete importado es entrada no confiable. Por eso aquí NO se usa
`eval`, `exec`, `sympify` ni `parse_expr` (este último llama a `eval` por
dentro). En su lugar:

1. Un analizador léxico propio sólo reconoce: números decimales, letras sueltas
   de una lista blanca de variables, las palabras `sqrt`/`raiz`, `pi`, `inf` y
   `o`, y un conjunto cerrado de signos. Cualquier otro carácter o identificador
   (`_`, comillas, `.` fuera de un número, `__import__`, `lambda`, `os`…) es un
   error de sintaxis.
2. Un analizador sintáctico descendente recursivo construye los objetos de SymPy
   DIRECTAMENTE (`Integer`, `Rational`, `Symbol` de una tabla fija, `+ - * / ^`,
   `sqrt`, `pi`). Ningún texto se convierte en código.
3. Límites de longitud, número de fichas, profundidad de anidamiento, dígitos
   por literal, tamaño de exponentes y del resultado de potencias numéricas.
4. Falla cerrada: lo ambiguo o no cubierto se rechaza con un motivo; nunca se
   da por verificado.

LIMITACIONES CONOCIDAS (documentadas, no ocultas)
  · Variables: una letra minúscula; `e`, `i` y `o` NO son variables (se evita
    confundirlas con la constante de Euler, la unidad imaginaria y la
    conjunción «o»). Productos de letras pegadas (`xy`) se rechazan por
    ambiguos: hay que escribir `x*y` o `x y`.
  · Sólo `sqrt` como función. Trigonometría, logaritmos, valor absoluto y
    raíces n-ésimas no se admiten todavía.
  · Notación científica (`1e5`) y la coma decimal (`1,5`) no se admiten: la
    coma separa elementos. `1,5` sin espacio fuera de corchetes se rechaza
    por ambiguo.
  · `1/2x` se rechaza por ambiguo (¿(1/2)·x o 1/(2x)?).
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass

import sympy as sp
from sympy.sets.conditionset import ConditionSet
from sympy.sets.fancysets import ImageSet

from .base import ErrorLimite, ErrorMatematico, ErrorNoSoportado, ErrorSintaxis, Limites
from .latex import comprobar_sin_huecos, latex_a_plano

# ── Léxico ───────────────────────────────────────────────────────────────────

#: Letras admitidas como variables (sin e, i, o).
LETRAS_VARIABLE = frozenset("abcdfghjklmnpqrstuvwxyz")
_SIMBOLOS = {letra: sp.Symbol(letra) for letra in sorted(LETRAS_VARIABLE)}

_PALABRAS = {
    "sqrt": ("FUNC", "sqrt"),
    "raiz": ("FUNC", "sqrt"),
    "pi": ("CONST", "pi"),
    "inf": ("INF", None),
    "o": ("SEP", None),
}

_EQUIVALENCIAS_UNICODE = {
    "−": "-",  # menos tipográfico
    "–": "-",
    "·": "*",
    "×": "*",
    "÷": "/",
    "≤": "<=",
    "≥": ">=",
    "π": " pi ",
    "√": " sqrt ",
    "²": "^2",
    "³": "^3",
    "ó": " o ",
    " ": " ",
}

_SIGNOS_DOBLES = {"<=": ("REL", "<="), ">=": ("REL", ">=")}
_SIGNOS = {
    "+": ("OP", "+"),
    "-": ("OP", "-"),
    "*": ("OP", "*"),
    "/": ("OP", "/"),
    "^": ("OP", "^"),
    "(": ("LPAR", "("),
    ")": ("RPAR", ")"),
    "[": ("LCOR", "["),
    "]": ("RCOR", "]"),
    "{": ("LLLAVE", "{"),
    "}": ("RLLAVE", "}"),
    "=": ("REL", "="),
    "<": ("REL", "<"),
    ">": ("REL", ">"),
    ",": ("COMA", ","),
    ";": ("PYC", ";"),
    "∪": ("UNION", None),
    "∅": ("VACIO", None),
    "ℝ": ("REALES", None),
    "∞": ("INF", None),
}

_RE_NUMERO = re.compile(r"\d+(?:\.\d+)?|\.\d+")
_RE_PALABRA = re.compile(r"[A-Za-z]+")

_ABREN = {"LPAR", "LCOR", "LLLAVE"}
_CIERRAN = {"RPAR", "RCOR", "RLLAVE"}


@dataclass(frozen=True)
class Ficha:
    tipo: str
    valor: str | None
    #: Para comas: ¿está pegada entre dos dígitos («1,5»)?
    pegada: bool = False


def _preparar(texto: object, lim: Limites) -> str:
    if not isinstance(texto, str):
        raise ErrorSintaxis("se esperaba un texto")
    if len(texto) > lim.max_longitud:
        raise ErrorLimite(f"la entrada supera {lim.max_longitud} caracteres")
    # T2: un hueco `{nombre}` que llega hasta aquí no se sustituyó.
    comprobar_sin_huecos(texto)
    if "\\" in texto or "$" in texto:
        texto = latex_a_plano(texto, lim)
    for original, plano in _EQUIVALENCIAS_UNICODE.items():
        texto = texto.replace(original, plano)
    return texto.strip().rstrip(".").strip()


def tokenizar(texto: str, lim: Limites) -> list[Ficha]:
    """Convierte `texto` (ya preparado) en fichas de la lista blanca."""
    fichas: list[Ficha] = []
    i, n = 0, len(texto)
    while i < n:
        c = texto[i]
        if c.isspace():
            i += 1
            continue
        if c.isascii() and (c.isdigit() or (c == "." and i + 1 < n and texto[i + 1].isdigit())):
            m = _RE_NUMERO.match(texto, i)
            assert m is not None
            literal = m.group()
            if sum(ch.isdigit() for ch in literal) > lim.max_digitos:
                raise ErrorLimite(f"un número supera {lim.max_digitos} dígitos")
            fichas.append(Ficha("NUM", literal))
            i = m.end()
            continue
        if c.isascii() and c.isalpha():
            m = _RE_PALABRA.match(texto, i)
            assert m is not None
            palabra = m.group()
            if palabra in _PALABRAS:
                tipo, valor = _PALABRAS[palabra]
                fichas.append(Ficha(tipo, valor))
            elif len(palabra) == 1 and palabra in LETRAS_VARIABLE:
                fichas.append(Ficha("VAR", palabra))
            else:
                raise ErrorSintaxis("identificador no admitido (sólo variables de una letra, sqrt, pi)")
            i = m.end()
            continue
        doble = texto[i : i + 2]
        if doble in _SIGNOS_DOBLES:
            tipo, valor = _SIGNOS_DOBLES[doble]
            fichas.append(Ficha(tipo, valor))
            i += 2
            continue
        if c in _SIGNOS:
            tipo, valor = _SIGNOS[c]
            pegada = (
                tipo == "COMA"
                and i > 0
                and i + 1 < n
                and texto[i - 1].isdigit()
                and texto[i + 1].isdigit()
            )
            fichas.append(Ficha(tipo, valor, pegada))
            i += 1
            continue
        raise ErrorSintaxis("carácter no admitido en la expresión")
        # (el carácter concreto no se informa: podría ser contenido del libro)
    if len(fichas) > lim.max_tokens:
        raise ErrorLimite(f"la entrada supera {lim.max_tokens} fichas")
    return fichas


# ── Sintaxis ─────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Relacion:
    """`izquierda op derecha`, con op en = < > <= >=."""

    op: str
    izquierda: sp.Expr
    derecha: sp.Expr


_INICIO_ATOMO = {"NUM", "VAR", "CONST", "FUNC", "LPAR"}
_FIN_ATOMO = {"NUM", "VAR", "CONST", "RPAR"}


class _Analizador:
    """Descendente recursivo. Gramática:

        sentencia := expr [REL expr]
        expr      := term (('+'|'-') term)*
        term      := unario (('*'|'/') unario | <implícita> potencia)*
        unario    := ('+'|'-') unario | potencia
        potencia  := atomo ['^' unario]          (asociativa por la derecha)
        atomo     := NUM | VAR | pi | sqrt '(' expr ')' | sqrt atomo | '(' expr ')'
    """

    def __init__(self, fichas: list[Ficha], lim: Limites) -> None:
        self.f = fichas
        self.i = 0
        self.lim = lim
        self.prof = 0

    # utilidades
    def _ver(self) -> Ficha | None:
        return self.f[self.i] if self.i < len(self.f) else None

    def _tomar(self) -> Ficha:
        ficha = self._ver()
        if ficha is None:
            raise ErrorSintaxis("la expresión termina antes de tiempo")
        self.i += 1
        return ficha

    def _entrar(self) -> None:
        self.prof += 1
        if self.prof > self.lim.max_profundidad:
            raise ErrorLimite("anidamiento excesivo")

    def _salir(self) -> None:
        self.prof -= 1

    def al_final(self) -> bool:
        return self.i >= len(self.f)

    # reglas
    def sentencia(self) -> sp.Expr | Relacion:
        izq = self.expr()
        ficha = self._ver()
        if ficha is not None and ficha.tipo == "REL":
            self._tomar()
            der = self.expr()
            if not self.al_final():
                raise ErrorNoSoportado("sólo se admite una relación por enunciado")
            return Relacion(ficha.valor or "=", izq, der)
        if not self.al_final():
            raise ErrorSintaxis("sobran símbolos al final de la expresión")
        return izq

    def expr(self) -> sp.Expr:
        self._entrar()
        izq = self.termino()
        while (ficha := self._ver()) is not None and ficha.tipo == "OP" and ficha.valor in "+-":
            self._tomar()
            der = self.termino()
            izq = izq + der if ficha.valor == "+" else izq - der
        self._salir()
        return izq

    def termino(self) -> sp.Expr:
        izq = self.unario()
        hubo_division = False
        anterior = self.f[self.i - 1].tipo if self.i > 0 else None
        while (ficha := self._ver()) is not None:
            if ficha.tipo == "OP" and ficha.valor in "*/":
                self._tomar()
                der = self.unario()
                if ficha.valor == "*":
                    izq = izq * der
                else:
                    if der == 0:
                        raise ErrorMatematico("división entre cero")
                    izq = izq / der
                    hubo_division = True
            elif ficha.tipo in _INICIO_ATOMO and anterior in _FIN_ATOMO:
                # (`2x`, `x(x+1)`, `(x+1)(x-1)`, `x y`; `xy` pegado ya lo rechaza el léxico)
                if ficha.tipo == "NUM":
                    raise ErrorSintaxis("número tras un factor sin operador (ambiguo, p. ej. «x2» o «2 3»)")
                if hubo_division:
                    raise ErrorSintaxis("producto implícito tras una división (ambiguo, p. ej. 1/2x)")
                izq = izq * self.potencia()
            else:
                break
            anterior = self.f[self.i - 1].tipo
        return izq

    def unario(self) -> sp.Expr:
        ficha = self._ver()
        if ficha is not None and ficha.tipo == "OP" and ficha.valor in "+-":
            self._tomar()
            self._entrar()
            valor = self.unario()
            self._salir()
            return -valor if ficha.valor == "-" else valor
        return self.potencia()

    def potencia(self) -> sp.Expr:
        base = self.atomo()
        ficha = self._ver()
        if ficha is not None and ficha.tipo == "OP" and ficha.valor == "^":
            self._tomar()
            self._entrar()
            exponente = self.unario()
            self._salir()
            return _potencia_segura(base, exponente, self.lim)
        return base

    def atomo(self) -> sp.Expr:
        ficha = self._tomar()
        if ficha.tipo == "NUM":
            return sp.Rational(ficha.valor)
        if ficha.tipo == "VAR":
            return _SIMBOLOS[ficha.valor or ""]
        if ficha.tipo == "CONST":
            return sp.pi
        if ficha.tipo == "FUNC":
            siguiente = self._ver()
            if siguiente is not None and siguiente.tipo == "LPAR":
                argumento = self.atomo()
            elif siguiente is not None and siguiente.tipo in {"NUM", "VAR", "CONST"}:
                argumento = self.atomo()
            else:
                raise ErrorSintaxis("sqrt necesita un argumento")
            if argumento.is_number and argumento.is_negative:
                raise ErrorMatematico("raíz cuadrada de un número negativo")
            return sp.sqrt(argumento)
        if ficha.tipo == "LPAR":
            self._entrar()
            valor = self.expr()
            cierre = self._tomar()
            if cierre.tipo != "RPAR":
                raise ErrorSintaxis("paréntesis sin cerrar")
            self._salir()
            return valor
        raise ErrorSintaxis("símbolo inesperado en la expresión")


def _potencia_segura(base: sp.Expr, exponente: sp.Expr, lim: Limites) -> sp.Expr:
    if exponente.is_number:
        if not exponente.is_real:
            raise ErrorMatematico("exponente no real")
        if abs(exponente) > lim.max_exponente:
            raise ErrorLimite(f"exponente mayor que {lim.max_exponente}")
        if base == 0 and exponente.is_negative:
            raise ErrorMatematico("división entre cero (0 elevado a negativo)")
        if base.is_Rational and exponente.is_Integer and base != 0:
            r = sp.Rational(base)
            mayor = max(abs(int(r.p)), abs(int(r.q)))
            if mayor > 1 and abs(int(exponente)) * math.log10(mayor) > lim.max_digitos_resultado:
                raise ErrorLimite("el resultado de la potencia es demasiado grande")
        if base.is_number and base.is_negative and not exponente.is_Integer:
            raise ErrorMatematico("potencia fraccionaria de un negativo (no real)")
    return sp.Pow(base, exponente)


def _comprobar_finito(valor: sp.Expr) -> sp.Expr:
    if valor.has(sp.zoo, sp.nan, sp.oo, -sp.oo, sp.I):
        raise ErrorMatematico("la expresión es indefinida o no real")
    return valor


def _analizar_fichas(fichas: list[Ficha], lim: Limites) -> sp.Expr | Relacion:
    if not fichas:
        raise ErrorSintaxis("expresión vacía")
    resultado = _Analizador(fichas, lim).sentencia()
    if isinstance(resultado, Relacion):
        _comprobar_finito(resultado.izquierda)
        _comprobar_finito(resultado.derecha)
        return resultado
    return _comprobar_finito(resultado)


def analizar_enunciado(texto: object, limites: Limites | None = None) -> sp.Expr | Relacion:
    """Analiza un enunciado: una expresión o una única relación (= < > <= >=)."""
    lim = limites or Limites()
    fichas = tokenizar(_preparar(texto, lim), lim)
    for ficha in fichas:
        if ficha.tipo in {"LCOR", "RCOR", "LLLAVE", "RLLAVE", "COMA", "PYC", "UNION", "VACIO", "REALES", "INF", "SEP"}:
            raise ErrorSintaxis("el enunciado contiene símbolos de conjunto o lista")
    return _analizar_fichas(fichas, lim)


@dataclass(frozen=True)
class Proposicion:
    """Un enunciado de una cadena: `t0 op t1` o una igualdad encadenada
    `t0 = t1 = t2 …` (todas `=`). Sin relación, `terminos` tiene uno solo."""

    op: str | None
    terminos: tuple[sp.Expr, ...]


def analizar_proposicion(texto: object, limites: Limites | None = None) -> Proposicion:
    """Como `analizar_enunciado`, pero admite igualdades encadenadas (`x = 14 - 6 = 8`).

    Más de una relación sólo se admite si todas son `=`.
    """
    lim = limites or Limites()
    fichas = tokenizar(_preparar(texto, lim), lim)
    for ficha in fichas:
        if ficha.tipo in {"LCOR", "RCOR", "LLLAVE", "RLLAVE", "COMA", "PYC", "UNION", "VACIO", "REALES", "INF", "SEP"}:
            raise ErrorSintaxis("el enunciado contiene símbolos de conjunto o lista")
    trozos: list[list[Ficha]] = [[]]
    operadores: list[str] = []
    nivel = 0
    for ficha in fichas:
        if ficha.tipo in _ABREN:
            nivel += 1
        elif ficha.tipo in _CIERRAN:
            nivel -= 1
        if ficha.tipo == "REL" and nivel == 0:
            operadores.append(ficha.valor or "=")
            trozos.append([])
            continue
        trozos[-1].append(ficha)
    if any(not trozo for trozo in trozos):
        raise ErrorSintaxis("falta un miembro en la relación")
    if len(operadores) > 1 and any(op != "=" for op in operadores):
        raise ErrorNoSoportado("sólo se encadenan igualdades (a = b = c)")
    terminos = []
    for trozo in trozos:
        termino = _analizar_fichas(trozo, lim)
        if isinstance(termino, Relacion):  # no puede ocurrir: no quedan relaciones
            raise ErrorSintaxis("relación inesperada")
        terminos.append(termino)
    return Proposicion(operadores[0] if operadores else None, tuple(terminos))


def analizar_expresion(texto: object, limites: Limites | None = None) -> sp.Expr:
    resultado = analizar_enunciado(texto, limites)
    if isinstance(resultado, Relacion):
        raise ErrorSintaxis("se esperaba una expresión, no una relación")
    return resultado


# ── Respuestas ───────────────────────────────────────────────────────────────


def _dividir(fichas: list[Ficha], separadores: set[str], rechazar_pegadas: bool) -> list[list[Ficha]]:
    """Divide por separadores de nivel superior (fuera de cualquier paréntesis)."""
    partes: list[list[Ficha]] = [[]]
    nivel = 0
    for ficha in fichas:
        if ficha.tipo in _ABREN:
            nivel += 1
        elif ficha.tipo in _CIERRAN:
            nivel -= 1
            if nivel < 0:
                raise ErrorSintaxis("paréntesis desequilibrados")
        if nivel == 0 and ficha.tipo in separadores:
            if rechazar_pegadas and ficha.pegada:
                raise ErrorSintaxis("«1,5» es ambiguo: use punto decimal o separe con «, »")
            partes.append([])
            continue
        partes[-1].append(ficha)
    if nivel != 0:
        raise ErrorSintaxis("paréntesis desequilibrados")
    if any(not parte for parte in partes):
        raise ErrorSintaxis("elemento vacío en la lista")
    return partes


def _envoltura_completa(fichas: list[Ficha]) -> bool:
    """¿El primer signo de apertura se cierra exactamente en la última ficha?"""
    if len(fichas) < 2 or fichas[0].tipo not in _ABREN or fichas[-1].tipo not in _CIERRAN:
        return False
    nivel = 0
    for indice, ficha in enumerate(fichas):
        if ficha.tipo in _ABREN:
            nivel += 1
        elif ficha.tipo in _CIERRAN:
            nivel -= 1
            if nivel == 0 and indice != len(fichas) - 1:
                return False
    return nivel == 0


def _constante(fichas: list[Ficha], lim: Limites) -> sp.Expr:
    valor = _analizar_fichas(fichas, lim)
    if isinstance(valor, Relacion) or valor.free_symbols:
        raise ErrorSintaxis("se esperaba un valor numérico")
    return valor


def _extremo(fichas: list[Ficha], lim: Limites) -> sp.Expr:
    tipos = [f.tipo for f in fichas]
    if tipos == ["INF"] or (tipos == ["OP", "INF"] and fichas[0].valor == "+"):
        return sp.oo
    if tipos == ["OP", "INF"] and fichas[0].valor == "-":
        return -sp.oo
    valor = _constante(fichas, lim)
    if not valor.is_real:
        raise ErrorMatematico("extremo de intervalo no real")
    return valor


def _intervalo(fichas: list[Ficha], lim: Limites) -> sp.Set:
    abre, cierra = fichas[0], fichas[-1]
    if abre.tipo not in {"LPAR", "LCOR"} or cierra.tipo not in {"RPAR", "RCOR"}:
        raise ErrorSintaxis("intervalo mal delimitado")
    extremos = _dividir(fichas[1:-1], {"COMA", "PYC"}, rechazar_pegadas=False)
    if len(extremos) != 2:
        raise ErrorSintaxis("un intervalo tiene exactamente dos extremos")
    a, b = (_extremo(e, lim) for e in extremos)
    izquierda_abierta = abre.tipo == "LPAR"
    derecha_abierta = cierra.tipo == "RPAR"
    if (a == -sp.oo and not izquierda_abierta) or (b == sp.oo and not derecha_abierta):
        raise ErrorSintaxis("un extremo infinito debe ser abierto")
    if a in (sp.oo,) or b in (-sp.oo,):
        raise ErrorSintaxis("extremos de intervalo invertidos")
    if (sp.oo not in (a, b) and -sp.oo not in (a, b)) and not bool(a < b):
        raise ErrorSintaxis("el extremo izquierdo debe ser menor que el derecho")
    return sp.Interval(a, b, izquierda_abierta, derecha_abierta)


def _conjunto_explicito(fichas: list[Ficha], lim: Limites) -> sp.Set:
    interior = fichas[1:-1]
    if not interior:
        return sp.S.EmptySet
    elementos = _dividir(interior, {"COMA", "PYC"}, rechazar_pegadas=False)
    return sp.FiniteSet(*(_constante(e, lim) for e in elementos))


def _pieza(fichas: list[Ficha], variable: sp.Symbol, lim: Limites) -> sp.Expr | sp.Set:
    """Una pieza de respuesta: conjunto, intervalo, ∅, ℝ, valor, «x = c» o inecuación."""
    tipos = [f.tipo for f in fichas]
    if tipos == ["VACIO"]:
        return sp.S.EmptySet
    if tipos == ["REALES"]:
        return sp.S.Reals
    if fichas[0].tipo == "LLLAVE" and _envoltura_completa(fichas):
        return _conjunto_explicito(fichas, lim)
    if fichas[0].tipo in {"LPAR", "LCOR"} and _envoltura_completa(fichas):
        interior = _dividir(fichas[1:-1], {"COMA", "PYC"}, rechazar_pegadas=False)
        if len(interior) == 2:
            return _intervalo(fichas, lim)
    valor = _analizar_fichas(fichas, lim)
    if not isinstance(valor, Relacion):
        return valor
    return _relacion_a_respuesta(valor, variable)


def _relacion_a_respuesta(rel: Relacion, variable: sp.Symbol) -> sp.Expr | sp.Set:
    libres = rel.izquierda.free_symbols | rel.derecha.free_symbols
    if libres != {variable}:
        raise ErrorSintaxis("la respuesta usa una incógnita distinta de la del ejercicio")
    if rel.op == "=":
        if rel.izquierda == variable and not rel.derecha.free_symbols:
            return rel.derecha
        if rel.derecha == variable and not rel.izquierda.free_symbols:
            return rel.izquierda
    return resolver_relacion(rel, variable)


def analizar_respuesta(
    texto: object, variable: str = "x", limites: Limites | None = None
) -> sp.Expr | sp.Set:
    """Normaliza una respuesta a un objeto de SymPy.

    Formatos: entero, fracción, decimal exacto, expresión, conjunto `{1, 2}`,
    intervalo `[2, 5)` / `(-∞, 3]`, unión `A ∪ B`, raíces múltiples
    (`2, 3`, `2; 3`, `x = 2 o x = 3`), `∅`, `ℝ` e inecuación (`x > 2`).
    """
    lim = limites or Limites()
    simbolo = simbolo_variable(variable)
    if isinstance(texto, bool):
        raise ErrorSintaxis("respuesta booleana no admitida")
    if isinstance(texto, int):
        texto = str(texto)
    fichas = tokenizar(_preparar(texto, lim), lim)
    if not fichas:
        raise ErrorSintaxis("respuesta vacía")

    uniones = _dividir(fichas, {"UNION"}, rechazar_pegadas=False)
    if len(uniones) > 1:
        conjuntos = [_pieza(parte, simbolo, lim) for parte in uniones]
        if not all(isinstance(c, sp.Set) for c in conjuntos):
            raise ErrorSintaxis("la unión debe ser de conjuntos o intervalos")
        return sp.Union(*conjuntos)

    partes = _dividir(fichas, {"COMA", "PYC", "SEP"}, rechazar_pegadas=True)
    if len(partes) == 1:
        return _pieza(partes[0], simbolo, lim)

    valores: list[sp.Expr] = []
    conjuntos: list[sp.Set] = []
    for parte in partes:
        pieza = _pieza(parte, simbolo, lim)
        if isinstance(pieza, sp.Set):
            conjuntos.append(pieza)
        elif pieza.free_symbols:
            raise ErrorSintaxis("una lista de raíces sólo admite valores numéricos")
        else:
            valores.append(pieza)
    return sp.Union(sp.FiniteSet(*valores), *conjuntos) if conjuntos else sp.FiniteSet(*valores)


def simbolo_variable(variable: str) -> sp.Symbol:
    if not isinstance(variable, str) or variable not in _SIMBOLOS:
        raise ErrorSintaxis("la incógnita debe ser una letra admitida")
    return _SIMBOLOS[variable]


# ── Resolución y comparación ────────────────────────────────────────────────

_RELACIONES = {"<": sp.Lt, ">": sp.Gt, "<=": sp.Le, ">=": sp.Ge}


def resolver_relacion(rel: Relacion, variable: sp.Symbol) -> sp.Set:
    """Conjunto solución real de una relación en UNA incógnita."""
    libres = rel.izquierda.free_symbols | rel.derecha.free_symbols
    if not libres:
        raise ErrorNoSoportado("el enunciado no tiene incógnita")
    if libres != {variable}:
        raise ErrorNoSoportado("sólo se admiten ecuaciones o inecuaciones de una incógnita")
    diferencia = rel.izquierda - rel.derecha
    if rel.op == "=":
        solucion = sp.solveset(diferencia, variable, domain=sp.S.Reals)
    else:
        relacion = _RELACIONES[rel.op](diferencia, 0)
        if relacion is sp.true:
            return sp.S.Reals
        if relacion is sp.false:
            return sp.S.EmptySet
        solucion = sp.solveset(relacion, variable, domain=sp.S.Reals)
    if not isinstance(solucion, sp.Set) or solucion.has(ConditionSet) or solucion.has(ImageSet):
        raise ErrorNoSoportado("la ecuación no tiene una solución exacta verificable")
    return solucion


def a_conjunto(valor: sp.Expr | sp.Set) -> sp.Set:
    if isinstance(valor, sp.Set):
        return valor
    if valor.free_symbols:
        raise ErrorSintaxis("se esperaba un valor numérico o un conjunto")
    return sp.FiniteSet(valor)


def conjuntos_iguales(a: sp.Set, b: sp.Set) -> bool:
    """Igualdad exacta de conjuntos (orden y repeticiones irrelevantes)."""
    for diferencia in (sp.Complement(a, b), sp.Complement(b, a)):
        if diferencia == sp.S.EmptySet:
            continue
        if isinstance(diferencia, sp.Complement):
            raise ErrorNoSoportado("no se puede decidir la igualdad de los conjuntos")
        return False
    return True


def expresiones_iguales(a: sp.Expr, b: sp.Expr) -> bool:
    """Equivalencia simbólica exacta; si SymPy no puede decidir, falla cerrada."""
    diferencia = sp.simplify(sp.expand(a - b))
    if diferencia == 0:
        return True
    if diferencia.is_number:
        return False
    decidido = diferencia.equals(0)
    if decidido is None:
        raise ErrorNoSoportado("no se puede decidir la equivalencia de las expresiones")
    return bool(decidido)


def coinciden(esperado: sp.Expr | sp.Set, respuesta: sp.Expr | sp.Set) -> bool:
    if isinstance(esperado, sp.Set):
        return conjuntos_iguales(esperado, a_conjunto(respuesta))
    if isinstance(respuesta, sp.Set):
        return False
    return expresiones_iguales(esperado, respuesta)


# ── Forma canónica ───────────────────────────────────────────────────────────


def formatear(valor: sp.Expr | sp.Set) -> str:
    """Texto canónico y estable de una respuesta normalizada."""
    if valor == sp.S.EmptySet:
        return "∅"
    if valor == sp.S.Reals:
        return "ℝ"
    if isinstance(valor, sp.FiniteSet):
        elementos = sorted(valor.args, key=sp.default_sort_key)
        return "{" + ", ".join(formatear(e) for e in elementos) + "}"
    if isinstance(valor, sp.Interval):
        izq = "(" if valor.left_open else "["
        der = ")" if valor.right_open else "]"
        return f"{izq}{formatear(valor.start)}, {formatear(valor.end)}{der}"
    if isinstance(valor, sp.Union):
        return " ∪ ".join(formatear(parte) for parte in valor.args)
    if valor == sp.oo:
        return "∞"
    if valor == -sp.oo:
        return "-∞"
    return sp.sstr(valor).replace("**", "^")
