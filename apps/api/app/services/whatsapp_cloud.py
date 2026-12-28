"""Cliente de WhatsApp Cloud API — BLINDADO para no tocar el número.

⚠️ EL NÚMERO 320 687 6633 VIVE EN EL CELULAR DE DIEGO, EN COEXISTENCIA (app + API).
Perderlo es perder el negocio. Este módulo es el ÚNICO lugar del código que habla
con WhatsApp y solo sabe hacer tres cosas:

1. Enviar un mensaje a un chat              POST /{PHONE_ID}/messages
2. Subir una foto para mandarla             POST /{PHONE_ID}/media
3. Descargar una foto/audio que mandó alguien  GET /{MEDIA_ID} y su URL

NO EXISTE, ni debe existir nunca, código que llame a:
  /register, /deregister, /request_code, /verify_code, two_step_verification (PIN),
  /phone_numbers (crear o borrar), /subscribed_apps (DELETE), ni que cambie el perfil.
Cualquiera de esos puede sacar el número de la app del celular o romper la
coexistencia. `_post` revisa el destino y se niega a todo lo que no sea la lista de
arriba, aunque alguien en el futuro lo llame por error.
"""

from __future__ import annotations

import hashlib
import hmac
import io
import logging
import os
import re

import httpx

log = logging.getLogger(__name__)

GRAPH = "https://graph.facebook.com/v21.0"


def _phone_id() -> str:
    return os.environ.get("WHATSAPP_PHONE_NUMBER_ID", "").strip()


def _token() -> str:
    return os.environ.get("WHATSAPP_TOKEN", "").strip()


def esta_configurado() -> bool:
    return bool(_phone_id() and _token())


def _permitido(url: str) -> bool:
    pid = re.escape(_phone_id())
    return (
        bool(pid) and re.fullmatch(rf"{re.escape(GRAPH)}/{pid}/(messages|media)", url) is not None
    )


async def _post(url: str, **kw) -> dict:
    if not _permitido(url):
        # Nunca debería pasar. Si pasa, es un bug que podía costar el número.
        log.error("WHATSAPP · BLOQUEADO un POST a %s (solo /messages y /media)", url)
        raise RuntimeError("Destino de WhatsApp no permitido")
    async with httpx.AsyncClient(timeout=30) as c:
        r = await c.post(url, headers={"Authorization": f"Bearer {_token()}"}, **kw)
    if r.status_code >= 400:
        raise WhatsAppError(r.status_code, r.text[:500])
    return r.json()


class WhatsAppError(Exception):
    def __init__(self, status: int, cuerpo: str):
        super().__init__(f"WhatsApp {status}: {cuerpo}")
        self.status = status
        self.cuerpo = cuerpo


# ── Firma del webhook ────────────────────────────────────────────────────────
def firma_valida(cuerpo: bytes, cabecera: str | None) -> bool:
    """Meta firma cada aviso con la clave secreta de la app (X-Hub-Signature-256).
    Sin clave configurada no se acepta nada: un webhook abierto dejaría a cualquiera
    inventar mensajes de clientes."""
    secreto = os.environ.get("WHATSAPP_APP_SECRET", "").encode()
    if not secreto or not cabecera or not cabecera.startswith("sha256="):
        return False
    esperado = hmac.new(secreto, cuerpo, hashlib.sha256).hexdigest()
    return hmac.compare_digest(esperado, cabecera.removeprefix("sha256="))


# ── Envío ───────────────────────────────────────────────────────────────────
async def enviar_texto(a: str, texto: str) -> str:
    r = await _post(
        f"{GRAPH}/{_phone_id()}/messages",
        json={
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": a,
            "type": "text",
            "text": {"body": texto[:4000], "preview_url": True},
        },
    )
    return r["messages"][0]["id"]


async def enviar_imagen(a: str, media_id: str, pie: str) -> str:
    r = await _post(
        f"{GRAPH}/{_phone_id()}/messages",
        json={
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": a,
            "type": "image",
            "image": {"id": media_id, "caption": pie[:1000]},
        },
    )
    return r["messages"][0]["id"]


async def marcar_leido(wa_id: str) -> None:
    """Doble chulo azul + "escribiendo…" mientras el agente piensa. Si falla, no importa."""
    try:
        await _post(
            f"{GRAPH}/{_phone_id()}/messages",
            json={
                "messaging_product": "whatsapp",
                "status": "read",
                "message_id": wa_id,
                "typing_indicator": {"type": "text"},
            },
        )
    except Exception as exc:
        log.info("WHATSAPP · no se pudo marcar leído: %s", exc)


# Las fotos del catálogo son .webp y WhatsApp solo acepta JPEG o PNG: se convierten y
# se suben una vez. El id que devuelve Meta dura 30 días; se guarda 25 por si acaso.
_media_cache: dict[str, tuple[str, float]] = {}
_MEDIA_TTL = 25 * 24 * 3600


async def subir_foto(url_origen: str) -> str:
    import time

    from PIL import Image

    hit = _media_cache.get(url_origen)
    if hit and time.time() - hit[1] < _MEDIA_TTL:
        return hit[0]
    async with httpx.AsyncClient(timeout=30, follow_redirects=True) as c:
        r = await c.get(url_origen)
        r.raise_for_status()
    img = Image.open(io.BytesIO(r.content))
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        fondo = Image.new("RGB", img.size, (255, 255, 255))
        fondo.paste(img, mask=img.split()[-1])
        img = fondo
    else:
        img = img.convert("RGB")
    img.thumbnail((1200, 1200))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=85)
    res = await _post(
        f"{GRAPH}/{_phone_id()}/media",
        data={"messaging_product": "whatsapp", "type": "image/jpeg"},
        files={"file": ("producto.jpg", buf.getvalue(), "image/jpeg")},
    )
    _media_cache[url_origen] = (res["id"], time.time())
    return res["id"]


# ── Descarga de lo que manda el cliente (fotos de un producto, notas de voz) ─
async def descargar_media(media_id: str) -> tuple[bytes, str]:
    if not re.fullmatch(r"\d{5,30}", media_id or ""):
        raise ValueError("id de media inválido")
    h = {"Authorization": f"Bearer {_token()}"}
    async with httpx.AsyncClient(timeout=30) as c:
        meta = (await c.get(f"{GRAPH}/{media_id}", headers=h)).json()
        r = await c.get(meta["url"], headers=h)
        r.raise_for_status()
    return r.content, meta.get("mime_type", "application/octet-stream")
