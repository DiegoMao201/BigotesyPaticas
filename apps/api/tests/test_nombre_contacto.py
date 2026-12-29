from app.services.agente_whatsapp import nombre_de_contacto as n


def test_ni_cedula_ni_direccion_salen():
    assert n({"contacto": "Ana Ruiz 1088000111 Teka torre 1 apto 502"}) == "Ana Ruiz"
    assert (
        n({"contacto": "Ana Ruiz 1088000111 Teka 5 (Ana Peluqueria)"})
        == "Ana Ruiz (Ana Peluqueria)"
    )
    assert n({"contacto": "Ana1088000111 Teka"}) == "Ana"


def test_apodos_y_vacios():
    assert n({"contacto": "Edwin Gonzo. GRAN PLUS"}) == "Edwin Gonzo. GRAN PLUS"
    assert n({}) == n(None) == ""
