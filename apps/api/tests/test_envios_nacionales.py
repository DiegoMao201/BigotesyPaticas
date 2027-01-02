"""Lo que se trajo de Ferreinox al envío nacional (1-ene-2027). Sin red ni base."""

import asyncio

import pytest
from app.services import envia
from app.services.envios_rastreo import leer_estado

DESTINO = {
    "nombre": "Ana",
    "telefono": "3001234567",
    "calle": "Calle 100 # 15-20",
    "barrio": "Chicó",
    "referencia": "Apartamento 1001, Edificio Los Álamos",
    "ciudad": "Bogotá",
    "dane": "11001000",
    "departamento": "DC",
    "postal": "110111",
}
CAJA = [{"content": "Pañales", "weight": 1.0}]


@pytest.mark.parametrize(
    ("texto", "extra", "esperado"),
    [
        ("Día siguiente", 3, ("4 días hábiles", 4)),
        ("1-2 días", 3, ("4 a 5 días hábiles", 5)),
        ("Mismo día", 0, ("1 día hábil", 1)),
        ("48 horas", 3, ("5 días hábiles", 5)),
        ("Por confirmar", 3, ("", None)),
    ],
)
def test_plazo_prometido(texto, extra, esperado) -> None:
    assert envia.plazo_prometido(texto, extra) == esperado


def test_destino_para_guia() -> None:
    c = envia.destino_para_guia(DESTINO, "coordinadora")
    # El apartamento completo viaja en la dirección; la referencia se corta a 20 en ASCII.
    assert c["street"] == "Calle 100 # 15-20, Apartamento 1001, Edificio Los Álamos"
    assert len(c["reference"]) <= 20 and c["reference"].isascii()
    assert "reference" not in envia.destino_para_guia(DESTINO, "serviEntrega")


def _falso(monkeypatch, respuestas):
    vistos = []

    async def post(path, body, timeout=40):
        vistos.append((path, body))
        r = respuestas.pop(0)
        if isinstance(r, Exception):
            raise r
        return r

    monkeypatch.setattr(envia, "_post", post)
    return vistos


def _generar():
    return asyncio.run(envia.generar_guia({}, CAJA, "serviEntrega", "premier", "BPW-1"))


def test_guia_rechazada_se_reintenta_una_vez_con_contenido_generico(monkeypatch) -> None:
    ok = {"data": [{"trackingNumber": "1"}]}
    v = _falso(monkeypatch, [envia.EnviaError("contenido", True), ok])
    assert _generar()["trackingNumber"] == "1"
    assert len(v) == 2 and v[1][1]["packages"][0]["content"] == "Productos para mascotas"
    assert "reference" not in v[0][1]["origin"]


def test_guia_sin_respuesta_no_se_repite(monkeypatch) -> None:
    v = _falso(monkeypatch, [envia.EnviaError("no respondió")])
    with pytest.raises(envia.EnviaError):
        _generar()
    assert len(v) == 1


def test_recogida_prueba_franjas_solo_si_rechazan_la_franja(monkeypatch) -> None:
    v = _falso(
        monkeypatch,
        [
            envia.EnviaError("Invalid pickup time range (1138)", True),
            {"data": {"pickupNumber": "9"}},
        ],
    )
    r = asyncio.run(envia.programar_recogida("coordinadora", "2027-01-04", ["1"], 1, 2.0))
    assert (r["pickupNumber"], r["desde"], r["hasta"]) == ("9", 8, 18) and len(v) == 2

    v = _falso(monkeypatch, [envia.EnviaError("ya es tarde para hoy (1134)", True)])
    with pytest.raises(envia.EnviaError):
        asyncio.run(envia.programar_recogida("coordinadora", "2027-01-04", ["1"], 1, 2.0))
    assert len(v) == 1


def test_solo_se_muestran_las_tres_mas_economicas(monkeypatch) -> None:
    async def tarifa(carrier, destino, paquetes):
        p = {"a": 400, "b": 100, "c": 300, "d": 200}[carrier]
        return [envia.Tarifa(carrier, carrier, "s", "s", p, p, "", None, 4, True)]

    monkeypatch.setattr(envia, "_tarifa_de", tarifa)
    r = asyncio.run(envia.cotizar({}, CAJA, ["a", "b", "c", "d"]))
    assert [t.precio for t in r] == [100, 200, 300]


def test_estados() -> None:
    assert leer_estado("Delivered")[0] == "entregado"
    assert leer_estado("Out for Delivery")[1].startswith("En reparto")
    assert leer_estado("Address error")[0] == "problema"
    assert leer_estado("Algo nuevo") == ("camino", "Algo nuevo")


def test_una_transportadora_lenta_no_frena_la_cotizacion(monkeypatch):
    def tarifa(c, precio):
        return envia.Tarifa(
            carrier=c,
            carrier_nombre=c,
            service="ground",
            service_nombre="ground",
            precio=precio,
            precio_envia=float(precio),
            dias="4 días hábiles",
            fecha_estimada=None,
            dias_numero=4,
            puerta_a_puerta=True,
        )

    async def falsa(c, _destino, _paquetes):
        await asyncio.sleep(0.3 if c == "lenta" else 0)
        return [tarifa(c, 20000)]

    monkeypatch.setattr(envia, "_tarifa_de", falsa)
    monkeypatch.setattr(envia, "ESPERA_TARIFAS_S", 0.05)

    async def nombres(carriers):
        return [t.carrier for t in await envia.cotizar({}, [], carriers)]

    assert asyncio.run(nombres(["rapida", "lenta"])) == ["rapida"]
    # Si solo está la lenta, se la espera: mejor tarde que «sin cobertura».
    assert asyncio.run(nombres(["lenta"])) == ["lenta"]
