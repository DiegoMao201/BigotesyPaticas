"""Reportar, bloquear y moderar lo que publica la comunidad.

Público (web y app): GET /community/reglas, POST /community/reports (con cuenta o sin ella).
Portal (con cuenta): bloquear y desbloquear a quien publicó.
Admin: cola de reportes, ocultar o mostrar, descartar, borrar avistamientos y suspender cuentas.
"""

from __future__ import annotations

import time
import uuid
from collections import deque
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import and_, delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm.attributes import flag_modified

from app.api.v1.portal_auth import PortalUser, _get_session
from app.api.v1.portal_notifications import notify_admins
from app.deps import CurrentUser, DBSession, require_permission
from app.models.community import CommunityBlock, CommunityReport
from app.models.crm import Customer
from app.services import comunidad_moderacion as cm
from app.services.community_lifecycle import hash_ip

router = APIRouter(prefix="/community", tags=["community-moderation"])
admin_router = APIRouter(
    prefix="/admin/community",
    tags=["admin-community"],
    dependencies=[Depends(require_permission("crm:read"))],
)

Tipo = Literal["lost", "found", "adoption", "comment", "sighting"]
_NOMBRE_TIPO = {
    "lost": "mascota perdida",
    "found": "animal encontrado",
    "adoption": "adopción",
    "comment": "comentario",
    "sighting": "avistamiento",
}

_por_ip: dict[str, deque] = {}
MAX_REPORTES_IP_HORA = 20


def _frenar(clave: str) -> None:
    ahora = time.monotonic()
    q = _por_ip.setdefault(clave, deque())
    while q and ahora - q[0] > 3600:
        q.popleft()
    if len(q) >= MAX_REPORTES_IP_HORA:
        raise HTTPException(429, "Has enviado muchos reportes seguidos. Intenta más tarde.")
    q.append(ahora)
    if len(_por_ip) > 5000:
        for k in list(_por_ip)[:1000]:
            _por_ip.pop(k, None)


async def _cliente_opcional(
    db: DBSession, bp_portal_token: str | None = Cookie(default=None)
) -> Customer | None:
    if not bp_portal_token:
        return None
    s = await _get_session(bp_portal_token, db)
    if not s:
        return None
    c = await db.get(Customer, s.customer_id)
    if not c or c.deleted_at is not None or (c.extra or {}).get("eliminacion"):
        return None
    return c


# ── Público ─────────────────────────────────────────────────────────────────


@router.get("/reglas")
async def reglas() -> dict:
    return {
        "version": cm.REGLAS_VERSION,
        "reglas": cm.REGLAS,
        "motivos": [{"codigo": k, "texto": v} for k, v in cm.MOTIVOS.items()],
    }


@router.get("/reglas/estado")
async def reglas_estado(cliente: Customer = PortalUser) -> dict:
    return {
        "version": cm.REGLAS_VERSION,
        "aceptadas": cm.acepto_reglas(cliente),
        "suspendida": bool(cm.suspendido(cliente)),
    }


class ReporteIn(BaseModel):
    entity_type: Tipo
    entity_id: uuid.UUID
    reason: str
    details: str | None = Field(default=None, max_length=1000)


@router.post("/reports", status_code=201)
async def reportar(
    payload: ReporteIn,
    request: Request,
    db: DBSession,
    cliente: Customer | None = Depends(_cliente_opcional),
) -> dict:
    if payload.reason not in cm.MOTIVOS:
        raise HTTPException(422, "Motivo no válido")
    ip_hash = hash_ip(cm.ip_cliente(request))
    _frenar(str(cliente.id) if cliente else (ip_hash or "?"))
    obj, autor_id, visible = await cm.publicacion(db, payload.entity_type, payload.entity_id)
    if obj is None:
        raise HTTPException(404, "Publicación no encontrada")
    if cliente and autor_id == cliente.id:
        raise HTTPException(422, "No puedes reportar tu propia publicación.")
    if not cliente and not ip_hash:
        raise HTTPException(422, "No pudimos registrar el reporte. Intenta de nuevo.")

    rep = CommunityReport(
        entity_type=payload.entity_type,
        entity_id=payload.entity_id,
        reporter_customer_id=cliente.id if cliente else None,
        reporter_ip_hash=None if cliente else ip_hash,
        reason=payload.reason,
        details=(payload.details or "").strip()[:1000] or None,
    )
    db.add(rep)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        return {
            "ok": True,
            "ya_reportado": True,
            "mensaje": "Ya habías reportado esta publicación. La tienda la está revisando.",
        }

    abiertos = await cm.reportes_abiertos(db, payload.entity_type, payload.entity_id)
    oculta = False
    if visible and abiertos >= cm.UMBRAL_OCULTAR and payload.entity_type != "sighting":
        cm.ocultar(obj, f"Oculta automáticamente: {abiertos} reportes de personas distintas")
        oculta = True
    await notify_admins(
        db,
        notif_type="community_report",
        title=("🚩 Publicación oculta por reportes" if oculta else "🚩 Reporte en la comunidad"),
        body=f"{_NOMBRE_TIPO[payload.entity_type].capitalize()}: {cm.MOTIVOS[payload.reason]}"
        f" ({abiertos} reporte{'s' if abiertos != 1 else ''} abierto{'s' if abiertos != 1 else ''}).",
        data={
            "entity_type": payload.entity_type,
            "entity_id": str(payload.entity_id),
            "url": "/moderacion",
        },
    )
    await db.commit()
    return {
        "ok": True,
        "ya_reportado": False,
        "oculta": oculta,
        "mensaje": "Gracias. La tienda revisará la publicación.",
    }


# ── Bloqueos (portal) ───────────────────────────────────────────────────────


class BloqueoIn(BaseModel):
    entity_type: Tipo
    entity_id: uuid.UUID


@router.post("/blocks", status_code=201)
async def bloquear(payload: BloqueoIn, db: DBSession, cliente: Customer = PortalUser) -> dict:
    obj, autor_id, _ = await cm.publicacion(db, payload.entity_type, payload.entity_id)
    if obj is None:
        raise HTTPException(404, "Publicación no encontrada")
    if not autor_id:
        raise HTTPException(
            422,
            "Esta publicación se hizo sin cuenta, así que no se puede bloquear "
            "a su autor. Repórtala y la tienda la revisa.",
        )
    if autor_id == cliente.id:
        raise HTTPException(422, "No puedes bloquearte a ti mismo.")
    if not await cm.me_bloqueo(db, cliente.id, autor_id):
        db.add(CommunityBlock(blocker_customer_id=cliente.id, blocked_customer_id=autor_id))
        await db.commit()
    autor = await db.get(Customer, autor_id)
    return {
        "ok": True,
        "nombre": ((autor.full_name or "").split(" ")[0] if autor else None) or "Esta persona",
    }


@router.get("/blocks")
async def mis_bloqueos(db: DBSession, cliente: Customer = PortalUser) -> list[dict]:
    rows = (
        await db.execute(
            select(CommunityBlock, Customer.full_name)
            .join(Customer, Customer.id == CommunityBlock.blocked_customer_id)
            .where(CommunityBlock.blocker_customer_id == cliente.id)
            .order_by(CommunityBlock.created_at.desc())
        )
    ).all()
    # Solo el primer nombre: lo que ya se veía en la publicación, nada más.
    return [
        {
            "id": str(b.blocked_customer_id),
            "nombre": (n or "").split(" ")[0] or "Sin nombre",
            "desde": b.created_at.isoformat(),
        }
        for b, n in rows
    ]


@router.delete("/blocks/{bloqueado_id}")
async def desbloquear(
    bloqueado_id: uuid.UUID, db: DBSession, cliente: Customer = PortalUser
) -> dict:
    await db.execute(
        delete(CommunityBlock).where(
            and_(
                CommunityBlock.blocker_customer_id == cliente.id,
                CommunityBlock.blocked_customer_id == bloqueado_id,
            )
        )
    )
    await db.commit()
    return {"ok": True}


# ── Admin ───────────────────────────────────────────────────────────────────


def _resumen(tipo: str, obj) -> dict:
    if obj is None:
        return {
            "titulo": "(ya no existe)",
            "texto": None,
            "fotos": [],
            "url": None,
            "telefono": None,
        }
    if tipo == "lost":
        return {
            "titulo": f"Perdido: {obj.pet_name}",
            "texto": f"{obj.species} · {obj.color}",
            "fotos": obj.photos or [],
            "url": f"https://bigotesypaticas.com/mascotas-perdidas/{obj.id}",
            "telefono": obj.contact_phone,
        }
    if tipo == "found":
        return {
            "titulo": f"Encontrado: {obj.title}",
            "texto": obj.description,
            "fotos": [],
            "url": f"https://bigotesypaticas.com/mascotas-encontradas/{obj.id}",
            "telefono": obj.contact_phone,
        }
    if tipo == "adoption":
        return {
            "titulo": f"Adopción: {obj.title}",
            "texto": obj.description,
            "fotos": obj.photos or [],
            "url": f"https://bigotesypaticas.com/adopcion/{obj.id}",
            "telefono": obj.contact_phone,
        }
    if tipo == "comment":
        return {
            "titulo": f"Comentario de {obj.author_name}",
            "texto": obj.body,
            "fotos": [],
            "url": None,
            "telefono": None,
        }
    return {
        "titulo": "Avistamiento",
        "texto": obj.note,
        "fotos": [obj.photo_url] if obj.photo_url else [],
        "url": f"https://bigotesypaticas.com/mascotas-perdidas/{obj.sos_event_id}",
        "telefono": None,
    }


@admin_router.get("/reports")
async def cola(db: DBSession, estado: Literal["open", "all"] = "open") -> list[dict]:
    q = select(
        CommunityReport.entity_type,
        CommunityReport.entity_id,
        func.count().label("n"),
        func.max(CommunityReport.created_at).label("ultimo"),
        func.array_agg(CommunityReport.reason).label("motivos"),
        func.array_agg(CommunityReport.details).label("detalles"),
        func.bool_or(CommunityReport.status == "open").label("abierto"),
    )
    if estado == "open":
        q = q.where(CommunityReport.status == "open")
    rows = (
        await db.execute(
            q.group_by(CommunityReport.entity_type, CommunityReport.entity_id)
            .order_by(func.max(CommunityReport.created_at).desc())
            .limit(200)
        )
    ).all()
    out = []
    for r in rows:
        obj, autor_id, visible = await cm.publicacion(db, r.entity_type, r.entity_id)
        autor = await db.get(Customer, autor_id) if autor_id else None
        out.append(
            {
                "entity_type": r.entity_type,
                "entity_id": str(r.entity_id),
                "reportes": r.n,
                "ultimo": r.ultimo.isoformat(),
                "abierto": r.abierto,
                "motivos": sorted({cm.MOTIVOS.get(m, m) for m in r.motivos}),
                "detalles": [d for d in r.detalles if d][:10],
                "visible": visible,
                "oculta_motivo": getattr(obj, "hidden_reason", None),
                "autor": (
                    {
                        "id": str(autor.id),
                        "nombre": autor.full_name,
                        "telefono": autor.phone,
                        "suspendida": bool(cm.suspendido(autor)),
                    }
                    if autor
                    else None
                ),
                **_resumen(r.entity_type, obj),
            }
        )
    return out


class AccionIn(BaseModel):
    accion: Literal["ocultar", "mostrar", "descartar"]
    nota: str | None = Field(default=None, max_length=300)


@admin_router.post("/{tipo}/{entidad_id}", dependencies=[Depends(require_permission("crm:write"))])
async def moderar(
    tipo: Tipo, entidad_id: uuid.UUID, payload: AccionIn, db: DBSession, user: CurrentUser
) -> dict:
    obj, _, _ = await cm.publicacion(db, tipo, entidad_id)
    if obj is None:
        raise HTTPException(404, "Publicación no encontrada")
    if payload.accion == "ocultar":
        if tipo == "sighting":
            await db.delete(obj)
        else:
            cm.ocultar(obj, payload.nota or "Ocultada por la tienda")
    elif payload.accion == "mostrar":
        cm.mostrar(obj)
    nuevo = "dismissed" if payload.accion in ("descartar", "mostrar") else "actioned"
    await db.execute(
        update(CommunityReport)
        .where(
            CommunityReport.entity_type == tipo,
            CommunityReport.entity_id == entidad_id,
            CommunityReport.status == "open",
        )
        .values(status=nuevo, resolved_at=datetime.now(UTC), resolved_by=user.email)
    )
    await db.commit()
    return {"ok": True}


class SuspensionIn(BaseModel):
    suspender: bool
    motivo: str | None = Field(default=None, max_length=300)


@admin_router.post(
    "/clientes/{cliente_id}/suspension", dependencies=[Depends(require_permission("crm:write"))]
)
async def suspender(
    cliente_id: uuid.UUID, payload: SuspensionIn, db: DBSession, user: CurrentUser
) -> dict:
    c = await db.get(Customer, cliente_id)
    if not c:
        raise HTTPException(404, "Cliente no encontrado")
    extra = dict(c.extra or {})
    if payload.suspender:
        extra["comunidad_suspendida"] = {
            "at": datetime.now(UTC).isoformat(),
            "por": user.email,
            "motivo": payload.motivo or "",
        }
    else:
        extra.pop("comunidad_suspendida", None)
    c.extra = extra
    flag_modified(c, "extra")
    await db.commit()
    return {"ok": True, "suspendida": payload.suspender}
