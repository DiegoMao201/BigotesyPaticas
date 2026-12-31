"""A qué bandeja va cada movimiento: nombres, cuentas y valores inventados."""

from collections import Counter
from datetime import date, datetime, timedelta

from app.services.clasificar import (
    Compra,
    Gasto,
    Persona,
    Sale,
    proveedor,
    quien_es,
    salidas,
    tipo_de_duda,
)

T = datetime(2026, 12, 1, 10, 0)


def sale(i, monto, quien="Cuenta *111", dia=0, **k):
    return Sale(i, monto, T + timedelta(days=dia), quien, "Transferencia", **k)


def compra(folio, total, prov="ALIMENTOS PRUEBA SAS", dia=0):
    return Compra(folio, total, T + timedelta(days=dia), prov)


def test_aprende_de_quien_es_la_cuenta_y_suma_facturas():
    cs = [compra("A", 101000), compra("B", 52300, dia=1), compra("C", 30100, dia=4),
          compra("D", 20250, "ALIMENTOS PRUEBA S.A.S", 5), compra("E", 70000, "OTRO SAS", 5)]  # fmt: skip
    r = salidas(
        [sale(1, 101000), sale(2, 52300, dia=1), sale(3, 50350, dia=6), sale(4, 9999, dia=7)],
        cs,
        [],
    )
    assert [r[i]["grupo"] for i in (1, 2, 3, 4)] == ["proveedores"] * 4
    assert {c["folio"] for c in r[3]["compras"]} == {"C", "D"}
    assert r[4]["compras"] == [] and "No cuadra" in r[4]["motivo"]


def test_una_sola_coincidencia_se_pregunta():
    r = salidas([sale(1, 68000, "RESTAURANTE EJEMPLO")], [compra("A", 68000)], [])
    assert r[1]["grupo"] == "decidir" and r[1]["sugerencia"] == "ALIMENTOS PRUEBA SAS"


def test_dos_cuentas_no_se_confunden_por_llamarse_cuenta():
    r = salidas(
        [sale(1, 5000, "Cuenta *111", clase="personal", nota="Familia", siempre=True),
         sale(2, 7000, "Cuenta *111"), sale(3, 7000, "Cuenta *222")], [], [])  # fmt: skip
    assert r[2]["grupo"] == "no_ventas" and r[3]["grupo"] == "decidir"


def test_el_nombre_del_proveedor_basta():
    r = salidas([sale(1, 40000, "ALIMENTOS PRUEBA")], [compra("A", 99000)], [])
    assert r[1]["proveedor"] == "ALIMENTOS PRUEBA SAS" and not r[1]["compras"]
    assert proveedor("X Y S.A.S BIC") == proveedor("X Y SAS") == "X Y"


def test_una_compra_no_paga_dos_salidas():
    r = salidas([sale(1, 101000), sale(2, 101000, dia=1), sale(3, 5100, dia=2)],
                [compra("A", 101000), compra("B", 5100)], [])  # fmt: skip
    assert [len(r[i]["compras"]) for i in (1, 2, 3)] == [1, 0, 1]


def test_gastos_registrados_y_sin_registrar():
    g = [Gasto(42000, date(2026, 12, 2), "Servicios", "Celular")]
    r = salidas([sale(1, 42000, "Claro"), sale(2, 42000, "Claro", 1)], [], g)
    assert r[1]["registrado"] and r[2]["tipo"] == "gasto"
    r = salidas([sale(7, 900, "X")], [], [Gasto(900, date(2026, 12, 1), "Otros", None, mov=7)])
    assert r[7]["mia"]


def test_quien_paga():
    r = quien_es(
        {"MARTA PRUEBA LOPEZ", "PEDRO EJEMPLO"},
        [("c1", "Marta Prueba"), ("c2", "Sara Muestra")],
        Counter(),
        Counter({"PEDRO EJEMPLO": 3}),
    )
    assert r["MARTA PRUEBA LOPEZ"].cliente_id == "c1"
    assert r["PEDRO EJEMPLO"] == Persona(3)
    sin = {"estado": "sin_venta", "propuesta": None}
    assert tipo_de_duda(sin, r["MARTA PRUEBA LOPEZ"]) == "cliente"
    assert tipo_de_duda(sin, r["PEDRO EJEMPLO"]) == "desconocido"


def test_un_nombre_generico_no_ensena_nada():
    r = salidas(
        [sale(1, 101000, "App Banco"), sale(2, 52300, "App Banco"), sale(3, 900, "App Banco"),
         sale(4, 10, "App Banco", clase="personal", nota="x", siempre=True)],
        [compra("A", 101000), compra("B", 52300)], [])  # fmt: skip
    assert [r[i]["grupo"] for i in (1, 2, 3, 4)] == ["decidir"] * 3 + ["no_ventas"]
