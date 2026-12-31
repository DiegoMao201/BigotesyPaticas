"""31-dic-2026: se abrió hasta la 1 y el agente dijo "abrimos a las 2" y "atendemos hasta las 7"."""

import asyncio
from datetime import datetime

from app.services import agente_whatsapp as ag
from app.services import calendario as cal

MARCADO = [{"fecha": "2027-03-10", "motivo": "reunión", "hasta": 13}]
AJ = {"modo": "fuera_horario", "numeros_prueba": [], "dias_cerrados": MARCADO}


class _DB:
    async def execute(self, *a, **k):
        return self

    def scalar(self):
        return MARCADO


def _a(h, m=0, d=10):
    return datetime(2027, 3, d, h, m, tzinfo=ag.TZ)


def _m(rol, texto):
    return {"role": rol, "content": [{"type": "text", "text": texto}]}


def test_ese_dia_angela_hasta_la_1_y_despues_el_agente():
    for h, m, si in [(7, 0, True), (10, 0, False), (12, 30, False), (13, 0, True), (15, 0, True)]:
        assert ag.puede_contestar(AJ, "57300", _a(h, m)) is si, (h, m)
    assert ag.puede_contestar(AJ, "57300", _a(12, 30, 11))  # el día siguiente es normal
    assert cal.hora_especial(_a(9, 0, 11).date(), MARCADO) is None


def test_lo_que_sabe_del_horario():
    antes = asyncio.run(ag._momento(_DB(), _a(12, 30)))
    assert "ABIERTA" in antes and "hasta las 1:00 p.m." in antes and "almuerzo" not in antes
    despues = asyncio.run(ag._momento(_DB(), _a(14, 30)))
    assert "CERRADA hoy" in despues and "mañana a las 10:00" in despues
    vispera = asyncio.run(ag._momento(_DB(), _a(15, 0, 9)))
    assert "se abre solo hasta las 1:00 p.m." in vispera
    normal = asyncio.run(ag._momento(_DB(), _a(12, 30, 11)))
    assert "por almuerzo" in normal


def test_feliz_anio_una_vez_y_no_a_quien_sufre():
    dia = datetime(2026, 12, 31, 15, tzinfo=ag.TZ)
    hola = [_m("user", "Hola, tienen Chunky?")]
    assert "feliz año" in ag.feliz_anio("Sí, claro.", hola, dia)
    ya = [_m("assistant", "Feliz año!"), _m("user", "y arena?")]
    assert ag.feliz_anio("Sí.", ya, dia) == "Sí."
    assert ag.feliz_anio("Llévalo ya.", [_m("user", "vomita sangre")], dia) == "Llévalo ya."
    assert ag.feliz_anio("Sí.", hola, datetime(2027, 1, 20, 15, tzinfo=ag.TZ)) == "Sí."


def test_un_feliz_anio_se_devuelve():
    assert ag.falta_el_deseo([_m("user", "Feliz año Angela, muchas bendiciones")])
    assert not ag.falta_el_deseo([_m("assistant", "Feliz año"), _m("user", "Gracias, feliz año")])


def test_domicilio_desde_30_mil_solo_por_whatsapp():
    assert "$3.000 hasta 5 km" not in ag.PROMPT
    assert "$3.000 hasta 5 km" in ag._prompt_web()
    assert ag._contradice_a_diego("El pedido mínimo para el domicilio es de 35 mil pesos.")
    assert ag._contradice_a_diego("Las citas se confirman con llegada 20 minutos antes de la hora.")


def test_la_urgencia_siempre_manda_al_veterinario():
    for x in ("Mi perrito está vomitando sangre ayuda", "Mi gata está convulsionando", "lo atropellaron"):
        r = ag.primero_la_urgencia("Espero que se mejore.", [_m("user", x)])
        assert r.startswith("Esto es una urgencia: llévalo YA"), x
    bien = "Es una urgencia: llévalo YA a un veterinario."
    assert ag.primero_la_urgencia(bien, [_m("user", "vomita sangre")]) == bien
    for x in ("Hacen análisis de sangre?", "Tienen Chunky?", "la arena no huele"):
        assert ag.primero_la_urgencia("No.", [_m("user", x)]) == "No.", x


def test_no_se_delata_sin_que_le_pregunten():
    assert ag._SUENA_A_AGENTE.search("Por ahora te atiende un asistente automático")
    assert ag._PREGUNTA_SI_ES_BOT.search("Hola, eres un robot?")
    assert not ag._PREGUNTA_SI_ES_BOT.search("Hola, ya abrieron?")
