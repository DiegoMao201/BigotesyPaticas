"""Lo que el agente hizo mal en su primer día contestando solo (29-dic-2026)."""

from types import SimpleNamespace as N

from app.services import agente_whatsapp as ag


def _m(rol, texto):
    return {"role": rol, "content": [{"type": "text", "text": texto}]}


def _chat(*filas):
    """Del más viejo al más nuevo; se entrega al revés, como sale de la base."""
    return [N(direccion=d, autor="", texto=t) for d, t in reversed(filas)]


RESUMEN = "*Producto:* x1 · $93.000\n*Domicilio:* gratis\n*Total:* *$93.000*\n\n¿Confirmas?"


def test_confirma_una_sola_vez():
    # en medio se habló del datáfono: el resumen sigue valiendo
    chat = _chat(
        ("out", RESUMEN), ("in", "Nequi o datáfono"), ("out", "Con datáfono sí"), ("in", "Siii")
    )
    assert 93000 in ag.montos(ag.resumen_aceptado(chat))
    assert ag.resumen_aceptado(_chat(("in", "quiero el Chunky"))) is None
    assert ag.resumen_aceptado(_chat(("in", "hola"), ("out", RESUMEN))) is None  # no ha contestado
    assert ag.resumen_aceptado(_chat(("out", "¿Te lo mando?"), ("in", "sí"))) is None


def test_un_vale_no_se_contesta():
    promesa = _m("assistant", "Eso déjame lo reviso y ya te confirmo.")
    for x in ("Vale", "Ok mami", "ok 👍", "Dale, muchas gracias"):
        assert ag.solo_asiente([promesa, _m("user", x)]), x
    assert not ag.solo_asiente([promesa, _m("user", "Ok, y cuánto vale?")])
    assert not ag.solo_asiente([promesa, _m("user", "👍")])
    # un "dale" que acepta algo sí se atiende
    for y in ("¿Te lo mando? Ya te confirmo la hora", RESUMEN, "Tengo la de 4 kg a $23.500"):
        assert not ag.solo_asiente([_m("assistant", y), _m("user", "Dale")]), y


def test_adopcion_lleva_la_pagina():
    chat = [_m("user", "Hola. Quiero adoptar un perro")]
    assert ag.olvida_adopcion("Déjame lo reviso y ya te confirmo.", chat)
    assert not ag.olvida_adopcion("Mira bigotesypaticas.com/adopcion", chat)
    assert not ag.olvida_adopcion("Con gusto", [_m("user", "Quiero arena")])
