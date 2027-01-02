"""Portal Orders — pedidos desde el portal de clientes (sin mostrar stock)."""

from __future__ import annotations

import json
import uuid
from datetime import date, datetime, timedelta
from itertools import pairwise
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import and_, func, select

from app.api.v1.portal_appointments import _TZ_CO
from app.api.v1.portal_auth import PortalUser
from app.api.v1.public_shipping import (
    DestinoIn,
    EnvioElegido,
    confirmar_nacional,
    direccion_legible,
)
from app.deps import DBSession
from app.models.catalog import Product
from app.models.crm import Customer
from app.models.inventory import Stock
from app.models.portal import ActivityLog, PortalOrder, PortalOrderItem
from app.models.sales import Order as SalesOrder
from app.models.sales import OrderItem as SalesOrderItem
from app.services import bold, envia
from app.services import meta_conversion_api as capi

router = APIRouter(prefix="/portal/orders", tags=["portal"])


# ── schemas ───────────────────────────────────────────────────────────


class OrderIn(BaseModel):
    product_id: str
    pet_id: str | None = None
    quantity: int = 1
    notes: str | None = None


class OrderOut(BaseModel):
    id: str
    product_id: str | None
    product_name: str
    pet_id: str | None
    quantity: int
    unit_price: float | None
    status: str
    notes: str | None
    created_at: str
    points_earned: int | None = None
    # 8-nov-2026: la lista de pedidos del portal mostraba un emoji de caja en todos.
    # Ahora trae las fotos de lo que se pidió (hasta 4), cuántos productos y el total.
    images: list[str] = []
    items_count: int | None = None
    total: float | None = None
    # 1-ene-2027: para que el siguiente pedido ya traiga la dirección y la forma de pago.
    shipping_address: str | None = None
    shipping_mode: str | None = None
    payment_method: str | None = None


def _order_out(o: PortalOrder, points: int | None = None) -> OrderOut:
    return OrderOut(
        id=str(o.id),
        product_id=str(o.product_id) if o.product_id else None,
        product_name=o.product_name,
        pet_id=str(o.pet_id) if o.pet_id else None,
        quantity=o.quantity,
        unit_price=float(o.unit_price) if o.unit_price else None,
        status=o.status,
        notes=o.notes,
        created_at=o.created_at.isoformat(),
        points_earned=points or o.points_awarded or None,
        shipping_address=o.shipping_address,
        shipping_mode=o.shipping_mode,
        payment_method=o.payment_method,
    )


# ── endpoints ─────────────────────────────────────────────────────────


@router.get("", response_model=list[OrderOut])
async def list_orders(
    db: DBSession,
    customer: Customer = PortalUser,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
) -> list[OrderOut]:
    rows = (
        (
            await db.execute(
                select(PortalOrder)
                .where(PortalOrder.customer_id == customer.id)
                .order_by(PortalOrder.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )
    out = [_order_out(o) for o in rows]
    if not rows:
        return out
    ids = [o.id for o in rows]
    items = (
        await db.execute(
            select(
                PortalOrderItem.portal_order_id,
                PortalOrderItem.quantity,
                PortalOrderItem.subtotal,
                func.coalesce(PortalOrderItem.image_url, Product.primary_image_url),
            )
            .outerjoin(Product, Product.id == PortalOrderItem.product_id)
            .where(PortalOrderItem.portal_order_id.in_(ids))
        )
    ).all()
    por_pedido: dict = {}
    for oid, qty, sub, img in items:
        d = por_pedido.setdefault(oid, {"imgs": [], "n": 0, "total": 0.0})
        d["n"] += int(qty or 0)
        d["total"] += float(sub or 0)
        if img and img not in d["imgs"] and len(d["imgs"]) < 4:
            d["imgs"].append(img)
    # pedidos viejos de un solo producto, sin ítems: la foto actual del producto
    sueltos = [o.product_id for o in rows if o.id not in por_pedido and o.product_id]
    fotos = {}
    if sueltos:
        fotos = dict(
            (
                await db.execute(
                    select(Product.id, Product.primary_image_url).where(Product.id.in_(sueltos))
                )
            ).all()
        )
    for o, r in zip(rows, out, strict=False):
        d = por_pedido.get(o.id)
        if d:
            r.images, r.items_count, r.total = d["imgs"], d["n"], round(d["total"], 2)
        else:
            img = fotos.get(o.product_id) if o.product_id else None
            r.images = [img] if img else []
            r.items_count = o.quantity
            r.total = float(o.unit_price or 0) * (o.quantity or 1) if o.unit_price else None
    return out


@router.post("", response_model=OrderOut, status_code=status.HTTP_201_CREATED)
async def create_order(
    payload: OrderIn,
    request: Request,
    db: DBSession,
    customer: Customer = PortalUser,
) -> OrderOut:
    # Buscar producto — SOLO para capturar nombre y precio snapshot.
    # NUNCA validar stock; siempre se acepta el pedido.
    product = (
        await db.execute(
            select(Product).where(
                and_(
                    Product.id == uuid.UUID(payload.product_id),
                    Product.deleted_at == None,
                )
            )
        )
    ).scalar_one_or_none()

    if not product:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    order = PortalOrder(
        customer_id=customer.id,
        pet_id=uuid.UUID(payload.pet_id) if payload.pet_id else None,
        product_id=product.id,
        product_name=product.name,
        quantity=max(1, payload.quantity),
        unit_price=float(product.price) if product.price else None,
        status="received",
        notes=payload.notes,
        ga_client_id=capi.marca_iphone(request),
    )
    db.add(order)
    await db.commit()
    await db.refresh(order)

    # Meta Conversion API — Purchase event
    if order.unit_price and not capi.desde_app_iphone(request):
        total_value = order.unit_price * order.quantity
        capi.send_event(
            "Purchase",
            user_data={
                "email": customer.email,
                "phone": customer.phone,
                "external_id": str(customer.id),
                "first_name": customer.full_name.split()[0] if customer.full_name else "",
            },
            custom_data={
                "value": round(total_value, 2),
                "currency": "COP",
                "content_ids": [product.sku or str(product.id)],
                "content_type": "product",
                "content_name": product.name,
                "num_items": order.quantity,
            },
            event_id=f"portal_order_{order.id}",
            event_source_url="https://mi.bigotesypaticas.com",
        )

    return _order_out(order)


# ── multi-product order ────────────────────────────────────────────────


class MultiOrderItemIn(BaseModel):
    product_id: str
    quantity: int = 1
    notes: str | None = None


class MultiOrderIn(BaseModel):
    items: list[MultiOrderItemIn]
    shipping_address: str
    # 'bold' = pagar en línea ahora; cualquier otro (cash, transfer, nequi…) = el
    # flujo de siempre, que se cierra con el admin.
    payment_method: str
    general_notes: str | None = None
    # Envío a otra ciudad (1-ene-2027): las mismas reglas de la tienda web.
    shipping_mode: Literal["local", "national"] = "local"
    destino: DestinoIn | None = None
    envio: EnvioElegido | None = None


@router.post("/multi", response_model=OrderOut, status_code=status.HTTP_201_CREATED)
async def create_multi_order(
    payload: MultiOrderIn,
    request: Request,
    db: DBSession,
    customer: Customer = PortalUser,
) -> OrderOut:
    """Pedido con múltiples productos. NUNCA valida stock."""
    if not payload.items:
        raise HTTPException(status_code=400, detail="El carrito está vacío")

    product_ids = [uuid.UUID(i.product_id) for i in payload.items]
    products_rows = (
        (
            await db.execute(
                select(Product).where(
                    Product.id.in_(product_ids),
                    Product.deleted_at == None,
                )
            )
        )
        .scalars()
        .all()
    )
    products_map = {p.id: p for p in products_rows}

    for item in payload.items:
        pid = uuid.UUID(item.product_id)
        if pid not in products_map:
            raise HTTPException(status_code=404, detail=f"Producto {item.product_id} no encontrado")
        if item.quantity <= 0:
            raise HTTPException(status_code=400, detail="Cantidad debe ser mayor a 0")

    subtotal = sum(
        float(products_map[uuid.UUID(i.product_id)].price or 0) * i.quantity for i in payload.items
    )
    # Pereira y Dosquebradas: domicilio gratis en TODO pedido de la app (Diego, 27-sep-2026).
    # Otra ciudad: lo que cobra la transportadora, pagado en línea con el pedido.
    nacional = payload.shipping_mode == "national"
    destino_nacional = tarifa = None
    direccion = payload.shipping_address
    if nacional:
        if payload.destino is None or payload.envio is None:
            raise HTTPException(422, "Falta la dirección de destino o la transportadora elegida.")
        if payload.payment_method != "bold":
            raise HTTPException(
                422, "Los envíos a otras ciudades se pagan en línea antes de despachar."
            )
        if not bold.esta_configurado() or not envia.esta_configurado():
            raise HTTPException(
                503, "El envío por transportadora no está disponible en este momento."
            )
        if not customer.phone:
            raise HTTPException(422, "Agrega tu celular en tu perfil: la transportadora lo pide.")
        destino_nacional, tarifa = await confirmar_nacional(
            payload.destino,
            payload.envio,
            [
                {
                    "nombre": products_map[uuid.UUID(i.product_id)].name or "",
                    "cantidad": i.quantity,
                    "atributos": products_map[uuid.UUID(i.product_id)].attributes or {},
                }
                for i in payload.items
            ],
            int(subtotal),
            customer.full_name or "",
            customer.phone,
        )
        direccion = " · ".join(direccion_legible(destino_nacional, tarifa))
    _total = subtotal + (tarifa.precio if tarifa else 0)

    # Use first product as primary (backward compat with portal_orders columns)
    first_prod = products_map[uuid.UUID(payload.items[0].product_id)]

    order = PortalOrder(
        customer_id=customer.id,
        product_id=first_prod.id,
        product_name=f"Pedido multi-producto ({len(payload.items)} items)",
        quantity=sum(i.quantity for i in payload.items),
        unit_price=subtotal,
        notes=payload.general_notes,
        payment_method=payload.payment_method,
        shipping_address=direccion,
        total_amount=_total,
        shipping_mode="national" if nacional else "local",
        shipping_destination=destino_nacional,
        shipping_quote=(
            {**tarifa.dict(), "cotizado_en": datetime.now(_TZ_CO).isoformat()} if tarifa else None
        ),
        status="received",
        ga_client_id=capi.marca_iphone(request),
    )
    db.add(order)
    await db.flush()

    for item in payload.items:
        pid = uuid.UUID(item.product_id)
        prod = products_map[pid]
        unit = float(prod.price or 0)
        db.add(
            PortalOrderItem(
                portal_order_id=order.id,
                product_id=prod.id,
                sku=prod.sku,
                name=prod.name,
                image_url=prod.primary_image_url,
                quantity=item.quantity,
                unit_price=unit,
                subtotal=unit * item.quantity,
                notes=item.notes,
            )
        )

    # ── PAGO EN LÍNEA DESDE EL PORTAL ───────────────────────────────────────
    # Mismo motor que la tienda y la MISMA página de pago: la referencia solo
    # cambia de prefijo (BPP- en vez de BPW-). Diego pidió que web y portal
    # "hablen el mismo idioma", y hablarlo de verdad significa compartir el
    # código, no tener dos que se parezcan.
    #
    # El monto se firma con `_total`, que acaba de calcular ESTE servidor con los
    # precios de la base y, si va a otra ciudad, con la tarifa que acaba de confirmar.
    paga_en_linea = payload.payment_method == "bold" and bold.esta_configurado()
    if paga_en_linea:
        ahora_co = datetime.now(_TZ_CO)
        order.order_reference = bold.nueva_referencia("portal", ahora_co)
        order.payment_status = "pending"
        order.payment_method = "bold"
        order.bold_amount = int(_total)
        order.payment_expires_at = ahora_co + timedelta(minutes=bold.MINUTOS_PARA_PAGAR)

    await db.commit()
    await db.refresh(order)

    # Los puntos se acreditan al ENTREGAR (`credit_loyalty_points`), nunca al pedir.
    salida = _order_out(order)
    if paga_en_linea:
        return JSONResponse(
            status_code=status.HTTP_201_CREATED,
            content={
                **json.loads(salida.model_dump_json()),
                "bold": {
                    "order_reference": order.order_reference,
                    "amount": order.bold_amount,
                    "currency": "COP",
                    "integrity_signature": bold.firma_integridad(
                        order.order_reference, order.bold_amount
                    ),
                    # Pública por diseño: va en el botón. La secreta nunca sale.
                    "identity_key": bold.IDENTITY_KEY,
                },
                # A dónde mandar al cliente: la MISMA página de pago de la tienda.
                "pagar_en": f"https://bigotesypaticas.com/pagar/{order.order_reference}",
            },
        )
    return salida


@router.get("/{order_id}", response_model=OrderOut)
async def get_order(
    order_id: uuid.UUID,
    db: DBSession,
    customer: Customer = PortalUser,
) -> OrderOut:
    order = (
        await db.execute(
            select(PortalOrder).where(
                and_(
                    PortalOrder.id == order_id,
                    PortalOrder.customer_id == customer.id,
                )
            )
        )
    ).scalar_one_or_none()
    if not order:
        raise HTTPException(status_code=404, detail="Pedido no encontrado")
    return _order_out(order)


# ── top products ────────────────────────────────────────────────────────


def cada_cuantos_dias(fechas: list[date]) -> int | None:
    """Cada cuánto lo repite: la mediana entre compras. Hacen falta tres días distintos de
    compra; con menos no hay costumbre que mostrar y no se inventa."""
    dias = sorted(set(fechas))
    if len(dias) < 3:
        return None
    pausas = sorted((b - a).days for a, b in pairwise(dias))
    m = len(pausas) // 2
    medio = pausas[m] if len(pausas) % 2 else (pausas[m - 1] + pausas[m]) / 2
    return round(medio) if 5 <= medio <= 120 else None


@router.get("/me/top-products")
async def top_products(
    db: DBSession,
    customer: Customer = PortalUser,
    limit: int = Query(5, ge=1, le=20),
) -> list[dict]:
    """Top productos del cliente leyendo TODO el historial de sales.orders.
    Fallback a más populares globalmente si el cliente tiene poca historia."""

    # Historial completo del cliente en sales.orders
    personal = (
        await db.execute(
            select(
                SalesOrderItem.product_id,
                func.count().label("freq"),
                func.max(SalesOrder.occurred_at).label("last_at"),
            )
            .join(SalesOrder, SalesOrderItem.order_id == SalesOrder.id)
            .where(
                SalesOrder.customer_id == customer.id,
                SalesOrderItem.product_id.is_not(None),
            )
            .group_by(SalesOrderItem.product_id)
            .order_by(func.count().desc(), func.max(SalesOrder.occurred_at).desc())
            .limit(limit)
        )
    ).all()

    product_ids = [r.product_id for r in personal]
    propios = set(product_ids)

    if len(product_ids) < limit:
        # Fallback: más pedidos globalmente (excluye los ya encontrados)
        popular_q = (
            select(SalesOrderItem.product_id, func.count().label("freq"))
            .join(SalesOrder, SalesOrderItem.order_id == SalesOrder.id)
            .join(Product, SalesOrderItem.product_id == Product.id)
            .where(
                SalesOrderItem.product_id.is_not(None),
                Product.deleted_at.is_(None),
                Product.is_published == True,
            )
            .group_by(SalesOrderItem.product_id)
            .order_by(func.count().desc())
            .limit(limit - len(product_ids))
        )
        if product_ids:
            popular_q = popular_q.where(SalesOrderItem.product_id.not_in(product_ids))
        popular = (await db.execute(popular_q)).all()
        product_ids += [r.product_id for r in popular]

    if not product_ids:
        return []

    products_rows = (
        (
            await db.execute(
                select(Product).where(
                    Product.id.in_(product_ids),
                    Product.deleted_at.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )

    prod_map = {p.id: p for p in products_rows}

    # Para «Lo de siempre» del inicio: cuándo lo llevó, cuántos y cada cuánto lo repite.
    compras: dict[uuid.UUID, list] = {}
    if propios:
        for pid, cuando, cantidad in (
            await db.execute(
                select(SalesOrderItem.product_id, SalesOrder.occurred_at, SalesOrderItem.quantity)
                .join(SalesOrder, SalesOrderItem.order_id == SalesOrder.id)
                .where(
                    SalesOrder.customer_id == customer.id, SalesOrderItem.product_id.in_(propios)
                )
                .order_by(SalesOrder.occurred_at)
            )
        ).all():
            compras.setdefault(pid, []).append((cuando.astimezone(_TZ_CO).date(), cantidad))
    existencias = dict(
        (
            await db.execute(
                select(Stock.product_id, func.sum(Stock.quantity))
                .where(Stock.product_id.in_(product_ids))
                .group_by(Stock.product_id)
            )
        ).all()
    )

    result = []
    for pid in product_ids:
        p = prod_map.get(pid)
        if p:
            result.append(
                {
                    "id": str(p.id),
                    "name": p.name,
                    "price": float(p.price) if p.price else 0,
                    "image_url": p.primary_image_url,
                    "sku": p.sku,
                    # "Lo de siempre" solo puede decirlo de lo que esta persona ya compró.
                    "propio": p.id in propios,
                    "in_stock": (existencias.get(p.id) or 0) > 0,
                    "ultima": compras[pid][-1][0].isoformat() if pid in compras else None,
                    "cantidad": max(1, int(compras[pid][-1][1] or 1)) if pid in compras else None,
                    "cada_dias": cada_cuantos_dias([c[0] for c in compras.get(pid, [])]),
                }
            )
    return result


# ── timeline del pedido (cliente) ──────────────────────────────────────

ACTION_LABELS: dict[str, str] = {
    "created": "Pedido recibido 📬",
    "status_changed": "Estado actualizado",
    "item_quantity_changed": "Cantidad ajustada",
    "item_substituted": "Producto sustituido",
    "item_added": "Producto agregado",
    "item_removed": "Producto removido",
    "discount_applied": "Descuento aplicado 🎉",
    "address_changed": "Dirección actualizada",
    "notes_updated": "Nota del equipo",
    "cancelled": "Pedido cancelado",
    "item_price_changed": "Precio ajustado",
    "customer_confirmed_via_portal": "Aprobaste los cambios ✅",
}


@router.post("/{order_id}/approve-changes")
async def approve_changes(
    order_id: uuid.UUID,
    db: DBSession,
    customer: Customer = PortalUser,
) -> dict:
    """El cliente aprueba desde el portal los cambios que le propuso la tienda.
    Antes solo podía confirmar por WhatsApp (y el botón llevaba a un número
    equivocado). Deja el pedido listo para facturar y avisa a los admins."""
    from datetime import UTC, datetime

    from sqlalchemy import update as sa_update

    from app.api.v1.portal_notifications import notify_admins

    order = (
        await db.execute(
            select(PortalOrder).where(
                PortalOrder.id == order_id,
                PortalOrder.customer_id == customer.id,
            )
        )
    ).scalar_one_or_none()
    if not order:
        raise HTTPException(status_code=404, detail="Pedido no encontrado")
    if (order.workflow_status or order.status) != "awaiting_customer":
        raise HTTPException(
            status_code=409, detail="Este pedido no tiene cambios pendientes por aprobar"
        )

    now = datetime.now(UTC)
    await db.execute(
        sa_update(ActivityLog)
        .where(
            ActivityLog.entity_type == "order",
            ActivityLog.entity_id == order_id,
            ActivityLog.visible_to_customer == True,
            ActivityLog.notification_sent_at == None,
        )
        .values(notification_sent_at=now, notification_channel="portal")
    )
    order.workflow_status = "ready_to_invoice"
    order.last_status_change_at = now
    order.customer_confirmed_changes_at = now
    order.customer_confirmation_channel = "portal"
    db.add(
        ActivityLog(
            entity_type="order",
            entity_id=order_id,
            action="customer_confirmed_via_portal",
            actor_type="customer",
            actor_name=customer.full_name or "Cliente",
            visible_to_customer=True,
            notes="Aprobaste los cambios desde el portal",
        )
    )
    await notify_admins(
        db,
        notif_type="portal_order_approved",
        title="✅ Cliente aprobó su pedido",
        body=f"{customer.full_name or 'Un cliente'} aprobó los cambios del pedido #{str(order_id)[:8].upper()}. Ya está listo para facturar.",
        data={"order_id": str(order_id)},
    )
    await db.commit()
    return {"ok": True, "workflow_status": "ready_to_invoice"}


@router.get("/{order_id}/timeline")
async def order_timeline(
    order_id: uuid.UUID,
    db: DBSession,
    customer: Customer = PortalUser,
) -> dict:
    """Timeline informativo del pedido visible al cliente."""
    order = (
        await db.execute(
            select(PortalOrder).where(
                PortalOrder.id == order_id,
                PortalOrder.customer_id == customer.id,
            )
        )
    ).scalar_one_or_none()
    if not order:
        raise HTTPException(status_code=404, detail="Pedido no encontrado")

    items = (
        (
            await db.execute(
                select(PortalOrderItem)
                .where(
                    PortalOrderItem.portal_order_id == order_id,
                    PortalOrderItem.is_removed == False,
                )
                .order_by(PortalOrderItem.created_at)
            )
        )
        .scalars()
        .all()
    )

    # Activity log visible al cliente
    try:
        logs = (
            (
                await db.execute(
                    select(ActivityLog)
                    .where(
                        ActivityLog.entity_type == "order",
                        ActivityLog.entity_id == order_id,
                        ActivityLog.visible_to_customer == True,
                    )
                    .order_by(ActivityLog.created_at.asc())
                )
            )
            .scalars()
            .all()
        )
        timeline = [
            {
                "action": lg.action,
                "label": ACTION_LABELS.get(lg.action, lg.action.replace("_", " ").title()),
                "notes": lg.notes,
                "created_at": lg.created_at.isoformat(),
            }
            for lg in logs
        ]
    except Exception:
        # activity_log table may not exist yet in dev
        timeline = []

    subtotal = sum(float(i.subtotal or 0) for i in items)
    discount = float(order.discount_amount or 0) if hasattr(order, "discount_amount") else 0.0
    # Domicilio gratis en la app; a otra ciudad, lo que pagó por la transportadora.
    nacional = order.shipping_mode == "national"
    quote = order.shipping_quote or {}
    shipping = float(quote.get("precio") or 0) if nacional else 0.0
    total = subtotal - discount + shipping
    envio = None
    if nacional:
        from app.api.v1.admin_envios import guia_activa
        from app.services.envios_rastreo import leer_estado

        g = await guia_activa(db, order.id)
        envio = {
            "carrier_nombre": envia.NOMBRES.get(g.carrier, g.carrier)
            if g
            else quote.get("carrier_nombre"),
            "dias": quote.get("dias"),
            "ciudad": (order.shipping_destination or {}).get("ciudad"),
            "tracking_number": g.tracking_number if g else None,
            "track_url": g.track_url if g else None,
            "estado": leer_estado(g.status)[1] if g else None,
        }

    ws = getattr(order, "workflow_status", order.status)

    return {
        "id": str(order.id),
        "status": order.status,
        "workflow_status": ws,
        "customer_facing_notes": getattr(order, "customer_facing_notes", None),
        "payment_method": order.payment_method,
        "shipping_address": order.shipping_address,
        "discount_amount": discount,
        "subtotal": subtotal,
        "shipping": shipping,
        "shipping_mode": order.shipping_mode or "local",
        "payment_status": order.payment_status,
        "envio": envio,
        "total": total,
        "invoice_number": order.invoice_number,
        "delivered_at": order.delivered_at.isoformat() if order.delivered_at else None,
        "created_at": order.created_at.isoformat(),
        "items": [
            {
                "id": str(i.id),
                "product_id": str(i.product_id) if i.product_id else None,
                "name": i.name,
                "image_url": i.image_url,
                "quantity": i.quantity,
                "unit_price": float(i.unit_price or 0),
                "subtotal": float(i.subtotal or 0),
                "is_substituted": i.is_substituted,
                "substituted_from_name": i.substituted_from_name,
                "notes": i.notes,
            }
            for i in items
        ],
        "timeline": timeline,
    }
