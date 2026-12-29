"""Lo que cada persona controla de la comunidad desde la app (29-dic-2026).

- Mis publicaciones: perdidos, encontrados y adopción que publicó, con su estado.
- Darlas por resueltas (ya apareció, ya volvió con su familia, ya encontró hogar): salen de
  las listas de la app y quedan 30 días como final feliz en la web.
- Eliminarlas del todo.
- Foro: comentar con la cuenta en cualquier publicación, y borrar el comentario propio.

Hasta hoy solo el admin podía cerrar una adopción o un encontrado, y el foro solo existía
en la web sin cuenta.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select, update

from app.api.v1.portal_auth import PortalUser
from app.api.v1.portal_notifications import notify_customer
from app.deps import DBSession
from app.models.community import (
    AdoptionListing,
    CommunityComment,
    RescueAnimal,
    RescueEvent,
    SOSEvent,
)
from app.models.crm import Customer
from app.services import community_lifecycle as lc
from app.services import comunidad_moderacion as cm
from app.services.seo_notifications import notify_indexnow

router = APIRouter(prefix="/community", tags=["community-mias"])

Tipo = Literal["lost", "found", "adoption"]
_MODELO = {"lost": SOSEvent, "found": RescueEvent, "adoption": AdoptionListing}
# A dónde lleva en la app cada publicación (la campana y el push usan data.url).
_RUTA = {"lost": "/sos/{}", "found": "/sos/encontrados/{}", "adoption": "/adopcion/{}"}
COMENTARIOS_POR_HORA = 20

_en_fondo: set[asyncio.Task] = set()


def _avisar_buscadores(tipo: str, entidad_id: uuid.UUID) -> None:
    t = asyncio.create_task(notify_indexnow(lc.resolved_urls(tipo, entidad_id)))
    _en_fondo.add(t)
    t.add_done_callback(_en_fondo.discard)


def _primer_nombre(nombre: str | None) -> str:
    return (nombre or "").strip().split(" ")[0] or "Alguien"


def _estado(tipo: str, o) -> str:
    """activa | resuelta | cerrada | oculta — lo que ve el dueño en "Mis publicaciones"."""
    if o.hidden_at is not None:
        return "oculta"
    if tipo == "lost":
        return {"active": "activa", "found": "resuelta"}.get(o.status, "cerrada")
    if o.outcome in {"reunited", "matched"}:
        return "resuelta"
    return "activa" if o.status == "open" else "cerrada"


async def _mia(db, tipo: str, entidad_id: uuid.UUID, cliente: Customer):
    o = await db.get(_MODELO[tipo], entidad_id)
    if o is None:
        raise HTTPException(404, "Publicación no encontrada")
    if o.reporter_customer_id != cliente.id:
        raise HTTPException(403, "Solo quien publicó puede hacer esto")
    return o


# ── Mis publicaciones ───────────────────────────────────────────────────────


@router.get("/mias")
async def mis_publicaciones(db: DBSession, cliente: Customer = PortalUser) -> list[dict]:
    salida: list[dict] = []

    perdidos = (
        (await db.execute(select(SOSEvent).where(SOSEvent.reporter_customer_id == cliente.id)))
        .scalars()
        .all()
    )
    for e in perdidos:
        salida.append(
            {
                "tipo": "lost",
                "id": str(e.id),
                "titulo": e.pet_name,
                "detalle": "Mascota perdida",
                "foto": (e.photos or [None])[0],
                "estado": _estado("lost", e),
                "creada": e.created_at.isoformat(),
            }
        )

    encontrados = (
        (
            await db.execute(
                select(RescueEvent).where(RescueEvent.reporter_customer_id == cliente.id)
            )
        )
        .scalars()
        .all()
    )
    portadas: dict[uuid.UUID, str] = {}
    if encontrados:
        filas = (
            await db.execute(
                select(RescueAnimal)
                .where(RescueAnimal.rescue_event_id.in_([e.id for e in encontrados]))
                .order_by(RescueAnimal.sort_order.desc())
            )
        ).scalars()
        for a in filas:  # orden descendente: la última que queda es la primera foto
            portadas[a.rescue_event_id] = a.thumb_url or a.photo_url
    for e in encontrados:
        salida.append(
            {
                "tipo": "found",
                "id": str(e.id),
                "titulo": e.title,
                "detalle": "Animalito encontrado",
                "foto": portadas.get(e.id),
                "estado": _estado("found", e),
                "creada": e.created_at.isoformat(),
            }
        )

    adopciones = (
        (
            await db.execute(
                select(AdoptionListing).where(AdoptionListing.reporter_customer_id == cliente.id)
            )
        )
        .scalars()
        .all()
    )
    for e in adopciones:
        salida.append(
            {
                "tipo": "adoption",
                "id": str(e.id),
                "titulo": e.title,
                "detalle": "Doy en adopción" if e.post_type == "offer" else "Busco adoptar",
                "foto": (e.photos or [None])[0],
                "estado": _estado("adoption", e),
                "creada": e.created_at.isoformat(),
            }
        )

    conteos = dict(
        (
            await db.execute(
                select(CommunityComment.entity_id, func.count())
                .where(
                    CommunityComment.entity_id.in_([uuid.UUID(s["id"]) for s in salida]),
                    CommunityComment.status == "visible",
                )
                .group_by(CommunityComment.entity_id)
            )
        ).all()
        if salida
        else []
    )
    for s in salida:
        s["comentarios"] = conteos.get(uuid.UUID(s["id"]), 0)
    salida.sort(key=lambda s: s["creada"], reverse=True)
    return salida


# ── Resolver y eliminar lo propio ───────────────────────────────────────────


class ResueltoIn(BaseModel):
    nota: str | None = Field(default=None, max_length=500)


@router.post("/publicaciones/{tipo}/{entidad_id}/resuelto")
async def dar_por_resuelta(
    tipo: Tipo,
    entidad_id: uuid.UUID,
    payload: ResueltoIn,
    db: DBSession,
    cliente: Customer = PortalUser,
) -> dict:
    """Final feliz contado por quien publicó: sale de las listas y se celebra 30 días."""
    o = await _mia(db, tipo, entidad_id, cliente)
    nota = (payload.nota or "").strip() or None

    if tipo == "lost":
        from app.api.v1.sos import mark_found

        if o.status != "found":
            await mark_found(entidad_id, db, cliente)  # avisa a los vecinos y hace commit
            o = await db.get(SOSEvent, entidad_id)
        if nota:
            o.resolution_note = nota
    elif tipo == "found":
        o.outcome = "reunited"
        o.status = "closed"
        o.resolution_note = nota
        o.resolved_at, o.public_until = lc.public_window()
        await db.execute(
            update(RescueAnimal)
            .where(RescueAnimal.rescue_event_id == entidad_id)
            .values(status="reunited")
        )
    else:
        o.outcome = "matched"
        o.status = "closed"
        o.outcome_note = nota
        o.outcome_at, o.public_until = lc.public_window()

    await db.commit()
    _avisar_buscadores(tipo, entidad_id)
    return {"ok": True, "estado": "resuelta"}


@router.delete("/publicaciones/{tipo}/{entidad_id}")
async def eliminar_publicacion(
    tipo: Tipo, entidad_id: uuid.UUID, db: DBSession, cliente: Customer = PortalUser
) -> dict:
    """Quien publicó la borra del todo, con sus comentarios y avistamientos.

    Si tiene reportes abiertos no se borra: se cierra y se oculta, para que la tienda
    alcance a revisar el reporte (borrar no puede servir para esquivar la moderación).
    """
    o = await _mia(db, tipo, entidad_id, cliente)

    if tipo == "lost" and o.pet_id:
        from app.models.portal import Pet

        mascota = await db.get(Pet, o.pet_id)
        if mascota and o.status == "active":
            mascota.is_lost = False

    if await cm.reportes_abiertos(db, tipo, entidad_id) > 0:
        o.status = "closed"
        cm.ocultar(o, "Retirada por quien la publicó (tenía reportes abiertos)")
    else:
        await db.execute(
            delete(CommunityComment).where(
                CommunityComment.entity_type == tipo, CommunityComment.entity_id == entidad_id
            )
        )
        await db.delete(o)

    await db.commit()
    _avisar_buscadores(tipo, entidad_id)
    return {"ok": True}


# ── Foro: comentarios con cuenta ────────────────────────────────────────────


async def _visible_para(db, tipo: str, entidad_id: uuid.UUID, cliente: Customer):
    """La publicación, si este cliente puede verla (igual que en su pantalla de detalle)."""
    o = await db.get(_MODELO[tipo], entidad_id)
    if o is None:
        raise HTTPException(404, "Publicación no encontrada")
    if o.reporter_customer_id != cliente.id and (
        o.hidden_at is not None
        or (
            o.reporter_customer_id
            and o.reporter_customer_id in await cm.bloqueados_por(db, cliente.id)
        )
    ):
        raise HTTPException(404, "Esta publicación ya no está disponible")
    return o


@router.get("/foro/{tipo}/{entidad_id}")
async def foro(
    tipo: Tipo, entidad_id: uuid.UUID, db: DBSession, cliente: Customer = PortalUser
) -> list[dict]:
    o = await _visible_para(db, tipo, entidad_id, cliente)
    bloqueados = await cm.bloqueados_por(db, cliente.id)
    filas = (
        (
            await db.execute(
                select(CommunityComment)
                .where(
                    CommunityComment.entity_type == tipo,
                    CommunityComment.entity_id == entidad_id,
                    CommunityComment.status == "visible",
                )
                .order_by(CommunityComment.created_at.asc())
                .limit(300)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(c.id),
            "autor": c.author_name,
            "texto": c.body,
            "creado": c.created_at.isoformat(),
            "es_mio": c.customer_id == cliente.id,
            "es_del_autor": bool(c.customer_id and c.customer_id == o.reporter_customer_id),
        }
        for c in filas
        if c.customer_id not in bloqueados
    ]


class ComentarioIn(BaseModel):
    texto: str = Field(min_length=1, max_length=2000)
    acepta_reglas: bool | None = None


@router.post("/foro/{tipo}/{entidad_id}", status_code=201)
async def comentar(
    tipo: Tipo,
    entidad_id: uuid.UUID,
    payload: ComentarioIn,
    db: DBSession,
    cliente: Customer = PortalUser,
) -> dict:
    o = await _visible_para(db, tipo, entidad_id, cliente)
    cm.exigir_puede_publicar(cliente, payload.acepta_reglas)
    if o.reporter_customer_id and await cm.me_bloqueo(db, o.reporter_customer_id, cliente.id):
        raise HTTPException(403, "No puedes comentar en esta publicación.")

    nombre, texto, error = lc.clean_comment(_primer_nombre(cliente.full_name), payload.texto)
    if error:
        raise HTTPException(422, error)
    cm.exigir_texto_limpio(texto)

    recientes = (
        await db.execute(
            select(func.count())
            .select_from(CommunityComment)
            .where(
                CommunityComment.customer_id == cliente.id,
                CommunityComment.created_at >= datetime.now(UTC) - timedelta(hours=1),
            )
        )
    ).scalar_one()
    if recientes >= COMENTARIOS_POR_HORA:
        raise HTTPException(429, "Has comentado muchas veces seguidas. Intenta más tarde.")

    c = CommunityComment(
        entity_type=tipo,
        entity_id=entidad_id,
        author_name=nombre,
        body=texto,
        status="visible",
        customer_id=cliente.id,
        created_at=datetime.now(UTC),
    )
    db.add(c)
    await db.flush()
    salida = {
        "id": str(c.id),
        "autor": nombre,
        "texto": texto,
        "creado": c.created_at.isoformat(),
        "es_mio": True,
        "es_del_autor": o.reporter_customer_id == cliente.id,
    }

    if o.reporter_customer_id and o.reporter_customer_id != cliente.id:
        titulo = o.pet_name if tipo == "lost" else o.title
        await notify_customer(
            db,
            o.reporter_customer_id,
            notif_type="general",  # portal.notifications solo admite una lista fija de tipos
            title=f"{nombre} comentó en «{titulo[:60]}»",
            body=texto[:140],
            data={"url": _RUTA[tipo].format(entidad_id)},
        )

    await db.commit()
    return salida


@router.delete("/foro/comentario/{comentario_id}")
async def borrar_comentario(
    comentario_id: uuid.UUID, db: DBSession, cliente: Customer = PortalUser
) -> dict:
    """Borra su propio comentario; quien publicó puede quitar cualquiera de su publicación."""
    c = await db.get(CommunityComment, comentario_id)
    if c is None:
        raise HTTPException(404, "Comentario no encontrado")
    if c.customer_id != cliente.id:
        modelo = _MODELO.get(c.entity_type)
        o = await db.get(modelo, c.entity_id) if modelo else None
        if o is None or o.reporter_customer_id != cliente.id:
            raise HTTPException(403, "Solo puedes borrar tus comentarios")
    await db.delete(c)
    await db.commit()
    return {"ok": True}
