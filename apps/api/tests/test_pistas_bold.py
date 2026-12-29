"""Pistas de los cobros sin venta. Nombres, teléfonos y valores inventados."""

import uuid
from datetime import datetime, timedelta

from app.services.cruce_bold import Cobro, VentaB
from app.services.pistas_bold import (
    Mensaje,
    Persona,
    Producto,
    Venta,
    investigar,
    productos_para,
    titular,
    valores_en,
)

T = datetime(2026, 12, 9, 18, 33)
ANA = Persona("ana", "Ana Prueba Ruiz", "3000000001", "misma tarjeta")


def cobro(monto):
    return Cobro("C1", monto, T, True, "x", "Tarjeta")


def venta(monto, minutos=1, metodo="Tarjeta", de="ana", nombre="Ana Prueba Ruiz"):
    v = VentaB(uuid.uuid4(), monto, T + timedelta(minutes=minutos), metodo, {de})
    return Venta(v, "BP-1", nombre)


def ver(c, persona=None, ventas=(), de_persona=(), anuladas=(), msj=(), hab=(), cat=()):
    return investigar(
        c,
        None,
        persona,
        list(ventas),
        list(de_persona),
        list(anuladas),
        list(msj),
        [],
        list(hab),
        list(cat),
    )


def test_lectura():
    assert titular("PRUEBA/ANA MARIA") == "Ana Maria Prueba"
    assert titular("PAYWAVE/VISA") is None and titular(None) is None
    assert valores_en("Serían 384.900, o $ 90,000 y 45000") == {384900, 90000, 45000}
    assert valores_en("llama al 3001234567") == set()


def test_venta_a_la_que_le_falto_un_producto():
    r = ver(cobro(89500), ANA, [venta(73500)], cat=[Producto("Arena", 16000, 5)])
    assert (r["tipo"], r["falta"], r["confianza"]) == ("incompleta", 16000, "alta")
    assert r["productos"][0]["nombre"] == "Arena"


def test_persona_sin_ninguna_venta_esos_dias():
    vieja = {"numero": "BP-0", "valor": 50000, "cuando": T - timedelta(days=30)}
    r = ver(cobro(103000), ANA, de_persona=[vieja])
    assert r["tipo"] == "sin_facturar" and r["falta"] == 103000


def test_whatsapp_dice_quien_es():
    m = Mensaje(
        T - timedelta(hours=20),
        True,
        "103.000 torre 1",
        "ch",
        "Luz Prueba",
        "3000000002",
        "luz",
        {103000},
    )
    r = ver(cobro(103000), msj=[m])
    assert r["persona"]["nombre"] == "Luz Prueba" and r["tipo"] == "sin_facturar"
    # el recibo automático de otra venta por el mismo valor no es una pista
    m.texto = "¡Gracias por visitarnos, Luz! Total 103.000"
    assert ver(cobro(103000), msj=[m])["tipo"] == "sin_pistas"


def test_venta_de_la_misma_persona_por_el_mismo_valor():
    r = ver(cobro(105000), ANA, [venta(105000, -3000, "Efectivo")])
    assert r["tipo"] == "venta" and r["venta_id"]


def test_productos():
    a, b = Producto("A", 30000), Producto("B", 45000)
    assert productos_para(75000, [a, b], [])[0]["nombre"] == "A + B"
    f = Producto("F", 60000, 0, "salió faltante")
    v = Producto("V", 60000, 9)
    assert [p["nombre"] for p in productos_para(60000, [], [v, f])] == ["F", "V"]


def test_pago_en_dos_partes():
    otro = Cobro("C2", 88000, T + timedelta(minutes=3), True, "x", "Tarjeta")
    v = venta(160000, -400, "Efectivo")
    r = investigar(cobro(76000), None, ANA, [v], [], [], [], [otro], [], [])
    assert (r["tipo"], r["otros"], r["falta"]) == ("dos_pagos", ["C2"], 0)


def test_venta_cercana_de_otra_persona_no_es_segura():
    r = ver(cobro(89500), ANA, [venta(73500, de="luz", nombre="Luz Mora")])
    assert r["confianza"] != "alta"
