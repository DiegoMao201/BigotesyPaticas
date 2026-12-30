"""Notificaciones push al celular (8-nov-2026), también con la app cerrada.

Hasta hoy el portal solo avisaba con la app ABIERTA (SSE + campana): si el cliente no
estaba mirando, el "tu pedido está listo" o la mascota perdida a 2 km no le llegaba.
Ahora cada `notify_customer` también sale como push del sistema (Web Push con VAPID):
en la app de Android (TWA, notificaciones delegadas a Chrome) y en el navegador.

  · Las suscripciones viven en `customers.extra["push"]` (máx. 5 celulares). Sin tablas.
  · Respeta las preferencias del perfil: SOS, citas y promociones se pueden apagar; los
    avisos de pedidos siempre salen (son del servicio que el cliente pidió).
  · Una suscripción que el navegador da por muerta (404/410) se borra sola.
  · Nunca rompe la operación que la originó: todo error queda en el log.
"""

from __future__ import annotations

import asyncio
import copy
import json
import logging
import os
import re
import time
import uuid

log = logging.getLogger("push")

VAPID_PUBLIC = os.getenv("VAPID_PUBLIC_KEY", "")
VAPID_PRIVATE = os.getenv("VAPID_PRIVATE_KEY", "")
VAPID_SUBJECT = os.getenv("VAPID_SUBJECT", "mailto:bigotesypaticasdosquebradas@gmail.com")

# tipo de notificación → preferencia del perfil que la puede apagar
_PREF = {
    "sos_nearby": "sos",
    "sos_sighting": "sos",
    "sos_found": "sos",
    "appointment": "appointments",
    "appt_confirmed": "appointments",
    "appt_rescheduled": "appointments",
    "appt_cancelled": "appointments",
    "health_reminder": "appointments",
    "promo": "promos",
    "promos": "promos",
}


def activo() -> bool:
    return bool((VAPID_PUBLIC and VAPID_PRIVATE) or (APNS_KEY and APNS_KEY_ID and APNS_TEAM_ID))


def url_para(tipo: str, data: dict | None) -> str:
    """A dónde lleva tocar la notificación (la campana y el push usan la misma regla)."""
    d = data or {}
    if d.get("url"):
        return str(d["url"])
    if d.get("order_id"):
        return f"/orders/{d['order_id']}"
    if d.get("sos_event_id"):
        return f"/sos/{d['sos_event_id']}"
    if d.get("appointment_id") or tipo.startswith("appt") or tipo == "appointment":
        return "/appointments"
    if tipo == "loyalty":
        return "/premios"
    if tipo == "health_reminder":
        return "/pets"
    return "/dashboard"


# ── iPhone (APNs) ──────────────────────────────────────────────────────────────
# La app de iPhone no usa Web Push: Apple entrega por su propio servicio, firmado con la llave
# .p8 de la cuenta de desarrollador (solo en variables de Coolify, nunca en el repo). La
# dirección completa del celular se guarda como `endpoint`, igual que las demás, y por eso
# registrar, dar de baja y limpiar celulares muertos funcionan sin tablas ni código aparte.
APNS_KEY = os.getenv("APNS_KEY_P8", "").replace("\\n", "\n")
APNS_KEY_ID = os.getenv("APNS_KEY_ID", "")
APNS_TEAM_ID = os.getenv("APPLE_TEAM_ID", "")
APNS_TOPIC = "com.bigotesypaticas.app"
_APNS_RE = re.compile(r"https://api\.(?:sandbox\.)?push\.apple\.com/3/device/[0-9a-f]{64,200}")

_firma_guardada: tuple[float, str] = (0.0, "")


def es_apple(endpoint: str) -> bool:
    return bool(_APNS_RE.fullmatch(endpoint))


def _firma_apple() -> str:
    """Apple pide renovar la firma entre 20 y 60 minutos."""
    global _firma_guardada
    import jwt

    ahora = time.time()
    if ahora - _firma_guardada[0] > 40 * 60:
        firma = jwt.encode(
            {"iss": APNS_TEAM_ID, "iat": int(ahora)},
            APNS_KEY,
            algorithm="ES256",
            headers={"kid": APNS_KEY_ID},
        )
        _firma_guardada = (ahora, firma)
    return _firma_guardada[1]


def _con_aviso(url: str, aviso: str | None) -> str:
    """Al tocar el aviso, el portal lo marca leído y el número del ícono baja solo."""
    return f"{url}{'&' if '?' in url else '?'}aviso={aviso}" if aviso else url


def _enviar_apple(endpoint: str, cuerpo: str) -> int | None:
    if not (APNS_KEY and APNS_KEY_ID and APNS_TEAM_ID):
        return 0
    import httpx

    d = json.loads(cuerpo)
    if d["tag"] in ("promo", "promos"):
        return 0  # Apple solo admite promociones con permiso expreso (4.5.4) y hoy no se pide
    aps = {
        "alert": {"title": d["title"], "body": d["body"]},
        "sound": "default",
        "thread-id": d["tag"],
    }
    if d.get("sin_leer"):
        aps["badge"] = d["sin_leer"]  # el número rojo sobre el ícono
    try:
        with httpx.Client(http2=True, timeout=10) as c:
            r = c.post(
                endpoint,
                headers={
                    "authorization": f"bearer {_firma_apple()}",
                    "apns-topic": APNS_TOPIC,
                    "apns-push-type": "alert",
                    "apns-priority": "10",
                    "apns-expiration": str(int(time.time()) + 86400),
                },
                json={"aps": aps, "url": _con_aviso(d["url"], d.get("id"))},
            )
        if r.status_code == 200:
            return None
        motivo = (r.json() if r.content else {}).get("reason", "")
        log.warning("push apple: %s %s", r.status_code, motivo)
        return 410 if motivo in ("BadDeviceToken", "Unregistered") else r.status_code
    except Exception as e:
        log.warning("push apple: error enviando: %s", e)
        return 0


def _enviar_uno(sub: dict, cuerpo: str) -> int | None:
    """Devuelve el código HTTP si rechazaron la suscripción, None si salió."""
    if es_apple(sub["endpoint"]):
        return _enviar_apple(sub["endpoint"], cuerpo)
    from pywebpush import WebPushException, webpush

    try:
        webpush(
            subscription_info=sub,
            data=cuerpo,
            vapid_private_key=VAPID_PRIVATE,
            vapid_claims={"sub": VAPID_SUBJECT},
            ttl=86400,
            timeout=10,
        )
        return None
    except WebPushException as e:
        return e.response.status_code if e.response is not None else 0
    except Exception as e:
        log.warning("push: error enviando: %s", e)
        return 0


async def enviar(
    customer_id: uuid.UUID | str,
    tipo: str,
    title: str,
    body: str,
    data: dict | None = None,
    aviso: uuid.UUID | None = None,
) -> int:
    """Manda el push a todos los celulares del cliente. Devuelve cuántos salieron."""
    if not activo():
        return 0
    from sqlalchemy import func, select

    from app.db import AsyncSessionLocal
    from app.models.crm import Customer
    from app.models.portal import PortalNotification

    try:
        async with AsyncSessionLocal() as db:
            c = (
                await db.execute(select(Customer).where(Customer.id == uuid.UUID(str(customer_id))))
            ).scalar_one_or_none()
            if not c:
                return 0
            pref = _PREF.get(tipo)
            if pref and (c.notification_prefs or {}).get(pref) is False:
                return 0
            subs = list((c.extra or {}).get("push", []))
            if not subs:
                return 0
            # Este aviso puede no estar guardado todavía (sale en otra sesión): se cuenta aparte.
            otros = select(func.count()).where(
                PortalNotification.customer_id == c.id,
                PortalNotification.is_admin == False,
                PortalNotification.read_at == None,
            )
            if aviso:
                otros = otros.where(PortalNotification.id != aviso)
            sin_leer = (await db.execute(otros)).scalar_one() + 1
            cuerpo = json.dumps(
                {
                    "title": title,
                    "body": body,
                    "url": url_para(tipo, data),
                    "tag": tipo,
                    "id": str(aviso) if aviso else None,
                    "sin_leer": sin_leer,
                }
            )
            codigos = await asyncio.gather(
                *[asyncio.to_thread(_enviar_uno, s["sub"], cuerpo) for s in subs]
            )
            muertos = {
                s["sub"]["endpoint"]
                for s, cod in zip(subs, codigos, strict=True)
                if cod in (404, 410)
            }
            if muertos:
                extra = copy.deepcopy(c.extra or {})
                extra["push"] = [
                    s for s in extra.get("push", []) if s["sub"]["endpoint"] not in muertos
                ]
                c.extra = extra
                await db.commit()
            enviados = sum(1 for cod in codigos if cod is None)
            log.info(
                "push cliente=%s tipo=%s enviados=%s de %s", customer_id, tipo, enviados, len(subs)
            )
            return enviados
    except Exception as e:
        log.warning("push: falló para %s: %s", customer_id, e)
        return 0


_tareas: set = set()


def enviar_en_fondo(
    customer_id,
    tipo: str,
    title: str,
    body: str,
    data: dict | None = None,
    aviso: uuid.UUID | None = None,
) -> None:
    """Desde código que no debe esperar (crear la notificación no se demora por el push)."""
    if not activo():
        return
    try:
        t = asyncio.get_running_loop().create_task(
            enviar(customer_id, tipo, title, body, data, aviso)
        )
        _tareas.add(t)
        t.add_done_callback(_tareas.discard)
    except RuntimeError:
        pass
