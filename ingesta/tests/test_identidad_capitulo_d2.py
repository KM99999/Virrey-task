"""D2 — identidad canónica del capítulo: la documentación frente al contrato y al catálogo.

Pruebas de CARACTERIZACIÓN, sin base de datos. Fijan lo que
`ESQUEMA_BD_T5.md` §6.4 y `T6_PREPARACION.md` §6.1 afirman:

- el contrato v2.2 no tiene un campo de identificador de capítulo;
- `codigo_paquete` lleva la versión del contrato, así que no es una
  identidad estable;
- el catálogo CNEB real no contiene capítulos, sólo competencias con un `id`.
  Esta prueba se omite si `MENTORIA_CATALOGO_CNEB` no está definida; el catálogo
  nunca se copia.
- los borradores de T5 no añaden una columna de capítulo.

Si el cliente amplía el catálogo o el contrato (alternativa R1), estas pruebas
fallarán a propósito: hay que revisar D2 en los dos documentos.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

import pytest

from contrato.esquema import PAQUETE, recorrer_campos
from contrato.validar import _RE_CODIGO

RAIZ = Path(__file__).resolve().parent.parent
_PATRON_CAPITULO = re.compile(r"cap[ií]tulo|chapter", re.IGNORECASE)


def test_contrato_no_tiene_campo_de_capitulo():
    rutas = [ruta for ruta, _ in recorrer_campos(PAQUETE)]
    assert "$.metadata_catalogo.codigo_paquete" in rutas
    assert not [r for r in rutas if _PATRON_CAPITULO.search(r.rsplit(".", 1)[-1])], rutas


def test_codigo_paquete_lleva_la_version_del_contrato():
    a = _RE_CODIGO.match("SEC-1-ALG-CAP01-V2_2")
    b = _RE_CODIGO.match("SEC-1-ALG-CAP01-V2_3")
    assert a and b
    # Mismo capítulo deducido, códigos distintos: el código entero no puede ser la identidad.
    assert a["cap"] == b["cap"] and a["ver"] != b["ver"]


def _claves(obj, salida):
    if isinstance(obj, dict):
        for k, v in obj.items():
            salida.add(k)
            _claves(v, salida)
    elif isinstance(obj, list):
        for v in obj:
            _claves(v, salida)
    return salida


@pytest.mark.skipif(not os.environ.get("MENTORIA_CATALOGO_CNEB"), reason="ruta local del catálogo no indicada")
def test_catalogo_real_no_tiene_capitulos_y_solo_ids_de_competencia():
    catalogo = json.loads(Path(os.environ["MENTORIA_CATALOGO_CNEB"]).read_text(encoding="utf-8"))
    assert set(catalogo) == {"marco_curricular", "nivel", "ciclos", "competencias", "instrucciones_para_llm_ingesta"}
    claves = _claves(catalogo, set())
    assert not [k for k in claves if _PATRON_CAPITULO.search(k) or k.lower() in {"unidad", "unidades", "tema", "temas"}]
    ids = [c["id"] for c in catalogo["competencias"]]
    assert len(ids) == len(set(ids)) and all(isinstance(i, str) and i for i in ids)
    # Ninguna competencia trae un identificador de nivel inferior.
    assert all(set(c) == {"id", "nombre", "capacidades", "desempenos_referenciales_por_grado", "ramas_afines"}
               for c in catalogo["competencias"])


def test_borradores_t5_no_anaden_columna_de_capitulo():
    for nombre in ("A_schema_prisma.diff", "A_paquetes_curriculares.sql"):
        texto = (RAIZ / "bd_t5" / nombre).read_text(encoding="utf-8")
        assert not re.search(r"capitulo", texto, re.IGNORECASE), nombre


def test_documentos_registran_d2_sin_darlo_por_resuelto():
    t5 = (RAIZ / "ESQUEMA_BD_T5.md").read_text(encoding="utf-8")
    t6 = (RAIZ / "T6_PREPARACION.md").read_text(encoding="utf-8")
    assert "### 6.4 D2" in t5 and "D2 no queda resuelto" in t5
    assert "D2 no se puede dar por resuelto" in t6
    for texto in (t5, t6):
        assert '"cneb:"' in texto and "claveUnica" in texto
