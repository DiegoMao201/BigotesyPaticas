"""Saludar cuando saludan, no contestar feo y no revolver días (31-dic-2026)."""

from datetime import datetime, timedelta
from types import SimpleNamespace as N

from app.services import agente_whatsapp as ag

NOCHE = datetime(2026, 12, 30, 20, 0, tzinfo=ag.TZ)


def _m(rol, *textos):
    return {"role": rol, "content": [{"type": "text", "text": t} for t in textos]}


def test_si_saluda_se_le_saluda():
    r = ag.saludar("Sí lo tenemos.", [_m("user", "Hola buenas tardes", "Tienes Chunky?")], NOCHE)
    assert r == "Hola, buenas noches.\n\nSí lo tenemos."
    assert "Muy bien, gracias" in ag.saludar("Dime.", [_m("user", "Holaaaa como estas")], NOCHE)
    r = ag.saludar("Muy bien, gracias. ¿En qué te ayudo?", [_m("user", "Hola, cómo vas")], NOCHE)
    assert r == "Hola, buenas noches. Muy bien, gracias. ¿En qué te ayudo?"


def test_no_saluda_de_mas():
    for x in ("Tienes Chunky?", "Buena para baño y corte", "Ok gracias", "el de siempre"):
        assert ag.saludar("Claro.", [_m("user", x)], NOCHE) == "Claro.", x
    assert ag.saludar("¡Hola! Soy", [_m("user", "Hola")], NOCHE) == "¡Hola! Soy"
    # el hola era de otro día
    viejo = _m("user", "Hola", f"{ag.MARCA_FECHA} ayer]", "Tienes Chunky?")
    assert ag.saludar("Claro.", [viejo], NOCHE) == "Claro."
    assert "Muy bien" not in ag.saludar("Dale.", [_m("user", "Hola, cómo va el pedido")], NOCHE)


def test_lo_seco_se_reescribe():
    chat = [_m("user", "Este de 4 kilos")]
    assert ag.trato_feo("Déjame lo reviso y ya te confirmo.", chat)
    assert ag.trato_feo("Ya quedó avisado. Te confirmo por aquí en un momento.", chat)
    assert not ag.trato_feo("Claro que sí, ya te confirmo si la de 4 kilos llegó.", chat)
    assert not ag.trato_feo("Vale $23.500. ¿Te la llevo?", chat)
    dicho = "Déjame reviso si llegó el castrado y te confirmo, con gusto."
    assert ag.trato_feo(dicho, [_m("user", "ya llegó?"), _m("assistant", dicho), _m("user", "?")])


def test_lo_de_otro_dia_es_historia():
    t = NOCHE
    ms = [N(id=i, created_at=t + timedelta(hours=h)) for i, h in enumerate((0, 0.1, 190, 190.1))]
    assert ag._de_otro_rato(ms) == {0, 1}
    assert ag._de_otro_rato(ms[2:]) == set() and ag._de_otro_rato([]) == set()


def test_la_pizarra_no_cambia_el_minimo_del_domicilio():
    p = {"d": {"despachos": "Los domicilios solo aplican con pedidos superiores a 35 mil pesos."}}
    assert ag._pizarra_txt(p) == ""
    assert "última ruta" in ag._pizarra_txt({"d": {"despachos": "Ya salió la última ruta."}})


def test_el_precio_de_una_nota_de_voz_cuenta():
    audio = "tengo de 10 kilos a 53 mil o de 4 kilos a 24 a 23 500"
    assert not ag.montos_sin_respaldo("La de 4 kilos cuesta $23.500.", [audio])
    assert ag.montos_sin_respaldo("La de 4 kilos cuesta $25.500.", [audio])


def test_no_se_saluda_cobrando():
    cobro = N(datos={"pendiente": {"que": "Pagar $52.000", "quien": "cliente", "tipo": "cobro"}})
    assert "NO se lo cobres" in ag._pendiente_txt(cobro)


def test_si_dijo_nequi_no_se_le_ofrece_el_link():
    r = "¿Pagas por *link de pago* o por *transferencia* al Nequi?"
    assert ag.trato_feo(r, [_m("user", "Sería por nequi por favor")])
    assert not ag.trato_feo(r, [_m("user", "¿Cómo puedo pagar?")])
