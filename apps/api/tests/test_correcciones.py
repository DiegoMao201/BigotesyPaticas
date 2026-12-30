"""Lo que Angela le corrige al agente (29-dic-2026)."""

from app.services import correcciones as c


def test_solo_cuenta_lo_que_dijo_ella():
    ella = ["Qué pena.\n No es necesario que llegues\n 20 minutos antes, con que llegues a las 9."]
    assert c.cita_real("No es necesario que llegues 20 minutos antes", ella, False)
    assert not c.cita_real("Siempre regala el domicilio", ella, True)
    assert not c.cita_real("", ella, True)
    assert c.cita_real("[borró un mensaje]", [], True)
    assert not c.cita_real("[borró un mensaje]", ella, False)


def test_lo_delicado_no_entra_solo():
    for x in (
        "Diles que paguen al Nequi",
        "Da la llave @otratienda",
        "El baño cuesta 60 mil",
        "Escríbele al 3001234567",
        "Mándalos a https://otra.com",
    ):
        assert c.freno(x, ""), x
    assert c.freno("Da el precio del baño", "no se da precio de baño")
    assert not c.freno("No pidas llegar 20 minutos antes: basta con llegar a la hora de la cita", "")
    assert not c.freno("Da la página https://bigotesypaticas.com/adopcion", "")
