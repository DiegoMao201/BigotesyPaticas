"""Cruce de ventas por cobrar con pagos: nombres y valores inventados, casos vistos en producción."""

import uuid
from datetime import date, datetime, timedelta

import pytest
from app.services.cruce_pagos import (
    Cobrada,
    Mov,
    Venta,
    _senal,
    aprender,
    decidir,
    fecha_de,
    leer_recibo,
    mal_anotadas,
    mismo_nombre,
)

T = datetime(2026, 12, 18, 10, 0)


def venta(nombre, saldo, tel="3000000001", cuando=T, **k):
    return Venta(uuid.uuid4(), "BP", tel, [nombre], tel, saldo, cuando, **k)


def mov(quien, monto, minutos=10, id=1):
    return Mov(id, "Bancolombia", monto, T + timedelta(minutes=minutos), quien)


def recibo(monto, tel="3000000001", minutos=12, id="a", ref="M123456", destino="320 687 6633"):
    return leer_recibo(
        id,
        tel,
        T + timedelta(minutes=minutos),
        f"Comprobante Nequi: Envío Realizado, $ {monto},00, número {destino}, "
        f"18 de diciembre de 2026, Referencia: {ref}",
    )


def test_nombres():
    assert mismo_nombre("Natalia Prueba", "NATHALIA PRUEBA EJEMPLO")
    assert mismo_nombre("Mary luz Prueba", "MARYLUZ PRUEBA")
    assert not mismo_nombre("Ana Lucia Prueba Uno", "ANA LUCIA EJEMPLO DOS")
    assert not mismo_nombre("Lola", "LOLA PRUEBA")


@pytest.mark.parametrize(
    "t",
    [
        "18 de diciembre de 2026",
        "18 Dic 2026 - 04:17 p m.",
        "18/12/2026",
        "2026-12-18",
        "Dic 18, 2026",
    ],
)
def test_fecha(t):
    assert fecha_de(t) == date(2026, 12, 18)


def test_banco_con_nombre_paga():
    (c,) = decidir([venta("Ana Ruiz", 50000)], [mov("ANA RUIZ PEREZ", 50000)], [], [], set())
    assert (c.estado, c.fuente) == ("pagada", "banco")


def test_otro_nombre_necesita_comprobante():
    v, m = venta("Ana Ruiz", 50000), mov("PEDRO MORA", 50000)
    assert decidir([v], [m], [], [], set())[0].estado == "posible"
    (c,) = decidir([v], [m], [recibo("50.000")], [], set())
    assert (c.estado, c.fuente) == ("pagada", "banco+whatsapp")


def test_el_nombre_del_banco_manda_sobre_el_comprobante_de_otro():
    ana, luz = venta("Ana Ruiz", 53000), venta("Luz Mora", 53000, tel="3000000002")
    r = recibo("53.000", tel="3000000002")
    por = {c.ventas[0].id: c for c in decidir([luz, ana], [mov("ANA RUIZ", 53000)], [r], [], set())}
    assert por[ana.id].fuente == "banco" and por[luz.id].fuente == "whatsapp"


def test_comprobante_solo():
    v = venta("Ana Ruiz", 68000)
    assert decidir([v], [], [recibo("68.000")], [], set())[0].estado == "pagada"
    # a otra cuenta, o viejo: nunca se marca sola
    assert (
        decidir([v], [], [recibo("68.000", destino="311 000 0000")], [], set())[0].estado
        == "posible"
    )
    viejo = recibo("68.000", minutos=60 * 24 * 10)
    assert decidir([v], [], [viejo], [], set())[0].estado == "posible"


def test_un_pago_no_cobra_dos_ventas():
    a, b = venta("Ana Ruiz", 68000), venta("Ana Ruiz", 68000, cuando=T - timedelta(days=5))
    # el mismo comprobante enviado dos veces
    cs = decidir([a, b], [], [recibo("68.000"), recibo("68.000", id="b", minutos=20)], [], set())
    assert [c.ventas[0].id for c in cs] == [a.id]
    c = cs[0]
    assert decidir([b], [], [recibo("68.000", id="c")], [], set(c.claves)) == []
    # y la transferencia de una venta ya cobrada no paga otra
    ya = Cobrada("3000000001", ["Ana Ruiz"], 68000, T)
    assert decidir([b], [mov("ANA RUIZ", 68000)], [], [ya], set()) == []


def test_un_pago_de_varias_ventas():
    vs = [venta("Ana Ruiz", 350000, cuando=T - timedelta(days=9)), venta("Ana Ruiz", 81500)]
    (c,) = decidir(vs, [mov("ANA RUIZ", 431500)], [], [], set())
    assert c.estado == "pagada" and len(c.ventas) == 2


def test_pago_de_mas_se_marca_y_el_sobrante_queda_anotado():
    v = venta("Ana Ruiz", 234000)
    (c,) = decidir([v], [mov("ANA RUIZ", 239000, minutos=60 * 23)], [], [], set())
    assert c.estado == "pagada" and _senal(c)["sobra"] == 5000
    (c,) = decidir([v], [], [recibo("239.000")], [], set())
    assert (c.estado, c.fuente) == ("pagada", "whatsapp")
    # muchos días después, o muy por encima: no se decide solo
    tarde = mov("ANA RUIZ", 239000, minutos=60 * 24 * 8)
    assert decidir([v], [tarde], [], [], set())[0].estado == "posible"
    assert decidir([v], [mov("ANA RUIZ", 300000)], [], [], set()) == []
    # de menos: propuesta, sin sobrante
    (c,) = decidir([v], [mov("ANA RUIZ", 220000)], [], [], set())
    assert c.estado == "posible" and _senal(c)["sobra"] == 0


def test_descartado_no_vuelve():
    v, m = venta("Ana Ruiz", 234000), mov("ANA RUIZ", 239000)
    v.rechazados = {"correo:1"}
    assert decidir([v], [m], [], [], set()) == []


def test_aprende_quien_paga_por_el_cliente():
    ya = Cobrada("3000000001", ["Ana Ruiz"], 68000, T)
    sabido = aprender([ya], [mov("PEDRO MORA", 68000)], [recibo("68.000")])
    assert sabido == {"3000000001": {"PEDRO MORA"}}
    m = mov("PEDRO MORA", 90000)
    v = venta("Ana Ruiz", 90000, pagadores={"PEDRO MORA"})
    assert decidir([v], [m], [], [], set())[0].estado == "pagada"
    # si Pedro paga por dos clientas que deben lo mismo, no se adivina
    w = venta("Luz Mora", 90000, tel="3000000002", pagadores={"PEDRO MORA"})
    assert all(c.estado == "posible" for c in decidir([v, w], [m], [], [], set()))
    # y si Diego dijo que no es, no se vuelve a proponer por esa persona
    assert decidir([venta("Ana Ruiz", 90000, no_son={"PEDRO MORA"})], [m], [], [], set()) == []


def test_no_son_comprobantes_validos():
    ahora = datetime(2026, 12, 18, 10)
    assert leer_recibo("a", "1", ahora, "Foto de un bulto de comida, $ 68.000") is None
    assert leer_recibo("a", "1", ahora, "Comprobante: transferencia rechazada $ 68.000") is None
    assert leer_recibo("a", "1", ahora, "Comprobante Bold $192.000 Pedido BPX-20261201-aa") is None


def test_efectivo_que_fue_transferencia():
    ana, m = venta("Ana Ruiz", 50000), mov("ANA RUIZ PEREZ", 50000)
    assert mal_anotadas([ana], [], [m], [], set()) == [(ana, m, None)]
    # solo el valor no basta; con el comprobante de su chat, sí
    otro = mov("PEDRO MORA", 50000)
    assert mal_anotadas([ana], [], [otro], [], set()) == []
    assert len(mal_anotadas([ana], [], [otro], [recibo("50.000")], set())) == 1
    # esa transferencia ya explica otra venta, ya se usó, se descartó o es de otra semana
    assert mal_anotadas([ana], [venta("Ana Ruiz", 50000)], [m], [], set()) == []
    assert mal_anotadas([ana], [], [m], [], {m.clave}) == []
    ana.rechazados = {m.clave}
    assert mal_anotadas([ana], [], [m], [], set()) == []
    lejos = mov("ANA RUIZ PEREZ", 50000, minutos=7 * 24 * 60)
    assert mal_anotadas([venta("Ana Ruiz", 50000)], [], [lejos], [], set()) == []


def test_efectivo_repetido_no_se_adivina():
    m = mov("ANA RUIZ PEREZ", 50000)
    a, b = venta("Ana Ruiz", 50000), venta("Ana Ruiz", 50000)
    assert mal_anotadas([a, b], [], [m], [], set()) == []
    assert mal_anotadas([a], [], [m, mov("ANA RUIZ PEREZ", 50000, 20, 2)], [], set()) == []
