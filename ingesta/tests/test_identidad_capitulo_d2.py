"""D2 — identidad canónica del capítulo: la documentación frente al contrato y al catálogo.

Pruebas de CARACTERIZACIÓN, sin base de datos. Fijan lo que
`ESQUEMA_BD_T5.md` §6.4, `T6_PREPARACION.md` §6.1 y `T6_IMPORTADOR.md` §4
afirman tras T6 (alternativa R1, autorizada):

- el contrato v2.2 tiene UN campo de capítulo, `metadata_catalogo.capitulo_id`,
  opcional para validar y obligatorio para importar (T6);
- `codigo_paquete` lleva la versión del contrato, así que no es una
  identidad estable (y el importador no lo usa como identidad);
- el catálogo CNEB real TODAVÍA no contiene capítulos, sólo competencias con un
  `id`: con él, ningún paquete se puede importar (`capitulo_no_verificado`).
  Esta prueba se omite si `MENTORIA_CATALOGO_CNEB` no está definida; el catálogo
  nunca se copia.
- los borradores de T5 añaden `capituloId` (T6) sin ninguna deducción del
  capítulo a partir de `codigo_paquete`.

Si el cliente amplía el catálogo con `capitulos[]`, la prueba del catálogo real
fallará a propósito: hay que revisar D2 en los documentos.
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


def test_contrato_tiene_un_solo_campo_de_capitulo_y_es_opcional():
    campos = dict(recorrer_campos(PAQUETE))
    assert "$.metadata_catalogo.codigo_paquete" in campos
    de_capitulo = [r for r in campos if _PATRON_CAPITULO.search(r.rsplit(".", 1)[-1])]
    assert de_capitulo == ["$.metadata_catalogo.capitulo_id"], de_capitulo
    campo = campos["$.metadata_catalogo.capitulo_id"]
    # Opcional para T3 (compatibilidad con paquetes v2.2 existentes); T6 lo exige.
    assert campo.requerido is False and campo.fuente == "D2"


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


def test_borradores_t5_anaden_capitulo_id_sin_deducirlo():
    for nombre in ("A_schema_prisma.diff", "A_paquetes_curriculares.sql"):
        texto = (RAIZ / "bd_t5" / nombre).read_text(encoding="utf-8")
        assert "capituloId" in texto, nombre
        # Ninguna deducción del capítulo desde el código del paquete ni desde el título.
        assert not re.search(r"CAP\d|substring|regexp_|split_part", texto, re.IGNORECASE), nombre


def test_documentos_registran_d2_decidido_por_virrey():
    # Antes: «D2 no queda resuelto» / «D2 no se puede dar por resuelto». Virrey
    # decidió D2 (id oficial o clave derivada determinista); los documentos lo
    # registran sin borrar la brecha del catálogo, que es la razón del modo derivado.
    t5 = (RAIZ / "ESQUEMA_BD_T5.md").read_text(encoding="utf-8")
    t6 = (RAIZ / "T6_PREPARACION.md").read_text(encoding="utf-8")
    t61 = (RAIZ / "T6_1_INTEGRACION.md").read_text(encoding="utf-8")
    assert "### 6.4 D2" in t5 and "Brecha del catálogo (sigue vigente" in t5
    assert "D2 decidido por Virrey" in t6
    for texto in (t5, t6, t61):
        assert "der.<etapa>-<grado>.<rama>.<tema>" in texto
    assert "## 10. Virrey — decisiones confirmadas y pendientes" in t61
    for texto in (t5, t6):
        assert '"cneb:"' in texto and "claveUnica" in texto
