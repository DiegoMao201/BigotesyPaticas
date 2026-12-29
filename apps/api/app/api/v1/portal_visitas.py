"""Registro de visitas del portal: cuándo abre cada cliente y desde dónde (app, pwa o web).

Alimenta la pestaña "App" del tablero del admin. Una fila por cliente, día (Bogotá) y origen;
no se guarda qué pantallas ni qué buscó, solo cuántas.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field
from sqlalchemy import text

from app.api.v1.portal_auth import PortalUser
from app.deps import DBSession
from app.models.crm import Customer

router = APIRouter(prefix="/portal/visita", tags=["portal-visitas"])


class VisitaIn(BaseModel):
    origen: Literal["app", "pwa", "web"]
    apertura: bool = False
    pantallas: int = Field(default=0, ge=0, le=300)


@router.post("")
async def registrar_visita(
    payload: VisitaIn, db: DBSession, cliente: Customer = PortalUser
) -> dict:
    await db.execute(
        text("""
            INSERT INTO portal.visitas (customer_id, dia, origen, aperturas, pantallas)
            VALUES (:c, date(timezone('America/Bogota', now())), :o, :a, :p)
            ON CONFLICT (customer_id, dia, origen) DO UPDATE
               SET aperturas = portal.visitas.aperturas + EXCLUDED.aperturas,
                   pantallas = portal.visitas.pantallas + EXCLUDED.pantallas,
                   ultima_at = now()
        """),
        {"c": cliente.id, "o": payload.origen, "a": int(payload.apertura), "p": payload.pantallas},
    )
    await db.commit()
    return {"ok": True}
