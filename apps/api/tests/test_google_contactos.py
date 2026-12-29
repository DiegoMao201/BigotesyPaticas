from app.services.contactos import cedula, completo, partes_nombre
from app.services.google_contactos import decidir, texto

TEL = "573000000001"


def cli(**k):
    base = {"full_name": "ana ruiz", "document_id": "1000222333", "address": "Teka torre 1 apto 5"}
    return base | {"extra": {}, "nuevo": True, "compras": False} | k


def persona(nombre, tel=TEL, rn="people/1"):
    return {
        "resourceName": rn,
        "etag": "e",
        "names": [{"displayName": nombre}],
        "phoneNumbers": [{"value": "+" + tel}],
    }


def test_nombre():
    assert partes_nombre("ANA RUIZ", "1000222333", "Teka 5") == ("Ana Ruiz 1000222333", "Teka 5")
    assert partes_nombre("Ana Ruiz", "1111", None, "Ana Peluqueria") == (
        "Ana Ruiz",
        "(Ana Peluqueria)",
    )
    assert cedula("123456") == cedula("a@b.co") == cedula(None) == ""
    assert completo("Ana 1000222333 Teka T 1", "1000222333", "x")
    assert not completo("Ana 1000222333", "1000222333", "Teka")


def test_cliente_nuevo_se_crea_y_el_viejo_sin_compras_no():
    [(a, p, c)] = decidir(cli(), TEL, [])
    assert (a, p, texto(c)) == ("crear", None, "Ana Ruiz 1000222333 Teka torre 1 apto 5")
    assert c["phoneNumbers"][0]["value"] == "+" + TEL
    assert decidir(cli(nuevo=False), TEL, []) == []
    assert decidir(cli(nuevo=False, compras=True), TEL, [])[0][0] == "crear"


def test_no_toca_lo_completo_ni_otra_cedula():
    assert decidir(cli(), TEL, [persona("Ana 1000222333 Teka T1 A5")]) == []
    assert decidir(cli(), TEL, [persona("Ana 1000222999")]) == []
    assert decidir(cli(), TEL, [persona("Ana 1000222333")])[0][0] == "cambiar"


def test_si_cambia_la_direccion_o_el_celular_se_corrige_lo_nuestro():
    viejo = "Ana Ruiz 1000222333 Bambu 7 (Ana Peluqueria)"
    c = cli(extra={"google_contacto": {"id": "people/1", "escrito": viejo}})
    [(a, _, x)] = decidir(c, TEL, [persona(viejo)])
    assert (a, texto(x)) == (
        "cambiar",
        "Ana Ruiz 1000222333 Teka torre 1 apto 5 (Ana Peluqueria)",
    )
    [(a, _, x)] = decidir(c, TEL, [persona(viejo, "573000000009")])
    assert a == "cambiar" and x["phoneNumbers"][0]["value"] == "+" + TEL
    # recién creado y Google aún no lo lista, o Diego lo borró: no se repite
    assert decidir(c, TEL, []) == []
