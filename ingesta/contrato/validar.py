"""Validación de un paquete curricular contra el contrato JSON v2.2 (T3).

Capas, en orden:
  1. JSON: tamaño, UTF-8, claves duplicadas, NaN/Infinity (`validar_texto_json`).
  2. Estructura: campos requeridos, tipos, formatos, valores admitidos (`esquema`).
  3. Curricular: etapa, grado → ciclo, rama, competencia, capacidades y
     desempeño contra el catálogo CNEB, por coincidencia EXACTA.
  4. Contenido: LaTeX y locuciones (T2), SVG, plantillas, respuestas y
     matemáticas (T1, cadenas T2), sin confiar en `verificado_sympy`.
  5. Conteos: mínimos de contrato (error) y recomendaciones (advertencia,
     configurables: decisión D5 del cliente).

Falla cerrada: lo que no se puede comprobar es un error, no un aprobado.
El informe nunca copia enunciados, locuciones ni pistas.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field, replace
from typing import Any, Mapping

from verificador.base import ErrorVerificacion, Limites
from verificador.latex import (
    dividir_implicaciones,
    huecos_sueltos,
    sustituir_huecos,
    validar_latex,
    validar_locucion,
)
from verificador.normalizar import analizar_respuesta
from verificador.verificar import Resultado, verificar_ejercicio, verificar_lote

from .catalogo import CatalogoCNEB, clave_diagnostico
from .esquema import PAQUETE, VERSION_CONTRATO, OpcionesEstructura, validar_estructura
from .hallazgos import (
    ADVERTENCIA,
    CALIDAD,
    CONTENIDO,
    CONTRATO,
    CURRICULAR,
    ERROR,
    Hallazgo,
    Recolector,
    ruta_clave,
    ruta_indice,
    valor_seguro,
)
from .svg import problemas_svg

MAX_BYTES_PAQUETE = 2 * 1024 * 1024
VERSION_INFORME = 1
_RE_CODIGO = re.compile(r"^(?P<etapa>[A-Z]{3})-(?P<grado>\d{1,2})-(?P<rama>[A-Z]{2,4})-CAP(?P<cap>\d{1,3})-V(?P<ver>\d+_\d+)$")
_RE_ORACION = re.compile(r"[^.!?…]+[.!?…]+|[^.!?…]+$")
_RE_DIGITO = re.compile(r"\d+")


# ── Política configurable ───────────────────────────────────────────────────


@dataclass(frozen=True)
class ReglaConteo:
    minimo: int | None
    maximo: int | None
    severidad: str
    descripcion: str
    decision: str | None = None


#: Mínimos de contrato (error) y recomendaciones del documento IC (advertencia
#: hasta que el cliente confirme: decisión D5).
CONTEOS_POR_DEFECTO: Mapping[str, ReglaConteo] = {
    "metodos": ReglaConteo(1, None, ERROR, "al menos un método (estructura mínima A2)"),
    "procedimientos": ReglaConteo(1, None, ERROR, "al menos un procedimiento (estructura mínima A2)"),
    "ejercicios": ReglaConteo(1, None, ERROR, "al menos un ejercicio (estructura mínima A2)"),
    "pasos": ReglaConteo(1, None, ERROR, "al menos un paso por procedimiento"),
    "capacidades_minedu": ReglaConteo(1, None, ERROR, "al menos una capacidad CNEB"),
    "procedimientos_recomendados": ReglaConteo(3, 5, ADVERTENCIA, "3 a 5 procedimientos (IC)", "D5"),
    "ejercicios_recomendados": ReglaConteo(9, None, ADVERTENCIA, "mínimo 9–12 ejercicios (IC)", "D5"),
    "plantillas": ReglaConteo(3, None, ADVERTENCIA, "al menos 3 plantillas (IC)", "D5"),
    "niveles_dificultad": ReglaConteo(3, None, ADVERTENCIA, "ejercicios en Básico, Intermedio y Avanzado (IC)", "D5"),
    "pistas": ReglaConteo(3, 3, ADVERTENCIA, "3 pistas escalonadas por ejercicio (IC)", "D5"),
    "oraciones_explicacion": ReglaConteo(2, 3, ADVERTENCIA, "explicación de 2–3 oraciones (IC)", "D5"),
}


@dataclass(frozen=True)
class Politica:
    #: `advertir` | `rechazar` campos no definidos por el contrato.
    campos_desconocidos: str = "advertir"
    #: `revertir` (todo o nada) | `omitir_items` — decisión D6, sólo informativa en T3.
    lote: str = "revertir"
    #: Exigir que `desempeno_minedu` coincida literalmente con el catálogo (D3).
    desempeno_estricto: bool = False
    #: Exigir `formula_katex` y `locucion_avatar` en cada ejercicio (D1).
    exigir_voz_en_ejercicios: bool = False
    #: Sin catálogo no se puede validar la alineación curricular: error (falla cerrada).
    exigir_catalogo: bool = True
    #: Notación simbólica en locuciones: error en vez de advertencia.
    locucion_estricta: bool = False
    #: Cálculos SymPy en un proceso hijo con límite de tiempo (T1).
    aislamiento: bool = True
    conteos: Mapping[str, ReglaConteo] = field(default_factory=lambda: dict(CONTEOS_POR_DEFECTO))
    limites: Limites = field(default_factory=Limites)

    def __post_init__(self) -> None:
        if self.campos_desconocidos not in ("advertir", "rechazar"):
            raise ValueError("campos_desconocidos: advertir | rechazar")
        if self.lote not in ("revertir", "omitir_items"):
            raise ValueError("lote: revertir | omitir_items")

    def con_conteos_estrictos(self) -> "Politica":
        """Todas las recomendaciones de conteo pasan a ser errores."""
        return replace(self, conteos={k: replace(r, severidad=ERROR) for k, r in self.conteos.items()})


# ── Informe ─────────────────────────────────────────────────────────────────


@dataclass
class InformeValidacion:
    ok: bool
    importable: bool
    politica_lote: str
    identificacion: dict[str, Any]
    resumen: dict[str, Any]
    hallazgos: list[Hallazgo]
    items_invalidos: list[str]
    sha256: str | None = None
    # D2 (Virrey): ¿el catálogo usado trae `capitulos[]`? None = sin catálogo.
    # El importador elige con esto entre id oficial y clave derivada.
    catalogo_capitulos: bool | None = None

    @property
    def errores(self) -> list[Hallazgo]:
        return [h for h in self.hallazgos if h.severidad == ERROR]

    @property
    def advertencias(self) -> list[Hallazgo]:
        return [h for h in self.hallazgos if h.severidad == ADVERTENCIA]

    def a_dict(self) -> dict[str, Any]:
        return {
            "version": VERSION_INFORME,
            "contrato": VERSION_CONTRATO,
            "ok": self.ok,
            "importable": self.importable,
            "politica_lote": self.politica_lote,
            "sha256": self.sha256,
            "identificacion": self.identificacion,
            "resumen": self.resumen,
            "items_invalidos": self.items_invalidos,
            "hallazgos": [h.a_dict() for h in self.hallazgos],
            "catalogo": {"capitulos": self.catalogo_capitulos},
        }


# ── Tareas matemáticas (T1 / cadenas T2) ────────────────────────────────────


@dataclass
class _Tarea:
    item: dict[str, Any]
    #: Ruta a la que se atribuye cada enunciado de una cadena (1-based → índice-1).
    rutas: list[str]
    tipo: str  # ejercicio | plantilla | cadena
    ruta_respuesta: str = ""
    ruta_enunciado: str = ""
    ruta_variables: str = ""
    #: En un enlace entre pasos, el enunciado 1 es contexto ya validado aparte.
    omitir_primero: bool = False
    verificado_declarado: Any = None


def _texto(objeto: Any, clave: str) -> str | None:
    """El texto del campo si es un str no vacío; si no, None (la estructura ya lo informó)."""
    if isinstance(objeto, dict):
        valor = objeto.get(clave)
        if isinstance(valor, str) and valor.strip():
            return valor
    return None


def _lista(objeto: Any, clave: str) -> list[Any] | None:
    if isinstance(objeto, dict) and isinstance(objeto.get(clave), list):
        return objeto[clave]
    return None


class _Validador:
    def __init__(self, catalogo: CatalogoCNEB | None, politica: Politica) -> None:
        self.catalogo = catalogo
        self.p = politica
        self.rec = Recolector()
        self.tareas: list[_Tarea] = []
        self.identificacion: dict[str, Any] = {}
        self.capacidades_declaradas: set[str] | None = None
        self._codigo_grado: str | None = None

    # ── Utilidades ──────────────────────────────────────────────────────────

    def _conteo(self, regla: str, cantidad: int, ruta: str, que: str) -> None:
        r = self.p.conteos.get(regla)
        if r is None:
            return
        categoria = CALIDAD if r.severidad == ADVERTENCIA or r.decision else CONTRATO
        decision = f"PENDING_CLIENT_DECISION:{r.decision}" if r.decision else None
        rango = f"{r.minimo if r.minimo is not None else 0}–{r.maximo if r.maximo is not None else '∞'}"
        if r.minimo is not None and cantidad < r.minimo:
            self.rec.agregar(r.severidad, "conteo_insuficiente", categoria, ruta, f"{que}: {r.descripcion}",
                             esperado=rango, encontrado=str(cantidad), decision=decision)
        elif r.maximo is not None and cantidad > r.maximo:
            self.rec.agregar(r.severidad, "conteo_excesivo", categoria, ruta, f"{que}: {r.descripcion}",
                             esperado=rango, encontrado=str(cantidad), decision=decision)

    def _ordenes(self, lista: list[Any], ruta: str) -> None:
        vistos: set[int] = set()
        validos: list[int] = []
        for i, elemento in enumerate(lista):
            orden = elemento.get("orden") if isinstance(elemento, dict) else None
            if isinstance(orden, bool) or not isinstance(orden, int) or orden < 1:
                continue
            if orden in vistos:
                self.rec.error("orden_duplicado", CONTRATO, ruta_clave(ruta_indice(ruta, i), "orden"),
                               "valor de «orden» repetido en la lista", encontrado=str(orden))
            vistos.add(orden)
            validos.append(orden)
        if validos and sorted(set(validos)) != list(range(1, len(set(validos)) + 1)):
            self.rec.aviso("orden_no_consecutivo", CALIDAD, ruta, "los valores de «orden» no son 1, 2, 3… consecutivos")

    def _locucion(self, objeto: Any, clave: str, ruta: str, huecos: frozenset[str] = frozenset()) -> None:
        texto = _texto(objeto, clave)
        if texto is None:
            return
        self._locucion_texto(texto, ruta_clave(ruta, clave), huecos)

    def _ya_fallo(self, ruta: str) -> bool:
        """El campo ya tiene un error estructural: no se repite el diagnóstico."""
        return any(h.ruta == ruta and h.severidad == ERROR for h in self.rec.hallazgos)

    def _locucion_texto(self, texto: str, ruta: str, huecos: frozenset[str] = frozenset()) -> None:
        if self._ya_fallo(ruta):
            return
        informe = validar_locucion(texto, huecos, self.p.limites, estricto=self.p.locucion_estricta)
        for e in informe.errores:
            self.rec.error(e["codigo"], CONTENIDO, ruta, e["motivo"], origen="T2")
        for a in informe.avisos:
            self.rec.aviso(a["codigo"], CALIDAD, ruta, a["motivo"], origen="T2")

    def _svg(self, objeto: Any, ruta: str) -> None:
        texto = _texto(objeto, "grafico_svg")
        if texto is None:
            return
        if self._ya_fallo(ruta_clave(ruta, "grafico_svg")):
            return
        problema = problemas_svg(texto)
        if problema:
            self.rec.error("svg_no_admitido", CONTENIDO, ruta_clave(ruta, "grafico_svg"), problema)

    def _latex(self, texto: str, ruta: str) -> bool:
        """Valida LaTeX (T2) enunciado por enunciado. Devuelve si es válido."""
        if self._ya_fallo(ruta):
            return False
        try:
            enunciados = dividir_implicaciones(texto, self.p.limites)
        except ErrorVerificacion as error:
            self.rec.error(error.codigo, CONTENIDO, ruta, error.motivo, origen="T2")
            return False
        valido = True
        for e in enunciados:
            informe = validar_latex(e.texto, self.p.limites)
            if not informe.ok:
                primero = informe.errores[0]
                self.rec.error(primero["codigo"], CONTENIDO, ruta, primero["motivo"], origen="T2")
                valido = False
                break
        return valido

    def _cadena(self, texto: str, ruta: str) -> None:
        if self._ya_fallo(ruta):
            return
        self.tareas.append(_Tarea({"tipo": "cadena", "formula": texto}, [ruta] * self.p.limites.max_enunciados_cadena, "cadena"))

    def _capacidad_asociada(self, objeto: Any, ruta: str) -> None:
        capacidad = _texto(objeto, "capacidad_asociada")
        if capacidad is None or self.capacidades_declaradas is None:
            return
        if capacidad not in self.capacidades_declaradas:
            self.rec.error("capacidad_asociada_no_declarada", CURRICULAR, ruta_clave(ruta, "capacidad_asociada"),
                           "no coincide literalmente con ninguna de `unidad.capacidades_minedu`",
                           encontrado=valor_seguro(capacidad))

    # ── Metadatos ───────────────────────────────────────────────────────────

    def metadatos(self, meta: Any) -> None:
        codigo = _texto(meta, "codigo_paquete")
        version = _texto(meta, "version")
        self.identificacion.update({"codigo_paquete": codigo, "version": version, "capitulo": None})
        if codigo is None:
            return
        ruta = "$.metadata_catalogo.codigo_paquete"
        m = _RE_CODIGO.match(codigo)
        if not m:
            self.rec.aviso("codigo_paquete_formato_no_confirmado", CALIDAD, ruta,
                           "no sigue el patrón del ejemplo (ETA-G-RAM-CAPnn-Vx_y); el formato no está confirmado",
                           esperado="p. ej. SEC-1-ALG-CAP01-V2_2", encontrado=valor_seguro(codigo),
                           decision="PENDING_CLIENT_DECISION:D2")
            self.rec.aviso("capitulo_no_identificado", CURRICULAR, "$.metadata_catalogo",
                           "no se puede deducir el número de capítulo: el contrato no tiene un campo explícito",
                           decision="PENDING_CLIENT_DECISION:D2")
            return
        self.identificacion["capitulo"] = int(m["cap"])
        if version is not None and m["ver"].replace("_", ".") != version:
            self.rec.aviso("codigo_paquete_inconsistente", CURRICULAR, ruta,
                           "la versión del código no coincide con `metadata_catalogo.version`",
                           esperado=version, encontrado=m["ver"].replace("_", "."))
        self._codigo_grado = m["grado"]

    # ── Capítulo canónico (extensión D2, T6) ────────────────────────────────

    def capitulo(self, meta: Any) -> None:
        """`metadata_catalogo.capitulo_id` contra `capitulos[]` del catálogo.

        Ausente: no se informa nada y la identificación no cambia (el contrato A2
        no lo trae; exigirlo es cosa del importador). Presente con formato válido:
        se añaden `capitulo_id` y `capitulo_verificado` a la identificación. Presente: sólo queda `capitulo_verificado = True` si el
        catálogo tiene capítulos, el id existe y corresponde a la competencia,
        el grado y la rama del paquete. Nunca se deduce de `codigo_paquete`.
        """
        ruta = "$.metadata_catalogo.capitulo_id"
        if not isinstance(meta, dict) or meta.get("capitulo_id") is None or self._ya_fallo(ruta):
            return
        capitulo_id = meta["capitulo_id"]
        if not isinstance(capitulo_id, str):
            return
        self.identificacion["capitulo_id"] = capitulo_id
        self.identificacion["capitulo_verificado"] = False
        catalogo = self.catalogo
        if catalogo is None:
            return  # ya hay `catalogo_no_disponible`
        if catalogo.capitulos is None:
            self.rec.aviso("capitulo_no_verificable", CURRICULAR, ruta,
                           "el catálogo no trae `capitulos[]`: el identificador no se puede verificar",
                           encontrado=valor_seguro(capitulo_id), decision="PENDING_CLIENT_DECISION:D2")
            return
        capitulo = catalogo.capitulo(capitulo_id)
        if capitulo is None:
            self.rec.error("capitulo_desconocido", CURRICULAR, ruta, "capítulo inexistente en `capitulos[]` del catálogo",
                           encontrado=valor_seguro(capitulo_id))
            return
        fallos = 0
        competencia_id = self.identificacion.get("competencia_id")
        if competencia_id is None or competencia_id not in capitulo.competencia_ids:
            fallos += 1
            self.rec.error("capitulo_competencia_no_corresponde", CURRICULAR, ruta,
                           "la competencia del paquete no figura en las del capítulo en el catálogo",
                           esperado=" | ".join(capitulo.competencia_ids), encontrado=valor_seguro(competencia_id))
        grado = self.identificacion.get("grado")
        if capitulo.grado is not None and grado != capitulo.grado:
            fallos += 1
            self.rec.error("capitulo_grado_no_corresponde", CURRICULAR, ruta,
                           "el grado del paquete no es el del capítulo en el catálogo",
                           esperado=capitulo.grado, encontrado=valor_seguro(grado))
        rama = self.identificacion.get("rama")
        if capitulo.rama is not None and rama != capitulo.rama:
            fallos += 1
            self.rec.error("capitulo_rama_no_corresponde", CURRICULAR, ruta,
                           "la rama del paquete no es la del capítulo en el catálogo",
                           esperado=capitulo.rama, encontrado=valor_seguro(rama))
        self.identificacion["capitulo_verificado"] = fallos == 0

    # ── Unidad y alineación curricular ──────────────────────────────────────

    def unidad(self, unidad: Any, meta: Any) -> None:
        etapa = _texto(unidad, "etapa")
        grado = _texto(unidad, "grado_minimo")
        rama = _texto(unidad, "rama_disciplinaria")
        nombre = _texto(unidad, "competencia_minedu")
        desempeno = _texto(unidad, "desempeno_minedu")
        capacidades = _lista(unidad, "capacidades_minedu")
        self.identificacion.update({"etapa": etapa, "grado": grado, "ciclo": None, "rama": rama, "competencia_id": None})

        if capacidades is not None:
            textos = [c for c in capacidades if isinstance(c, str)]
            self.capacidades_declaradas = set(textos)
            self._conteo("capacidades_minedu", len(capacidades), "$.unidad.capacidades_minedu", "capacidades")
            vistos: set[str] = set()
            for i, c in enumerate(capacidades):
                if isinstance(c, str):
                    if c in vistos:
                        self.rec.error("elemento_duplicado", CONTRATO, ruta_indice("$.unidad.capacidades_minedu", i),
                                       "capacidad repetida")
                    vistos.add(c)

        if grado is not None and self._codigo_grado is not None:
            digito = _RE_DIGITO.match(grado)
            if digito and digito.group(0) != self._codigo_grado:
                self.rec.aviso("codigo_paquete_inconsistente", CURRICULAR, "$.metadata_catalogo.codigo_paquete",
                               "el grado del código no coincide con `unidad.grado_minimo`",
                               esperado=digito.group(0), encontrado=self._codigo_grado)

        if isinstance(unidad, dict):
            if unidad.get("tiene_motor") is True and "motor_id" in unidad and unidad.get("motor_id") is None:
                self.rec.error("campo_nulo", CONTRATO, "$.unidad.motor_id", "`tiene_motor` es true: falta la clave del motor")
            if unidad.get("tiene_motor") is False and isinstance(unidad.get("motor_id"), str):
                self.rec.aviso("campo_incompatible", CONTRATO, "$.unidad.motor_id", "`tiene_motor` es false pero hay `motor_id`")
            if unidad.get("activo_por_defecto") is False:
                self.rec.aviso("activo_por_defecto_falso", CURRICULAR, "$.unidad.activo_por_defecto",
                               "el cliente indicó que un tema nuevo nace activo (true)")

        catalogo = self.catalogo
        if catalogo is None:
            agregar = self.rec.error if self.p.exigir_catalogo else self.rec.aviso
            agregar("catalogo_no_disponible", CURRICULAR, "$.unidad",
                    "sin catálogo CNEB no se puede comprobar etapa, grado, ciclo, competencia, capacidades ni desempeño")
            return

        marco = _texto(meta, "marco_curricular")
        if marco is not None and marco != catalogo.marco_curricular:
            if marco.startswith("CNEB"):
                self.rec.aviso("marco_curricular_distinto", CURRICULAR, "$.metadata_catalogo.marco_curricular",
                               "difiere del marco del catálogo", esperado=catalogo.marco_curricular,
                               encontrado=valor_seguro(marco))
            else:
                self.rec.error("marco_curricular_no_admitido", CURRICULAR, "$.metadata_catalogo.marco_curricular",
                               "el marco curricular no es el CNEB del catálogo", esperado=catalogo.marco_curricular,
                               encontrado=valor_seguro(marco))

        if etapa is not None and etapa != catalogo.etapa:
            self.rec.error("etapa_no_cubierta_por_catalogo", CURRICULAR, "$.unidad.etapa",
                           "el catálogo suministrado no cubre esta etapa", esperado=catalogo.etapa,
                           encontrado=valor_seguro(etapa))
        if grado is not None:
            ciclo = catalogo.ciclo_por_grado.get(grado)
            if ciclo is None:
                self.rec.error("grado_no_admitido", CURRICULAR, "$.unidad.grado_minimo",
                               "grado inexistente en los ciclos del catálogo",
                               esperado=" | ".join(catalogo.ciclo_por_grado), encontrado=valor_seguro(grado))
            else:
                self.identificacion["ciclo"] = ciclo

        competencia = None
        if nombre is not None:
            competencia = catalogo.competencia(nombre)
            if competencia is None:
                parecida = catalogo.competencia_parecida(nombre)
                if parecida is not None:
                    self.rec.error("competencia_redaccion_distinta", CURRICULAR, "$.unidad.competencia_minedu",
                                   "la competencia difiere del catálogo en la redacción; se exige el texto exacto",
                                   esperado=parecida.nombre, encontrado=valor_seguro(nombre))
                else:
                    self.rec.error("competencia_desconocida", CURRICULAR, "$.unidad.competencia_minedu",
                                   "competencia inexistente en el catálogo",
                                   esperado=" | ".join(c.nombre for c in catalogo.competencias),
                                   encontrado=valor_seguro(nombre))
            else:
                self.identificacion["competencia_id"] = competencia.id
                if rama is not None and rama not in competencia.ramas_base:
                    self.rec.aviso("rama_no_afin_a_competencia", CURRICULAR, "$.unidad.rama_disciplinaria",
                                   "la rama no figura entre las ramas afines de la competencia en el catálogo",
                                   esperado=" | ".join(competencia.ramas_afines), encontrado=valor_seguro(rama))

        if capacidades is not None and competencia is not None:
            for i, capacidad in enumerate(capacidades):
                if not isinstance(capacidad, str) or capacidad in competencia.capacidades:
                    continue
                ruta = ruta_indice("$.unidad.capacidades_minedu", i)
                otra = catalogo.competencia_de_capacidad(capacidad)
                parecida = next((c for c in competencia.capacidades
                                 if clave_diagnostico(c) == clave_diagnostico(capacidad)), None)
                if otra is not None:
                    self.rec.error("capacidad_de_otra_competencia", CURRICULAR, ruta,
                                   "la capacidad pertenece a otra competencia: un capítulo con varias competencias "
                                   "debe separarse en paquetes", esperado=competencia.nombre,
                                   encontrado=otra.nombre, decision="PENDING_CLIENT_DECISION:D4")
                elif parecida is not None:
                    self.rec.error("capacidad_redaccion_distinta", CURRICULAR, ruta,
                                   "la capacidad difiere del catálogo en la redacción; se exige el texto exacto",
                                   esperado=parecida, encontrado=valor_seguro(capacidad))
                else:
                    self.rec.error("capacidad_desconocida", CURRICULAR, ruta,
                                   "capacidad inexistente en la competencia del catálogo",
                                   encontrado=valor_seguro(capacidad))

        if desempeno is not None and competencia is not None and grado in competencia.desempenos_por_grado:
            referencia = competencia.desempenos_por_grado[grado]
            if desempeno not in referencia:
                severidad = ERROR if self.p.desempeno_estricto else ADVERTENCIA
                parecido = next((d for d in referencia if clave_diagnostico(d) == clave_diagnostico(desempeno)), None)
                mensaje = (
                    "difiere sólo en la redacción de un desempeño del catálogo" if parecido
                    else f"no coincide literalmente con ninguno de los {len(referencia)} desempeños referenciales del grado"
                )
                self.rec.agregar(severidad, "desempeno_no_coincide_catalogo", CURRICULAR, "$.unidad.desempeno_minedu",
                                 mensaje, esperado=parecido, decision="PENDING_CLIENT_DECISION:D3")

    # ── Métodos ─────────────────────────────────────────────────────────────

    def metodos(self, metodos: list[Any]) -> None:
        self._conteo("metodos", len(metodos), "$.metodos", "métodos")
        self._ordenes(metodos, "$.metodos")
        for i, metodo in enumerate(metodos):
            ruta = ruta_indice("$.metodos", i)
            if not isinstance(metodo, dict):
                continue
            self._locucion(metodo, "explicacion_avatar", ruta)
            self._locucion(metodo, "locucion_avatar", ruta)
            explicacion = _texto(metodo, "explicacion_avatar")
            if explicacion is not None:
                oraciones = [o for o in _RE_ORACION.findall(explicacion) if o.strip()]
                self._conteo("oraciones_explicacion", len(oraciones), ruta_clave(ruta, "explicacion_avatar"), "oraciones")
            for clave in ("formula_katex", "ejemplo_katex"):
                texto = _texto(metodo, clave)
                if texto is not None:
                    self._cadena(texto, ruta_clave(ruta, clave))
            self._svg(metodo, ruta)

    # ── Procedimientos ──────────────────────────────────────────────────────

    def procedimientos(self, procedimientos: list[Any]) -> None:
        self._conteo("procedimientos", len(procedimientos), "$.procedimientos", "procedimientos")
        if procedimientos:
            self._conteo("procedimientos_recomendados", len(procedimientos), "$.procedimientos", "procedimientos")
        self._ordenes(procedimientos, "$.procedimientos")
        for i, proc in enumerate(procedimientos):
            ruta = ruta_indice("$.procedimientos", i)
            if not isinstance(proc, dict):
                continue
            self._capacidad_asociada(proc, ruta)
            self._locucion(proc, "introduccion_avatar", ruta)
            self._svg(proc, ruta)
            enunciado = _texto(proc, "enunciado_katex")
            contexto: str | None = None
            if enunciado is not None:
                ruta_enunciado = ruta_clave(ruta, "enunciado_katex")
                self._cadena(enunciado, ruta_enunciado)
                contexto = self._ultimo_enunciado(enunciado)
            pasos = _lista(proc, "pasos")
            if pasos is not None:
                ruta_pasos = ruta_clave(ruta, "pasos")
                self._conteo("pasos", len(pasos), ruta_pasos, "pasos")
                self._ordenes(pasos, ruta_pasos)
                for k, paso in enumerate(pasos):
                    ruta_paso = ruta_indice(ruta_pasos, k)
                    if not isinstance(paso, dict):
                        contexto = None
                        continue
                    self._locucion(paso, "locucion_avatar", ruta_paso)
                    formula = _texto(paso, "formula_katex")
                    if formula is None:
                        contexto = None
                        continue
                    ruta_formula = ruta_clave(ruta_paso, "formula_katex")
                    if self._ya_fallo(ruta_formula):
                        contexto = None
                        continue
                    # Cada paso se valida enlazado con el último enunciado anterior:
                    # «contexto ⇒ paso»; el enunciado 1 (contexto) ya se validó.
                    if contexto is not None:
                        self.tareas.append(_Tarea(
                            {"tipo": "cadena", "formula": f"{contexto} \\implies {formula}"},
                            [ruta_formula] * (self.p.limites.max_enunciados_cadena + 1),
                            "cadena",
                            omitir_primero=True,
                        ))
                    else:
                        self._cadena(formula, ruta_formula)
                    contexto = self._ultimo_enunciado(formula)
            ahora = proc.get("ahora_tu")
            if isinstance(ahora, dict):
                ruta_ahora = ruta_clave(ruta, "ahora_tu")
                self._locucion(ahora, "pista", ruta_ahora)
                self._ejercicio_simple(ahora, ruta_ahora, None)

    def _ultimo_enunciado(self, texto: str) -> str | None:
        try:
            return dividir_implicaciones(texto, self.p.limites)[-1].texto.strip()
        except ErrorVerificacion:
            return None

    # ── Ejercicios ──────────────────────────────────────────────────────────

    def ejercicios(self, ejercicios: list[Any]) -> None:
        self._conteo("ejercicios", len(ejercicios), "$.ejercicios", "ejercicios")
        if ejercicios:
            self._conteo("ejercicios_recomendados", len(ejercicios), "$.ejercicios", "ejercicios")
        self._ordenes(ejercicios, "$.ejercicios")
        plantillas = 0
        niveles: set[str] = set()
        sin_voz = 0
        for i, ej in enumerate(ejercicios):
            ruta = ruta_indice("$.ejercicios", i)
            if not isinstance(ej, dict):
                continue
            if isinstance(ej.get("dificultad"), str):
                niveles.add(ej["dificultad"])
            self._capacidad_asociada(ej, ruta)
            self._svg(ej, ruta)
            es_plantilla = ej.get("es_plantilla")
            huecos: frozenset[str] = frozenset()
            if es_plantilla is True:
                plantillas += 1
                if isinstance(ej.get("variables"), dict):
                    huecos = frozenset(n for n in ej["variables"] if isinstance(n, str))
            pistas = _lista(ej, "pistas")
            if pistas is not None:
                self._conteo("pistas", len(pistas), ruta_clave(ruta, "pistas"), "pistas")
                for k, pista in enumerate(pistas):
                    if isinstance(pista, str) and pista.strip():
                        self._locucion_texto(pista, ruta_indice(ruta_clave(ruta, "pistas"), k), huecos)
            # Pizarra y voz del ejercicio (decisión D1): opcionales salvo política.
            for clave in ("formula_katex", "locucion_avatar"):
                if clave not in ej or ej.get(clave) is None:
                    if self.p.exigir_voz_en_ejercicios:
                        self.rec.error("campo_requerido_ausente", CONTRATO, ruta_clave(ruta, clave),
                                       "la política exige pizarra y voz en cada ejercicio",
                                       decision="PENDING_CLIENT_DECISION:D1")
                    elif clave == "locucion_avatar":
                        sin_voz += 1
            self._locucion(ej, "locucion_avatar", ruta, huecos)
            formula = _texto(ej, "formula_katex")
            if formula is not None:
                if huecos:
                    try:
                        formula = sustituir_huecos(formula, {h: "1" for h in huecos})
                    except ErrorVerificacion as error:
                        self.rec.error(error.codigo, CONTENIDO, ruta_clave(ruta, "formula_katex"), error.motivo, origen="T2")
                        formula = None
                if formula is not None:
                    self._latex(formula, ruta_clave(ruta, "formula_katex"))

            subitems = _lista(ej, "subitems")
            if es_plantilla is True:
                if subitems:
                    self.rec.error("campo_incompatible", CONTRATO, ruta_clave(ruta, "subitems"),
                                   "los incisos sólo se admiten en ejercicios que no son plantilla")
                self._plantilla(ej, ruta)
            elif es_plantilla is False and subitems:
                # Con incisos, el enunciado y la respuesta globales («a) …; b) …»)
                # sólo se muestran: lo que se verifica es cada inciso.
                if "respuesta_correcta" not in ej:
                    self.rec.error("campo_requerido_ausente", CONTRATO, ruta_clave(ruta, "respuesta_correcta"),
                                   "un ejercicio que no es plantilla necesita respuesta")
                enunciado = _texto(ej, "enunciado_katex")
                if enunciado is not None:
                    self._latex(enunciado, ruta_clave(ruta, "enunciado_katex"))
                self._subitems(subitems, ruta_clave(ruta, "subitems"), ej.get("verificado_sympy"))
            elif es_plantilla is False:
                for clave in ("variables", "formula_respuesta"):
                    if ej.get(clave) is not None:
                        self.rec.error("campo_incompatible", CONTRATO, ruta_clave(ruta, clave),
                                       "sólo se admite en plantillas (`es_plantilla: true`)")
                if "respuesta_correcta" not in ej:
                    self.rec.error("campo_requerido_ausente", CONTRATO, ruta_clave(ruta, "respuesta_correcta"),
                                   "un ejercicio que no es plantilla necesita respuesta")
                elif ej.get("respuesta_correcta") is None:
                    self.rec.error("campo_nulo", CONTRATO, ruta_clave(ruta, "respuesta_correcta"), "el campo no admite null")
                else:
                    self._ejercicio_simple(ej, ruta, ej.get("verificado_sympy"))
        if ejercicios:
            self._conteo("plantillas", plantillas, "$.ejercicios", "plantillas")
            self._conteo("niveles_dificultad", len(niveles), "$.ejercicios", "niveles de dificultad")
        if sin_voz and not self.p.exigir_voz_en_ejercicios:
            self.rec.aviso("voz_ejercicio_ausente", CALIDAD, "$.ejercicios",
                           f"{sin_voz} ejercicio(s) sin `formula_katex`/`locucion_avatar`: el documento IC los "
                           "pide, el contrato A2 no", decision="PENDING_CLIENT_DECISION:D1")

    def _subitems(self, subitems: list[Any], ruta: str, declarado: Any) -> None:
        """Incisos a), b)…: letras únicas y cada inciso verificado como un ejercicio."""
        vistos: set[str] = set()
        for k, sub in enumerate(subitems):
            ruta_sub = ruta_indice(ruta, k)
            if not isinstance(sub, dict):
                continue
            inciso = sub.get("inciso")
            if isinstance(inciso, str):
                if inciso in vistos:
                    self.rec.error("elemento_duplicado", CONTRATO, ruta_clave(ruta_sub, "inciso"),
                                   "inciso repetido en el ejercicio", encontrado=inciso)
                vistos.add(inciso)
            self._ejercicio_simple(sub, ruta_sub, declarado, "expresion_latex", "respuesta_latex")

    def _ejercicio_simple(
        self,
        objeto: dict[str, Any],
        ruta: str,
        declarado: Any,
        clave_enunciado: str = "enunciado_katex",
        clave_respuesta: str = "respuesta_correcta",
    ) -> None:
        """Ejercicio no parametrizado, inciso o «Ahora tú»: LaTeX, formato de respuesta y T1."""
        enunciado = _texto(objeto, clave_enunciado)
        respuesta = _texto(objeto, clave_respuesta)
        if enunciado is None or respuesta is None:
            return
        ruta_enunciado = ruta_clave(ruta, clave_enunciado)
        ruta_respuesta = ruta_clave(ruta, clave_respuesta)
        if self._ya_fallo(ruta_respuesta) or not self._latex(enunciado, ruta_enunciado):
            return
        try:
            analizar_respuesta(respuesta, "x", self.p.limites)
        except ErrorVerificacion as error:
            self.rec.error("formato_respuesta_invalido", CONTENIDO, ruta_respuesta,
                           f"la respuesta no tiene un formato admitido: {error.motivo}", origen="T1")
            return
        self.tareas.append(_Tarea(
            {"enunciado": enunciado, "respuesta": respuesta},
            [], "ejercicio", ruta_respuesta=ruta_respuesta, ruta_enunciado=ruta_enunciado,
            verificado_declarado=declarado,
        ))

    def _plantilla(self, ej: dict[str, Any], ruta: str) -> None:
        if "respuesta_correcta" in ej and ej.get("respuesta_correcta") is not None:
            self.rec.error("campo_incompatible", CONTRATO, ruta_clave(ruta, "respuesta_correcta"),
                           "una plantilla usa `formula_respuesta`, no `respuesta_correcta`")
        faltan = False
        for clave in ("variables", "formula_respuesta"):
            if clave not in ej:
                self.rec.error("campo_requerido_ausente", CONTRATO, ruta_clave(ruta, clave), "una plantilla lo necesita")
                faltan = True
            elif ej.get(clave) is None:
                self.rec.error("campo_nulo", CONTRATO, ruta_clave(ruta, clave), "el campo no admite null")
                faltan = True
        variables = ej.get("variables")
        enunciado = _texto(ej, "enunciado_katex")
        formula = _texto(ej, "formula_respuesta")
        if faltan or not isinstance(variables, dict) or enunciado is None or formula is None:
            return
        if self.rec.hay_errores_en(ruta_clave(ruta, "variables")):
            return
        declaradas = set(variables)
        usadas: set[str] = set()
        ok = True
        for clave, texto in (("enunciado_katex", enunciado), ("formula_respuesta", formula)):
            sueltos = set(huecos_sueltos(texto))
            usadas |= sueltos
            sobrantes = sorted(sueltos - declaradas)
            if sobrantes:
                ok = False
                self.rec.error("hueco_no_declarado", CONTENIDO, ruta_clave(ruta, clave),
                               "la plantilla usa huecos que no están en `variables`",
                               encontrado=", ".join("{" + s + "}" for s in sobrantes[:5]))
        for derivada in (v for v in variables.values() if isinstance(v, str)):
            usadas |= set(huecos_sueltos(derivada))
        for nombre in sorted(declaradas - usadas):
            self.rec.aviso("variable_no_usada", CALIDAD, ruta_clave(ruta_clave(ruta, "variables"), nombre),
                           "variable declarada que no aparece en el enunciado ni en la fórmula")
        if not ok:
            return
        self.tareas.append(_Tarea(
            {"es_plantilla": True, "enunciado": enunciado, "formula_respuesta": formula, "variables": variables},
            [], "plantilla", ruta_respuesta=ruta_clave(ruta, "formula_respuesta"),
            ruta_enunciado=ruta_clave(ruta, "enunciado_katex"), ruta_variables=ruta_clave(ruta, "variables"),
            verificado_declarado=ej.get("verificado_sympy"),
        ))

    # ── Matemáticas ─────────────────────────────────────────────────────────

    def ejecutar_tareas(self) -> dict[str, int]:
        if not self.tareas:
            return {"verificaciones": 0, "combinaciones": 0}
        items = [t.item for t in self.tareas]
        if self.p.aislamiento:
            resultados = verificar_lote(items, self.p.limites)
        else:
            resultados = [verificar_ejercicio(item, self.p.limites) for item in items]
        combinaciones = 0
        for tarea, resultado in zip(self.tareas, resultados):
            combinaciones += resultado.combinaciones_verificadas
            self._resultado(tarea, resultado)
        return {"verificaciones": len(self.tareas), "combinaciones": combinaciones}

    def _resultado(self, tarea: _Tarea, r: Resultado) -> None:
        if tarea.tipo == "cadena":
            enunciados = r.detalle.get("enunciados")
            if r.ok:
                return
            if not enunciados:
                self.rec.error(r.codigo or "no_verificable", CONTENIDO, tarea.rutas[0], r.motivo, origen="T2")
                return
            for e in enunciados:
                if e.get("ok") or (tarea.omitir_primero and e["indice"] == 1):
                    continue
                indice = e["indice"] - (1 if tarea.omitir_primero else 0)
                self.rec.error(e.get("codigo") or "no_verificable", CONTENIDO, tarea.rutas[0],
                               f"enunciado {indice}: {e.get('motivo', '')}", origen="T2")
                return
            return
        if r.ok:
            if tarea.verificado_declarado is False:
                self.rec.aviso("verificado_sympy_desactualizado", CALIDAD, tarea.ruta_respuesta,
                               "el paquete declara verificado_sympy=false, pero T1 lo verifica", origen="T1")
            return
        codigo = r.codigo or "no_verificable"
        if codigo in ("respuesta_incorrecta", "combinaciones_fallidas"):
            ruta = tarea.ruta_respuesta
        elif tarea.tipo == "plantilla" and codigo == "limite_excedido" and r.combinaciones_totales > 1:
            ruta = tarea.ruta_variables
        else:
            ruta = tarea.ruta_enunciado
        extra: dict[str, Any] = {}
        if tarea.tipo == "plantilla":
            extra["encontrado"] = f"{r.combinaciones_verificadas}/{r.combinaciones_totales} combinaciones"
        if tarea.verificado_declarado is True:
            mensaje = f"{r.motivo} (el paquete declaraba verificado_sympy=true)"
        else:
            mensaje = r.motivo
        self.rec.error(codigo, CONTENIDO, ruta, mensaje, origen="T1", **extra)


# ── API pública ─────────────────────────────────────────────────────────────


def validar_paquete(
    paquete: Any,
    catalogo: CatalogoCNEB | None = None,
    politica: Politica | None = None,
    sha256: str | None = None,
) -> InformeValidacion:
    """Valida un paquete ya decodificado. Nunca lanza: todo problema es un hallazgo."""
    p = politica or Politica()
    v = _Validador(catalogo, p)
    estadisticas = {"verificaciones": 0, "combinaciones": 0}
    try:
        validar_estructura(paquete, PAQUETE, "$", v.rec, OpcionesEstructura(p.campos_desconocidos))
        if isinstance(paquete, dict):
            meta = paquete.get("metadata_catalogo")
            v.metadatos(meta)
            v.unidad(paquete.get("unidad"), meta)
            v.capitulo(meta)
            for clave, metodo in (("metodos", v.metodos), ("procedimientos", v.procedimientos), ("ejercicios", v.ejercicios)):
                lista = _lista(paquete, clave)
                if lista is not None:
                    metodo(lista)
            estadisticas = v.ejecutar_tareas()
    except RecursionError:
        v.rec.error("limite_excedido", CONTRATO, "$", "anidamiento excesivo")
    except Exception as error:  # falla cerrada
        v.rec.error("error_interno", CONTRATO, "$", f"error interno del validador ({type(error).__name__})")
    return _informe(v, paquete, p, estadisticas, sha256)


def _ambito(ruta: str) -> str | None:
    m = re.match(r"^\$\.(metodos|procedimientos|ejercicios)\[\d+\]", ruta)
    return m.group(0) if m else None


def _informe(v: _Validador, paquete: Any, p: Politica, estadisticas: dict[str, int], sha256: str | None) -> InformeValidacion:
    hallazgos = v.rec.hallazgos
    errores = [h for h in hallazgos if h.severidad == ERROR]
    orden_listas = {"$.metodos": 0, "$.procedimientos": 1, "$.ejercicios": 2}  # orden del documento
    invalidos = sorted({a for a in (_ambito(h.ruta) for h in errores) if a},
                       key=lambda r: (orden_listas[r.split("[")[0]], int(r.split("[")[1].rstrip("]"))))
    ok = not errores
    if p.lote == "revertir":
        importable = ok
    else:
        fuera = [h for h in errores if _ambito(h.ruta) is None]
        quedan = True
        if isinstance(paquete, dict):
            for clave in ("metodos", "procedimientos", "ejercicios"):
                lista = paquete.get(clave) if isinstance(paquete.get(clave), list) else []
                validos = sum(1 for i in range(len(lista)) if f"$.{clave}[{i}]" not in invalidos)
                if validos == 0:
                    quedan = False
        importable = not fuera and quedan
    lista = lambda clave: paquete.get(clave) if isinstance(paquete, dict) and isinstance(paquete.get(clave), list) else []
    resumen = {
        "errores": len(errores),
        "advertencias": len(hallazgos) - len(errores),
        "metodos": len(lista("metodos")),
        "procedimientos": len(lista("procedimientos")),
        "ejercicios": len(lista("ejercicios")),
        "plantillas": sum(1 for e in lista("ejercicios") if isinstance(e, dict) and e.get("es_plantilla") is True),
        "verificaciones_matematicas": estadisticas["verificaciones"],
        "combinaciones_verificadas": estadisticas["combinaciones"],
    }
    con_capitulos = None if v.catalogo is None else v.catalogo.capitulos is not None
    return InformeValidacion(ok, importable, p.lote, v.identificacion, resumen, hallazgos, invalidos, sha256, con_capitulos)


class _ClaveDuplicada(Exception):
    def __init__(self, clave: str) -> None:
        self.clave = clave


def _sin_duplicados(pares: list[tuple[str, Any]]) -> dict[str, Any]:
    objeto: dict[str, Any] = {}
    for clave, valor in pares:
        if clave in objeto:
            raise _ClaveDuplicada(clave)
        objeto[clave] = valor
    return objeto


def _rechazar_constante(nombre: str) -> Any:
    raise ValueError(nombre)


def _informe_entrada(codigo: str, mensaje: str, p: Politica, sha256: str | None, **extra: Any) -> InformeValidacion:
    hallazgo = Hallazgo(codigo, ERROR, CONTRATO, "$", mensaje, **extra)
    resumen = {"errores": 1, "advertencias": 0, "metodos": 0, "procedimientos": 0, "ejercicios": 0,
               "plantillas": 0, "verificaciones_matematicas": 0, "combinaciones_verificadas": 0}
    return InformeValidacion(False, False, p.lote, {}, resumen, [hallazgo], [], sha256)


def decodificar_json(datos: bytes | str) -> Any:
    """Decodifica JSON rechazando claves duplicadas y NaN/Infinity. Lanza ValueError."""
    texto = datos.decode("utf-8") if isinstance(datos, bytes) else datos
    return json.loads(texto, object_pairs_hook=_sin_duplicados, parse_constant=_rechazar_constante)


def validar_texto_json(
    datos: bytes | str,
    catalogo: CatalogoCNEB | None = None,
    politica: Politica | None = None,
) -> InformeValidacion:
    """Valida un paquete en bruto (bytes o texto JSON)."""
    p = politica or Politica()
    crudo = datos.encode("utf-8") if isinstance(datos, str) else datos
    sha256 = hashlib.sha256(crudo).hexdigest()
    if len(crudo) > MAX_BYTES_PAQUETE:
        return _informe_entrada("limite_excedido", "el paquete supera el tamaño máximo", p, sha256,
                                esperado=f"≤ {MAX_BYTES_PAQUETE} bytes", encontrado=str(len(crudo)))
    try:
        paquete = decodificar_json(crudo)
    except UnicodeDecodeError:
        return _informe_entrada("json_invalido", "el paquete no es UTF-8 válido", p, sha256)
    except _ClaveDuplicada as error:
        clave = error.clave if re.match(r"^[A-Za-z_][A-Za-z0-9_]{0,40}$", error.clave) else "<clave>"
        return _informe_entrada("clave_duplicada", "una clave aparece dos veces en el mismo objeto", p, sha256,
                                encontrado=clave)
    except json.JSONDecodeError as error:
        return _informe_entrada("json_invalido", "el paquete no es JSON válido", p, sha256,
                                encontrado=f"línea {error.lineno}, columna {error.colno}")
    except ValueError:
        return _informe_entrada("json_invalido", "NaN o Infinity no son JSON válido", p, sha256)
    except RecursionError:
        return _informe_entrada("json_invalido", "anidamiento JSON excesivo", p, sha256)
    return validar_paquete(paquete, catalogo, p, sha256)
