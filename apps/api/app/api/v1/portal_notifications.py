"""Portal Notifications — SSE stream + helpers para crear notificaciones bidireccionales."""

from __future__ import annotations

import asyncio
import json
import os
import uuid
from datetime import UTC, datetime

import redis.asyncio as aioredis
from fastapi import APIRouter, Cookie, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import select, update

from app.api.v1.portal_auth import PortalUser, get_portal_customer
from app.config import get_settings
from app.db import AsyncSessionLocal
from app.deps import DBSession, require_permission
from app.models.crm import Customer
from app.models.portal import PortalNotification

router = APIRouter(prefix="/portal/notifications", tags=["portal"])

_SETTINGS = get_settings()
_HEARTBEAT_SEC = 20
_VIDA_SEC = 300  # una conexión SSE no vive más de 5 min


# ── helpers (llamados desde otros módulos) ────────────────────────────────────


async def _get_redis() -> aioredis.Redis:
    return aioredis.from_url(_SETTINGS.redis_url, decode_responses=True)


async def notify_customer(
    db,
    customer_id: uuid.UUID | str,
    *,
    notif_type: str,
    title: str,
    body: str,
    data: dict | None = None,
) -> None:
    """Inserta notificación en DB y publica en canal Redis del cliente."""
    cid = uuid.UUID(str(customer_id))
    notif = PortalNotification(
        customer_id=cid,
        is_admin=False,
        type=notif_type,
        title=title,
        body=body,
        data=data or {},
    )
    db.add(notif)
    await db.flush()

    payload = json.dumps(
        {
            "id": str(notif.id),
            "type": notif_type,
            "title": title,
            "body": body,
            "created_at": datetime.now(UTC).isoformat(),
            "data": data or {},
            "url": _url(notif_type, data),
        }
    )
    try:
        r = await _get_redis()
        await r.publish(f"portal:notify:{cid}", payload)
        await r.aclose()
    except Exception:
        pass  # Redis down no bloquea la operación principal

    # 8-nov-2026: también al celular, aunque la app esté cerrada.
    from app.services import push

    push.enviar_en_fondo(cid, notif_type, title, body, data)


async def notify_admins(
    db,
    *,
    notif_type: str,
    title: str,
    body: str,
    data: dict | None = None,
) -> None:
    """Inserta notificación global para admins y publica en canal Redis admin."""
    notif = PortalNotification(
        customer_id=None,
        is_admin=True,
        type=notif_type,
        title=title,
        body=body,
        data=data or {},
    )
    db.add(notif)
    await db.flush()

    payload = json.dumps(
        {
            "id": str(notif.id),
            "type": notif_type,
            "title": title,
            "body": body,
            "created_at": datetime.now(UTC).isoformat(),
            "data": data or {},
        }
    )
    try:
        r = await _get_redis()
        await r.publish("admin:notify", payload)
        await r.aclose()
    except Exception:
        pass


# ── schemas ───────────────────────────────────────────────────────────────────


class NotificationOut(BaseModel):
    id: str
    type: str
    title: str
    body: str
    is_admin: bool
    read_at: str | None
    created_at: str
    data: dict
    url: str = "/dashboard"


def _notif_out(n: PortalNotification) -> NotificationOut:
    return NotificationOut(
        id=str(n.id),
        type=n.type,
        title=n.title,
        body=n.body,
        is_admin=n.is_admin,
        read_at=n.read_at.isoformat() if n.read_at else None,
        created_at=n.created_at.isoformat(),
        data=n.data or {},
        url=_url(n.type, n.data),
    )


def _url(tipo: str, data: dict | None) -> str:
    from app.services.push import url_para

    return url_para(tipo, data)


# ── endpoints ─────────────────────────────────────────────────────────────────


@router.get("", response_model=list[NotificationOut])
async def list_notifications(
    db: DBSession,
    customer: Customer = PortalUser,
    unread_only: bool = False,
) -> list[NotificationOut]:
    q = select(PortalNotification).where(
        PortalNotification.customer_id == customer.id,
        PortalNotification.is_admin == False,
    )
    if unread_only:
        q = q.where(PortalNotification.read_at == None)
    q = q.order_by(PortalNotification.created_at.desc()).limit(50)
    rows = (await db.execute(q)).scalars().all()
    return [_notif_out(n) for n in rows]


@router.get("/unread-count")
async def unread_count(
    db: DBSession,
    customer: Customer = PortalUser,
) -> dict:
    from sqlalchemy import func

    result = await db.execute(
        select(func.count()).where(
            PortalNotification.customer_id == customer.id,
            PortalNotification.is_admin == False,
            PortalNotification.read_at == None,
        )
    )
    return {"unread": result.scalar_one()}


@router.post("/read-all")
async def mark_all_read(
    db: DBSession,
    customer: Customer = PortalUser,
) -> dict:
    now = datetime.now(UTC)
    await db.execute(
        update(PortalNotification)
        .where(
            PortalNotification.customer_id == customer.id,
            PortalNotification.read_at == None,
        )
        .values(read_at=now)
    )
    await db.commit()
    return {"ok": True}


@router.post("/{notif_id}/read")
async def mark_one_read(
    notif_id: uuid.UUID, db: DBSession, customer: Customer = PortalUser
) -> dict:
    """Tocar una notificación la marca leída (antes solo existía 'todas leídas')."""
    await db.execute(
        update(PortalNotification)
        .where(
            PortalNotification.id == notif_id,
            PortalNotification.customer_id == customer.id,
            PortalNotification.read_at == None,
        )
        .values(read_at=datetime.now(UTC))
    )
    await db.commit()
    return {"ok": True}


# ── push al celular (8-nov-2026) ──────────────────────────────────────────────
class PushSubIn(BaseModel):
    subscription: dict
    equipo: str | None = None


@router.get("/push/config")
async def push_config() -> dict:
    from app.services import push

    return {"public_key": push.VAPID_PUBLIC or None}


@router.post("/push/subscribe")
async def push_subscribe(
    payload: PushSubIn, db: DBSession, customer: Customer = PortalUser
) -> dict:
    import copy

    sub = payload.subscription
    if (
        not isinstance(sub.get("endpoint"), str)
        or not sub["endpoint"].startswith("https://")
        or not (sub.get("keys") or {}).get("p256dh")
    ):
        raise HTTPException(status_code=422, detail="Suscripción inválida")
    extra = copy.deepcopy(customer.extra or {})
    subs = [s for s in extra.get("push", []) if s["sub"]["endpoint"] != sub["endpoint"]]
    subs.append(
        {
            "sub": {"endpoint": sub["endpoint"], "keys": sub["keys"]},
            "equipo": (payload.equipo or "Celular")[:40],
            "desde": datetime.now(UTC).isoformat(),
        }
    )
    extra["push"] = subs[-5:]
    customer.extra = extra
    await db.commit()
    return {"ok": True, "celulares": len(extra["push"])}


@router.post("/push/unsubscribe")
async def push_unsubscribe(payload: dict, db: DBSession, customer: Customer = PortalUser) -> dict:
    import copy

    extra = copy.deepcopy(customer.extra or {})
    extra["push"] = [
        s for s in extra.get("push", []) if s["sub"]["endpoint"] != payload.get("endpoint")
    ]
    customer.extra = extra
    await db.commit()
    return {"ok": True}


@router.post("/push/test")
async def push_test(customer: Customer = PortalUser) -> dict:
    """Botón 'probar' del perfil: el cliente ve que sí le llegan."""
    from app.services import push

    n = await push.enviar(
        customer.id,
        "general",
        "¡Listo! 🐾",
        "Así te avisaremos de tus pedidos, citas y mascotas perdidas cerca.",
        {"url": "/profile"},
    )
    return {"enviados": n}


@router.get("/events")
async def portal_events(bp_portal_token: str | None = Cookie(default=None)):
    """Server-Sent Events — mantiene la conexión y envía notificaciones en tiempo real.

    22-dic-2026: con `PortalUser` la sesión de la base quedaba abierta ("idle in
    transaction") MIENTRAS durara la conexión, y el proxy del portal no siempre la
    cierra cuando el cliente se va: 15 colgadas agotaron la API y el admin dejó de
    cargar. Ahora el cliente se valida con una sesión corta que se cierra antes de
    transmitir, y cada conexión vive máximo _VIDA_SEC (el navegador se reconecta solo).
    """
    async with AsyncSessionLocal() as db:
        customer = await get_portal_customer(db, bp_portal_token)
        customer_id = str(customer.id)

    async def stream():
        try:
            r = await _get_redis()
            pubsub = r.pubsub()
            await pubsub.subscribe(f"portal:notify:{customer_id}")
            yield 'data: {"type": "connected"}\n\n'
            last_heartbeat = inicio = asyncio.get_event_loop().time()
            while True:
                now = asyncio.get_event_loop().time()
                if now - inicio >= _VIDA_SEC:
                    return
                if now - last_heartbeat >= _HEARTBEAT_SEC:
                    yield ": heartbeat\n\n"
                    last_heartbeat = now
                msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                if msg and msg.get("data"):
                    yield f"data: {msg['data']}\n\n"
                await asyncio.sleep(0)
        except Exception:
            yield 'data: {"type": "error"}\n\n'
        finally:
            try:
                await pubsub.unsubscribe(f"portal:notify:{customer_id}")
                await r.aclose()
            except Exception:
                pass

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ── Endpoint interno para alertas del sistema (llamado por cron del servidor) ───


@router.post("/internal/disk-alert")
async def disk_alert_internal(request: Request, db: DBSession) -> dict:
    """Solo accesible con X-Internal-Secret. Usado por cron de monitoreo del disco."""
    configured = os.getenv("INTERNAL_ALERT_SECRET", "")
    received = request.headers.get("X-Internal-Secret", "")
    if not configured or received != configured:
        raise HTTPException(status_code=403, detail="Forbidden")

    usage = request.headers.get("X-Disk-Usage", "?")
    await notify_admins(
        db,
        notif_type="general",
        title="⚠️ Disco al 75%+ en el servidor",
        body=f"Uso actual: {usage}%. Ejecuta limpieza de Docker para liberar espacio.",
        data={"disk_usage_pct": usage, "mount": "/mnt/docker_data"},
    )
    await db.commit()
    return {"ok": True, "usage": usage}


# ── SSE para admin ─────────────────────────────────────────────────────────────

# ESTE FLUJO ESTABA ABIERTO A INTERNET (descubierto el 8-oct-2026).
#
# Es un SSE suscrito a `admin:notify`: por ahí viaja CADA aviso del panel —pedidos
# nuevos con su monto, citas, clientes, pagos confirmados y, desde hoy, las alertas
# de riesgo con el fragmento de tarjeta. Sin candado, cualquiera con la URL podía
# escuchar el negocio en vivo.
#
# Se cierra con `crm:read` y no rompe nada: **ninguna app lo consume** —no hay un
# solo `EventSource` en admin, portal, store ni aliados—. Era una fuga sin dueño.
#
# Si algún día se usa desde el navegador, ojo: `EventSource` NO puede mandar
# cabeceras, así que habrá que pasar el token por la query y validarlo aquí. Dejarlo
# abierto "porque SSE no admite cabeceras" no es una opción.
admin_router = APIRouter(
    prefix="/admin/portal-events",
    tags=["admin"],
    dependencies=[Depends(require_permission("crm:read"))],
)


@admin_router.get("")
async def admin_events():
    """SSE stream para el panel admin — recibe notificaciones de nuevos pedidos/citas/clientes."""

    async def stream():
        try:
            r = await _get_redis()
            pubsub = r.pubsub()
            await pubsub.subscribe("admin:notify")
            yield 'data: {"type": "connected"}\n\n'
            last_heartbeat = inicio = asyncio.get_event_loop().time()
            while True:
                now = asyncio.get_event_loop().time()
                if now - inicio >= _VIDA_SEC:
                    return
                if now - last_heartbeat >= _HEARTBEAT_SEC:
                    yield ": heartbeat\n\n"
                    last_heartbeat = now
                msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                if msg and msg.get("data"):
                    yield f"data: {msg['data']}\n\n"
                await asyncio.sleep(0)
        except Exception:
            yield 'data: {"type": "error"}\n\n'
        finally:
            try:
                await pubsub.unsubscribe("admin:notify")
                await r.aclose()
            except Exception:
                pass

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
