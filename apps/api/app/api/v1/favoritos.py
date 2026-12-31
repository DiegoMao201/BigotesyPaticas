"""Favoritos del cliente (portal y apps) y su lectura en el admin."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.api.v1.portal_auth import PortalUser
from app.deps import DBSession, require_permission
from app.models.crm import Customer
from app.services import favoritos

router = APIRouter(prefix="/portal/favoritos", tags=["portal"])
admin_router = APIRouter(prefix="/admin/favoritos", tags=["favoritos"])


class GuardarIn(BaseModel):
    product_ids: list[uuid.UUID] = Field(min_length=1, max_length=100)


@router.get("")
async def mis_favoritos(db: DBSession, cliente: Customer = PortalUser) -> list[dict]:
    return await favoritos.listar(db, cliente.id)


@router.post("")
async def guardar(payload: GuardarIn, db: DBSession, cliente: Customer = PortalUser) -> dict:
    """Uno (el corazón) o varios (los que trae de la web). `guardados` dice cuáles quedaron."""
    guardados = await favoritos.guardar(db, cliente.id, payload.product_ids)
    await db.commit()
    if not guardados:
        lleno = len(await favoritos.listar(db, cliente.id)) >= favoritos.TOPE
        raise HTTPException(
            status_code=409 if lleno else 404,
            detail=f"Ya tienes {favoritos.TOPE} favoritos: quita alguno para guardar otro."
            if lleno
            else "Ese producto ya no está en la tienda.",
        )
    return {"guardados": guardados}


@router.delete("/{product_id}", status_code=status.HTTP_204_NO_CONTENT)
async def quitar(product_id: uuid.UUID, db: DBSession, cliente: Customer = PortalUser) -> None:
    await favoritos.quitar(db, cliente.id, product_id)
    await db.commit()


@admin_router.get("", dependencies=[Depends(require_permission("catalog:read"))])
async def ranking(db: DBSession) -> dict:
    return await favoritos.ranking(db)


@admin_router.get(
    "/{product_id}/clientes", dependencies=[Depends(require_permission("customers:read"))]
)
async def quienes(product_id: uuid.UUID, db: DBSession) -> list[dict]:
    return await favoritos.quienes(db, product_id)
