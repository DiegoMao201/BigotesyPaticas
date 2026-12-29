"""El precio de baño se da viendo la foto, y lo aprendido no contradice a Diego (28-dic-2026)."""

from app.services import agente_whatsapp as ag


def _m(rol, texto):
    return {"role": rol, "content": [{"type": "text", "text": texto}]}


def test_no_da_precio_de_bano():
    assert ag.precio_de_bano("El baño vale $60.000", [_m("user", "cuánto vale?")])
    # la tienda ya se lo dijo en este chat: repetirlo está bien
    assert not ag.precio_de_bano("El baño vale $60.000", [_m("assistant", "te sale en $60.000")])
    assert not ag.precio_de_bano("El baño seco para gato vale $31.500", [])
    assert not ag.precio_de_bano("El Chunky vale $39.200", [])


def test_pide_la_foto():
    pregunta = _m("user", "Cuánto vale el baño de un pug?")
    assert ag.falta_pedir_foto("Ya te confirmo", [pregunta])
    assert not ag.falta_pedir_foto("Mándame una foto", [pregunta])
    assert not ag.falta_pedir_foto("Ya te confirmo", [_m("user", "[Foto: un pug]"), pregunta])
    assert not ag.falta_pedir_foto("Ya te confirmo", [_m("user", "Cuánto vale el Chunky?")])


def test_lo_aprendido_no_contradice_a_diego():
    malo = ag._contradice_a_diego
    assert malo("La peluquería de un persa cuesta $70.000.")
    assert malo("El pedido mínimo para el domicilio es de 35 mil pesos.")
    assert not malo("Corte de uñas cuesta $15.000; con cepillado de dientes cuesta $20.000.")
    assert not malo("Hace domicilio a Pereira y Dosquebradas.")


def test_prompt_de_la_web_no_pide_fotos_por_el_chat():
    web = ag._prompt_web()
    assert "Envíame una foto del peludito" not in web
    assert "por WhatsApp le pides una foto" in web
    assert "desde $40.000" not in web
