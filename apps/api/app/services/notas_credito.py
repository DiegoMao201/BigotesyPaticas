"""Notas crédito: la única forma de corregir una venta ya hecha (19-dic-2026).

Reglas (las mismas de la facturación electrónica, que arranca en enero de 2027):
- La venta no se modifica. La nota es un documento aparte, con consecutivo NC-000001,
  fecha de emisión, concepto de corrección y referencia a la venta.
- Concepto 1: devolución de productos (por línea y cantidad). Vuelven al inventario
  salvo que se diga que llegaron dañados.
- Conceptos 3 y 4: rebaja o ajuste de precio por un valor; no mueven inventario.
- Concepto 2: anulación de la venta completa. La crea `anular_con_nota` desde el
  botón Anular; cubre solo lo que no habían cubierto notas anteriores.
- Nunca se acredita más de lo que vale la venta ni se devuelve más de lo vendido.
- Si la venta tenía saldo pendiente, la nota primero baja esa deuda; solo el resto se
  le devuelve al cliente, y por el medio que se diga (eso es lo que sale de caja).

Los códigos de concepto son los de la tabla "concepto de corrección para notas crédito"
del anexo técnico de la DIAN; revisarlos contra el proveedor tecnológico al conectarlo.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal

from fastapi import HTTPException
from sqlalchemy import func, select, text

from app.models.inventory import Stock, StockLocation, StockMovement
from app.models.sales import CreditNote, CreditNoteItem, Order

CONCEPTOS = {
    1: "Devolución parcial de los bienes",
    2: "Anulación de la factura",
    3: "Rebaja o descuento parcial o total",
    4: "Ajuste de precio",
}
METODOS_REEMBOLSO = ("Efectivo", "Nequi", "Daviplata", "Transferencia", "Tarjeta", "Saldo a favor")
_CENT = Decimal("0.01")

# Qué notas restan en los reportes de plata. La anulación (concepto 2) no, porque la venta
# anulada ya sale de los reportes; y las notas de una venta luego anulada tampoco, porque
# la venta anulada cuenta como si no hubiera existido. Usar con `sales.credit_notes nc`
# unida a `sales.orders o`.
NOTA_QUE_RESTA = "nc.concept_code <> 2 AND o.status NOT IN ('cancelled', 'refunded')"
# Lo que de verdad salió de la tienda hacia el cliente (el saldo a favor no es plata que sale).
REEMBOLSO_QUE_SALE = "nc.refund_amount > 0 AND coalesce(nc.refund_method, '') <> 'Saldo a favor'"


def _d(v) -> Decimal:
    return Decimal(str(v or 0))


def _r(v: Decimal) -> Decimal:
    return v.quantize(_CENT, rounding=ROUND_HALF_UP)


@dataclass
class LineaDevolucion:
    order_item_id: uuid.UUID
    cantidad: int
    reingresa: bool = True


async def devuelto_por_linea(db, order_id: uuid.UUID) -> dict[uuid.UUID, int]:
    """Unidades ya devueltas de cada línea de la venta, sumando todas sus notas."""
    rows = (
        await db.execute(
            select(CreditNoteItem.order_item_id, func.sum(CreditNoteItem.quantity))
            .join(CreditNote, CreditNote.id == CreditNoteItem.credit_note_id)
            .where(CreditNote.order_id == order_id)
            .group_by(CreditNoteItem.order_item_id)
        )
    ).all()
    return {r[0]: int(r[1]) for r in rows}


async def reingresado_por_linea(db, order_id: uuid.UUID) -> dict[uuid.UUID, int]:
    """Unidades que ya volvieron al inventario por notas (para no devolverlas dos veces al anular)."""
    rows = (
        await db.execute(
            select(CreditNoteItem.order_item_id, func.sum(CreditNoteItem.quantity))
            .join(CreditNote, CreditNote.id == CreditNoteItem.credit_note_id)
            .where(CreditNote.order_id == order_id, CreditNoteItem.restocked.is_(True))
            .group_by(CreditNoteItem.order_item_id)
        )
    ).all()
    return {r[0]: int(r[1]) for r in rows}


async def acreditado(db, order_id: uuid.UUID) -> Decimal:
    v = (
        await db.execute(
            select(func.coalesce(func.sum(CreditNote.total), 0)).where(
                CreditNote.order_id == order_id
            )
        )
    ).scalar_one()
    return _d(v)


def factor_venta(order: Order) -> Decimal:
    """Parte de cada línea que de verdad se cobró: si la venta tuvo bono o descuento global,
    la devolución se prorratea igual. El envío no se devuelve con los productos."""
    lineas = sum((_d(i.line_total) for i in order.items), Decimal(0))
    if lineas <= 0:
        return Decimal(1)
    cobrado = _d(order.grand_total) - _d(order.shipping_total)
    return min(Decimal(1), max(Decimal(0), cobrado / lineas))


async def _ubicacion(db):
    loc = (
        await db.execute(select(StockLocation).where(StockLocation.is_default == 1).limit(1))
    ).scalar_one_or_none()
    if loc is None:
        loc = (
            await db.execute(select(StockLocation).order_by(StockLocation.created_at).limit(1))
        ).scalar_one_or_none()
    return loc.id if loc else None


async def reingresar(
    db, *, product_id, cantidad: int, unit_cost, nota: str, ref_type: str, ref_id, usuario: str
):
    """Suma unidades al inventario con su movimiento RETURN (trazable a la nota o a la venta)."""
    location_id = await _ubicacion(db)
    stock = (
        await db.execute(
            select(Stock).where(Stock.product_id == product_id, Stock.location_id == location_id)
        )
    ).scalar_one_or_none()
    if stock is None:
        stock = Stock(product_id=product_id, location_id=location_id, quantity=0)
        db.add(stock)
    stock.quantity += cantidad
    db.add(
        StockMovement(
            product_id=product_id,
            location_id=location_id,
            movement_type="RETURN",
            quantity_delta=cantidad,
            quantity_after=stock.quantity,
            unit_cost=unit_cost,
            notes=nota,
            occurred_at=datetime.now(UTC),
            reference_type=ref_type,
            reference_id=ref_id,
            created_by=usuario,
        )
    )


async def _consecutivo(db) -> str:
    n = (await db.execute(text("SELECT nextval('sales.credit_note_seq')"))).scalar_one()
    return f"NC-{int(n):06d}"


def _aplicar_plata(
    order: Order, total: Decimal, metodo: str | None
) -> tuple[Decimal, Decimal, str | None]:
    """Primero baja la deuda de la venta; lo que sobre se le devuelve al cliente."""
    deuda = max(Decimal(0), _d(order.balance_due))
    baja = min(total, deuda)
    reembolso = total - baja
    if reembolso > 0 and metodo not in METODOS_REEMBOLSO:
        raise HTTPException(422, f"Di cómo se le devuelven {reembolso:,.0f} al cliente")
    order.balance_due = deuda - baja
    if baja > 0 and order.balance_due == 0:
        order.payment_status = "Pagado"
    return baja, reembolso, (metodo if reembolso > 0 else None)


async def emitir(
    db,
    order: Order,
    *,
    concepto: int,
    motivo: str,
    usuario: str,
    lineas: list[LineaDevolucion] | None = None,
    monto: Decimal | None = None,
    metodo_reembolso: str | None = None,
) -> CreditNote:
    if order.status == "cancelled":
        raise HTTPException(409, "La venta está anulada: ya no admite notas")
    if concepto not in (1, 3, 4):
        raise HTTPException(422, "Concepto no permitido aquí (la anulación se hace con Anular)")
    if len((motivo or "").strip()) < 3:
        raise HTTPException(422, "Escribe el motivo de la nota")

    disponible = _d(order.grand_total) - await acreditado(db, order.id)
    nota = CreditNote(
        id=uuid.uuid4(),
        order_id=order.id,
        items=[],
        concept_code=concepto,
        reason=motivo.strip(),
        issued_at=datetime.now(UTC),
        created_by=usuario,
        dian={
            "estado": "pendiente_envio",
            "concepto": CONCEPTOS[concepto],
            "factura": order.order_number,
        },
    )
    total = Decimal(0)
    costo = Decimal(0)

    if concepto == 1:
        if not lineas:
            raise HTTPException(422, "Escoge qué productos devuelve")
        por_id = {i.id: i for i in order.items}
        devuelto = await devuelto_por_linea(db, order.id)
        factor = factor_venta(order)
        vistos: set[uuid.UUID] = set()
        for ln in lineas:
            it = por_id.get(ln.order_item_id)
            if it is None or ln.order_item_id in vistos:
                raise HTTPException(422, "Esa línea no es de esta venta")
            vistos.add(ln.order_item_id)
            quedan = it.quantity - devuelto.get(it.id, 0)
            if ln.cantidad < 1 or ln.cantidad > quedan:
                raise HTTPException(422, f"De {it.name_snapshot} solo se pueden devolver {quedan}")
            valor = _r(_d(it.line_total) * ln.cantidad / it.quantity * factor)
            total += valor
            if ln.reingresa:  # lo dañado no vuelve: su costo sigue siendo costo de la venta
                costo += _d(it.unit_cost) * ln.cantidad
            nota.items.append(
                CreditNoteItem(
                    id=uuid.uuid4(),
                    order_item_id=it.id,
                    product_id=it.product_id,
                    sku_snapshot=it.sku_snapshot,
                    name_snapshot=it.name_snapshot,
                    quantity=ln.cantidad,
                    unit_price=_r(valor / ln.cantidad),
                    unit_cost=it.unit_cost,
                    line_total=valor,
                    restocked=ln.reingresa,
                )
            )
        total = min(total, disponible)  # el redondeo nunca pasa el valor de la venta
    else:
        total = _r(_d(monto))
        if total <= 0:
            raise HTTPException(422, "El valor de la rebaja debe ser mayor que cero")

    if total <= 0 or total > disponible:
        raise HTTPException(422, f"A esta venta solo le quedan {disponible:,.0f} por acreditar")

    nota.number = await _consecutivo(db)
    nota.total = total
    nota.cost_total = _r(costo)
    nota.debt_reduction, nota.refund_amount, nota.refund_method = _aplicar_plata(
        order, total, metodo_reembolso
    )
    db.add(nota)
    await db.flush()

    for ci in nota.items:
        if ci.restocked:
            await reingresar(
                db,
                product_id=ci.product_id,
                cantidad=ci.quantity,
                unit_cost=ci.unit_cost,
                nota=f"Devolución {nota.number} de la venta {order.order_number}",
                ref_type="credit_note",
                ref_id=nota.id,
                usuario=usuario,
            )
    return nota


async def anular_con_nota(db, order: Order, *, motivo: str, usuario: str) -> CreditNote | None:
    """Anular la venta = nota crédito por lo que falte acreditar (concepto 2) y devolver al
    inventario solo lo que las notas anteriores no hayan devuelto ya. Deja la venta 'cancelled'
    (los reportes ya excluyen las anuladas; por eso las notas de concepto 2 no se restan otra vez)."""
    ya = await reingresado_por_linea(db, order.id)
    devuelto = await devuelto_por_linea(db, order.id)
    nota = None
    resto = _d(order.grand_total) - await acreditado(db, order.id)
    if resto > 0:
        nota = CreditNote(
            id=uuid.uuid4(),
            number=await _consecutivo(db),
            order_id=order.id,
            items=[],
            concept_code=2,
            reason=(motivo or "Anulación").strip(),
            total=resto,
            cost_total=0,
            debt_reduction=min(resto, max(Decimal(0), _d(order.balance_due))),
            refund_amount=0,
            issued_at=datetime.now(UTC),
            created_by=usuario,
            dian={
                "estado": "pendiente_envio",
                "concepto": CONCEPTOS[2],
                "factura": order.order_number,
            },
        )
        for it in order.items:
            q = it.quantity - devuelto.get(it.id, 0)
            if q > 0:
                nota.items.append(
                    CreditNoteItem(
                        id=uuid.uuid4(),
                        order_item_id=it.id,
                        product_id=it.product_id,
                        sku_snapshot=it.sku_snapshot,
                        name_snapshot=it.name_snapshot,
                        quantity=q,
                        unit_price=it.unit_price,
                        unit_cost=it.unit_cost,
                        line_total=_r(_d(it.line_total) * q / it.quantity),
                        restocked=True,
                    )
                )
        db.add(nota)
        await db.flush()
    for it in order.items:
        q = it.quantity - ya.get(it.id, 0)
        if q > 0:
            await reingresar(
                db,
                product_id=it.product_id,
                cantidad=q,
                unit_cost=it.unit_cost,
                nota=f"Anulación de la venta {order.order_number}"
                + (f" ({nota.number})" if nota else "")
                + (f" — {motivo}" if motivo else ""),
                ref_type="order",
                ref_id=order.id,
                usuario=usuario,
            )
    return nota


def a_dict(n: CreditNote) -> dict:
    return {
        "id": str(n.id),
        "number": n.number,
        "order_id": str(n.order_id),
        "concept_code": n.concept_code,
        "concept": CONCEPTOS.get(n.concept_code, str(n.concept_code)),
        "reason": n.reason,
        "total": float(n.total),
        "debt_reduction": float(n.debt_reduction),
        "refund_amount": float(n.refund_amount),
        "refund_method": n.refund_method,
        "issued_at": n.issued_at.isoformat(),
        "created_by": n.created_by,
        "dian": n.dian,
        "items": [
            {
                "order_item_id": str(i.order_item_id),
                "product_id": str(i.product_id),
                "sku": i.sku_snapshot,
                "name": i.name_snapshot,
                "quantity": i.quantity,
                "unit_price": float(i.unit_price),
                "line_total": float(i.line_total),
                "restocked": i.restocked,
            }
            for i in n.items
        ],
    }
