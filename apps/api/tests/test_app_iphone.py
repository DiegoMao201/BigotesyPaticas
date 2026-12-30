"""App de iPhone: avisos de Apple, Meta apagado y filtro de la comunidad."""

import json

import httpx
import jwt
import pytest
from app.services import comunidad_moderacion as cm
from app.services import meta_conversion_api as capi
from app.services import push
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import HTTPException, Request

CELULAR = "https://api.push.apple.com/3/device/" + "ab" * 32


@pytest.mark.parametrize(
    "malo",
    [
        "https://api.push.apple.com.malo.co/3/device/" + "ab" * 32,
        "https://api.push.apple.com/3/device/../../x",
        "http://api.push.apple.com/3/device/" + "ab" * 32,
        CELULAR + "?x=1",
        CELULAR + "\n",
    ],
)
def test_solo_direcciones_de_apple(malo):
    assert push.es_apple(CELULAR)
    assert not push.es_apple(malo)


@pytest.fixture
def apple(monkeypatch):
    """Llave de mentira y un Apple simulado que guarda lo que recibe."""
    llave = ec.generate_private_key(ec.SECP256R1())
    pem = llave.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode()
    monkeypatch.setattr(push, "APNS_KEY", pem)
    monkeypatch.setattr(push, "APNS_KEY_ID", "LLAVE")
    monkeypatch.setattr(push, "APNS_TEAM_ID", "EQUIPO")
    monkeypatch.setattr(push, "_firma_guardada", (0.0, ""))
    estado = {"respuesta": httpx.Response(200), "pedidos": [], "publica": llave.public_key()}

    def atender(r):
        estado["pedidos"].append(r)
        return estado["respuesta"]

    original = httpx.Client
    monkeypatch.setattr(
        httpx, "Client", lambda **k: original(transport=httpx.MockTransport(atender))
    )
    return estado


def _cuerpo(tag="order_ready"):
    return json.dumps({"title": "Listo", "body": "Tu pedido", "url": "/orders/1", "tag": tag})


def test_aviso_a_iphone(apple):
    assert push._enviar_uno({"endpoint": CELULAR, "keys": {}}, _cuerpo()) is None
    r = apple["pedidos"][0]
    assert r.headers["apns-topic"] == "com.bigotesypaticas.app"
    firma = r.headers["authorization"].removeprefix("bearer ")
    assert jwt.decode(firma, apple["publica"], algorithms=["ES256"])["iss"] == "EQUIPO"
    cuerpo = json.loads(r.content)
    assert cuerpo["url"] == "/orders/1"
    assert cuerpo["aps"]["alert"] == {"title": "Listo", "body": "Tu pedido"}


def test_aviso_lleva_el_numero_del_icono(apple):
    cuerpo = {
        "title": "a",
        "body": "b",
        "url": "/orders?x=1",
        "tag": "t",
        "id": "77",
        "sin_leer": 2,
    }
    push._enviar_uno({"endpoint": CELULAR}, json.dumps(cuerpo))
    r = json.loads(apple["pedidos"][0].content)
    assert r["aps"]["badge"] == 2 and r["url"] == "/orders?x=1&aviso=77"


def test_celular_que_ya_no_existe_se_borra(apple):
    apple["respuesta"] = httpx.Response(400, json={"reason": "BadDeviceToken"})
    assert push._enviar_uno({"endpoint": CELULAR}, _cuerpo()) == 410
    apple["respuesta"] = httpx.Response(403, json={"reason": "InvalidProviderToken"})
    assert push._enviar_uno({"endpoint": CELULAR}, _cuerpo()) == 403  # falla nuestra: no se borra


def test_promociones_no_salen_a_iphone(apple):
    assert push._enviar_uno({"endpoint": CELULAR}, _cuerpo("promo")) == 0
    assert apple["pedidos"] == []


def test_meta_apagado_solo_en_iphone():
    def pedido(agente):
        return Request({"type": "http", "headers": [(b"user-agent", agente)]})

    assert capi.desde_app_iphone(pedido(b"Mozilla/5.0 (iPhone) BigotesApp-iOS/1.0.0"))
    assert not capi.desde_app_iphone(pedido(b"Mozilla/5.0 (iPhone) Safari/604.1"))
    assert not capi.desde_app_iphone(pedido(b"Mozilla/5.0 (Linux; Android 14) Chrome/131"))


@pytest.mark.parametrize(
    "t", ["HIJUEPUTA", "qué malparido", "Son unos put0s putos", "hijo de puta"]
)
def test_frena_ofensas(t):
    with pytest.raises(HTTPException) as e:
        cm.exigir_texto_limpio("Todo bien", t)
    assert e.value.status_code == 422


@pytest.mark.parametrize(
    "t",
    [
        "Perra criolla, muy juguetona, se perdió por La Pradera",
        "Zorra rescatada en la vereda",
        "Tiene la cola cortada y responde a Marico... digo, Mariano",
        "Disputa por el perro, computador, reputación, diputado",
        "Hembra con gonorrea canina en tratamiento",
        "Se llama Canela, recompensa $200.000",
        None,
        "",
    ],
)
def test_deja_pasar_lo_normal(t):
    cm.exigir_texto_limpio(t)


def test_compras_del_iphone_no_van_a_google(monkeypatch):
    import asyncio
    from types import SimpleNamespace as N

    from app.services import ga4

    enviados = []

    async def mandar(cuerpo, etiqueta, **_):
        enviados.append(etiqueta)
        return True

    async def items(*_):
        return []

    monkeypatch.setattr(ga4, "_mandar", mandar)
    monkeypatch.setattr(ga4, "_items_del_pedido", items)
    monkeypatch.setattr(
        ga4, "get_settings", lambda: N(ga4_measurement_id="G-X", ga4_api_secret="x")
    )

    def cosa(marca):
        return N(
            id="1",
            ga_client_id=marca,
            ga_session_id=None,
            purchase_sent_at=None,
            invoice_number=None,
            total_amount=1000,
            price=1000,
            service_type="grooming",
        )

    for marca, esperado in (("app_ios", False), (None, True), ("1.2", True)):
        assert asyncio.run(ga4.enviar_purchase(None, cosa(marca))) is esperado
        assert asyncio.run(ga4.enviar_purchase_cita(None, cosa(marca))) is esperado
    assert not asyncio.run(ga4.enviar_purchase_de_venta(None, N(), cosa("app_ios")))
    assert len(enviados) == 4
