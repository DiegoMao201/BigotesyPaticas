"""Premios por puntos (29-dic-2026)."""

import pytest
from app.services.premios import puntos_de, repartir
from app.services.push import url_para


def test_un_punto_por_cada_mil_completos():
    assert [puntos_de(v) for v in (0, 999, 1000, 61_600, "12900.00", None, -5000)] == [
        0, 0, 1, 61, 12, 0, 0,
    ]  # fmt: skip


def test_se_gastan_primero_los_lotes_que_vencen_antes():
    assert repartir([50, 122, 300], 400) == [50, 122, 228]
    assert repartir([400, 10], 400) == [400, 0]


def test_no_se_gasta_lo_que_no_hay():
    with pytest.raises(ValueError):
        repartir([100, 200], 400)


def test_el_aviso_de_puntos_lleva_a_los_premios():
    assert url_para("loyalty", {"redemption_id": "x"}) == "/premios"
