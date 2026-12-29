"""Iniciar sesión con Apple desde la app de iPhone (29-dic-2026).

La app pide a Apple un `identity_token` firmado; aquí se comprueba con las llaves públicas de
Apple. Apple exige además revocar el acceso cuando el cliente elimina su cuenta: para eso se
cambia el código de un solo uso por un `refresh_token`, que se guarda CIFRADO en el cliente.

La llave .p8 vive solo en variables de Coolify. Sin ella el botón no se muestra.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import os
import time

import httpx

from app.config import get_settings

log = logging.getLogger("apple_id")

APP_ID = "com.bigotesypaticas.app"
APPLE = "https://appleid.apple.com"
TEAM_ID = os.getenv("APPLE_TEAM_ID", "")
KEY_ID = os.getenv("APPLE_SIGNIN_KEY_ID", "")
KEY = os.getenv("APPLE_SIGNIN_KEY_P8", "").replace("\\n", "\n")

_llaves = None


def activo() -> bool:
    return bool(TEAM_ID and KEY_ID and KEY)


def _llave_publica(token: str):
    global _llaves
    from jwt import PyJWKClient

    if _llaves is None:
        _llaves = PyJWKClient(f"{APPLE}/auth/keys", cache_keys=True, timeout=10)
    return _llaves.get_signing_key_from_jwt(token).key


def verificar(token: str, nonce: str) -> dict:
    """Datos del cliente según Apple. Lanza una excepción si algo no cuadra. Es síncrona."""
    import jwt

    d = jwt.decode(
        token,
        _llave_publica(token),
        algorithms=["RS256"],
        audience=APP_ID,
        issuer=APPLE,
        options={"require": ["exp", "iat", "sub", "aud", "iss"]},
    )
    # La app mandó a Apple el SHA-256 del nonce: un token robado de otro ingreso no sirve.
    esperado = hashlib.sha256(nonce.encode()).hexdigest()
    if not nonce or not hmac.compare_digest(str(d.get("nonce", "")), esperado):
        raise ValueError("nonce")
    return d


def _secreto() -> str:
    import jwt

    ahora = int(time.time())
    return jwt.encode(
        {"iss": TEAM_ID, "iat": ahora, "exp": ahora + 300, "aud": APPLE, "sub": APP_ID},
        KEY,
        algorithm="ES256",
        headers={"kid": KEY_ID},
    )


def _cofre():
    from cryptography.fernet import Fernet

    h = hashlib.sha256(b"apple-id|" + get_settings().jwt_secret.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(h))


async def _pedir(ruta: str, datos: dict) -> httpx.Response:
    async with httpx.AsyncClient(timeout=10) as c:
        return await c.post(
            f"{APPLE}{ruta}", data={"client_id": APP_ID, "client_secret": _secreto(), **datos}
        )


async def llave_de_revocacion(codigo: str | None) -> str | None:
    """Cambia el código por el refresh_token y lo devuelve cifrado. Si falla, se entra igual."""
    if not (codigo and activo()):
        return None
    try:
        r = await _pedir("/auth/token", {"code": codigo, "grant_type": "authorization_code"})
        r.raise_for_status()
        return _cofre().encrypt(r.json()["refresh_token"].encode()).decode()
    except Exception as e:
        log.warning("apple: no se obtuvo la llave de revocación: %s", type(e).__name__)
        return None


async def revocar(cifrado: str | None) -> bool:
    """Al eliminar la cuenta. Nunca impide el borrado."""
    if not (cifrado and activo()):
        return False
    try:
        token = _cofre().decrypt(cifrado.encode()).decode()
        r = await _pedir("/auth/revoke", {"token": token, "token_type_hint": "refresh_token"})
        r.raise_for_status()
        return True
    except Exception as e:
        log.warning("apple: no se pudo revocar: %s", type(e).__name__)
        return False
