"""Transferencias del banco × ventas ya pagadas: nombres y valores inventados."""

import uuid
from datetime import datetime, timedelta

from app.services.conciliar import Libre, amarrar, proponer
from app.services.cruce_pagos import Mov, Recibo

T = datetime(2026, 12, 18, 10, 0)


def venta(valor, nombre="Marta Prueba Lopez", min=0, metodo="Transferencia", tel="3000000001", **k):
    i = uuid.uuid4()
    return Libre(i, f"BP-{i.hex[:4]}", tel, [nombre], tel, valor,
                 T + timedelta(minutes=min), metodo=metodo, **k)  # fmt: skip


def mov(i, valor, quien="MARTA PRUEBA LOPEZ", min=0):
    return Mov(i, "Bancolombia", valor, T + timedelta(minutes=min), quien)


def correr(vs, ms, rs=(), usadas=()):
    return amarrar(vs, ms, list(rs), set(usadas))


def test_mismo_valor_y_nombre():
    v = venta(50000)
    (a,) = correr([v], [mov(1, 50000, min=600)])
    assert a.ventas == [v] and not a.por_hora and a.sobra == 0


def test_mismo_cliente_dos_veces_cada_uno_con_el_suyo():
    a, b = venta(20000), venta(20000, min=1440)
    res = correr([a, b], [mov(1, 20000, min=1441), mov(2, 20000, min=2)])
    assert {(x.ventas[0].id, x.movs[0].id) for x in res} == {(a.id, 2), (b.id, 1)}


def test_otro_nombre_solo_en_la_misma_media_hora_y_sin_competencia():
    v = venta(37500)
    (a,) = correr([v], [mov(1, 37500, "PEDRO EJEMPLO", min=12)])
    assert a.por_hora
    assert not correr([v], [mov(1, 37500, "PEDRO EJEMPLO", min=50)])
    otra = venta(37500, "Luis Ensayo", min=5, tel="3000000002")
    assert not correr([v, otra], [mov(1, 37500, "PEDRO EJEMPLO", min=3)])


def test_la_plata_de_una_venta_por_cobrar_no_se_le_da_a_otra():
    pagada = venta(40000, "Luis Ensayo", tel="3000000002")
    debe = venta(40000, metodo=None, min=-600)
    assert not correr([pagada, debe], [mov(1, 40000)])


def test_efectivo_y_tarjeta_no_se_amarran_solas():
    assert not correr([venta(50000, metodo="Efectivo"), venta(9000, metodo="Tarjeta")],
                      [mov(1, 50000), mov(2, 9000)])  # fmt: skip


def test_un_pago_por_dos_ventas_y_dos_pagos_por_una():
    a, b = venta(30000), venta(12000, min=20)
    (x,) = correr([a, b], [mov(1, 42000, min=30)])
    assert {v.id for v in x.ventas} == {a.id, b.id}
    (y,) = correr([a], [mov(1, 10000), mov(2, 20000, min=15)])
    assert [m.id for m in y.movs] == [1, 2]
    # dos combinaciones posibles: no se adivina
    assert not correr([venta(10000), venta(20000), venta(10000)], [mov(1, 30000, min=200)])


def test_pago_de_mas_y_de_menos():
    (a,) = correr([venta(50000)], [mov(1, 52000, min=5)])
    assert a.sobra == 2000
    (b,) = correr([venta(91000)], [mov(1, 90800, min=1)])
    assert b.sobra == 0
    assert not correr([venta(43700)], [mov(1, 83700, min=5)])


def test_usado_o_rechazado_no_se_repite():
    assert not correr([venta(50000)], [mov(1, 50000)], usadas=["correo:1"])
    assert not correr([venta(50000, rechazados={"correo:1"})], [mov(1, 50000)])


def test_un_comprobante_prueba_un_solo_pago():
    r = Recibo("r1", "3000000001", T, {50000}, T.date(), True, None)
    vs = [venta(50000), venta(50000, min=60)]
    ms = [mov(1, 50000, "PEDRO EJEMPLO", min=-40), mov(2, 50000, "SARA MUESTRA", min=100)]
    assert sum(a.recibo is not None for a in correr(vs, ms, [r])) == 1


def test_propuestas():
    p = proponer(mov(1, 50000, min=5), [venta(50000, metodo="Efectivo")])
    assert p["confirmar"] and "Efectivo" in p["motivo"]
    p = proponer(mov(1, 83700, min=5), [venta(43700)])
    assert p["falta"] == 40000 and p["confirmar"]
    p = proponer(mov(1, 30000, min=5), [venta(43700)])
    assert not p["confirmar"]
    p = proponer(mov(1, 9000, min=5), [venta(18000, metodo="Efectivo")])
    assert not p["confirmar"] and p["parte"]
    assert proponer(mov(1, 50000, "PEDRO EJEMPLO", min=5), [venta(70000)]) is None


def test_varias_ventas_que_suman_se_proponen_juntas():
    vs = [venta(35000, metodo="Efectivo"), venta(145000, min=1700), venta(9000, min=30)]
    p = proponer(mov(1, 180000, min=5), vs)
    assert set(p["ventas"]) == {str(vs[0].id), str(vs[1].id)}
    assert p["confirmar"] and p["confianza"] == "alta" and p["falta"] == 0


def test_dos_ventas_iguales_al_tiempo_no_son_muy_seguras():
    v = venta(50000, "Sara Muestra", metodo="Efectivo")
    pago = mov(1, 50000, "PEDRO EJEMPLO", min=10)
    assert proponer(pago, [v])["confianza"] == "alta"
    otra = venta(50000, "Luz Ejemplar", min=15, metodo="Efectivo")
    assert proponer(pago, [v, otra])["confianza"] == "media"
