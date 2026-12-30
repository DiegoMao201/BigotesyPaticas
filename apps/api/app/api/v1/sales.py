"""Endpoints de ventas: crear órdenes (atómico), consultar, cancelar, factura PDF."""

from __future__ import annotations

import io
import logging
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, func, select

from app.deps import CurrentUser, DBSession, marcar_costos, require_permission
from app.models.catalog import Product
from app.models.inventory import Stock, StockLocation, StockMovement
from app.models.sales import CreditNote, Order, OrderItem, Payment
from app.schemas.sales import OrderCreate, OrderOut
from app.services import bono_bienvenida, correo_satisfaccion, notas_credito, premios

log = logging.getLogger(__name__)
router = APIRouter(prefix="/sales", tags=["sales"], dependencies=[Depends(marcar_costos)])


class MarkPaidPayload(BaseModel):
    method: str = "Efectivo"
    reference: str | None = None
    notes: str | None = None


def _normalizar_estado_pago(saldo: Decimal, total: Decimal) -> str:
    """Bit-exact con bp_common.payments — sin etiquetas."""
    if total <= 0:
        return "Pagado"
    if saldo <= 0:
        return "Pagado"
    if saldo >= total:
        return "Pendiente"
    return "Abono parcial"


async def _next_order_number(db) -> str:
    """Formato BP-YYYYMMDD-XXXX."""
    today = datetime.now(UTC).strftime("%Y%m%d")
    last = (
        await db.execute(
            select(Order.order_number)
            .where(Order.order_number.like(f"BP-{today}-%"))
            .order_by(desc(Order.order_number))
            .limit(1)
        )
    ).scalar_one_or_none()
    seq = 1
    if last:
        try:
            seq = int(last.split("-")[-1]) + 1
        except (ValueError, IndexError):
            seq = 1
    return f"BP-{today}-{seq:04d}"


@router.post(
    "/orders",
    response_model=OrderOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_permission("sales:write"))],
)
async def create_order(payload: OrderCreate, db: DBSession, user: CurrentUser) -> OrderOut:
    """Crea una orden de manera ATÓMICA: descuenta stock + registra movimientos + payments."""
    if not payload.items:
        raise HTTPException(status_code=400, detail="La orden requiere al menos un ítem")
    # Colaborador: factura al precio del catálogo, sin descuento a mano ni fecha atrás.
    # El bono PRIMERAPATA no pasa por aquí (va por bono_email).
    libre = user.has_permission("sales:override")
    if not libre and payload.occurred_at:
        raise HTTPException(status_code=403, detail="Solo el administrador puede cambiar la fecha.")

    # Resolver location default (fallback: primera disponible si ninguna tiene is_default=1)
    loc = (
        await db.execute(select(StockLocation).where(StockLocation.is_default == 1).limit(1))
    ).scalar_one_or_none()
    if loc is None:
        loc = (
            await db.execute(select(StockLocation).order_by(StockLocation.created_at).limit(1))
        ).scalar_one_or_none()
    if loc is None:
        raise HTTPException(status_code=500, detail="No hay location default")

    # Lock pesimista sobre los productos involucrados (ordenado por id para evitar deadlocks)
    product_ids = sorted({i.product_id for i in payload.items}, key=str)

    products: dict[uuid.UUID, Product] = {}
    for pid in product_ids:
        p = (
            await db.execute(select(Product).where(Product.id == pid).with_for_update(of=Product))
        ).scalar_one_or_none()
        if p is None or p.deleted_at is not None or not p.is_active:
            raise HTTPException(status_code=400, detail=f"Producto inválido: {pid}")
        products[pid] = p

    # Construir items y validar stock
    occurred_at = payload.occurred_at or datetime.now(UTC)
    if occurred_at.tzinfo is None:
        occurred_at = occurred_at.replace(tzinfo=UTC)

    order = Order(
        order_number=await _next_order_number(db),
        channel=payload.channel,
        status="confirmed",
        customer_id=payload.customer_id,
        occurred_at=occurred_at,
        notes=payload.notes,
        shipping_total=Decimal(payload.shipping_total),
        created_by=user.email,
    )

    subtotal = Decimal("0")
    discount_total = Decimal("0")
    # Colecto movimientos ANTES del flush para poder asignar order.id después
    pending_movements: list[StockMovement] = []

    for item_in in payload.items:
        prod = products[item_in.product_id]
        unit_price = item_in.unit_price if item_in.unit_price is not None else Decimal(prod.price)
        if not libre and (unit_price != Decimal(prod.price) or item_in.discount):
            raise HTTPException(
                status_code=403,
                detail=f"{prod.name}: solo el administrador puede cambiar el precio o poner descuento.",
            )
        unit_cost = Decimal(prod.cost)
        line_total = (unit_price * item_in.quantity) - Decimal(item_in.discount)
        if line_total < 0:
            raise HTTPException(status_code=400, detail="Descuento mayor al subtotal de línea")

        subtotal += unit_price * item_in.quantity
        discount_total += Decimal(item_in.discount)

        order.items.append(
            OrderItem(
                product_id=prod.id,
                sku_snapshot=prod.sku,
                name_snapshot=prod.name,
                quantity=item_in.quantity,
                unit_price=unit_price,
                unit_cost=unit_cost,
                discount=Decimal(item_in.discount),
                line_total=line_total,
            )
        )

        # Lock + descuento de stock
        stock = (
            await db.execute(
                select(Stock)
                .where(Stock.product_id == prod.id)
                .where(Stock.location_id == loc.id)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if stock is None or stock.quantity < item_in.quantity:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Stock insuficiente para {prod.sku}",
            )
        stock.quantity -= item_in.quantity

        pending_movements.append(
            StockMovement(
                product_id=prod.id,
                location_id=loc.id,
                movement_type="SALE",
                quantity_delta=-item_in.quantity,
                quantity_after=stock.quantity,
                unit_cost=unit_cost,
                reference_type="ORDER",
                occurred_at=occurred_at,
                created_by=user.email,
            )
        )

    # Bono de bienvenida: va dentro de discount_total (la verdad financiera no
    # cambia) pero queda identificado aparte para que el comprobante, el POS y
    # el listado lo muestren como lo que es, no como un descuento más.
    bono = None
    if payload.bono_email and payload.bono_email.strip():
        bono = await bono_bienvenida.validar(
            db, payload.bono_email, subtotal - discount_total, payload.customer_id
        )
        discount_total += bono_bienvenida.VALOR
        order.metadata_ = {
            "bono": {
                "codigo": bono_bienvenida.CODIGO,
                "email": bono["email"],
                "valor": int(bono_bienvenida.VALOR),
                "subscriber_id": str(bono["id"]),
            }
        }

    order.subtotal = subtotal
    order.discount_total = discount_total
    order.grand_total = subtotal - discount_total + Decimal(payload.shipping_total)

    # Payments
    paid = Decimal("0")
    for pay in payload.payments:
        order.payments.append(
            Payment(
                method=pay.method,
                amount=Decimal(pay.amount),
                received_at=occurred_at,
                reference=pay.reference,
                notes=pay.notes,
                created_by=user.email,
            )
        )
        paid += Decimal(pay.amount)

    order.paid_amount = paid
    order.balance_due = max(Decimal("0"), order.grand_total - paid)
    order.payment_status = _normalizar_estado_pago(order.balance_due, order.grand_total)
    if payload.payments:
        order.payment_method = payload.payments[0].method

    db.add(order)
    await db.flush()  # obtiene order.id

    # Ahora que tenemos order.id, añadimos los movimientos con reference_id correcto
    for mv in pending_movements:
        mv.reference_id = order.id
        db.add(mv)

    if bono is not None:
        await bono_bienvenida.canjear(db, bono["id"], order.id, payload.customer_id)
        if payload.customer_id is not None:
            # El suscriptor se registró con correo y el cliente del POS con cédula y
            # teléfono: aquí se juntan las dos identidades, si el cliente no tenía correo.
            from app.models.crm import Customer as CRMCustomer

            cliente = await db.get(CRMCustomer, payload.customer_id)
            if cliente is not None and not (cliente.email or "").strip():
                cliente.email = bono["email"]

    await db.commit()
    await db.refresh(order)

    # Venta de mostrador con cliente que tiene correo: sale el correo de gracias con
    # la calificación en Google y por producto (Diego, 1-nov-2026). Los pedidos del
    # portal/web lo reciben al marcarse entregados, no aquí (channel PORTAL).
    if (
        payload.channel != "PORTAL"
        and order.customer_id
        and await correo_satisfaccion.enviar_venta(db, order)
    ):
        await db.commit()
        await db.refresh(order)

    # Puntos de la compra. Si algo falla aquí no se pierde nada: se vuelven a calcular cuando
    # el cliente o la caja miren su saldo. Facturar nunca puede fallar por los puntos.
    if order.customer_id:
        try:
            await premios.avisar_venta(db, order.customer_id)
        except Exception:
            log.exception("puntos de la venta %s", order.order_number)
            await db.rollback()
        await db.refresh(order)
    return order


@router.get(
    "/orders/{order_id}",
    response_model=OrderOut,
    dependencies=[Depends(require_permission("sales:read"))],
)
async def get_order(order_id: uuid.UUID, db: DBSession) -> OrderOut:
    o = (await db.execute(select(Order).where(Order.id == order_id))).scalar_one_or_none()
    if o is None:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    return o


def _product_match_condition(q: str):
    """Coincide si algún ítem de la orden (nombre/SKU) matchea, o —para ventas legadas sin
    order_items normalizados— si la lista de productos en notas lo menciona."""
    from sqlalchemy import String, cast, exists, or_

    pattern = f"%{q}%"
    item_match = exists().where(
        OrderItem.order_id == Order.id,
        or_(
            OrderItem.name_snapshot.ilike(pattern),
            OrderItem.sku_snapshot.ilike(pattern),
        ),
    )
    return or_(item_match, cast(Order.notes, String).ilike(pattern))


def _customer_match_condition(q: str):
    """Coincide por nombre, teléfono o documento del cliente asociado a la orden."""
    from sqlalchemy import exists, false

    from app.models.crm import Customer as CRMCustomer
    from app.services.busqueda import coincide_palabras

    cond = coincide_palabras([CRMCustomer.full_name, CRMCustomer.phone, CRMCustomer.document_id], q)
    return exists().where(
        CRMCustomer.id == Order.customer_id, cond if cond is not None else false()
    )


def _orders_search_condition(q: str):
    """Búsqueda general (OR): # orden, notas, producto o cliente — para el buscador rápido."""
    from sqlalchemy import String, cast, or_

    pattern = f"%{q}%"
    return or_(
        Order.order_number.ilike(pattern),
        cast(Order.notes, String).ilike(pattern),
        _product_match_condition(q),
        _customer_match_condition(q),
    )


@router.get("/bonos", dependencies=[Depends(require_permission("sales:read"))])
async def listar_bonos(db: DBSession, q: str | None = None) -> list[dict]:
    """Bonos de bienvenida PRIMERAPATA: quién se suscribió, si ya lo usó, cuándo vence.

    Sirve para elegir el bono en el POS (por correo) y para ver en el monitor
    quién se registró y todavía no ha venido a comprar.
    """
    return await bono_bienvenida.listar(db, q)


@router.get("/orders", dependencies=[Depends(require_permission("sales:read"))])
async def list_orders(
    db: DBSession,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    q: str | None = None,
    product_q: str | None = None,
    customer_q: str | None = None,
    status_filter: str | None = Query(None, alias="status"),
    channel: str | None = None,
    payment_status: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
):
    """Lista órdenes con búsqueda por número, producto o cliente, filtros y paginación.

    `q` es un buscador rápido de texto libre (OR entre orden/producto/cliente/notas).
    `product_q` y `customer_q` son filtros dedicados que se combinan con AND entre sí
    y con `q`, para acotar p.ej. "facturas de este cliente que incluyan este producto".
    """
    from datetime import date as dt_date

    stmt = select(Order).order_by(desc(Order.occurred_at))
    count_stmt = select(func.count()).select_from(Order)

    if status_filter:
        stmt = stmt.where(Order.status == status_filter)
        count_stmt = count_stmt.where(Order.status == status_filter)
    if channel:
        stmt = stmt.where(Order.channel == channel)
        count_stmt = count_stmt.where(Order.channel == channel)
    if payment_status:
        stmt = stmt.where(Order.payment_status == payment_status)
        count_stmt = count_stmt.where(Order.payment_status == payment_status)
    if q:
        cond = _orders_search_condition(q)
        stmt = stmt.where(cond)
        count_stmt = count_stmt.where(cond)
    if product_q:
        cond = _product_match_condition(product_q)
        stmt = stmt.where(cond)
        count_stmt = count_stmt.where(cond)
    if customer_q:
        cond = _customer_match_condition(customer_q)
        stmt = stmt.where(cond)
        count_stmt = count_stmt.where(cond)
    if date_from:
        try:
            d = dt_date.fromisoformat(date_from)
            stmt = stmt.where(Order.occurred_at >= d)
            count_stmt = count_stmt.where(Order.occurred_at >= d)
        except ValueError:
            pass
    if date_to:
        try:
            d = dt_date.fromisoformat(date_to)
            from datetime import timedelta

            d_end = d + timedelta(days=1)
            stmt = stmt.where(Order.occurred_at < d_end)
            count_stmt = count_stmt.where(Order.occurred_at < d_end)
        except ValueError:
            pass

    total = (await db.execute(count_stmt)).scalar_one()

    # Revenue aggregate (same filters, excludes cancelled)
    rev_stmt = (
        select(
            func.coalesce(func.sum(Order.grand_total), 0).label("revenue"),
            func.count().label("cnt"),
        )
        .select_from(Order)
        .where(Order.status != "cancelled")
    )
    if status_filter and status_filter != "cancelled":
        rev_stmt = rev_stmt.where(Order.status == status_filter)
    if channel:
        rev_stmt = rev_stmt.where(Order.channel == channel)
    if payment_status:
        rev_stmt = rev_stmt.where(Order.payment_status == payment_status)
    if q:
        rev_stmt = rev_stmt.where(_orders_search_condition(q))
    if product_q:
        rev_stmt = rev_stmt.where(_product_match_condition(product_q))
    if customer_q:
        rev_stmt = rev_stmt.where(_customer_match_condition(customer_q))
    if date_from:
        try:
            d = dt_date.fromisoformat(date_from)
            rev_stmt = rev_stmt.where(Order.occurred_at >= d)
        except ValueError:
            pass
    if date_to:
        try:
            d = dt_date.fromisoformat(date_to)
            from datetime import timedelta

            d_end = d + timedelta(days=1)
            rev_stmt = rev_stmt.where(Order.occurred_at < d_end)
        except ValueError:
            pass
    rev_row = (await db.execute(rev_stmt)).one()
    total_revenue = float(rev_row.revenue)
    active_count = int(rev_row.cnt)
    avg_ticket = total_revenue / active_count if active_count > 0 else 0.0

    offset = (page - 1) * page_size
    rows = (await db.execute(stmt.offset(offset).limit(page_size))).scalars().all()

    # Batch-load nombres de clientes para evitar N+1 queries
    from app.models.crm import Customer as CRMCustomer
    from app.schemas.sales import OrderOut

    customer_ids = [o.customer_id for o in rows if o.customer_id]
    customers_map: dict = {}
    if customer_ids:
        cust_rows = (
            await db.execute(
                select(
                    CRMCustomer.id,
                    CRMCustomer.full_name,
                    CRMCustomer.phone,
                    CRMCustomer.address,
                    CRMCustomer.city,
                ).where(CRMCustomer.id.in_(customer_ids))
            )
        ).all()
        customers_map = {c.id: c for c in cust_rows}

    items = []
    for o in rows:
        out = OrderOut.model_validate(o)
        if o.customer_id and o.customer_id in customers_map:
            cust = customers_map[o.customer_id]
            out.customer_name = cust.full_name
            out.customer_phone = cust.phone
            out.customer_address = cust.address
            out.customer_city = cust.city
        items.append(out)

    return {
        "items": items,
        "total": total,
        "total_revenue": total_revenue,
        "avg_ticket": avg_ticket,
        "active_count": active_count,
        "page": page,
        "page_size": page_size,
    }


class CancelIn(BaseModel):
    reason: str | None = Field(default=None, max_length=300)


@router.post(
    "/orders/{order_id}/cancel",
    dependencies=[Depends(require_permission("sales:refund"))],
)
async def cancel_order(
    order_id: uuid.UUID,
    db: DBSession,
    user: CurrentUser,
    reason: str | None = None,
    payload: CancelIn | None = Body(default=None),
):
    """Cancela una orden y revierte los movimientos de stock.
    El motivo llega en el cuerpo (así lo manda el admin) o, por compatibilidad, en la URL:
    antes solo se leía de la URL y el motivo que escribía Diego se perdía."""
    reason = (payload.reason if payload and payload.reason else reason) or None
    o = (await db.execute(select(Order).where(Order.id == order_id))).scalar_one_or_none()
    if o is None:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    if o.status == "cancelled":
        raise HTTPException(status_code=409, detail="Ya cancelada")
    if o.status == "refunded":
        raise HTTPException(status_code=409, detail="Ya reembolsada")

    # Nota crédito de anulación (concepto 2) y devolución al inventario de lo que las
    # notas anteriores no hayan devuelto ya: así una devolución parcial previa no se
    # suma dos veces al stock.
    nota = await notas_credito.anular_con_nota(db, o, motivo=reason or "", usuario=user.email)

    o.status = "cancelled"
    o.metadata_ = {
        **(o.metadata_ or {}),
        "cancelled_at": datetime.now(UTC).isoformat(),
        "cancelled_by": user.email,
        "cancel_reason": reason or "",
    }
    if (o.metadata_ or {}).get("bono"):
        await bono_bienvenida.liberar(db, o.id)
    await db.commit()
    return {
        "ok": True,
        "order_number": o.order_number,
        "nota_credito": nota.number if nota else None,
    }


class MarkPendingPayload(BaseModel):
    """Por qué se revierte. Obligatorio: un cambio de estado sin motivo es un
    cambio que nadie puede explicar tres semanas después."""

    motivo: str = Field(min_length=3, max_length=300)


@router.post(
    "/orders/{order_id}/mark-pending",
    dependencies=[Depends(require_permission("sales:refund"))],
)
async def mark_order_pending(
    order_id: uuid.UUID,
    payload: MarkPendingPayload,
    db: DBSession,
    user: CurrentUser,
):
    """Devuelve una orden a PENDIENTE. El camino de vuelta que faltaba.

    Diego (5-oct-2026): *"muchas veces tengo que cambiar el estado pero no me deja
    ni de pagada a pendiente para poder llevar un mejor control"*.

    Solo existía `mark-paid`. Marcar pagada una orden por error —el dedo resbala en
    una lista— no tenía arreglo desde el panel, y la única salida era dejar el dato
    mal o entrar a la base. Un sistema que no deja corregir un error humano obliga a
    convivir con él.

    **LO QUE SÍ SE REVIERTE Y LO QUE NO**

    Se revierten los pagos registrados *a mano* desde el panel. **No se toca un pago
    cobrado por Bold**: ahí el dinero entró de verdad, en la cuenta, y marcarlo
    pendiente no lo devuelve — solo haría que el sistema mienta sobre algo que el
    banco sí tiene registrado. Para esos, el camino es anular en Bold y que el
    webhook lo refleje.

    Los abonos parciales se conservan: si el cliente había abonado $20.000 de
    $50.000, al revertir queda en «Parcial» debiendo $30.000, no en cero. Borrar sus
    abonos sería perder plata que sí pagó.

    Queda rastro de quién revirtió, cuándo y por qué.
    """
    o = (await db.execute(select(Order).where(Order.id == order_id))).scalar_one_or_none()
    if o is None:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    if o.status == "cancelled":
        raise HTTPException(status_code=409, detail="La orden está anulada")

    # Un cobro de Bold no se revierte desde aquí: el dinero está en la cuenta.
    meta = o.metadata_ or {}
    if meta.get("bold_payment_id") or (o.payment_method or "").lower() == "bold":
        raise HTTPException(
            status_code=409,
            detail=(
                "Esta venta se cobró en línea con Bold y el dinero ya está en la "
                "cuenta. Para devolverlo hay que anular la transacción en Bold; "
                "marcarla pendiente aquí solo haría que el sistema diga algo "
                "distinto de lo que pasó."
            ),
        )

    if (meta.get("bold") or {}).get("estado") == "cruzado":
        raise HTTPException(
            status_code=409,
            detail=(
                "Esta venta tiene un cobro de Bold. Si no es de ella, quítalo en "
                "Ventas → Pagos con tarjeta y vuelve a como estaba."
            ),
        )

    # Se borran los pagos que creó `mark-paid`. Los abonos que el cliente hizo de
    # verdad se quedan: revertir un error de registro no puede borrar plata cobrada.
    pagos = (await db.execute(select(Payment).where(Payment.order_id == o.id))).scalars().all()
    marcado_en = meta.get("marked_paid_at")
    borrados = Decimal("0")
    for pg in pagos:
        es_de_mark_paid = (
            marcado_en is not None
            and pg.received_at is not None
            and abs((pg.received_at - datetime.fromisoformat(marcado_en)).total_seconds()) < 90
        )
        if es_de_mark_paid:
            borrados += Decimal(str(pg.amount or 0))
            await db.delete(pg)

    total = Decimal(str(o.grand_total or 0))
    pagado = Decimal(str(o.paid_amount or 0)) - borrados
    if pagado < 0:
        pagado = Decimal("0")

    o.paid_amount = pagado
    o.balance_due = total - pagado
    # Si quedan abonos, el estado honesto es «Parcial», no «Pendiente».
    o.payment_status = "Parcial" if pagado > 0 else "Pendiente"
    o.metadata_ = {
        **meta,
        "marked_paid_at": None,
        "marked_paid_by": None,
        # El cruce automático no puede volver a marcarla con el mismo pago
        "cruce": None,
        "ingreso_adicional": None,
        "cruces_descartados": [
            *(meta.get("cruces_descartados") or []),
            *((meta.get("cruce") or {}).get("claves") or []),
        ],
        "reverted_at": datetime.now(UTC).isoformat(),
        "reverted_by": user.email,
        "revert_reason": payload.motivo,
    }
    o.updated_by = user.email
    await db.commit()

    return {
        "ok": True,
        "order_number": o.order_number,
        "payment_status": o.payment_status,
        "balance_due": float(o.balance_due),
        "payments_removed": float(borrados),
    }


@router.post(
    "/orders/{order_id}/mark-paid",
    dependencies=[Depends(require_permission("sales:write"))],
)
async def mark_order_paid(
    order_id: uuid.UUID,
    payload: MarkPaidPayload,
    db: DBSession,
    user: CurrentUser,
):
    """Marca una orden como pagada registrando el saldo pendiente como pago."""
    o = (
        # con candado: el cruce automático puede estar cobrándola en este instante
        await db.execute(select(Order).where(Order.id == order_id).with_for_update())
    ).scalar_one_or_none()
    if o is None:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    if o.status == "cancelled":
        raise HTTPException(status_code=409, detail="No se puede pagar una orden anulada")
    if o.status == "refunded":
        raise HTTPException(status_code=409, detail="No se puede pagar una orden reembolsada")

    pending = Decimal(str(o.balance_due or 0))
    if pending <= 0:
        if o.payment_status != "Pagado":
            o.payment_status = "Pagado"
            o.balance_due = Decimal("0")
            o.updated_by = user.email
            await db.commit()
        return {
            "ok": True,
            "order_number": o.order_number,
            "amount_applied": 0.0,
            "payment_status": "Pagado",
        }

    pay = Payment(
        order_id=o.id,
        method=payload.method,
        amount=pending,
        received_at=datetime.now(UTC),
        reference=payload.reference,
        notes=payload.notes,
        created_by=user.email,
    )
    db.add(pay)

    o.paid_amount = Decimal(str(o.paid_amount or 0)) + pending
    o.balance_due = Decimal("0")
    o.payment_status = "Pagado"
    o.payment_method = payload.method
    o.metadata_ = {
        **(o.metadata_ or {}),
        "marked_paid_at": datetime.now(UTC).isoformat(),
        "marked_paid_by": user.email,
    }
    o.updated_by = user.email

    await db.commit()
    return {
        "ok": True,
        "order_number": o.order_number,
        "amount_applied": float(pending),
        "payment_status": o.payment_status,
    }


class CruceIn(BaseModel):
    es: bool  # True = sí es el pago de esta venta; False = no es


@router.post(
    "/orders/{order_id}/cruce",
    dependencies=[Depends(require_permission("sales:write"))],
)
async def resolver_cruce(order_id: uuid.UUID, payload: CruceIn, db: DBSession, user: CurrentUser):
    """Diego confirma o descarta el pago que el sistema propuso (services/cruce_pagos.py)."""
    from app.services.cruce_pagos import registrar_pago

    o = (
        await db.execute(select(Order).where(Order.id == order_id).with_for_update())
    ).scalar_one_or_none()
    if o is None:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    meta = o.metadata_ or {}
    cruce = meta.get("cruce") or {}
    if cruce.get("corrigio") and not payload.es:
        # El sistema cambió el medio de pago y no era: vuelve a como estaba
        if not user.has_permission("sales:refund"):
            raise HTTPException(status_code=403, detail="Solo el administrador puede deshacerlo")
        p = (
            await db.execute(select(Payment).where(Payment.id == uuid.UUID(cruce["antes"]["pago"])))
        ).scalar_one_or_none()
        if p is None or p.order_id != o.id:
            raise HTTPException(status_code=409, detail="El pago de esta venta ya cambió")
        p.method = o.payment_method = cruce["corrigio"]
        p.reference = cruce["antes"]["referencia"]
        p.updated_by = o.updated_by = user.email
        o.metadata_ = {
            **meta,
            "cruce": None,
            "cruces_descartados": [*(meta.get("cruces_descartados") or []), *cruce["claves"]],
        }
        await db.commit()
        return {
            "ok": True,
            "order_number": o.order_number,
            "payment_status": o.payment_status,
            "balance_due": float(o.balance_due),
        }
    if (
        cruce.get("estado") != "posible"
        or o.status in ("cancelled", "refunded")
        or Decimal(str(o.balance_due or 0)) <= 0
    ):
        raise HTTPException(status_code=409, detail="Esta venta ya no tiene un pago por confirmar")
    if payload.es:
        registrar_pago(db, o, cruce, user.email)
    else:
        o.metadata_ = {
            **meta,
            "cruce": None,
            "cruces_descartados": [*(meta.get("cruces_descartados") or []), *cruce["claves"]],
            # y se aprende: esa persona no paga por este cliente
            "pagadores_no": [
                *(meta.get("pagadores_no") or []),
                *([cruce["quien"]] if cruce.get("quien") and "nombre" in cruce["motivo"] else []),
            ],
        }
        o.updated_by = user.email
    await db.commit()
    return {
        "ok": True,
        "order_number": o.order_number,
        "payment_status": o.payment_status,
        "balance_due": float(o.balance_due),
    }


@router.get("/orders/{order_id}/invoice", dependencies=[Depends(require_permission("sales:read"))])
async def get_invoice_pdf(
    order_id: uuid.UUID,
    db: DBSession,
    user: CurrentUser,
):
    """Genera el comprobante de venta en PDF real (WeasyPrint) con diseño de marca."""
    from app.services.invoice_pdf import generate_invoice_pdf, render_invoice_html

    o = (await db.execute(select(Order).where(Order.id == order_id))).scalar_one_or_none()
    if o is None:
        raise HTTPException(status_code=404, detail="Orden no encontrada")

    cust_name = "Consumidor Final"
    cust_doc = ""
    if o.customer_id:
        from app.models.crm import Customer as CRMCustomer

        c = (
            await db.execute(select(CRMCustomer).where(CRMCustomer.id == o.customer_id))
        ).scalar_one_or_none()
        if c:
            cust_name = c.full_name or "Consumidor Final"
            cust_doc = c.document_id or ""

    html = render_invoice_html(order=o, customer_name=cust_name, customer_doc=cust_doc)
    pdf_bytes = generate_invoice_pdf(html)

    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="factura-{o.order_number}.pdf"',
        },
    )


# ── Corregir el cliente de una venta ya registrada (30-nov-2026) ─────────────
# Diego: "a Tania ya le facturamos, solo que no seleccioné el cliente en la venta y se
# fue sin cliente… crear la forma de ponerle el cliente en ventas ya registradas, sin
# necesidad de anular la venta". Solo cambia a quién pertenece la venta: no toca
# inventario, pagos, totales ni la numeración. Cada cambio queda en el historial.
class ClienteVentaIn(BaseModel):
    customer_id: uuid.UUID | None = None
    motivo: str | None = Field(default=None, max_length=300)


@router.post(
    "/orders/{order_id}/cliente", dependencies=[Depends(require_permission("sales:write"))]
)
async def asignar_cliente(
    order_id: uuid.UUID, payload: ClienteVentaIn, db: DBSession, user: CurrentUser
) -> dict:
    from sqlalchemy.orm.attributes import flag_modified

    from app.models.crm import Customer

    o = await db.get(Order, order_id)
    if o is None:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    nombre = None
    if payload.customer_id is not None:
        c = await db.get(Customer, payload.customer_id)
        if c is None or c.deleted_at is not None:
            raise HTTPException(status_code=404, detail="Ese cliente no existe")
        nombre = c.full_name
    if o.customer_id == payload.customer_id:
        return {
            "ok": True,
            "order_number": o.order_number,
            "customer_id": str(o.customer_id) if o.customer_id else None,
            "cliente": nombre,
            "sin_cambios": True,
        }
    meta = dict(o.metadata_ or {})
    meta["cambios_cliente"] = [
        *meta.get("cambios_cliente", []),
        {
            "de": str(o.customer_id) if o.customer_id else None,
            "a": str(payload.customer_id) if payload.customer_id else None,
            "por": user.email,
            "at": datetime.now(UTC).isoformat(),
            "motivo": payload.motivo,
        },
    ]
    o.customer_id = payload.customer_id
    o.metadata_ = meta
    flag_modified(o, "metadata_")
    await db.commit()
    return {
        "ok": True,
        "order_number": o.order_number,
        "customer_id": str(o.customer_id) if o.customer_id else None,
        "cliente": nombre,
    }


# ─────────────────────────────────────────────────────────────────────────────
# Notas crédito: devolver uno o varios productos, rebajar o ajustar el precio de
# una venta ya hecha. La venta no cambia; la nota es su propio documento.
# ─────────────────────────────────────────────────────────────────────────────
class LineaNotaIn(BaseModel):
    order_item_id: uuid.UUID
    cantidad: int = Field(ge=1, le=100_000)
    reingresa: bool = True  # False: llegó dañado o vencido, no vuelve a la estantería


class NotaCreditoIn(BaseModel):
    concepto: int = Field(ge=1, le=4)
    motivo: str = Field(min_length=3, max_length=300)
    lineas: list[LineaNotaIn] = Field(default_factory=list, max_length=200)
    monto: Decimal | None = Field(default=None, gt=0)
    metodo_reembolso: str | None = Field(default=None, max_length=40)


async def _orden_o_404(db, order_id: uuid.UUID) -> Order:
    o = (
        await db.execute(select(Order).where(Order.id == order_id).with_for_update())
    ).scalar_one_or_none()
    if o is None:
        raise HTTPException(status_code=404, detail="Venta no encontrada")
    return o


@router.get(
    "/orders/{order_id}/notas-credito", dependencies=[Depends(require_permission("sales:read"))]
)
async def notas_de_venta(order_id: uuid.UUID, db: DBSession) -> dict:
    """Las notas de una venta y, por línea, cuánto se vendió, cuánto ya se devolvió y cuánto queda."""
    o = (await db.execute(select(Order).where(Order.id == order_id))).scalar_one_or_none()
    if o is None:
        raise HTTPException(status_code=404, detail="Venta no encontrada")
    notas = (
        (
            await db.execute(
                select(CreditNote)
                .where(CreditNote.order_id == order_id)
                .order_by(CreditNote.issued_at)
            )
        )
        .scalars()
        .all()
    )
    devuelto = await notas_credito.devuelto_por_linea(db, order_id)
    acreditado = sum(float(n.total) for n in notas)
    factor = float(notas_credito.factor_venta(o))
    return {
        "order_number": o.order_number,
        "grand_total": float(o.grand_total),
        "acreditado": acreditado,
        "neto": float(o.grand_total) - acreditado,
        "balance_due": float(o.balance_due),
        "lineas": [
            {
                "order_item_id": str(i.id),
                "name": i.name_snapshot,
                "sku": i.sku_snapshot,
                "vendidas": i.quantity,
                "devueltas": devuelto.get(i.id, 0),
                "quedan": i.quantity - devuelto.get(i.id, 0),
                "valor_unidad": round(float(i.line_total) / i.quantity * factor, 2),
            }
            for i in o.items
        ],
        "notas": [notas_credito.a_dict(n) for n in notas],
        "conceptos": notas_credito.CONCEPTOS,
        "metodos_reembolso": list(notas_credito.METODOS_REEMBOLSO),
    }


@router.post(
    "/orders/{order_id}/notas-credito",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_permission("sales:refund"))],
)
async def crear_nota_credito(
    order_id: uuid.UUID, payload: NotaCreditoIn, db: DBSession, user: CurrentUser
) -> dict:
    o = await _orden_o_404(db, order_id)  # bloqueada: dos notas a la vez no pasan del total
    nota = await notas_credito.emitir(
        db,
        o,
        concepto=payload.concepto,
        motivo=payload.motivo,
        usuario=user.email,
        lineas=[
            notas_credito.LineaDevolucion(ln.order_item_id, ln.cantidad, ln.reingresa)
            for ln in payload.lineas
        ],
        monto=payload.monto,
        metodo_reembolso=payload.metodo_reembolso,
    )
    await db.commit()
    return notas_credito.a_dict(nota)


@router.get("/notas-credito", dependencies=[Depends(require_permission("sales:read"))])
async def listar_notas_credito(
    db: DBSession,
    date_from: date | None = None,
    date_to: date | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
) -> dict:
    """Libro de notas crédito, en orden de consecutivo (para el contador y la DIAN)."""
    q = select(CreditNote, Order.order_number).join(Order, Order.id == CreditNote.order_id)
    if date_from:
        q = q.where(func.date(func.timezone("America/Bogota", CreditNote.issued_at)) >= date_from)
    if date_to:
        q = q.where(func.date(func.timezone("America/Bogota", CreditNote.issued_at)) <= date_to)
    total = (await db.execute(select(func.count()).select_from(q.subquery()))).scalar_one()
    rows = (
        await db.execute(
            q.order_by(desc(CreditNote.number)).offset((page - 1) * page_size).limit(page_size)
        )
    ).all()
    return {
        "items": [{**notas_credito.a_dict(n), "order_number": num} for n, num in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
