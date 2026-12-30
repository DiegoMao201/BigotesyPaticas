"""Portal Loyalty — puntos de fidelización.

Reglas:
  purchase / portal_order : 1 punto por $1.000 COP (mostrador, web y app)
  appointment (completed) : 50 puntos
  referral                : 200 puntos
  Vigencia                : 12 meses desde la creación
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import func, select

from app.api.v1.portal_auth import PortalUser
from app.deps import DBSession
from app.models.crm import Customer
from app.models.portal import LoyaltyPoint
from app.services import premios

router = APIRouter(prefix="/portal/loyalty", tags=["portal"])

POINTS_PER_THOUSAND = 1
POINTS_APPOINTMENT = 50
POINTS_REFERRAL = 200


# ── helper usado por otros routers ────────────────────────────────────


async def award_points(
    *,
    customer_id: uuid.UUID,
    points: int,
    reason: str,
    reference_type: str | None,
    reference_id: uuid.UUID | None,
    description: str | None,
    db: DBSession,
) -> LoyaltyPoint:
    lp = LoyaltyPoint(
        customer_id=customer_id,
        points=points,
        reason=reason,
        reference_type=reference_type,
        reference_id=reference_id,
        description=description,
        expires_at=datetime.now(UTC) + timedelta(days=365),
    )
    db.add(lp)
    await db.commit()
    await db.refresh(lp)
    return lp


# ── schemas ───────────────────────────────────────────────────────────


class LoyaltyOut(BaseModel):
    id: str
    points: int
    reason: str
    description: str | None
    expires_at: str
    created_at: str


class BalanceOut(BaseModel):
    total_active: int
    total_earned_lifetime: int
    history: list[LoyaltyOut]


class ReclamarIn(BaseModel):
    product_id: uuid.UUID
    entrega: Literal["tienda", "pedido"] = "tienda"


# ── endpoints ─────────────────────────────────────────────────────────


@router.get("/balance", response_model=BalanceOut)
async def get_balance(db: DBSession, customer: Customer = PortalUser) -> BalanceOut:
    await premios.sincronizar_ventas(db, customer.id)
    await db.commit()
    ganados = await db.scalar(
        select(func.coalesce(func.sum(LoyaltyPoint.points), 0)).where(
            LoyaltyPoint.customer_id == customer.id
        )
    )
    return BalanceOut(
        total_active=await premios.saldo(db, customer.id),
        total_earned_lifetime=max(0, int(ganados)),
        history=[LoyaltyOut(**h) for h in await premios.historial(db, customer.id)],
    )


@router.get("/premios")
async def ver_premios(db: DBSession, customer: Customer = PortalUser) -> dict:
    """Todo lo de la pantalla de premios: saldo, niveles con sus snacks y mis reclamos."""
    await premios.vencer(db)
    await premios.sincronizar_ventas(db, customer.id)
    await db.commit()
    return {
        "saldo": await premios.saldo(db, customer.id),
        "niveles": await premios.catalogo(db),
        "mis_premios": await premios.de_cliente(db, customer.id),
        "historial": await premios.historial(db, customer.id),
    }


@router.post("/premios/reclamar", status_code=201)
async def reclamar(payload: ReclamarIn, db: DBSession, customer: Customer = PortalUser) -> dict:
    from app.api.v1.portal_notifications import notify_admins

    nombre, cid = customer.full_name or "Un cliente", customer.id
    r = await premios.reclamar(
        db, cid, payload.product_id, entrega=payload.entrega, usuario="portal"
    )
    await notify_admins(
        db,
        notif_type="loyalty",
        title=f"🎁 {nombre} reclamó un premio",
        body=f"{r['producto']} · {r['codigo']} · "
        + ("lo recoge en la tienda" if r["entrega"] == "tienda" else "va con su próximo pedido"),
        data={"redemption_id": r["id"]},
    )
    await db.commit()
    return {**r, "saldo": await premios.saldo(db, cid)}


@router.post("/premios/{premio_id}/cancelar")
async def cancelar(premio_id: uuid.UUID, db: DBSession, customer: Customer = PortalUser) -> dict:
    cid = customer.id
    r = await premios.cancelar(db, premio_id, usuario="cliente", customer_id=cid)
    await db.commit()
    return {**r, "saldo": await premios.saldo(db, cid)}
