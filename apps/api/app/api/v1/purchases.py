"""Endpoints de compras a proveedores (Módulo Compras)."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.deps import CurrentUser, DBSession, require_permission
from app.models.catalog import Product, ProductBarcode
from app.models.inventory import Stock, StockLocation, StockMovement
from app.models.purchasing import Purchase, PurchaseItem, SupplierSkuMap
from app.services.codigos_barras import es_gtin_unidad

router = APIRouter(prefix="/purchases", tags=["purchases"])

PaymentMethod = Literal["efectivo", "transferencia", "credito_15", "credito_30"]

# Plazo en días implícito en cada método de crédito — usado para calcular
# due_date automáticamente a partir de purchased_at.
_CREDIT_DAYS: dict[str, int] = {"credito_15": 15, "credito_30": 30}


def _resolve_payment_fields(payment_method: str, purchased_at: datetime) -> tuple[date | None, str]:
    """Efectivo/transferencia se consideran pagados de inmediato (payment_status
    'pagada', sin due_date). Crédito nace 'pendiente' con due_date = fecha de
    compra + 15/30 días, hasta que se marque pagada explícitamente."""
    dias = _CREDIT_DAYS.get(payment_method)
    if dias is None:
        return None, "pagada"
    return purchased_at.date() + timedelta(days=dias), "pendiente"


# ─── Schemas ──────────────────────────────────────────────────────


class PurchaseItemIn(BaseModel):
    product_id: uuid.UUID | None = None
    sku_proveedor: str | None = None
    sku_interno: str | None = None
    product_name: str
    quantity: int = Field(ge=1, le=500)
    factor_pack: int = Field(default=1, ge=1)
    unit_cost: float = Field(ge=0)

    # Candado (13-sep-2026). Compra #1246: alguien tecleó el costo (37.000) en
    # cantidad y la cantidad (2) en costo. Pasó la validación porque 37.000 >= 1 y
    # 2 >= 0, y dejó 36.999 unidades a $2 en inventario: $1.701 millones de valor
    # fantasma y una venta con margen del 99,99 %. Ninguna línea real de esta tienda
    # supera 500 unidades ni cuesta entre $1 y $99, así que se rechaza con un
    # mensaje que nombra el error. unit_cost = 0 se sigue permitiendo (bonificaciones).
    @field_validator("unit_cost")
    @classmethod
    def _costo_realista(cls, v: float) -> float:
        if 0 < v < 100:
            raise ValueError(
                f"Costo unitario ${v:g} no es realista. ¿Quedó invertido con la cantidad? "
                "Revisa: cantidad = unidades compradas, costo = precio por unidad."
            )
        return v

    tax_pct: float = Field(default=0, ge=0, le=100)


class PurchaseItemOut(BaseModel):
    id: uuid.UUID
    product_id: uuid.UUID | None
    sku_proveedor: str | None
    sku_interno: str | None
    product_name: str
    quantity: int
    factor_pack: int
    unit_cost: float
    tax_pct: float
    total_cost: float
    received_units: int | None = None

    class Config:
        from_attributes = True


class PurchaseCreate(BaseModel):
    folio: str | None = None
    supplier_name: str
    supplier_id: uuid.UUID | None = None
    payment_method: PaymentMethod = "efectivo"
    payment_reference: str | None = None
    notes: str | None = None
    purchased_at: datetime | None = None
    items: list[PurchaseItemIn] = Field(min_length=1)
    # Si True, aplica los movimientos de stock y actualiza costos inmediatamente
    receive_now: bool = True


class PurchaseUpdate(BaseModel):
    folio: str | None = None
    supplier_name: str | None = None
    payment_method: PaymentMethod | None = None
    payment_reference: str | None = None
    notes: str | None = None
    purchased_at: datetime | None = None
    status: Literal["draft", "confirmed", "received", "cancelled"] | None = None


class PurchaseMarkPaid(BaseModel):
    paid_at: datetime | None = None


class PurchaseOut(BaseModel):
    id: uuid.UUID
    folio: str | None
    supplier_name: str
    supplier_id: uuid.UUID | None
    status: str
    subtotal: float
    tax_amount: float
    total: float
    payment_method: str
    payment_reference: str | None
    payment_status: str
    due_date: date | None
    paid_at: datetime | None
    notes: str | None
    purchased_at: datetime
    created_at: datetime
    items: list[PurchaseItemOut]

    class Config:
        from_attributes = True


class PurchaseSummary(BaseModel):
    id: uuid.UUID
    folio: str | None
    supplier_name: str
    status: str
    total: float
    items_count: int
    payment_method: str
    payment_status: str
    due_date: date | None
    purchased_at: datetime
    created_at: datetime

    class Config:
        from_attributes = True


class PurchaseListResponse(BaseModel):
    items: list[PurchaseSummary]
    total: int
    page: int
    page_size: int
    total_spend: float


class CarteraItem(BaseModel):
    id: uuid.UUID
    folio: str | None
    supplier_name: str
    supplier_id: uuid.UUID | None
    total: float
    payment_method: str
    purchased_at: datetime
    due_date: date
    dias_para_vencer: int  # negativo = vencida hace N días

    class Config:
        from_attributes = True


class CarteraResponse(BaseModel):
    items: list[CarteraItem]
    total_pendiente: float
    total_vencido: float
    por_proveedor: list[dict]


# ─── Helpers ──────────────────────────────────────────────────────


def _calc_item_total(item: PurchaseItemIn) -> float:
    return round(item.unit_cost * item.quantity * (1 + item.tax_pct / 100), 2)


def unidades_recibidas(item: PurchaseItem) -> int:
    """Lo que de verdad entró al inventario por esta línea."""
    if item.received_units is not None:
        return int(item.received_units)
    return item.quantity * max(1, int(item.factor_pack or 1))


async def _apply_stock_and_cost(
    db,
    purchase: Purchase,
    items: list[PurchaseItem],
    user_email: str,
) -> None:
    """Crea movimientos de stock tipo PURCHASE y actualiza costo del producto."""
    # Resolver location default
    loc = (
        await db.execute(select(StockLocation).where(StockLocation.is_default == 1).limit(1))
    ).scalar_one_or_none()
    if loc is None:
        # Crear location default si no existe
        loc = StockLocation(code="PRINCIPAL", name="Bodega Principal", is_default=1)
        db.add(loc)
        await db.flush()

    for item in items:
        if item.product_id is None:
            continue  # No mapear productos sin ID

        # Actualizar costo del producto si el nuevo costo es > 0
        # Bigotes y Paticas no es responsable de IVA: el IVA pagado al proveedor
        # no se puede descontar y es costo real, por eso se incluye en Product.cost
        # (misma convención que el sistema legacy: costo_neto_unit = base + iva).
        if item.unit_cost > 0:
            product = (
                await db.execute(select(Product).where(Product.id == item.product_id))
            ).scalar_one_or_none()
            if product:
                # unit_cost es el costo del EMPAQUE (lo que factura el proveedor); el
                # inventario se lleva por UNIDAD (quantity x factor_pack). Sin dividir,
                # una caja de 30 sobres de Fortiflora dejaba cada sobre a precio de caja.
                factor = max(1, int(item.factor_pack or 1))
                cost_con_iva = round(
                    float(item.unit_cost) * (1 + float(item.tax_pct) / 100) / factor, 2
                )
                product.cost = Decimal(str(cost_con_iva))

        # Unidades reales = las contadas al recibir o, si no se contó, quantity x factor_pack
        units = unidades_recibidas(item)
        if units == 0:
            continue

        stock = (
            await db.execute(
                select(Stock)
                .where(Stock.product_id == item.product_id)
                .where(Stock.location_id == loc.id)
                .with_for_update()
            )
        ).scalar_one_or_none()

        if stock is None:
            stock = Stock(
                product_id=item.product_id,
                location_id=loc.id,
                quantity=0,
                reserved=0,
            )
            db.add(stock)
            await db.flush()

        new_qty = stock.quantity + units
        stock.quantity = new_qty

        movement = StockMovement(
            product_id=item.product_id,
            location_id=loc.id,
            movement_type="PURCHASE",
            quantity_delta=units,
            quantity_after=new_qty,
            unit_cost=round(float(item.unit_cost) / max(1, int(item.factor_pack or 1)), 2),
            reference_type="purchase",
            reference_id=purchase.id,
            notes=f"Compra #{purchase.folio or str(purchase.id)[:8]} — {item.product_name}",
            occurred_at=purchase.purchased_at,
            created_by=user_email,
        )
        db.add(movement)


async def _revert_stock(
    db,
    purchase: Purchase,
    items: list[PurchaseItem],
    user_email: str,
) -> list[dict]:
    """Deshace los movimientos de una compra ya recibida.

    Los movimientos son append-only (nunca se borran): por cada ítem se escribe uno
    nuevo de tipo PURCHASE_CANCEL con el delta en negativo, así el historial muestra
    la entrada y su anulación, y se puede auditar quién y cuándo.

    El stock no puede quedar negativo (hay un CHECK en la tabla). Si de la compra ya
    se vendieron unidades, se baja hasta 0 y el ítem se devuelve en la lista de
    `ajustados` para que el admin lo muestre: significa que se vendió mercancía que
    esta compra nunca trajo, y eso hay que mirarlo, no esconderlo.

    El costo del producto NO se revierte: no guardamos el costo anterior, y el precio
    que pagó el proveedor sigue siendo el último dato real que tenemos.
    """
    loc = (
        await db.execute(select(StockLocation).where(StockLocation.is_default == 1).limit(1))
    ).scalar_one_or_none()
    if loc is None:
        return []

    ajustados: list[dict] = []
    for item in items:
        if item.product_id is None:
            continue

        units = unidades_recibidas(item)
        if units == 0:
            continue
        stock = (
            await db.execute(
                select(Stock)
                .where(Stock.product_id == item.product_id)
                .where(Stock.location_id == loc.id)
                .with_for_update()
            )
        ).scalar_one_or_none()
        disponible = stock.quantity if stock else 0
        quitar = min(units, disponible)

        if quitar < units:
            ajustados.append(
                {
                    "product_name": item.product_name,
                    "esperado": units,
                    "revertido": quitar,
                    "faltante": units - quitar,
                }
            )
        if stock is None or quitar == 0:
            continue

        stock.quantity = disponible - quitar
        db.add(
            StockMovement(
                product_id=item.product_id,
                location_id=loc.id,
                movement_type="PURCHASE_CANCEL",
                quantity_delta=-quitar,
                quantity_after=stock.quantity,
                unit_cost=round(float(item.unit_cost) / max(1, int(item.factor_pack or 1)), 2),
                reference_type="purchase",
                reference_id=purchase.id,
                notes=(
                    f"Anulación compra #{purchase.folio or str(purchase.id)[:8]} — "
                    f"{item.product_name}"
                ),
                occurred_at=datetime.now(UTC),
                created_by=user_email,
            )
        )
    return ajustados


async def _upsert_supplier_sku_map(
    db,
    purchase: Purchase,
    items: list[PurchaseItem],
) -> None:
    """Actualiza memoria SKU proveedor -> producto interno para auto-match futuro.

    Usa una caché local por sku_proveedor dentro de la misma llamada: si la
    factura trae el mismo sku_proveedor en más de una línea (ej. el mismo
    producto en dos lotes), la sesión tiene autoflush=False (app/db.py) y la
    segunda línea no vería el insert pendiente de la primera al hacer el
    SELECT — terminaba intentando insertar dos veces la misma clave única
    (supplier_id, sku_proveedor) y violando el constraint uq_supplier_sku.
    """
    if purchase.supplier_id is None:
        return

    seen: dict[str, SupplierSkuMap] = {}
    for item in items:
        sku_prov = (item.sku_proveedor or "").strip()
        if not sku_prov or item.product_id is None:
            continue

        entry = seen.get(sku_prov)
        if entry is None:
            entry = (
                await db.execute(
                    select(SupplierSkuMap).where(
                        SupplierSkuMap.supplier_id == purchase.supplier_id,
                        SupplierSkuMap.sku_proveedor == sku_prov,
                    )
                )
            ).scalar_one_or_none()

        if entry is None:
            entry = SupplierSkuMap(
                supplier_id=purchase.supplier_id,
                sku_proveedor=sku_prov,
                product_id=item.product_id,
                factor_pack=max(1, int(item.factor_pack or 1)),
                last_unit_cost=float(item.unit_cost),
                last_tax_pct=float(item.tax_pct),
                last_seen_at=purchase.purchased_at,
            )
            db.add(entry)
        else:
            entry.product_id = item.product_id
            entry.factor_pack = max(1, int(item.factor_pack or 1))
            entry.last_unit_cost = float(item.unit_cost)
            entry.last_tax_pct = float(item.tax_pct)
            entry.last_seen_at = purchase.purchased_at

        seen[sku_prov] = entry

        # Si el proveedor mandó el GTIN de la unidad (schemeID 010 en el XML), queda
        # como código de barras del producto. Si el código ya es de otro, no se toca.
        if es_gtin_unidad(sku_prov) and int(item.factor_pack or 1) == 1:
            await db.execute(
                pg_insert(ProductBarcode)
                .values(code=sku_prov, product_id=item.product_id, source="xml")
                .on_conflict_do_nothing(index_elements=["code"])
            )


# ─── Endpoints ────────────────────────────────────────────────────


@router.get(
    "",
    response_model=PurchaseListResponse,
    dependencies=[Depends(require_permission("purchasing:read"))],
)
async def list_purchases(
    db: DBSession,
    q: str | None = Query(None, description="Buscar por folio o proveedor"),
    status: str | None = Query(None),
    payment_status: Literal["pagada", "pendiente"] | None = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
):
    stmt = select(Purchase)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(
            or_(
                Purchase.folio.ilike(like),
                Purchase.supplier_name.ilike(like),
            )
        )
    if status:
        stmt = stmt.where(Purchase.status == status)
    if payment_status:
        stmt = stmt.where(Purchase.payment_status == payment_status)

    total_stmt = select(func.count()).select_from(stmt.subquery())
    total = (await db.execute(total_stmt)).scalar_one()

    total_spend_stmt = select(func.coalesce(func.sum(Purchase.total), 0)).select_from(
        stmt.subquery()
    )
    total_spend = float((await db.execute(total_spend_stmt)).scalar_one())

    stmt = stmt.order_by(Purchase.purchased_at.desc())
    stmt = stmt.offset((page - 1) * page_size).limit(page_size)
    rows = (await db.execute(stmt)).scalars().all()

    summaries = [
        PurchaseSummary(
            id=r.id,
            folio=r.folio,
            supplier_name=r.supplier_name,
            status=r.status,
            total=float(r.total),
            items_count=len(r.items),
            payment_method=r.payment_method,
            payment_status=r.payment_status,
            due_date=r.due_date,
            purchased_at=r.purchased_at,
            created_at=r.created_at,
        )
        for r in rows
    ]

    return PurchaseListResponse(
        items=summaries,
        total=total,
        page=page,
        page_size=page_size,
        total_spend=total_spend,
    )


@router.get(
    "/{purchase_id}",
    response_model=PurchaseOut,
    dependencies=[Depends(require_permission("purchasing:read"))],
)
async def get_purchase(purchase_id: uuid.UUID, db: DBSession):
    purchase = (
        await db.execute(select(Purchase).where(Purchase.id == purchase_id))
    ).scalar_one_or_none()
    if purchase is None:
        raise HTTPException(status_code=404, detail="Compra no encontrada")
    return PurchaseOut(
        id=purchase.id,
        folio=purchase.folio,
        supplier_name=purchase.supplier_name,
        supplier_id=purchase.supplier_id,
        status=purchase.status,
        subtotal=float(purchase.subtotal),
        tax_amount=float(purchase.tax_amount),
        total=float(purchase.total),
        payment_method=purchase.payment_method,
        payment_reference=purchase.payment_reference,
        payment_status=purchase.payment_status,
        due_date=purchase.due_date,
        paid_at=purchase.paid_at,
        notes=purchase.notes,
        purchased_at=purchase.purchased_at,
        created_at=purchase.created_at,
        items=[
            PurchaseItemOut(
                id=it.id,
                product_id=it.product_id,
                sku_proveedor=it.sku_proveedor,
                sku_interno=it.sku_interno,
                product_name=it.product_name,
                quantity=it.quantity,
                factor_pack=it.factor_pack,
                unit_cost=float(it.unit_cost),
                tax_pct=float(it.tax_pct),
                total_cost=float(it.total_cost),
                received_units=it.received_units,
            )
            for it in purchase.items
        ],
    )


@router.post(
    "",
    response_model=PurchaseOut,
    status_code=201,
    dependencies=[Depends(require_permission("purchasing:write"))],
)
async def create_purchase(
    payload: PurchaseCreate,
    db: DBSession,
    user: CurrentUser,
):
    """Crea una compra y opcionalmente aplica los movimientos de stock (receive_now=True)."""
    now = datetime.now(UTC)
    purchased_at = payload.purchased_at or now

    # Calcular totales
    subtotal = 0.0
    tax_amount = 0.0
    items_db = []

    for item_in in payload.items:
        item_total = _calc_item_total(item_in)
        item_subtotal = round(item_in.unit_cost * item_in.quantity, 2)
        item_tax = round(item_total - item_subtotal, 2)
        subtotal += item_subtotal
        tax_amount += item_tax
        items_db.append(
            PurchaseItem(
                product_id=item_in.product_id,
                sku_proveedor=item_in.sku_proveedor,
                sku_interno=item_in.sku_interno,
                product_name=item_in.product_name,
                quantity=item_in.quantity,
                factor_pack=item_in.factor_pack,
                unit_cost=Decimal(str(item_in.unit_cost)),
                tax_pct=Decimal(str(item_in.tax_pct)),
                total_cost=Decimal(str(item_total)),
            )
        )

    total = round(subtotal + tax_amount, 2)
    status = "received" if payload.receive_now else "confirmed"
    due_date, payment_status = _resolve_payment_fields(payload.payment_method, purchased_at)

    purchase = Purchase(
        folio=payload.folio,
        supplier_name=payload.supplier_name,
        supplier_id=payload.supplier_id,
        status=status,
        subtotal=Decimal(str(subtotal)),
        tax_amount=Decimal(str(tax_amount)),
        total=Decimal(str(total)),
        payment_method=payload.payment_method,
        payment_reference=payload.payment_reference,
        payment_status=payment_status,
        due_date=due_date,
        notes=payload.notes,
        purchased_at=purchased_at,
        created_by=user.email,
        items=items_db,
    )
    db.add(purchase)
    await db.flush()  # get purchase.id

    if payload.receive_now:
        await _apply_stock_and_cost(db, purchase, items_db, user.email)

    await _upsert_supplier_sku_map(db, purchase, items_db)

    await db.commit()
    await db.refresh(purchase)

    return await get_purchase(purchase.id, db)


@router.patch(
    "/{purchase_id}",
    response_model=PurchaseOut,
    dependencies=[Depends(require_permission("purchasing:write"))],
)
async def update_purchase(
    purchase_id: uuid.UUID,
    payload: PurchaseUpdate,
    db: DBSession,
    user: CurrentUser,
):
    purchase = (
        await db.execute(select(Purchase).where(Purchase.id == purchase_id))
    ).scalar_one_or_none()
    if purchase is None:
        raise HTTPException(status_code=404, detail="Compra no encontrada")

    if payload.folio is not None:
        purchase.folio = payload.folio
    if payload.supplier_name is not None:
        purchase.supplier_name = payload.supplier_name
    if payload.payment_reference is not None:
        purchase.payment_reference = payload.payment_reference
    if payload.notes is not None:
        purchase.notes = payload.notes
    if payload.purchased_at is not None:
        purchase.purchased_at = payload.purchased_at
    if payload.status is not None:
        purchase.status = payload.status

    # Si cambia el método de pago (o la fecha, en una compra a crédito ya
    # vigente) hay que recalcular due_date/payment_status. Una compra que ya
    # fue marcada 'pagada' manualmente no se reabre solo por editar la fecha.
    if payload.payment_method is not None:
        purchase.payment_method = payload.payment_method
        due_date, payment_status = _resolve_payment_fields(
            payload.payment_method, purchase.purchased_at
        )
        purchase.due_date = due_date
        purchase.payment_status = payment_status
        purchase.paid_at = None
    elif payload.purchased_at is not None and purchase.payment_status == "pendiente":
        due_date, _ = _resolve_payment_fields(purchase.payment_method, purchase.purchased_at)
        purchase.due_date = due_date

    purchase.updated_by = user.email
    await db.commit()
    return await get_purchase(purchase_id, db)


@router.post(
    "/{purchase_id}/mark-paid",
    response_model=PurchaseOut,
    dependencies=[Depends(require_permission("purchasing:write"))],
)
async def mark_purchase_paid(
    purchase_id: uuid.UUID,
    payload: PurchaseMarkPaid,
    db: DBSession,
    user: CurrentUser,
):
    """Marca una compra a crédito como pagada — sale de la cartera pendiente.

    No afecta el cierre de caja del día en que se paga: el efectivo que salió
    de caja por compras solo se calcula sobre payment_method='efectivo' en la
    fecha de la compra (purchased_at), nunca sobre créditos saldados después.
    Si el pago del crédito también salió de caja física, regístralo aparte
    como gasto en efectivo del cierre de ese día.
    """
    purchase = (
        await db.execute(select(Purchase).where(Purchase.id == purchase_id))
    ).scalar_one_or_none()
    if purchase is None:
        raise HTTPException(status_code=404, detail="Compra no encontrada")
    if purchase.payment_status == "pagada":
        raise HTTPException(status_code=409, detail="Esta compra ya está marcada como pagada")

    purchase.payment_status = "pagada"
    purchase.paid_at = payload.paid_at or datetime.now(UTC)
    purchase.updated_by = user.email
    await db.commit()
    return await get_purchase(purchase_id, db)


@router.get(
    "/cartera/pendiente",
    response_model=CarteraResponse,
    dependencies=[Depends(require_permission("purchasing:read"))],
)
async def cartera_proveedores(db: DBSession):
    """Cartera con proveedores: compras a crédito (15/30 días) aún sin pagar,
    con días para vencer (negativo = vencida) y totales por proveedor, para
    decidir qué pagar primero."""
    today = datetime.now(UTC).date()
    rows = (
        (
            await db.execute(
                select(Purchase)
                .where(Purchase.payment_status == "pendiente")
                .order_by(Purchase.due_date.asc().nulls_last())
            )
        )
        .scalars()
        .all()
    )

    items = [
        CarteraItem(
            id=r.id,
            folio=r.folio,
            supplier_name=r.supplier_name,
            supplier_id=r.supplier_id,
            total=float(r.total),
            payment_method=r.payment_method,
            purchased_at=r.purchased_at,
            due_date=r.due_date,
            dias_para_vencer=(r.due_date - today).days if r.due_date else 0,
        )
        for r in rows
        if r.due_date is not None
    ]

    total_pendiente = round(sum(i.total for i in items), 2)
    total_vencido = round(sum(i.total for i in items if i.dias_para_vencer < 0), 2)

    por_proveedor_map: dict[str, dict] = {}
    for i in items:
        key = i.supplier_name
        bucket = por_proveedor_map.setdefault(
            key, {"supplier_name": key, "supplier_id": i.supplier_id, "total": 0.0, "count": 0}
        )
        bucket["total"] += i.total
        bucket["count"] += 1
    por_proveedor = sorted(
        (
            {
                **b,
                "total": round(b["total"], 2),
                "supplier_id": str(b["supplier_id"]) if b["supplier_id"] else None,
            }
            for b in por_proveedor_map.values()
        ),
        key=lambda b: b["total"],
        reverse=True,
    )

    return CarteraResponse(
        items=items,
        total_pendiente=total_pendiente,
        total_vencido=total_vencido,
        por_proveedor=por_proveedor,
    )


class PurchaseCancelOut(BaseModel):
    """Resultado de anular una compra."""

    purchase: PurchaseOut
    stock_revertido: bool
    ajustados: list[dict] = []


@router.post(
    "/{purchase_id}/cancel",
    response_model=PurchaseCancelOut,
    dependencies=[Depends(require_permission("purchasing:write"))],
)
async def cancel_purchase(
    purchase_id: uuid.UUID,
    db: DBSession,
    user: CurrentUser,
    motivo: str | None = Query(None, max_length=200, description="Por qué se anula"),
):
    """Anula una compra y, si ya estaba recibida, devuelve el stock que había sumado.

    Existe porque hasta el 10-oct-2026 no había forma de deshacer una compra: el único
    camino era `DELETE`, y `DELETE` se niega a borrar una compra recibida diciendo
    "cancélala primero" — una cancelación que nunca se había implementado. Resultado: una
    factura cargada dos veces dejaba el inventario inflado para siempre.

    Después de anular, la compra queda en `cancelled` y SÍ se puede borrar con DELETE.
    """
    purchase = (
        await db.execute(select(Purchase).where(Purchase.id == purchase_id))
    ).scalar_one_or_none()
    if purchase is None:
        raise HTTPException(status_code=404, detail="Compra no encontrada")
    if purchase.status == "cancelled":
        raise HTTPException(status_code=409, detail="Esta compra ya está anulada")

    revertir = purchase.status == "received"
    ajustados = (
        await _revert_stock(db, purchase, list(purchase.items), user.email) if revertir else []
    )

    marca = f"[anulada {datetime.now(UTC):%Y-%m-%d} por {user.email}]"
    if motivo:
        marca += f" {motivo}"
    purchase.status = "cancelled"
    purchase.notes = f"{purchase.notes}\n{marca}" if purchase.notes else marca
    purchase.updated_by = user.email
    await db.commit()

    return PurchaseCancelOut(
        purchase=await get_purchase(purchase_id, db),
        stock_revertido=revertir,
        ajustados=ajustados,
    )


@router.delete(
    "/{purchase_id}",
    status_code=204,
    dependencies=[Depends(require_permission("purchasing:write"))],
)
async def delete_purchase(purchase_id: uuid.UUID, db: DBSession):
    purchase = (
        await db.execute(select(Purchase).where(Purchase.id == purchase_id))
    ).scalar_one_or_none()
    if purchase is None:
        raise HTTPException(status_code=404, detail="Compra no encontrada")
    if purchase.status == "received":
        raise HTTPException(
            status_code=409,
            detail="No se puede eliminar una compra ya recibida en stock. Cancélala primero.",
        )
    await db.delete(purchase)
    await db.commit()


class RecepcionIn(BaseModel):
    # línea de la compra → unidades contadas (no empaques)
    recibidos: dict[uuid.UUID, int] = Field(default_factory=dict)
    notas: str | None = Field(default=None, max_length=300)

    @field_validator("recibidos")
    @classmethod
    def _no_negativos(cls, v: dict[uuid.UUID, int]) -> dict[uuid.UUID, int]:
        if any(n < 0 or n > 1_000_000 for n in v.values()):
            raise ValueError("Cantidades entre 0 y 1.000.000")
        return v


@router.post(
    "/{purchase_id}/receive",
    response_model=PurchaseOut,
    dependencies=[Depends(require_permission("purchasing:write"))],
)
async def receive_purchase(
    purchase_id: uuid.UUID,
    db: DBSession,
    user: CurrentUser,
    payload: RecepcionIn | None = Body(default=None),
):
    """Marca la compra como recibida y aplica los movimientos de stock.

    Con `recibidos` (lo que se contó con el lector, en unidades por línea) entra al
    inventario solo lo contado, y las diferencias contra la factura quedan escritas en la
    compra para reclamarle al proveedor. Sin `recibidos`, entra lo de la factura."""
    purchase = (
        await db.execute(select(Purchase).where(Purchase.id == purchase_id).with_for_update())
    ).scalar_one_or_none()
    if purchase is None:
        raise HTTPException(status_code=404, detail="Compra no encontrada")
    if purchase.status == "received":
        raise HTTPException(status_code=409, detail="Esta compra ya fue recibida")
    if purchase.status == "cancelled":
        raise HTTPException(status_code=409, detail="No se puede recibir una compra cancelada")

    items = list(purchase.items)
    if payload is not None:
        ids = {it.id for it in items}
        extra = set(payload.recibidos) - ids
        if extra:
            raise HTTPException(status_code=422, detail="Hay líneas que no son de esta compra")
        diferencias = []
        for it in items:
            esperado = it.quantity * max(1, int(it.factor_pack or 1))
            llego = int(payload.recibidos.get(it.id, 0))
            it.received_units = llego
            if llego != esperado:
                diferencias.append(
                    f"{it.product_name}: factura {esperado}, llegaron {llego}"
                    + (
                        f" (faltan {esperado - llego})"
                        if llego < esperado
                        else f" (sobran {llego - esperado})"
                    )
                )
        marca = f"[recibida {datetime.now(UTC):%Y-%m-%d %H:%M} UTC por {user.email}, contada con el lector] "
        marca += (
            ("Diferencias con la factura — " + "; ".join(diferencias))
            if diferencias
            else "Llegó completa."
        )
        if payload.notas:
            marca += f" Nota: {payload.notas.strip()}"
        purchase.notes = f"{purchase.notes}\n{marca}" if purchase.notes else marca

    purchase.status = "received"
    purchase.updated_by = user.email
    await _apply_stock_and_cost(db, purchase, items, user.email)
    await db.commit()
    return await get_purchase(purchase_id, db)


@router.get(
    "/stats/summary",
    dependencies=[Depends(require_permission("purchasing:read"))],
)
async def purchases_stats(db: DBSession):
    """Resumen estadístico de compras."""
    from datetime import timedelta

    now = datetime.now(UTC)
    start_month = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    start_30 = now - timedelta(days=30)

    total_spend_month = float(
        (
            await db.execute(
                select(func.coalesce(func.sum(Purchase.total), 0))
                .where(Purchase.purchased_at >= start_month)
                .where(Purchase.status != "cancelled")
            )
        ).scalar_one()
    )
    total_count_month = int(
        (
            await db.execute(
                select(func.count(Purchase.id))
                .where(Purchase.purchased_at >= start_month)
                .where(Purchase.status != "cancelled")
            )
        ).scalar_one()
    )
    # Top suppliers this month
    top_suppliers = (
        await db.execute(
            select(
                Purchase.supplier_name,
                func.sum(Purchase.total).label("total"),
                func.count(Purchase.id).label("count"),
            )
            .where(Purchase.purchased_at >= start_30)
            .where(Purchase.status != "cancelled")
            .group_by(Purchase.supplier_name)
            .order_by(func.sum(Purchase.total).desc())
            .limit(5)
        )
    ).all()

    return {
        "total_spend_month": total_spend_month,
        "total_count_month": total_count_month,
        "top_suppliers": [
            {"supplier_name": r.supplier_name, "total": float(r.total), "count": int(r.count)}
            for r in top_suppliers
        ],
    }
