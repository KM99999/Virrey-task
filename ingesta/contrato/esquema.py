"""Esquema declarativo del contrato JSON v2.2 y validación estructural.

Fuentes (evidencia) de cada campo:
  A2  «Anexos a considerar», Anexo 2: «Contrato JSON v2.2 de Referencia
      (Estructura Mínima por Capítulo)». El paquete de ejemplo del cliente es
      idéntico campo a campo, y el cliente indicó que el ejemplo fija los
      nombres y tipos exactos.
  A1  Anexo 1 (ramas disciplinares, nivel/grado/ciclo, taxonomía CNEB).
  A3  Anexo 3 (SVG < 5 KB sin scripts, audio en CDN, política de lote).
  IC  «Ingesta Curricular JSON» (conteos, niveles de dificultad, pizarra/voz).

Todo campo de A2 es REQUERIDO («estructura mínima»). Los campos que sólo
aparecen en otros documentos son opcionales o están pendientes de decisión del
cliente (ver `T3_CLIENT_DECISIONS.md`); nunca se convierten en obligatorios
sin evidencia.

La validación estructural distingue: campo ausente, nulo, vacío, de tipo
incorrecto, con formato inválido, con valor no admitido y por encima de un
límite. Las reglas semánticas (curriculares, matemáticas, conteos) están en
`validar.py`.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from .hallazgos import (
    CONTRATO,
    Recolector,
    nombre_tipo,
    ruta_clave,
    ruta_indice,
    valor_seguro,
)

VERSION_CONTRATO = "2.2"

#: Formato del identificador canónico de capítulo (D2). Sin `:` porque T6 lo usa
#: como separador en la clave del tema (`cneb:<capitulo>:<competencia>`).
PATRON_CAPITULO_ID = r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$"
# D2 (Virrey): prefijo de las claves de capítulo DERIVADAS por el importador
# (grado + rama + tema) cuando el catálogo no trae ids oficiales. Ningún id
# oficial de `capitulos[]` puede empezar así (lo rechaza el catálogo).
PREFIJO_CLAVE_DERIVADA = "der."

DIFICULTADES = ("Básico", "Intermedio", "Avanzado")
#: Anexo 1: ramas disciplinares de los libros (Secundaria).
RAMAS = ("Aritmética", "Álgebra", "Geometría", "Trigonometría")

#: Campos mencionados en la documentación cuyo lugar en el JSON no está
#: confirmado: se aceptan con advertencia (o error en modo estricto).
CAMPOS_PENDIENTES = {"audio_cdn_url": "D7"}

_SIN_VALOR = object()


@dataclass(frozen=True)
class Campo:
    """Especificación de un campo."""

    tipo: str  # texto | entero | booleano | lista | objeto | variables
    requerido: bool = True
    nulable: bool = False
    descripcion: str = ""
    fuente: str = "A2"
    hijos: dict[str, "Campo"] | None = None
    elemento: "Campo | None" = None
    enum: tuple[str, ...] | None = None
    patron: str | None = None
    max_longitud: int | None = None
    max_elementos: int | None = None
    minimo: int | None = None
    valor_fijo: Any = _SIN_VALOR
    #: El valor es metadato y puede citarse en el informe (nunca contenido).
    citable: bool = False
    #: Requisito condicionado, documentado y comprobado en `validar.py`.
    condicion: str | None = None


# ── Longitudes máximas (seguridad: evitan entradas desmesuradas) ─────────────
_TITULO = 200
_KATEX = 500       # = Limites.max_longitud de T1/T2
_VOZ = 2000        # = Limites.max_longitud_locucion de T2
_SVG = 5120        # A3: < 5 KB

_ORDEN = Campo("entero", minimo=1, citable=True, descripcion="Posición (1, 2, 3…) única en su lista.")
_SVG_OPCIONAL = Campo(
    "texto",
    requerido=False,
    nulable=True,
    max_longitud=_SVG,
    fuente="A2/A3",
    descripcion="SVG propio, < 5 KB, sin scripts ni eventos ni referencias externas. Clave opcional.",
)
_DIFICULTAD = Campo("texto", enum=DIFICULTADES, citable=True, fuente="A2/IC", descripcion="Nivel de dificultad.")
_CAPACIDAD_ASOCIADA = Campo(
    "texto", max_longitud=_TITULO, descripcion="Debe ser una de `unidad.capacidades_minedu` (texto exacto)."
)


def _voz(descripcion: str, requerido: bool = True, fuente: str = "A2") -> Campo:
    return Campo("texto", requerido=requerido, max_longitud=_VOZ, fuente=fuente, descripcion=descripcion + " Locución: sin LaTeX (T2).")


def _katex(descripcion: str, requerido: bool = True, fuente: str = "A2") -> Campo:
    return Campo("texto", requerido=requerido, max_longitud=_KATEX, fuente=fuente, descripcion=descripcion + " KaTeX validado por T2.")


METADATA = Campo(
    "objeto",
    descripcion="Metadatos del paquete.",
    hijos={
        "es_catalogo_maestro": Campo("booleano", valor_fijo=True, citable=True, fuente="A2/IC", descripcion="Siempre `true`: todo lo importado nace en el Catálogo Maestro."),
        "institucion_id": Campo("texto", nulable=True, valor_fijo=None, fuente="A2/IC", descripcion="Siempre `null` en el Catálogo Maestro (clave requerida)."),
        "codigo_paquete": Campo("texto", patron=r"^[A-Z0-9][A-Z0-9_-]{2,63}$", citable=True, descripcion="Identificador único del paquete (p. ej. `SEC-1-ALG-CAP01-V2_2`)."),
        "version": Campo("texto", valor_fijo=VERSION_CONTRATO, citable=True, descripcion="Versión del contrato: `\"2.2\"`."),
        "marco_curricular": Campo("texto", max_longitud=_TITULO, citable=True, descripcion="Marco curricular; se compara con el del catálogo."),
        # Extensión D2 (T6): identidad canónica del capítulo. Opcional para VALIDAR
        # (el contrato A2 no la trae y un paquete sin ella sigue validando igual);
        # obligatoria para IMPORTAR (T6). Se verifica contra `capitulos[]` del catálogo.
        "capitulo_id": Campo("texto", requerido=False, nulable=True, patron=PATRON_CAPITULO_ID, citable=True, fuente="D2",
                             descripcion="Identificador canónico del capítulo (extensión D2); debe existir en `capitulos[]` del catálogo."),
    },
)

UNIDAD = Campo(
    "objeto",
    descripcion="Tema (= capítulo) y su alineación CNEB.",
    hijos={
        "rama_disciplinaria": Campo("texto", enum=RAMAS, citable=True, fuente="A2/A1", descripcion="Rama de los libros."),
        "competencia_minedu": Campo("texto", max_longitud=_TITULO, citable=True, descripcion="Nombre EXACTO de una competencia del catálogo."),
        "capacidades_minedu": Campo(
            "lista",
            max_elementos=10,
            elemento=Campo("texto", max_longitud=_TITULO, citable=True),
            descripcion="Capacidades (texto exacto) de esa competencia; sin repetir.",
        ),
        "desempeno_minedu": Campo("texto", max_longitud=1000, descripcion="Desempeño del grado; se compara con el catálogo (decisión D3)."),
        "etapa": Campo("texto", max_longitud=60, citable=True, descripcion="Etapa (`Secundaria`); debe ser la del catálogo."),
        "grado_minimo": Campo("texto", patron=r"^[1-9]\.º Grado$", citable=True, descripcion="Grado (`1.º Grado`); determina el ciclo según el catálogo."),
        "tema": Campo("texto", max_longitud=_TITULO, descripcion="Título del tema (1 tema = 1 capítulo)."),
        "activo_por_defecto": Campo("booleano", citable=True, descripcion="El cliente indicó que un tema nuevo nace activo (`true`)."),
        "tiene_motor": Campo("booleano", citable=True, descripcion="Vinculado a un motor determinista."),
        "motor_id": Campo("texto", nulable=True, patron=r"^[a-z][a-z0-9_]{0,63}$", citable=True, condicion="requerido no nulo si `tiene_motor` es true", descripcion="Clave del motor (clave requerida; `null` sólo sin motor)."),
    },
)

PASO = Campo(
    "objeto",
    hijos={
        "orden": _ORDEN,
        "titulo": Campo("texto", max_longitud=_TITULO, descripcion="Título del paso."),
        "formula_katex": _katex("Expresión de la pizarra para este paso."),
        "locucion_avatar": _voz("Guion del paso."),
    },
)

AHORA_TU = Campo(
    "objeto",
    descripcion="Bloque final «Ahora tú».",
    hijos={
        "enunciado_katex": _katex("Pregunta inmediata."),
        "respuesta_correcta": Campo("texto", max_longitud=_KATEX, descripcion="Respuesta exacta (formatos de T1); verificada con SymPy."),
        "pista": _voz("Una pista (texto plano)."),
    },
)

METODO = Campo(
    "objeto",
    hijos={
        "orden": _ORDEN,
        "titulo": Campo("texto", max_longitud=_TITULO, descripcion="Título del método."),
        "explicacion_avatar": _voz("Explicación intuitiva (2–3 oraciones, recomendación IC)."),
        "formula_katex": _katex("Regla formal; si tiene `\\implies`, cada paso se valida (T2)."),
        "ejemplo_katex": _katex("Ejemplo resuelto; validado como cadena (T2)."),
        "locucion_avatar": _voz("Guion del ejemplo."),
        "grafico_svg": _SVG_OPCIONAL,
    },
)

PROCEDIMIENTO = Campo(
    "objeto",
    hijos={
        "orden": _ORDEN,
        "titulo": Campo("texto", max_longitud=_TITULO, descripcion="Título del procedimiento."),
        "dificultad": _DIFICULTAD,
        "capacidad_asociada": _CAPACIDAD_ASOCIADA,
        "enunciado_katex": _katex("Ejercicio resuelto (ecuación o inecuación)."),
        "grafico_svg": _SVG_OPCIONAL,
        "introduccion_avatar": _voz("Introducción del procedimiento."),
        "pasos": Campo("lista", max_elementos=30, elemento=PASO, descripcion="Pasos en orden; cada paso debe deducirse del anterior."),
        "ahora_tu": AHORA_TU,
    },
)

_VALOR_PLANTILLA = Campo("entero", citable=True)

#: Incisos a), b)… de un ejercicio (acordado con el cliente el 2026-12-11).
SUBITEM = Campo(
    "objeto",
    hijos={
        "inciso": Campo("texto", patron=r"^[a-z]$", citable=True, fuente="cliente", descripcion="Letra del inciso (`a`, `b`…), única en el ejercicio."),
        "expresion_latex": _katex("Enunciado del inciso; se verifica con T1.", fuente="cliente"),
        "respuesta_latex": Campo("texto", max_longitud=_KATEX, fuente="cliente", descripcion="Respuesta exacta del inciso (formatos de T1); verificada con SymPy."),
        "validacion_sympy": Campo("texto", requerido=False, nulable=True, max_longitud=_KATEX, fuente="cliente",
                                  descripcion="Informativo: NO se evalúa ni se confía en él; T1 recalcula."),
    },
)

EJERCICIO = Campo(
    "objeto",
    hijos={
        "orden": _ORDEN,
        "dificultad": _DIFICULTAD,
        "capacidad_asociada": _CAPACIDAD_ASOCIADA,
        "es_plantilla": Campo("booleano", citable=True, descripcion="Ejercicio parametrizado."),
        "enunciado_katex": _katex("Enunciado; en plantillas usa huecos `{a}`."),
        "grafico_svg": _SVG_OPCIONAL,
        "respuesta_correcta": Campo("texto", requerido=False, max_longitud=_KATEX, condicion="requerido si `es_plantilla` es false; prohibido si es true", descripcion="Respuesta exacta (formatos de T1)."),
        "variables": Campo("variables", requerido=False, condicion="requerido si `es_plantilla` es true; prohibido si es false", descripcion="`nombre: [enteros]` por variable de plantilla."),
        "formula_respuesta": Campo("texto", requerido=False, max_longitud=_KATEX, condicion="requerido si `es_plantilla` es true; prohibido si es false", descripcion="Respuesta en función de los huecos (`{x_sol}`)."),
        "verificado_sympy": Campo("booleano", citable=True, descripcion="Declarativo: NO se confía en él; T1 recalcula."),
        "pistas": Campo("lista", max_elementos=10, elemento=_voz("Pista escalonada (texto plano)."), descripcion="Pistas escalonadas (3 recomendadas, IC)."),
        "formula_katex": _katex("Pizarra del ejercicio (sólo en el documento IC/esquema; decisión D1).", requerido=False, fuente="IC"),
        "locucion_avatar": _voz("Guion del ejercicio (sólo en el documento IC/esquema; decisión D1).", requerido=False, fuente="IC"),
        "subitems": Campo("lista", requerido=False, nulable=True, max_elementos=26, elemento=SUBITEM, fuente="cliente",
                          condicion="sólo si `es_plantilla` es false; con incisos, se verifica cada inciso y no el enunciado global",
                          descripcion="Incisos a), b)… del ejercicio; cada uno se verifica por separado."),
    },
)

PAQUETE = Campo(
    "objeto",
    descripcion="Paquete curricular v2.2: un capítulo.",
    hijos={
        "metadata_catalogo": METADATA,
        "unidad": UNIDAD,
        "metodos": Campo("lista", max_elementos=50, elemento=METODO, descripcion="Métodos del capítulo."),
        "procedimientos": Campo("lista", max_elementos=50, elemento=PROCEDIMIENTO, descripcion="Procedimientos resueltos."),
        "ejercicios": Campo("lista", max_elementos=200, elemento=EJERCICIO, descripcion="Banco de ejercicios."),
    },
)

_RE_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_RE_NOMBRE_VARIABLE = re.compile(r"^[a-z][a-z0-9_]{0,15}$")


@dataclass(frozen=True)
class OpcionesEstructura:
    #: `advertir` (por defecto) o `rechazar` los campos que el contrato no define.
    campos_desconocidos: str = "advertir"


def validar_estructura(valor: Any, campo: Campo, ruta: str, rec: Recolector, opciones: OpcionesEstructura) -> None:
    """Recorre `valor` según `campo` y anota los problemas estructurales."""
    tipo = campo.tipo
    if tipo == "objeto":
        if not isinstance(valor, dict):
            _tipo_invalido(rec, ruta, "object", valor)
            return
        assert campo.hijos is not None
        for nombre, hijo in campo.hijos.items():
            ruta_hijo = ruta_clave(ruta, nombre)
            if nombre not in valor:
                if hijo.requerido:
                    rec.error("campo_requerido_ausente", CONTRATO, ruta_hijo, "falta un campo requerido")
                continue
            contenido = valor[nombre]
            if contenido is None:
                if not hijo.nulable:
                    rec.error("campo_nulo", CONTRATO, ruta_hijo, "el campo no admite null")
                continue
            validar_estructura(contenido, hijo, ruta_hijo, rec, opciones)
        for nombre in valor:
            if nombre in campo.hijos:
                continue
            ruta_hijo = ruta_clave(ruta, str(nombre))
            decision = CAMPOS_PENDIENTES.get(nombre)
            severidad = "error" if opciones.campos_desconocidos == "rechazar" else "advertencia"
            if decision:
                rec.agregar(severidad, "campo_pendiente_decision", CONTRATO, ruta_hijo,
                            "campo citado en la documentación pero no definido en el contrato v2.2",
                            decision=f"PENDING_CLIENT_DECISION:{decision}")
            else:
                rec.agregar(severidad, "campo_desconocido", CONTRATO, ruta_hijo,
                            "campo no definido en el contrato v2.2", decision="PENDING_CLIENT_DECISION:D7")
        return

    if tipo == "lista":
        if not isinstance(valor, list):
            _tipo_invalido(rec, ruta, "array", valor)
            return
        if campo.max_elementos is not None and len(valor) > campo.max_elementos:
            rec.error("limite_excedido", CONTRATO, ruta, "demasiados elementos",
                      esperado=f"≤ {campo.max_elementos}", encontrado=str(len(valor)))
            return
        assert campo.elemento is not None
        for i, elemento in enumerate(valor):
            if elemento is None:
                rec.error("campo_nulo", CONTRATO, ruta_indice(ruta, i), "elemento null en la lista")
                continue
            validar_estructura(elemento, campo.elemento, ruta_indice(ruta, i), rec, opciones)
        return

    if tipo == "variables":
        _validar_variables(valor, ruta, rec)
        return

    if tipo == "booleano":
        if not isinstance(valor, bool):
            _tipo_invalido(rec, ruta, "boolean", valor)
        elif campo.valor_fijo is not _SIN_VALOR and valor != campo.valor_fijo:
            rec.error("valor_no_admitido", CONTRATO, ruta, "valor no admitido por el contrato",
                      esperado=valor_seguro(campo.valor_fijo), encontrado=valor_seguro(valor))
        return

    if tipo == "entero":
        if isinstance(valor, bool) or not isinstance(valor, int):
            _tipo_invalido(rec, ruta, "integer", valor)
        elif campo.minimo is not None and valor < campo.minimo:
            rec.error("valor_no_admitido", CONTRATO, ruta, "entero por debajo del mínimo",
                      esperado=f"≥ {campo.minimo}", encontrado=str(valor))
        return

    # texto
    if not isinstance(valor, str):
        if campo.valor_fijo is None:
            rec.error("valor_no_admitido", CONTRATO, ruta, "el campo debe ser null", esperado="null",
                      encontrado=f"<{nombre_tipo(valor)}>")
        else:
            _tipo_invalido(rec, ruta, "string", valor)
        return
    if campo.valor_fijo is None:
        rec.error("valor_no_admitido", CONTRATO, ruta, "el campo debe ser null", esperado="null", encontrado="<string>")
        return
    if not valor.strip():
        rec.error("campo_vacio", CONTRATO, ruta, "el texto está vacío")
        return
    if campo.max_longitud is not None and len(valor) > campo.max_longitud:
        rec.error("limite_excedido", CONTRATO, ruta, "texto demasiado largo",
                  esperado=f"≤ {campo.max_longitud} caracteres", encontrado=str(len(valor)))
        return
    if _RE_CONTROL.search(valor):
        rec.error("caracter_no_admitido", CONTRATO, ruta, "caracteres de control no admitidos")
        return
    encontrado = valor_seguro(valor) if campo.citable else None
    if campo.valor_fijo is not _SIN_VALOR and valor != campo.valor_fijo:
        rec.error("valor_no_admitido", CONTRATO, ruta, "valor no admitido por el contrato",
                  esperado=str(campo.valor_fijo), encontrado=encontrado)
    elif campo.enum is not None and valor not in campo.enum:
        rec.error("valor_no_admitido", CONTRATO, ruta, "valor fuera de la lista admitida",
                  esperado=" | ".join(campo.enum), encontrado=encontrado)
    elif campo.patron is not None and not re.match(campo.patron, valor):
        rec.error("formato_invalido", CONTRATO, ruta, "formato no válido", esperado=campo.patron, encontrado=encontrado)


def _validar_variables(valor: Any, ruta: str, rec: Recolector) -> None:
    if not isinstance(valor, dict):
        _tipo_invalido(rec, ruta, "object", valor)
        return
    if not valor:
        rec.error("campo_vacio", CONTRATO, ruta, "la plantilla no declara variables")
        return
    if len(valor) > 8:
        rec.error("limite_excedido", CONTRATO, ruta, "demasiadas variables", esperado="≤ 8", encontrado=str(len(valor)))
        return
    for nombre, valores in valor.items():
        ruta_var = ruta_clave(ruta, str(nombre))
        if not _RE_NOMBRE_VARIABLE.match(str(nombre)) or nombre in ("pi", "sqrt", "raiz", "inf", "o"):
            rec.error("formato_invalido", CONTRATO, ruta_var, "nombre de variable no válido",
                      esperado="minúscula inicial, [a-z0-9_], máx. 16; no reservado (pi, sqrt, raiz, inf, o)")
            continue
        if isinstance(valores, str):
            rec.aviso("extension_no_contractual", CONTRATO, ruta_var,
                      "variable derivada (fórmula): T1 la admite, pero el contrato v2.2 sólo muestra listas de enteros",
                      decision="PENDING_CLIENT_DECISION:D7")
            continue
        if not isinstance(valores, list):
            _tipo_invalido(rec, ruta_var, "array", valores)
            continue
        if not valores:
            rec.error("campo_vacio", CONTRATO, ruta_var, "la variable no tiene valores")
            continue
        if len(valores) > 100:
            rec.error("limite_excedido", CONTRATO, ruta_var, "demasiados valores", esperado="≤ 100", encontrado=str(len(valores)))
            continue
        for i, v in enumerate(valores):
            if isinstance(v, bool) or not isinstance(v, int):
                _tipo_invalido(rec, ruta_indice(ruta_var, i), "integer", v)
        if len({v for v in valores if isinstance(v, int) and not isinstance(v, bool)}) != len(valores):
            rec.error("elemento_duplicado", CONTRATO, ruta_var, "valores repetidos en la variable")


def _tipo_invalido(rec: Recolector, ruta: str, esperado: str, valor: Any) -> None:
    rec.error("tipo_invalido", CONTRATO, ruta, "tipo de dato incorrecto", esperado=esperado, encontrado=nombre_tipo(valor))


def recorrer_campos(campo: Campo = PAQUETE, ruta: str = "$") -> list[tuple[str, Campo]]:
    """Lista plana (ruta, campo) del esquema, para documentación y pruebas."""
    salida: list[tuple[str, Campo]] = [(ruta, campo)]
    if campo.hijos:
        for nombre, hijo in campo.hijos.items():
            salida.extend(recorrer_campos(hijo, f"{ruta}.{nombre}"))
    if campo.elemento is not None:
        salida.extend(recorrer_campos(campo.elemento, f"{ruta}[]"))
    return salida
