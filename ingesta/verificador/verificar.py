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

from .base import (
    ErrorHuecoSinResolver,
    ErrorLimite,
    ErrorNoSoportado,
    ErrorSintaxis,
    ErrorVerificacion,
    Limites,
)
from .latex import (
    NOMBRES_RESERVADOS,
    dividir_implicaciones,
    error_a_dict,
    huecos_sueltos,
    sustituir_huecos,
    ubicar_huecos,
    validar_locucion,
)
from .normalizar import (
    Relacion,
    analizar_enunciado,
    analizar_expresion,
    analizar_proposicion,
    analizar_respuesta,
    coinciden,
    conjuntos_iguales,
    expresiones_iguales,
    formatear,
    resolver_relacion,
    simbolo_variable,
)

_RE_NOMBRE = re.compile(r"^[a-z][a-z0-9_]{0,15}$")
_MAX_FALLOS_INFORMADOS = 5


@dataclass
class Resultado:
    """Estructura estable del resultado de un ítem.

    `codigo` (T2) clasifica el fallo para máquinas: `respuesta_incorrecta`,
    `combinaciones_fallidas`, `latex_mal_formado`, `comando_no_admitido`,
    `hueco_sin_resolver`, `texto_no_admitido`, `expresion_invalida`,
    `matematica_indefinida`, `no_soportado`, `limite_excedido`,
    `enunciado_falso`, `implicacion_invalida`, `latex_en_locucion`,
    `error_interno`… `None` cuando `ok` es verdadero.
    """

    ok: bool
    motivo: str
    respuesta_normalizada: str | None
    combinaciones_verificadas: int
    combinaciones_totales: int
    detalle: dict[str, Any] = field(default_factory=dict)
    codigo: str | None = None

    def a_dict(self) -> dict[str, Any]:
        return asdict(self)


def _fallo(motivo: str, totales: int = 1, codigo: str = "no_verificable", **detalle: Any) -> Resultado:
    return Resultado(False, motivo, None, 0, totales, dict(detalle), codigo)


def _fallo_por(error: ErrorVerificacion, totales: int = 1) -> Resultado:
    detalle = {"posicion": error.posicion} if error.posicion is not None else {}
    return _fallo(error.motivo, totales, error.codigo, **detalle)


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
        tipo = item.get("tipo", "ejercicio")
        if tipo == "cadena":
            return verificar_cadena(item.get("formula"), variable, lim)
        if tipo == "locucion":
            return verificar_locucion(item.get("texto"), item.get("huecos") or [], lim)
        if tipo != "ejercicio":
            raise ErrorSintaxis("tipo de ítem desconocido (ejercicio, cadena o locucion)")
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
                codigo=None if ok else "respuesta_incorrecta",
            )
        declarado = item.get("verificado_sympy")
        if declarado is True and not resultado.ok:
            resultado.detalle["aviso"] = "el paquete declaraba verificado_sympy=true, pero no se verifica"
        return resultado
    except ErrorVerificacion as error:
        return _fallo_por(error)
    except RecursionError:
        return _fallo("anidamiento excesivo", codigo="limite_excedido")
    except Exception as error:  # falla cerrada ante cualquier imprevisto
        print(f"[verificador] error interno: {type(error).__name__}", file=sys.stderr)
        return _fallo("error interno del verificador", codigo="error_interno")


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
    """Sustituye SÓLO huecos declarados y sueltos, siempre entre paréntesis («(-3)»).

    Delega en `latex.sustituir_huecos`, que distingue un hueco de un argumento
    de comando LaTeX; el texto resultante se valida después entero.
    """
    return sustituir_huecos(texto, {nombre: formatear(valor) for nombre, valor in valores.items()})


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
        if not isinstance(nombre, str) or not _RE_NOMBRE.match(nombre) or nombre in NOMBRES_RESERVADOS:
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

    # Huecos sin declarar: error explícito. En LaTeX, `{x}` como argumento de un
    # comando (`\frac{x}{2}`) no es un hueco y no cuenta.
    for texto in (enunciado, formula):
        sobrantes = sorted({h for h in huecos_sueltos(texto) if h not in declaradas})
        if sobrantes:
            raise ErrorHuecoSinResolver("la plantilla usa huecos no declarados: {" + sobrantes[0] + "}")
    for nombre, definicion in derivadas.items():
        for hueco in ubicar_huecos(definicion):
            if hueco.nombre not in enumeradas:
                raise ErrorSintaxis("una variable derivada sólo puede usar variables con valores")

    total = 1
    for valores in enumeradas.values():
        total *= len(valores)
    if total > lim.max_combinaciones:
        return _fallo(
            f"la plantilla genera {total} combinaciones y el límite es {lim.max_combinaciones}: "
            "requiere revisión o una decisión explícita de política",
            totales=total,
            codigo="limite_excedido",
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
            codigo = None if ok else "respuesta_incorrecta"
        except ErrorVerificacion as error:
            ok, normalizada, motivo, codigo = False, None, error.motivo, error.codigo
        if ok:
            verificadas += 1
            if primera is None:
                primera = normalizada
        elif len(fallos) < _MAX_FALLOS_INFORMADOS:
            fallos.append(
                {
                    "combinacion": indice + 1,
                    "valores": {n: formatear(v) for n, v in valores.items()},
                    "codigo": codigo,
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
        None if ok_total else "combinaciones_fallidas",
    )


# ── Cadenas de implicaciones (T2) ───────────────────────────────────────────


@dataclass
class _Paso:
    """Un enunciado de la cadena ya validado."""

    tiene_incognita: bool
    #: Conjunto solución sobre ℝ (sólo con la incógnita como única letra).
    conjunto: sp.Set | None = None
    #: Soluciones con parámetros (otras letras además de la incógnita).
    soluciones: sp.Set | None = None
    #: Diferencia `izquierda - derecha` de la relación (para sustituir).
    diferencia: sp.Expr | None = None
    op: str | None = None


_RELACIONES_SP = {"<": sp.Lt, ">": sp.Gt, "<=": sp.Le, ">=": sp.Ge}


def _validar_enunciado(texto: str, x: sp.Symbol, lim: Limites) -> _Paso:
    """Valida UN enunciado de la cadena, de forma independiente."""
    prop = analizar_proposicion(texto, lim)
    if prop.op is None:
        raise ErrorNoSoportado("cada enunciado de la cadena debe ser una igualdad o una desigualdad")
    terminos = prop.terminos
    # Igualdad encadenada `t0 = t1 = t2`: los miembros tras el primero son
    # reescrituras del mismo valor y deben ser iguales entre sí.
    for anterior, siguiente in zip(terminos[1:], terminos[2:]):
        if not expresiones_iguales(anterior, siguiente):
            raise _ErrorEnunciadoFalso("los miembros encadenados con «=» no son iguales")
    izquierda, derecha = terminos[0], terminos[1]
    diferencia = izquierda - derecha
    libres = diferencia.free_symbols | izquierda.free_symbols | derecha.free_symbols

    if x not in libres:
        # Sin incógnita: es una IDENTIDAD (regla o cálculo numérico) y debe cumplirse siempre.
        if prop.op == "=":
            if not expresiones_iguales(izquierda, derecha):
                raise _ErrorEnunciadoFalso("la igualdad no se cumple")
        else:
            verdad = _RELACIONES_SP[prop.op](diferencia, 0)
            if verdad is not sp.true:
                if verdad is sp.false:
                    raise _ErrorEnunciadoFalso("la desigualdad no se cumple")
                raise ErrorNoSoportado("no se puede decidir una desigualdad con parámetros")
        return _Paso(False, op=prop.op)

    if libres == {x}:
        conjunto = resolver_relacion(Relacion(prop.op, izquierda, derecha), x)
        return _Paso(True, conjunto=conjunto, diferencia=diferencia, op=prop.op)

    # Con parámetros (p. ej. la regla `x - a = b`): sólo igualdades, despejadas para x.
    if prop.op != "=":
        raise ErrorNoSoportado("las desigualdades con parámetros no se verifican")
    soluciones = sp.solveset(diferencia, x)
    if not isinstance(soluciones, sp.FiniteSet) or not soluciones:
        raise ErrorNoSoportado("no se puede despejar la incógnita de forma exacta")
    return _Paso(True, soluciones=soluciones, diferencia=diferencia, op=prop.op)


class _ErrorEnunciadoFalso(ErrorVerificacion):
    codigo = "enunciado_falso"


class _ErrorImplicacion(ErrorVerificacion):
    codigo = "implicacion_invalida"


def _comprobar_implicacion(anterior: _Paso, siguiente: _Paso, x: sp.Symbol) -> None:
    """¿Todo lo que cumple `anterior` cumple `siguiente`? Si no se puede decidir, falla."""
    if anterior.conjunto is not None and siguiente.conjunto is not None:
        sobrante = sp.Complement(anterior.conjunto, siguiente.conjunto)
        if sobrante == sp.S.EmptySet:
            return
        if isinstance(sobrante, sp.Complement):
            raise ErrorNoSoportado("no se puede decidir si la implicación es válida")
        raise _ErrorImplicacion("no se deduce del enunciado anterior")
    origen = anterior.conjunto if anterior.conjunto is not None else anterior.soluciones
    if not isinstance(origen, sp.FiniteSet) or siguiente.op != "=" or siguiente.diferencia is None:
        raise ErrorNoSoportado("no se puede decidir si la implicación es válida")
    for solucion in origen:
        if not expresiones_iguales(siguiente.diferencia.subs(x, solucion), sp.Integer(0)):
            raise _ErrorImplicacion("no se deduce del enunciado anterior")


def verificar_cadena(formula: object, variable: str = "x", limites: Limites | None = None) -> Resultado:
    """Valida una fórmula con `\\implies`: cada enunciado por separado y cada paso.

    1. Se parte por `\\implies` (o `\\Rightarrow`, `⇒`); un enunciado vacío es
       `latex_mal_formado`.
    2. Cada enunciado se valida de forma INDEPENDIENTE: debe analizarse con la
       gramática restringida, ser una relación y ser coherente (una identidad
       sin incógnita debe cumplirse; una ecuación debe tener solución exacta;
       en `a = b = c` los miembros encadenados deben ser iguales).
    3. Cada paso `Pᵢ ⇒ Pᵢ₊₁` entre enunciados con incógnita debe ser válido:
       toda solución de Pᵢ satisface Pᵢ₊₁.
    La cadena sólo es válida si TODO lo anterior lo es; el informe dice qué
    enunciado falló y por qué.
    """
    lim = limites or Limites()
    try:
        x = simbolo_variable(variable)
        enunciados = dividir_implicaciones(formula, lim)  # type: ignore[arg-type]
    except ErrorVerificacion as error:
        return _fallo_por(error)

    informe: list[dict[str, Any]] = []
    pasos: list[_Paso | None] = []
    for indice, enunciado in enumerate(enunciados, start=1):
        try:
            paso = _validar_enunciado(enunciado.texto, x, lim)
            informe.append({"indice": indice, "ok": True})
            pasos.append(paso)
        except ErrorVerificacion as error:
            informe.append({"indice": indice, "ok": False, **error_a_dict(error)})
            pasos.append(None)
        except Exception as error:
            print(f"[verificador] error interno: {type(error).__name__}", file=sys.stderr)
            informe.append({"indice": indice, "ok": False, "codigo": "error_interno", "motivo": "error interno"})
            pasos.append(None)

    for indice in range(1, len(pasos)):
        anterior, siguiente = pasos[indice - 1], pasos[indice]
        if anterior is None or siguiente is None:
            continue
        if not (anterior.tiene_incognita and siguiente.tiene_incognita):
            continue
        try:
            _comprobar_implicacion(anterior, siguiente, x)
        except ErrorVerificacion as error:
            informe[indice].update({"ok": False, **error_a_dict(error)})
        except Exception as error:
            print(f"[verificador] error interno: {type(error).__name__}", file=sys.stderr)
            informe[indice].update({"ok": False, "codigo": "error_interno", "motivo": "error interno"})

    fallido = next((e for e in informe if not e["ok"]), None)
    ultimo = pasos[-1]
    normalizada = None
    if fallido is None and ultimo is not None:
        resultado_final = ultimo.conjunto if ultimo.conjunto is not None else ultimo.soluciones
        normalizada = formatear(resultado_final) if resultado_final is not None else None
    detalle = {"enunciados": informe}
    if fallido is not None:
        detalle["enunciado_fallido"] = fallido["indice"]
        return Resultado(
            False,
            f"enunciado {fallido['indice']} de {len(informe)}: {fallido['motivo']}",
            None,
            0,
            1,
            detalle,
            fallido["codigo"],
        )
    return Resultado(True, "", normalizada, 1, 1, detalle)


# ── Locución del avatar (T2) ────────────────────────────────────────────────


def verificar_locucion(texto: object, huecos: Any = (), limites: Limites | None = None) -> Resultado:
    """Envoltorio de `latex.validar_locucion` con la estructura de `Resultado`."""
    nombres = frozenset(h for h in huecos if isinstance(h, str)) if isinstance(huecos, (list, tuple, set, frozenset)) else frozenset()
    informe = validar_locucion(texto, nombres, limites)
    detalle: dict[str, Any] = {}
    if informe.errores:
        detalle["errores"] = informe.errores
    if informe.avisos:
        detalle["avisos"] = informe.avisos
    if informe.ok:
        return Resultado(True, "", None, 1, 1, detalle)
    primero = informe.errores[0]
    return Resultado(False, primero["motivo"], None, 0, 1, detalle, primero["codigo"])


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
                resultados.append(
                    _fallo(f"se agotó el tiempo de cálculo ({lim.tiempo_maximo_s} s)", codigo="limite_excedido")
                )
            except Exception as error:
                print(f"[verificador] fallo del proceso hijo: {type(error).__name__}", file=sys.stderr)
                grupo.terminate()
                grupo = _contexto().Pool(1)
                resultados.append(_fallo("error interno del verificador", codigo="error_interno"))
    finally:
        grupo.terminate()
    return resultados
