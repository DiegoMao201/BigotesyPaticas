"""Don Bigotes: el chat de la web y del portal (29-nov-2026).

Diego: *"este mismo agente lo colocarás en la web y en el portal, se llamará Don
Bigotes… con la misma sapiencia, aprendizaje y comunicación que el de WhatsApp… muy
seguro en no entregar información privada de la empresa… muy comercial"*.

Es el MISMO agente (services/agente_whatsapp.py) con otro canal: las conversaciones
quedan en la bandeja del admin junto a las de WhatsApp, se corrigen igual y aprenden
de las mismas reglas.

Cómo fluye: el navegador manda el mensaje (POST) y vuelve enseguida; el agente
responde en segundo plano y el chat pregunta cada 2 s (GET) hasta ver la respuesta.
Así una respuesta de 15 s no choca con el tiempo límite del proxy de la tienda.

La web es anónima: la sesión es un token al azar que guarda el navegador. Quien tiene
el token lee ese chat y nada más.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import secrets
import time
import uuid
from collections import deque
from datetime import datetime

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select, text

from app.api.v1.portal_auth import PortalUser
from app.db import AsyncSessionLocal
from app.deps import DBSession
from app.models.crm import Customer
from app.models.whatsapp import WaConversacion, WaMensaje
from app.services import agente_whatsapp as agente
from app.services.meta_conversion_api import marca_iphone

log = logging.getLogger(__name__)
TZ = agente.TZ

publico = APIRouter(prefix="/public/chat", tags=["don-bigotes"])
portal = APIRouter(prefix="/portal/chat", tags=["don-bigotes"])

MAX_POR_IP_HORA = 40
_por_ip: dict[str, deque] = {}
_tareas: set[asyncio.Task] = set()


def _ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "?")


def _frenar(ip: str) -> None:
    ahora = time.monotonic()
    q = _por_ip.setdefault(ip, deque())
    while q and ahora - q[0] > 3600:
        q.popleft()
    if len(q) >= MAX_POR_IP_HORA:
        raise HTTPException(
            429, "Vas muy rápido 🐾 Espera un ratico o escríbenos por WhatsApp al 320 687 6633."
        )
    q.append(ahora)
    if len(_por_ip) > 5000:
        for k in list(_por_ip)[:1000]:
            _por_ip.pop(k, None)


def _msj(m: WaMensaje) -> dict:
    return {
        "id": str(m.id),
        "de": "cliente"
        if m.direccion == "in"
        else ("equipo" if m.autor in ("admin", "diego") else "bigotes"),
        "tipo": m.tipo,
        "texto": m.texto,
        "productos": (m.media or {}).get("items") if m.tipo == "productos" else None,
        "at": m.created_at.isoformat(),
    }


async def _activo(db) -> bool:
    v = (await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = 'modo_web'"))).scalar()
    return v == "activo"


async def _atender(conv_id: uuid.UUID, msj_id: uuid.UUID) -> None:
    """Igual que en WhatsApp: espera un instante, solo el último mensaje contesta."""
    await asyncio.sleep(1.5)
    async with AsyncSessionLocal() as db:
        ultimo = (
            await db.execute(
                select(WaMensaje.id)
                .where(WaMensaje.conversacion_id == conv_id, WaMensaje.direccion == "in")
                .order_by(WaMensaje.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if ultimo != msj_id:
            return
        if not (
            await db.execute(
                text("SELECT pg_try_advisory_xact_lock(hashtext(:k))"), {"k": f"wa:{conv_id}"}
            )
        ).scalar():
            return
        conv = await db.get(WaConversacion, conv_id)
        ahora = datetime.now(TZ)
        if (
            conv is None
            or conv.modo == "humano"
            or (conv.pausado_hasta and conv.pausado_hasta > ahora)
        ):
            return
        try:
            m = await agente.responder(db, conv, enviar=True)
            if m is None:  # tope de gasto: que el cliente no quede esperando en silencio
                db.add(
                    WaMensaje(
                        conversacion_id=conv.id,
                        direccion="out",
                        autor="sistema",
                        tipo="text",
                        texto="Ya le pasé tu conversación al equipo 💛 Si quieres, escríbenos por WhatsApp "
                        "al 320 687 6633 y te atendemos de una.",
                        estado="enviado",
                    )
                )
                await db.commit()
        except Exception:
            log.exception("DON BIGOTES · falló el agente en %s", conv.telefono)
            await db.rollback()
            db.add(
                WaMensaje(
                    conversacion_id=conv_id,
                    direccion="out",
                    autor="sistema",
                    tipo="text",
                    texto="Uy, se me enredaron los bigotes 🐾 ¿Me lo repites? Si es urgente, escríbenos por "
                    "WhatsApp: https://wa.me/573206876633",
                    estado="enviado",
                )
            )
            await db.commit()


def _lanzar(coro) -> None:
    t = asyncio.create_task(coro)
    _tareas.add(t)
    t.add_done_callback(_tareas.discard)


async def _recibir(db, conv: WaConversacion, texto: str) -> WaMensaje:
    m = WaMensaje(
        conversacion_id=conv.id,
        direccion="in",
        autor="cliente",
        tipo="text",
        texto=texto.strip()[:1500],
        estado="recibido",
    )
    db.add(m)
    conv.ultimo_entrante_at = conv.ultimo_mensaje_at = datetime.now(TZ)
    conv.no_leidos = (conv.no_leidos or 0) + 1
    await db.commit()
    _lanzar(_atender(conv.id, m.id))
    return m


async def _mensajes(db, conv: WaConversacion, desde: str | None) -> list[dict]:
    st = select(WaMensaje).where(WaMensaje.conversacion_id == conv.id)
    if desde:
        with contextlib.suppress(ValueError):
            st = st.where(WaMensaje.created_at > datetime.fromisoformat(desde))
    filas = (await db.execute(st.order_by(WaMensaje.created_at.desc()).limit(80))).scalars().all()
    return [_msj(m) for m in reversed(filas)]


# ── Web (anónima) ───────────────────────────────────────────────────────────
class EntradaIn(BaseModel):
    sesion: str | None = Field(default=None, max_length=48)
    texto: str = Field(min_length=1, max_length=1500)
    pagina: str | None = Field(default=None, max_length=300)
    website: str | None = None  # trampa para bots


async def _conv_web(db, sesion: str | None) -> WaConversacion | None:
    if not sesion or not sesion.startswith("web-"):
        return None
    return (
        await db.execute(
            select(WaConversacion).where(
                WaConversacion.telefono == sesion, WaConversacion.canal == "web"
            )
        )
    ).scalar_one_or_none()


@publico.get("/estado")
async def estado(db: DBSession) -> dict:
    return {"activo": await _activo(db)}


@publico.post("")
async def escribir_web(payload: EntradaIn, request: Request, db: DBSession) -> dict:
    if payload.website:
        return {"sesion": None}
    if not await _activo(db):
        raise HTTPException(
            503, "Don Bigotes está descansando 🐾 Escríbenos por WhatsApp al 320 687 6633."
        )
    _frenar(_ip(request))
    conv = await _conv_web(db, payload.sesion)
    if conv is None:
        conv = WaConversacion(
            telefono="web-" + secrets.token_urlsafe(24),
            canal="web",
            nombre_perfil="Visitante web",
            datos={"pagina": (payload.pagina or "")[:300]},
        )
        db.add(conv)
        await db.flush()
    elif payload.pagina:
        conv.datos = {**(conv.datos or {}), "pagina": payload.pagina[:300]}
    m = await _recibir(db, conv, payload.texto)
    return {"sesion": conv.telefono, "mensaje": _msj(m)}


@publico.get("/{sesion}")
async def leer_web(sesion: str, db: DBSession, desde: str | None = None) -> dict:
    conv = await _conv_web(db, sesion)
    if conv is None:
        raise HTTPException(404, "Conversación no encontrada")
    return {"mensajes": await _mensajes(db, conv, desde), "pensando": await _pensando(db, conv)}


async def _pensando(db, conv: WaConversacion) -> bool:
    """¿El último mensaje es del cliente y el agente debería estar respondiendo?"""
    ultimo = (
        await db.execute(
            select(WaMensaje.direccion, WaMensaje.tipo, WaMensaje.created_at)
            .where(WaMensaje.conversacion_id == conv.id)
            .order_by(WaMensaje.created_at.desc())
            .limit(1)
        )
    ).first()
    # Las tarjetas salen ANTES del texto de la respuesta: tras ellas sigue pensando.
    if not ultimo or (ultimo.direccion != "in" and ultimo.tipo != "productos"):
        return False
    atiende_agente = conv.modo != "humano" and not (
        conv.pausado_hasta and conv.pausado_hasta > datetime.now(TZ)
    )
    return atiende_agente and (datetime.now(TZ) - ultimo.created_at).total_seconds() < 120


# ── Portal (cliente con sesión) ─────────────────────────────────────────────
class EntradaPortalIn(BaseModel):
    texto: str = Field(min_length=1, max_length=1500)


async def _conv_portal(db, cliente: Customer) -> WaConversacion:
    tel = f"portal-{cliente.id}"
    conv = (
        await db.execute(select(WaConversacion).where(WaConversacion.telefono == tel))
    ).scalar_one_or_none()
    if conv is None:
        conv = WaConversacion(
            telefono=tel,
            canal="portal",
            customer_id=cliente.id,
            nombre_perfil=cliente.full_name,
            datos={},
        )
        db.add(conv)
        await db.flush()
    return conv


@portal.get("")
async def leer_portal(
    db: DBSession, cliente: Customer = PortalUser, desde: str | None = None
) -> dict:
    conv = await _conv_portal(db, cliente)
    await db.commit()
    return {
        "mensajes": await _mensajes(db, conv, desde),
        "pensando": await _pensando(db, conv),
        "activo": await _activo(db),
        "nombre": (cliente.full_name or "").split(" ")[0],
    }


@portal.post("")
async def escribir_portal(
    payload: EntradaPortalIn, request: Request, db: DBSession, cliente: Customer = PortalUser
) -> dict:
    if not await _activo(db):
        raise HTTPException(
            503, "Don Bigotes está descansando 🐾 Escríbenos por WhatsApp al 320 687 6633."
        )
    _frenar(_ip(request))
    conv = await _conv_portal(db, cliente)
    # Lo que se pida por este chat desde el iPhone tampoco se le reporta a Google.
    conv.datos = {**(conv.datos or {}), "app_iphone": marca_iphone(request)}
    m = await _recibir(db, conv, payload.texto)
    return {"mensaje": _msj(m)}
