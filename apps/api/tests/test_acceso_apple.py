"""Ingreso con Apple: el token se comprueba, el correo oculto no se guarda y al borrar se revoca."""

import asyncio
import hashlib
import time

import httpx
import jwt
import pytest
from app.api.v1 import portal_acceso as pa
from app.services import apple_id
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from fastapi import HTTPException, Request, Response

RSA = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def _token(llave=RSA, nonce="n0", **cambios):
    ahora = int(time.time())
    d = {
        "iss": "https://appleid.apple.com",
        "aud": "com.bigotesypaticas.app",
        "sub": "001.abc",
        "iat": ahora,
        "exp": ahora + 600,
        "nonce": hashlib.sha256(nonce.encode()).hexdigest(),
        "email": "Ana@Correo.com",
        "email_verified": True,
        **cambios,
    }
    return jwt.encode(d, llave, algorithm="RS256")


@pytest.fixture(autouse=True)
def apple(monkeypatch):
    ecp = ec.generate_private_key(ec.SECP256R1())
    pem = ecp.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode()
    for k, v in {"KEY": pem, "KEY_ID": "LLAVE", "TEAM_ID": "EQUIPO"}.items():
        monkeypatch.setattr(apple_id, k, v)
    monkeypatch.setattr(apple_id, "_llave_publica", lambda t: RSA.public_key())
    pedidos = []

    def atender(r):
        pedidos.append(r)
        return httpx.Response(200, json={"refresh_token": "secreto-de-apple"})

    original = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **k: original(transport=httpx.MockTransport(atender))
    )
    return pedidos


def test_token_bueno():
    assert apple_id.verificar(_token(), "n0")["sub"] == "001.abc"


@pytest.mark.parametrize(
    "token,nonce",
    [
        (_token(), "otro"),
        (_token(), ""),
        (_token(aud="com.otra.app"), "n0"),
        (_token(iss="https://malo.co"), "n0"),
        (_token(exp=int(time.time()) - 10), "n0"),
        (_token(llave=rsa.generate_private_key(public_exponent=65537, key_size=2048)), "n0"),
        (jwt.encode({"sub": "x"}, "clave-larga-para-hs256-de-prueba-000", algorithm="HS256"), "n0"),
    ],
)
def test_token_malo(token, nonce):
    with pytest.raises((jwt.PyJWTError, ValueError)):
        apple_id.verificar(token, nonce)


class _Vacia:
    """Base sin clientes: siempre es la primera vez."""

    async def execute(self, *_):
        return self

    def scalar_one_or_none(self):
        return None

    def scalars(self):
        return self

    def all(self):
        return []


def _entrar(**cambios):
    pedido = Request({"type": "http", "headers": [], "client": ("1.1.1.1", 1)})
    datos = pa.AppleIn(credential=_token(**cambios), nonce="n0", codigo="c", nombre=" Ana  Ruiz ")
    return asyncio.run(pa.apple_login(datos, pedido, Response(), _Vacia()))


def test_primera_vez_pide_unir_y_cifra_la_llave():
    r = _entrar()
    st = pa._leer(r["link_token"])
    assert (r["status"], st["t"], st["name"]) == ("link_required", "a", "Ana Ruiz")
    assert st["email"] == "ana@correo.com"
    assert st["llaves"]["apple_sub"] == "001.abc"
    assert "secreto" not in st["llaves"]["apple_revocar"]


@pytest.mark.parametrize("c", [{"is_private_email": "true"}, {"email_verified": "false"}])
def test_correo_oculto_o_sin_verificar_no_se_usa(c):
    assert pa._leer(_entrar(**c)["link_token"])["email"] == ""


def test_apple_no_confirma():
    with pytest.raises(HTTPException) as e:
        _entrar(aud="com.otra.app")
    assert e.value.status_code == 401


def test_al_eliminar_se_revoca(apple):
    cifrado = asyncio.run(apple_id.llave_de_revocacion("codigo"))
    assert asyncio.run(apple_id.revocar(cifrado))
    assert apple[-1].url.path == "/auth/revoke"
    assert b"token=secreto-de-apple" in apple[-1].content
    assert not asyncio.run(apple_id.revocar("basura"))  # nunca impide borrar la cuenta


def test_google_en_iphone_solo_con_apple(monkeypatch):
    monkeypatch.setattr(pa, "GOOGLE_CLIENT_IDS", ["web", "ios"])
    monkeypatch.setattr(pa, "GOOGLE_IOS_CLIENT_ID", "ios")
    assert asyncio.run(pa.google_config()) == {
        "client_id": "web",
        "apple": True,
        "ios_client_id": "ios",
    }
    monkeypatch.setattr(apple_id, "KEY", "")
    assert asyncio.run(pa.google_config())["ios_client_id"] is None
