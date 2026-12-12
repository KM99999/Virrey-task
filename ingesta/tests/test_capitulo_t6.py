"""T6 — extensión D2 del contrato: `metadata_catalogo.capitulo_id` y `capitulos[]`.

Sólo datos SINTÉTICOS: el catálogo real del cliente no trae capítulos y los
identificadores de aquí no son oficiales. Comprueba que:

- un paquete sin `capitulo_id` valida exactamente igual que antes;
- con `capitulos[]` en el catálogo, el id se verifica (existencia, competencia,
  grado y rama) y sólo entonces `capitulo_verificado = True`;
- sin `capitulos[]`, el id queda sin verificar (advertencia D2);
- el catálogo rechaza un `capitulos[]` mal formado;
- el id nunca se deduce de `codigo_paquete`.
"""

from __future__ import annotations

import copy

import pytest

from contrato import Politica, validar_paquete
from contrato.catalogo import ErrorCatalogo, catalogo_desde_dict
from test_contrato_t3 import CATALOGO, minimo

RAPIDA = Politica(aislamiento=False)
CAP_ID = "SINT-SEC1-ALG-0001"


def catalogo_con_capitulos(**extra):
    datos = copy.deepcopy(CATALOGO)
    datos["capitulos"] = [
        {"id": CAP_ID, "competencia_ids": ["COMP_SINT_ALG"], "grado": "1.º Grado", "rama": "Álgebra", **extra},
        {"id": "SINT-SEC1-MIX-0002", "competencia_ids": ["COMP_SINT_ALG", "COMP_SINT_NUM"]},
    ]
    return catalogo_desde_dict(datos)


def con_capitulo(capitulo_id=CAP_ID):
    p = minimo()
    p["metadata_catalogo"]["capitulo_id"] = capitulo_id
    return p


def validar(p, cat):
    return validar_paquete(p, cat, RAPIDA)


def codigos(informe):
    return [h.codigo for h in informe.hallazgos]


def test_sin_capitulo_id_la_identificacion_no_cambia():
    antes = validar(minimo(), catalogo_desde_dict(CATALOGO))
    despues = validar(minimo(), catalogo_con_capitulos())
    assert "capitulo_id" not in antes.identificacion and "capitulo_verificado" not in antes.identificacion
    assert antes.identificacion == despues.identificacion
    assert codigos(antes) == codigos(despues)
    assert not [c for c in codigos(despues) if c.startswith("capitulo_") and c != "capitulo_no_identificado"]


def test_capitulo_verificado_contra_el_catalogo():
    informe = validar(con_capitulo(), catalogo_con_capitulos())
    assert informe.ok, [(h.codigo, h.ruta) for h in informe.errores]
    assert informe.identificacion["capitulo_id"] == CAP_ID
    assert informe.identificacion["capitulo_verificado"] is True
    # El número deducido de codigo_paquete sigue siendo sólo informativo y distinto del id canónico.
    assert informe.identificacion["capitulo"] == 7


def test_catalogo_sin_capitulos_no_verifica():
    informe = validar(con_capitulo(), catalogo_desde_dict(CATALOGO))
    assert informe.identificacion["capitulo_verificado"] is False
    aviso = next(h for h in informe.hallazgos if h.codigo == "capitulo_no_verificable")
    assert aviso.severidad == "advertencia" and aviso.decision == "PENDING_CLIENT_DECISION:D2"


def test_capitulo_desconocido():
    informe = validar(con_capitulo("SINT-NO-EXISTE"), catalogo_con_capitulos())
    assert "capitulo_desconocido" in codigos(informe) and not informe.ok and not informe.importable
    assert informe.identificacion["capitulo_verificado"] is False


def test_competencia_que_no_es_del_capitulo():
    p = con_capitulo()
    cat = catalogo_desde_dict({**copy.deepcopy(CATALOGO), "capitulos": [
        {"id": CAP_ID, "competencia_ids": ["COMP_SINT_NUM"]},
    ]})
    informe = validar(p, cat)
    assert "capitulo_competencia_no_corresponde" in codigos(informe)
    assert informe.identificacion["capitulo_verificado"] is False


def test_grado_y_rama_del_capitulo():
    informe = validar(con_capitulo(), catalogo_con_capitulos(grado="2.º Grado", rama="Aritmética"))
    assert {"capitulo_grado_no_corresponde", "capitulo_rama_no_corresponde"} <= set(codigos(informe))
    assert informe.identificacion["capitulo_verificado"] is False


def test_capitulo_con_varias_competencias_admite_cada_una():
    informe = validar(con_capitulo("SINT-SEC1-MIX-0002"), catalogo_con_capitulos())
    assert informe.identificacion["capitulo_verificado"] is True


@pytest.mark.parametrize("valor", ["", "con espacio", "a:b", "-empieza-por-guion", "x" * 81, 7])
def test_formato_de_capitulo_id(valor):
    informe = validar(con_capitulo(valor), catalogo_con_capitulos())
    assert not informe.ok
    assert any(h.ruta == "$.metadata_catalogo.capitulo_id" for h in informe.errores)
    assert "capitulo_id" not in informe.identificacion


def test_capitulo_id_nulo_equivale_a_ausente():
    informe = validar(con_capitulo(None), catalogo_con_capitulos())
    assert "capitulo_id" not in informe.identificacion and informe.ok


@pytest.mark.parametrize("capitulos, motivo", [
    ([], "lista no vacía"),
    ([{"id": "A1", "competencia_ids": ["COMP_INEXISTENTE"]}], "competencia inexistente"),
    ([{"id": "A1", "competencia_ids": ["COMP_SINT_ALG"]}, {"id": "A1", "competencia_ids": ["COMP_SINT_ALG"]}], "repetidos"),
    ([{"id": "a:b", "competencia_ids": ["COMP_SINT_ALG"]}], "formato"),
    ([{"id": "A1", "competencia_ids": ["COMP_SINT_ALG"], "grado": "9.º Grado"}], "grado"),
    ([{"id": "A1"}], "competencia_ids"),
])
def test_catalogo_rechaza_capitulos_mal_formados(capitulos, motivo):
    with pytest.raises(ErrorCatalogo, match=motivo):
        catalogo_desde_dict({**copy.deepcopy(CATALOGO), "capitulos": capitulos})


def test_catalogo_sin_clave_capitulos():
    assert catalogo_desde_dict(CATALOGO).capitulos is None


# ── D2 (Virrey): id oficial o clave derivada ────────────────────────────────


def test_el_informe_dice_si_el_catalogo_trae_capitulos():
    """El importador elige id oficial o clave derivada según esto; no lo adivina."""
    assert validar(minimo(), catalogo_con_capitulos()).a_dict()["catalogo"] == {"capitulos": True}
    assert validar(minimo(), catalogo_desde_dict(CATALOGO)).a_dict()["catalogo"] == {"capitulos": False}
    assert validar(minimo(), None).a_dict()["catalogo"] == {"capitulos": None}


@pytest.mark.parametrize("ident", ["der.sec1.algebra.x", "DER.otro", "Der.x"])
def test_prefijo_de_clave_derivada_reservado_en_el_catalogo(ident):
    datos = copy.deepcopy(CATALOGO)
    datos["capitulos"] = [{"id": ident, "competencia_ids": ["COMP_SINT_ALG"]}]
    with pytest.raises(ErrorCatalogo, match="reservado"):
        catalogo_desde_dict(datos)
