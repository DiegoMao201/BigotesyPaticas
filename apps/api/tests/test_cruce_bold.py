"""Cruce de los cobros de Bold con las ventas: qué hace solo y qué deja para confirmar."""

import uuid
from datetime import datetime, timedelta

import pytest
from app.api.v1.payments import _clave_evento
from app.services.cruce_bold import Cobro, VentaB, decidir, describir

T = datetime(2026, 12, 10, 15, 0)


def cobro(monto, minutos=0, id="C1", clientes=None):
    en_linea = clientes is not None
    return Cobro(
        id,
        monto,
        T + timedelta(minutes=minutos),
        not en_linea,
        "x",
        "Bold" if en_linea else "Tarjeta",
        set(clientes or ()),
    )


def venta(monto, metodo="Efectivo", **k):
    return VentaB(uuid.uuid4(), monto, T, metodo, **k)


@pytest.mark.parametrize(
    "monto,minutos,v,seguro",
    [
        (81500, 1, venta(81500, "Tarjeta"), True),
        (81500, 40, venta(81500), True),  # quedó en Efectivo y entró por el datáfono
        (81500, 5, venta(81500, None), True),  # por cobrar
        (81500, 90, venta(81500), False),  # mismo valor pero a otra hora
        (546400, 400, venta(546400), True),  # un valor tan alto no se repite por casualidad
        (320000, 60, venta(310000, "Tarjeta"), True),  # recargo
        (320000, 60, venta(310000), False),
        (189000, 31, venta(180000), True),  # 5 % clavado
        (41000, 1, venta(39500), True),
        (81500, 1, venta(81500, "Transferencia", dudosa=True), False),  # hay transferencia igual
    ],
)
def test_datafono(monto, minutos, v, seguro):
    (x,) = decidir([cobro(monto, minutos)], [v])
    assert x.seguro is seguro and x.venta is v


def test_no_cruza_menos_plata_ni_otro_dia_ni_descartada():
    assert decidir([cobro(80000)], [venta(81500)]) == []
    assert decidir([cobro(81500, 24 * 60)], [venta(81500)]) == []
    assert decidir([cobro(81500)], [venta(81500, no={"C1"})]) == []


def test_dos_ventas_iguales_no_se_adivina_salvo_la_de_tarjeta():
    a, b = venta(60000), venta(60000)
    assert decidir([cobro(60000, 2)], [a, b]) == []
    t = venta(60000, "Tarjeta")
    (x,) = decidir([cobro(60000, 2)], [a, t])
    assert x.venta is t


def test_dos_cobros_iguales_para_una_venta_no_se_adivina():
    assert decidir([cobro(60000, 1), cobro(60000, 3, "C2")], [venta(60000)]) == []


def test_en_linea_exige_el_mismo_cliente():
    v = venta(293500, None, clientes={"ana"})
    (x,) = decidir([cobro(294500, 60, clientes={"ana"})], [v])
    assert x.seguro and x.venta is v
    (y,) = decidir([cobro(293500, 60, clientes={"luz"})], [v])
    assert not y.seguro  # mismo valor y hora: se pregunta
    assert decidir([cobro(293500, 60, clientes=set())], [v]) == []


def test_describir_y_anulacion():
    d = {"integration": "POS", "payment_method": "CARD"}
    d["card"] = {"brand": "Visa Debit", "card_type": "DEBIT", "masked_pan": "***1234"}
    assert describir(d) == (True, "Datáfono · Visa débito ··1234", "Tarjeta")
    assert describir({"integration": "BUTTON", "payment_method": "PSE"}) == (
        False,
        "En línea · PSE",
        "Bold",
    )
    # la anulación no puede perderse por chocar con la venta original
    assert _clave_evento("SALE_APPROVED", "A") == "A" != _clave_evento("VOID_APPROVED", "A")
