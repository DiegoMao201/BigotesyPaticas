"""Pagos que entran por Bold (datáfono y en línea) y la venta de cada uno."""

from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select, text

from app.deps import CurrentUser, DBSession, require_permission
from app.models.sales import Order
from app.services import cruce_bold as cb

router = APIRouter(prefix="/sales/cobros-bold", tags=["sales"])

# El mismo candado de la pasada automática: nadie amarra un cobro dos veces a la vez
_CANDADO = text("SELECT pg_advisory_xact_lock(hashtext('cruce_pagos'))")


@router.get("", dependencies=[Depends(require_permission("sales:refund"))])
async def listar(db: DBSession, dias: int = Query(30, ge=1, le=cb.DIAS)) -> dict:
    ya = await cb.amarrados(db)
    libres = await cb.ventas_libres(db, dias + 2)
    datos = {
        f.id: f
        for f in (
            await db.execute(
                text("""
        SELECT o.id, o.order_number, o.payment_method, c.full_name
        FROM sales.orders o LEFT JOIN crm.customers c ON c.id = o.customer_id
        WHERE o.id = ANY(:v)"""),
                {"v": [v.id for v in libres]},
            )
        ).all()
    }
    web = {
        f.id: f
        for f in (
            await db.execute(
                text("""
        SELECT o.id, o.order_number, o.grand_total, c.full_name
        FROM sales.orders o LEFT JOIN crm.customers c ON c.id = o.customer_id
        WHERE o.id IN (SELECT sales_order_id FROM portal.portal_orders WHERE payment_status = 'paid')""")
            )
        ).all()
    }
    items = []
    for r in await cb.cobros(db, dias):
        c: cb.Cobro = r["cobro"]
        vs = ya.get(c.id, [])
        firmes = [f for f in vs if f.b["estado"] == "cruzado"]
        b = (firmes or vs or [None])[0]
        b = b.b if b else {}
        estado = (
            "anulado"
            if r["anulado"]
            else "cruzado"
            if firmes or r["venta"]
            else "posible"
            if vs
            else "sin_venta"
        )
        filas = firmes or ([web[r["venta"]]] if r["venta"] in web else vs)
        candidatas = []
        if estado in ("posible", "sin_venta"):
            cerca = [
                v
                for v in libres
                if abs(v.cuando - c.cuando) <= timedelta(days=1)
                or (c.clientes & v.clientes and abs(v.cuando - c.cuando) <= timedelta(days=30))
            ]
            cerca.sort(
                key=lambda v: (
                    not c.clientes & v.clientes,
                    abs(v.monto - c.monto) / c.monto
                    + abs(v.cuando - c.cuando).total_seconds() / 36000,
                )
            )
            candidatas = [
                {
                    "id": str(v.id),
                    "order_number": datos[v.id].order_number,
                    "cliente": datos[v.id].full_name,
                    "valor": v.monto,
                    "fecha": v.cuando.isoformat(timespec="minutes"),
                    "metodo": v.metodo,
                }
                for v in cerca[:10]
            ]
        items.append(
            {
                "id": c.id,
                "fecha": c.cuando.isoformat(timespec="minutes"),
                "monto": c.monto,
                "medio": c.medio,
                "datafono": c.datafono,
                "cliente": r["cliente"],
                "estado": estado,
                "ventas": [
                    {
                        "id": str(f.id),
                        "order_number": f.order_number,
                        "cliente": f.full_name,
                        "total": float(f.grand_total),
                    }
                    for f in filas
                ],
                "motivo": b.get("motivo"),
                "corrigio": b.get("corrigio"),
                "cobro_venta": bool(b.get("cobro")),
                "extra": b.get("extra") or 0,
                "por": b.get("por"),
                "deshacer": bool(firmes),
                "candidatas": candidatas,
            }
        )
    vivos = [i for i in items if i["estado"] != "anulado"]
    return {
        "items": items,
        "total": sum(i["monto"] for i in vivos),
        "cruzados": sum(i["estado"] == "cruzado" for i in vivos),
        "corregidas": sum(bool(i["corrigio"]) for i in vivos),
        "por_revisar": sum(i["estado"] in ("posible", "sin_venta") for i in vivos),
        "monto_por_revisar": sum(
            i["monto"] for i in vivos if i["estado"] in ("posible", "sin_venta")
        ),
        "extra": sum(i["extra"] for i in vivos),
    }


class AsignarIn(BaseModel):
    ventas: list[uuid.UUID] = Field(min_length=1, max_length=10)


@router.post("/{cobro_id}/asignar", dependencies=[Depends(require_permission("sales:refund"))])
async def asignar(cobro_id: str, payload: AsignarIn, db: DBSession, user: CurrentUser) -> dict:
    """Una persona dice de qué venta (o ventas) es este cobro."""
    await db.execute(_CANDADO)
    r = next((x for x in await cb.cobros(db) if x["cobro"].id == cobro_id), None)
    if r is None:
        raise HTTPException(404, "No encontré ese cobro de Bold")
    if r["anulado"]:
        raise HTTPException(409, "Ese cobro fue anulado en Bold")
    firmes = [f for f in (await cb.amarrados(db)).get(cobro_id, []) if f.b["estado"] == "cruzado"]
    if firmes or r["venta"]:
        raise HTTPException(409, "Ese cobro ya está en una venta")
    c: cb.Cobro = r["cobro"]
    libres = {v.id: v for v in await cb.ventas_libres(db)}
    ids = list(dict.fromkeys(payload.ventas))
    if any(i not in libres for i in ids):
        raise HTTPException(409, "Una de esas ventas ya tiene su pago identificado")
    suma = sum(libres[i].monto for i in ids)
    # Ya pagadas: se perdona un 2 % de diferencia (273.000 por una de 273.900). Por cobrar: no
    minimo = suma if any(libres[i].metodo is None for i in ids) else suma * 0.98
    if c.monto < minimo:
        raise HTTPException(409, "El cobro es menor que lo que suman esas ventas")
    if c.monto > suma * 1.1:
        raise HTTPException(
            409, "El cobro es bastante mayor que esas ventas: falta marcar otra venta"
        )
    ventas = []
    for i in ids:
        o = (await db.execute(select(Order).where(Order.id == i).with_for_update())).scalar_one()
        debe = round(o.balance_due) if o.balance_due > 0 else round(o.grand_total)
        if o.status in ("cancelled", "refunded") or debe != libres[i].monto:
            raise HTTPException(409, "La venta cambió: actualiza y vuelve a intentar")
        ventas.append(o)
    for n, o in enumerate(ventas):
        extra = c.monto - suma if n == 0 else 0
        await cb.aplicar(db, o, c, "Confirmado a mano", user.email, extra, r["pedido"])
    await db.commit()
    return {"ok": True, "ventas": [o.order_number for o in ventas]}


@router.post("/{cobro_id}/quitar", dependencies=[Depends(require_permission("sales:refund"))])
async def quitar(cobro_id: str, db: DBSession, user: CurrentUser) -> dict:
    """Ese cobro no era de esa venta: la venta vuelve a como estaba."""
    await db.execute(_CANDADO)
    filas = (await cb.amarrados(db)).get(cobro_id, [])
    if not filas:
        raise HTTPException(404, "Ese cobro no está en ninguna venta")
    for f in filas:
        o = (await db.execute(select(Order).where(Order.id == f.id).with_for_update())).scalar_one()
        await cb.deshacer(db, o, user.email)
    await db.commit()
    return {"ok": True, "ventas": [f.order_number for f in filas]}
