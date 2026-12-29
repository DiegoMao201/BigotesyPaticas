"""El agente contesta de 7 p.m. a 8 a.m. y de 12 a 2 (Diego, 28-dic-2026)."""

from datetime import datetime, timedelta

from app.models.whatsapp import WaConversacion
from app.services import agente_whatsapp as ag

AJ = {"modo": "fuera_horario", "numeros_prueba": []}


def _a(h, m=0):
    return datetime(2026, 12, 29, h, m, tzinfo=ag.TZ)


def test_ventana():
    for h, m, si in [
        (7, 59, True), (8, 0, False), (11, 59, False), (12, 0, True), (13, 59, True),
        (14, 0, False), (18, 59, False), (19, 0, True), (23, 0, True), (0, 5, True),
    ]:  # fmt: skip
        assert ag.puede_contestar(AJ, "57300", _a(h, m)) is si, (h, m)
    assert not ag.puede_contestar({"modo": "apagado"}, "57300", _a(20))


def test_domingos_y_festivos_todo_el_dia():
    for dia, si in [
        (datetime(2027, 1, 1, 10, tzinfo=ag.TZ), True),  # Año Nuevo, viernes
        (datetime(2027, 1, 3, 16, tzinfo=ag.TZ), True),  # domingo
        (datetime(2027, 1, 11, 9, tzinfo=ag.TZ), True),  # Reyes, corrido al lunes
        (datetime(2027, 1, 2, 10, tzinfo=ag.TZ), False),  # sábado normal
        (datetime(2027, 1, 4, 10, tzinfo=ag.TZ), False),  # lunes normal
    ]:
        assert ag.puede_contestar(AJ, "57300", dia) is si, dia


def test_dia_que_diego_marca_cerrado():
    aj = {**AJ, "dias_cerrados": [{"fecha": "2026-12-30", "motivo": "inventario"}]}
    assert ag.puede_contestar(aj, "57300", datetime(2026, 12, 30, 10, tzinfo=ag.TZ))
    assert not ag.puede_contestar(aj, "57300", datetime(2026, 12, 31, 10, tzinfo=ag.TZ))


def test_la_pausa_del_dia_no_calla_la_noche():
    c = WaConversacion(modo="agente", pausado_hasta=_a(20) + timedelta(hours=5))
    assert not ag.callado(AJ, c, _a(20))
    assert ag.callado({"modo": "activo"}, c, _a(20))
    c.modo = "humano"  # "Tomar el chat" sí se respeta siempre
    assert ag.callado(AJ, c, _a(20))


def _m(rol, texto):
    return {"role": rol, "content": [{"type": "text", "text": texto}]}


def test_no_le_vende_a_quien_se_despide():
    f = ag.solo_se_despide
    assert f([_m("assistant", "Ya salió tu pedido"), _m("user", "Mil gracias")])
    assert not f([_m("assistant", "¿Te lo mando?"), _m("user", "Dale, gracias")])
    assert not f([_m("assistant", "Total: $80.000"), _m("user", "listo gracias")])
    assert not f([_m("assistant", "Ya salió"), _m("user", "gracias, y tienen arena?")])
    assert not f([_m("assistant", "Ya salió"), _m("user", "Listo")])
