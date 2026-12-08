"""Verificación independiente de ejercicios y plantillas.

Principio: la respuesta declarada por el paquete (y su `verificado_sympy`) NO
se cree. El verificador calcula la solución por su cuenta y la compara.

Entrada de un ítem (dict):
    id                  opcional, texto o número (sólo para el informe)
    enunciado           expresión o relación en UNA incógnita (texto)
    respuesta           respuesta esperada (ejercicio normal)
    variable            incógnita, por defecto "x"
    es_plantilla        bool
    variables           {nombre: [valores] | "fórmula derivada"}   (plantilla)
    formula_respuesta   respuesta en función de las variables     (plantilla)
    verificado_sympy    se ignora para decidir; sólo se informa si discrepa

Tipos de ejercicio:
    · Relación (=, <, >, <=, >=): se resuelve sobre ℝ y se comparan CONJUNTOS.
    · Expresión: la respuesta debe ser simbólicamente equivalente.
"""

from __future__ import annotations

import itertools
import multiprocessing
import re
import sys
from dataclasses import asdict, dataclass, field
from typing import Any, Callable

import sympy as sp

from .base import ErrorLimite, ErrorSintaxis, ErrorVerificacion, Limites
from .normalizar import (
    Relacion,
    analizar_enunciado,
    analizar_expresion,
    analizar_respuesta,
    coinciden,
    formatear,
    resolver_relacion,
    simbolo_variable,
)

#: Hueco de plantilla: `{a}`, `{x_sol}`… (letra inicial, hasta 16 caracteres).
_RE_HUECO = re.compile(r"\{([a-z][a-z0-9_]{0,15})\}")
_RE_NOMBRE = re.compile(r"^[a-z][a-z0-9_]{0,15}$")
_MAX_FALLOS_INFORMADOS = 5


@dataclass
class Resultado:
    """Estructura estable del resultado de un ítem."""

    ok: bool
    motivo: str
    respuesta_normalizada: str | None
    combinaciones_verificadas: int
    combinaciones_totales: int
    detalle: dict[str, Any] = field(default_factory=dict)

    def a_dict(self) -> dict[str, Any]:
        return asdict(self)


def _fallo(motivo: str, totales: int = 1, **detalle: Any) -> Resultado:
    return Resultado(False, motivo, None, 0, totales, dict(detalle))


# ── Ejercicio normal ────────────────────────────────────────────────────────


def _solucion(enunciado: object, variable: str, lim: Limites) -> sp.Expr | sp.Set:
    sentencia = analizar_enunciado(enunciado, lim)
    if isinstance(sentencia, Relacion):
        return resolver_relacion(sentencia, simbolo_variable(variable))
    return sentencia


def _comprobar(enunciado: object, respuesta: object, variable: str, lim: Limites) -> tuple[bool, str]:
    esperado = _solucion(enunciado, variable, lim)
    dada = analizar_respuesta(respuesta, variable, lim)
    return coinciden(esperado, dada), formatear(esperado)


def verificar_ejercicio(item: Any, limites: Limites | None = None) -> Resultado:
    """Verifica un ítem. Nunca lanza: cualquier problema es un resultado fallido."""
    lim = limites or Limites()
    try:
        if not isinstance(item, dict):
            raise ErrorSintaxis("cada ítem debe ser un objeto JSON")
        variable = item.get("variable", "x")
        if item.get("es_plantilla") is True:
            resultado = _verificar_plantilla(item, variable, lim)
        elif item.get("es_plantilla") not in (None, False):
            raise ErrorSintaxis("es_plantilla debe ser true o false")
        else:
            if "enunciado" not in item or "respuesta" not in item:
                raise ErrorSintaxis("faltan «enunciado» o «respuesta»")
            ok, normalizada = _comprobar(item["enunciado"], item["respuesta"], variable, lim)
            resultado = Resultado(
                ok,
                "" if ok else "la respuesta no coincide con la solución calculada",
                normalizada,
                1 if ok else 0,
                1,
            )
        declarado = item.get("verificado_sympy")
        if declarado is True and not resultado.ok:
            resultado.detalle["aviso"] = "el paquete declaraba verificado_sympy=true, pero no se verifica"
        return resultado
    except ErrorVerificacion as error:
        return _fallo(error.motivo)
    except RecursionError:
        return _fallo("anidamiento excesivo")
    except Exception as error:  # falla cerrada ante cualquier imprevisto
        print(f"[verificador] error interno: {type(error).__name__}", file=sys.stderr)
        return _fallo("error interno del verificador")


# ── Plantillas ──────────────────────────────────────────────────────────────


def _valor_declarado(valor: Any, lim: Limites) -> sp.Expr:
    if isinstance(valor, bool):
        raise ErrorSintaxis("los valores de plantilla no pueden ser booleanos")
    if isinstance(valor, int):
        if abs(valor) >= 10**lim.max_digitos:
            raise ErrorLimite("valor de plantilla demasiado grande")
        return sp.Integer(valor)
    if isinstance(valor, float):
        return sp.Rational(repr(valor))
    if isinstance(valor, str):
        expresion = analizar_expresion(valor, lim)
        if expresion.free_symbols:
            raise ErrorSintaxis("los valores de plantilla deben ser numéricos")
        return expresion
    raise ErrorSintaxis("valor de plantilla no admitido")


def sustituir(texto: str, valores: dict[str, sp.Expr]) -> str:
    """Sustituye SÓLO huecos declarados, siempre entre paréntesis («(-3)»)."""
    return _RE_HUECO.sub(
        lambda m: f"({formatear(valores[m.group(1)])})" if m.group(1) in valores else m.group(0),
        texto,
    )


def _verificar_plantilla(item: dict[str, Any], variable: str, lim: Limites) -> Resultado:
    enunciado = item.get("enunciado")
    formula = item.get("formula_respuesta")
    declaradas = item.get("variables")
    if not isinstance(enunciado, str) or not isinstance(formula, str):
        raise ErrorSintaxis("una plantilla necesita «enunciado» y «formula_respuesta» de texto")
    if not isinstance(declaradas, dict) or not declaradas:
        raise ErrorSintaxis("una plantilla necesita «variables»")
    if len(declaradas) > lim.max_variables:
        raise ErrorLimite(f"más de {lim.max_variables} variables de plantilla")

    enumeradas: dict[str, list[sp.Expr]] = {}
    derivadas: dict[str, str] = {}
    for nombre, definicion in declaradas.items():
        if not isinstance(nombre, str) or not _RE_NOMBRE.match(nombre):
            raise ErrorSintaxis("nombre de variable de plantilla no válido")
        if isinstance(definicion, list):
            if not definicion:
                raise ErrorSintaxis("una variable de plantilla no tiene valores")
            if len(definicion) > lim.max_valores_por_variable:
                raise ErrorLimite(f"más de {lim.max_valores_por_variable} valores en una variable")
            enumeradas[nombre] = [_valor_declarado(v, lim) for v in definicion]
        elif isinstance(definicion, str):
            if len(definicion) > lim.max_longitud:
                raise ErrorLimite("fórmula derivada demasiado larga")
            derivadas[nombre] = definicion
        else:
            raise ErrorSintaxis("cada variable es una lista de valores o una fórmula")
    if not enumeradas:
        raise ErrorSintaxis("una plantilla necesita al menos una variable con valores")

    # Huecos sin declarar en texto plano: error explícito (en LaTeX, `{x}` puede
    # ser una agrupación legítima y la decide el conversor).
    for texto in (enunciado, formula):
        if "\\" not in texto:
            sobrantes = {h for h in _RE_HUECO.findall(texto) if h not in declaradas}
            if sobrantes:
                raise ErrorSintaxis("la plantilla usa huecos no declarados")
    for nombre, definicion in derivadas.items():
        for hueco in _RE_HUECO.findall(definicion):
            if hueco not in enumeradas:
                raise ErrorSintaxis("una variable derivada sólo puede usar variables con valores")

    total = 1
    for valores in enumeradas.values():
        total *= len(valores)
    if total > lim.max_combinaciones:
        return _fallo(
            f"la plantilla genera {total} combinaciones y el límite es {lim.max_combinaciones}: "
            "requiere revisión o una decisión explícita de política",
            totales=total,
        )

    nombres = list(enumeradas)
    verificadas = 0
    fallos: list[dict[str, Any]] = []
    primera: str | None = None
    for indice, combinacion in enumerate(itertools.product(*(enumeradas[n] for n in nombres))):
        valores = dict(zip(nombres, combinacion))
        try:
            for nombre, definicion in derivadas.items():
                derivado = analizar_expresion(sustituir(definicion, valores), lim)
                if derivado.free_symbols:
                    raise ErrorSintaxis("una variable derivada debe dar un valor numérico")
                valores[nombre] = derivado
            ok, normalizada = _comprobar(
                sustituir(enunciado, valores), sustituir(formula, valores), variable, lim
            )
            motivo = "" if ok else "la fórmula de respuesta no coincide con la solución calculada"
        except ErrorVerificacion as error:
            ok, normalizada, motivo = False, None, error.motivo
        if ok:
            verificadas += 1
            if primera is None:
                primera = normalizada
        elif len(fallos) < _MAX_FALLOS_INFORMADOS:
            fallos.append(
                {
                    "combinacion": indice + 1,
                    "valores": {n: formatear(v) for n, v in valores.items()},
                    "motivo": motivo,
                }
            )

    ok_total = verificadas == total
    return Resultado(
        ok_total,
        "" if ok_total else f"{total - verificadas} de {total} combinaciones no se verifican",
        primera,
        verificadas,
        total,
        {"fallos": fallos} if fallos else {},
    )


# ── Aislamiento de proceso con límite de tiempo ──────────────────────────────


def _contexto() -> multiprocessing.context.SpawnContext:
    return multiprocessing.get_context("spawn")


def ejecutar_con_limite(funcion: Callable[..., Any], argumentos: tuple, segundos: float) -> Any:
    """Ejecuta `funcion(*argumentos)` en un proceso hijo; lo mata si excede `segundos`."""
    with _contexto().Pool(1) as grupo:
        pendiente = grupo.apply_async(funcion, argumentos)
        try:
            return pendiente.get(timeout=segundos)
        except multiprocessing.TimeoutError:
            grupo.terminate()
            raise ErrorLimite(f"se agotó el tiempo de cálculo ({segundos} s)") from None


def verificar_lote(items: list[Any], limites: Limites | None = None) -> list[Resultado]:
    """Verifica cada ítem en un proceso hijo con límite de tiempo por ítem.

    Un ítem que agota el tiempo se da por NO verificado y el proceso se
    reemplaza, de modo que no bloquea a los siguientes.
    """
    lim = limites or Limites()
    resultados: list[Resultado] = []
    grupo = _contexto().Pool(1)
    try:
        for item in items:
            pendiente = grupo.apply_async(verificar_ejercicio, (item, lim))
            try:
                resultados.append(pendiente.get(timeout=lim.tiempo_maximo_s))
            except multiprocessing.TimeoutError:
                grupo.terminate()
                grupo = _contexto().Pool(1)
                resultados.append(_fallo(f"se agotó el tiempo de cálculo ({lim.tiempo_maximo_s} s)"))
            except Exception as error:
                print(f"[verificador] fallo del proceso hijo: {type(error).__name__}", file=sys.stderr)
                grupo.terminate()
                grupo = _contexto().Pool(1)
                resultados.append(_fallo("error interno del verificador"))
    finally:
        grupo.terminate()
    return resultados
