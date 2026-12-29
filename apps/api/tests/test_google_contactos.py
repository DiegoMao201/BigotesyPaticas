from app.services.contactos import cedula, completo, leer_nombre, partes_nombre
from app.services.google_contactos import decidir, foto, texto

TEL = "573000000001"


def cli(**k):
    base = {"full_name": "ana ruiz", "document_id": "1000222333", "address": "Teka torre 1 apto 5"}
    return base | {"extra": {}, "nuevo": True, "compras": False} | k


def persona(nombre, tel=TEL, hora="2026-12-28T20:00:00Z"):
    return {
        "resourceName": "people/1",
        "etag": "e",
        "names": [{"displayName": nombre}],
        "phoneNumbers": [{"value": "+" + tel}],
        "metadata": {"sources": [{"updateTime": hora}]},
    }


BIEN = "Ana Ruiz 1000222333 Teka torre 1 apto 5"
LUEGO = "2026-12-28T21:00:00.123Z"


def sincronizado(escrito=BIEN, **cambio_admin):
    c = cli(full_name="Ana Ruiz")
    g = {"id": "people/1", "escrito": escrito, "visto": "2026-12-28T20:00:00Z", "sis": foto(c, TEL)}
    return c | {"extra": {"google_contacto": g}} | cambio_admin


def test_nombre():
    assert partes_nombre("ANA RUIZ", "1000222333", "Teka 5") == ("Ana Ruiz 1000222333", "Teka 5")
    assert partes_nombre("Ana Ruiz", "1111", None, "Ana Peluqueria") == (
        "Ana Ruiz",
        "(Ana Peluqueria)",
    )
    assert cedula("123456") == cedula("a@b.co") == cedula(None) == ""
    assert completo("Ana 1000222333 Teka T 1", "1000222333", "x")
    assert not completo("Ana 1000222333", "1000222333", "Teka")


def test_solo_es_cliente_si_trae_cedula():
    assert leer_nombre("Ana Ruiz 1000222333 Teka 5 (Ana Peluqueria)") == {
        "full_name": "Ana Ruiz",
        "document_id": "1000222333",
        "address": "Teka 5",
    }
    for x in ("AG Importados 900123456", "Juan 3001234567", "Harold Chunky 8k", "1000222333", ""):
        assert leer_nombre(x) is None


def test_primera_vez():
    cambios, x = decidir(cli(), TEL, None)
    assert not cambios and texto(x) == BIEN and x["phoneNumbers"][0]["value"] == "+" + TEL
    assert decidir(cli(nuevo=False), TEL, None) == ({}, {})
    assert decidir(cli(), TEL, persona("Ana 1000222333 Teka T1 A5")) == ({}, {})
    assert decidir(cli(), TEL, persona("Ana 1000222999")) == ({}, {})
    assert texto(decidir(cli(), TEL, persona("Ana 1000222333"))[1]) == BIEN


def test_sin_cambios_no_hace_nada():
    assert decidir(sincronizado(), TEL, persona(BIEN)) == ({}, {})
    assert decidir(sincronizado(), TEL, persona(BIEN, hora=LUEGO)) == ({}, {})
    assert decidir(sincronizado(), TEL, None) == ({}, {})  # contacto borrado: no se repite
    # Google devolvió una versión vieja: no es un cambio del celular
    assert decidir(sincronizado(), TEL, persona("Ana 1000222333 Bambu 7")) == ({}, {})


def test_del_admin_al_celular():
    cambios, x = decidir(sincronizado(address="Bambu 7"), TEL, persona(BIEN))
    assert not cambios and texto(x) == "Ana Ruiz 1000222333 Bambu 7"
    otro = "573000000009"
    cambios, x = decidir(sincronizado(), otro, persona(BIEN))
    assert not cambios and x == {"phoneNumbers": [{"value": "+" + otro, "type": "mobile"}]}


def test_del_celular_al_admin():
    p = persona("Ana María Ruiz 1000222333 Bambu 7", hora=LUEGO)
    assert decidir(sincronizado(), TEL, p) == (
        {"full_name": "Ana María Ruiz", "address": "Bambu 7"},
        {},
    )
    p = persona(BIEN, tel="573000000009", hora=LUEGO)
    assert decidir(sincronizado(), TEL, p) == ({"phone": "3000000009"}, {})


def test_borrar_un_dato_en_el_celular_no_lo_borra_del_admin():
    cambios, x = decidir(sincronizado(), TEL, persona("Ana Ruiz 1000222333", hora=LUEGO))
    assert not cambios and texto(x) == BIEN


def test_si_cambian_los_dos_el_mismo_dato_manda_el_admin():
    p = persona("Ana Paz 1000222333 Koa 3", hora=LUEGO)
    cambios, x = decidir(sincronizado(address="Bambu 7"), TEL, p)
    assert cambios == {"full_name": "Ana Paz"} and texto(x) == "Ana Paz 1000222333 Bambu 7"
