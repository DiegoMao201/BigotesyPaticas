"""A quien cuenta que no puede ir no se le manda en taxi ni se le insiste (29-dic-2026)."""

from app.services import agente_whatsapp as ag


def _m(rol, texto):
    return {"role": rol, "content": [{"type": "text", "text": texto}]}


LEJOS = [
    _m("assistant", "¿te separo el espacio a las 11 o no vas a realizarle el baño a tu bebé?"),
    _m("user", "Me queda lejos para ir caminando con ella"),
]


def test_el_mensaje_del_taxi_se_frena():
    malo = (
        "Entiendo. El baño es en la tienda y no recogemos a domicilio, pero puedes llegar "
        "en taxi con ella.\n\n¿Te separo el jueves a las 11:00 a.m.? Llega 20 minutos antes."
    )
    assert len(ag.falta_de_tacto(malo, LEJOS)) == 2
    assert ag.dificultad_para_ir(LEJOS)
    assert not ag.falta_de_tacto("Tranquila, cuando se te facilite, con mucho gusto.", LEJOS)


def test_no_estorba_en_lo_normal():
    cita = [_m("user", "Quiero una cita de baño para el jueves")]
    assert not ag.falta_de_tacto("¿Te separo el jueves a las 11?", cita)
    assert not ag.dificultad_para_ir(cita)
    # si el cliente habló del Uber, se le puede contestar sobre el Uber
    uber = [_m("user", "Pido yo el uber o lo pides tu?")]
    assert not ag.falta_de_tacto("El Uber lo pides tú, por favor", uber)
    # con un producto no es dificultad: va el domicilio
    assert not ag.dificultad_para_ir([_m("user", "Me queda lejos, ¿me mandas el Chunky?")])
    assert not ag.falta_de_tacto("Ya busco la bolsa y el transportador", cita)
