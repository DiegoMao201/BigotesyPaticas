"""Favoritos (31-dic-2026): lo que se le dice al cliente y cuándo."""

from datetime import datetime

from app.services.favoritos import es_hora, redactar
from app.services.push import url_para


def _n(volvio, nombre="Dog Chow 2 kg", precio=18000, antes=20000):
    return {"nombre": nombre, "precio": precio, "antes": antes, "volvio": volvio}


def test_un_favorito_que_volvio():
    assert redactar([_n(True)])[1] == "Dog Chow 2 kg ya está disponible a $18.000."


def test_un_favorito_que_bajo():
    assert redactar([_n(False)])[1] == "Dog Chow 2 kg pasó de $20.000 a $18.000."


def test_varias_novedades_en_un_solo_aviso():
    assert redactar([_n(True), _n(False), _n(False)])[1].startswith(
        "1 volvió a la tienda y 2 bajaron de precio"
    )


def test_no_se_avisa_de_noche():
    assert [es_hora(datetime(2026, 12, 31, h)) for h in (8, 9, 18, 19, 23)] == [
        False, True, True, False, False,
    ]  # fmt: skip


def test_el_aviso_abre_los_favoritos():
    assert url_para("general", {"url": "/favoritos"}) == "/favoritos"
