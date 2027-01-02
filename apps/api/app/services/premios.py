"""Premios por puntos: compra, acumula y reclama un snack (29-dic-2026).

- **Se acumula** 1 punto por cada $1.000, compre donde compre. Los pedidos de la web y la app
  suman al entregarse (`credit_loyalty_points`); las ventas del mostrador, aquí
  (`sincronizar_ventas`). Hasta hoy las del mostrador, que son casi todas, no sumaban nada.
- **Se reclama** un snack con existencias. Al reclamarlo salen los puntos y sale del
  inventario; si se cancela o vence, vuelven los dos.
- **Se gastan primero** los puntos que vencen antes.

Ninguna función hace commit: lo hace quien llama, para que puntos, inventario y premio queden
juntos o no quede nada.
"""

from __future__ import annotations

import secrets
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

from fastapi import HTTPException
from sqlalchemy import func, select, text

from app.models.inventory import Stock, StockMovement
from app.models.portal import LoyaltyPoint
from app.services import notas_credito

# Desde cuándo suman las ventas del mostrador: 29-dic-2026, 00:00 en Bogotá. No es retroactivo.
INICIO = datetime(2026, 12, 29, 5, tzinfo=UTC)
DIAS_PARA_RECOGER = 30
VIGENCIA = timedelta(days=365)
_NUNCA = datetime(2100, 1, 1, tzinfo=UTC)
_LETRAS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # sin 0/O ni 1/I/L: el código se dicta


def puntos_de(valor) -> int:
    """1 punto por cada $1.000 completos."""
    return max(0, int(Decimal(str(valor or 0)) // 1000))


def repartir(lotes: list[int], puntos: int) -> list[int]:
    """Cuánto se toma de cada lote, en orden, hasta completar `puntos`."""
    tomado = []
    for n in lotes:
        t = min(max(n, 0), puntos)
        tomado.append(t)
        puntos -= t
    if puntos > 0:
        raise ValueError("no alcanzan los puntos")
    return tomado


def _vivos(customer_id: uuid.UUID):
    return (
        LoyaltyPoint.customer_id == customer_id,
        LoyaltyPoint.redeemed_at.is_(None),
        LoyaltyPoint.expires_at > datetime.now(UTC),
    )


async def saldo(db, customer_id: uuid.UUID) -> int:
    v = await db.scalar(
        select(func.coalesce(func.sum(LoyaltyPoint.points), 0)).where(*_vivos(customer_id))
    )
    return max(0, int(v))


# ── acumular ───────────────────────────────────────────────────────────────────

_VENTAS_SQL = text("""
    WITH dados AS (
        SELECT reference_id AS id, sum(points) AS puntos FROM portal.loyalty_points
        WHERE customer_id = :c AND reference_type = 'sale' GROUP BY 1
    )
    SELECT o.id, o.order_number, o.occurred_at, coalesce(d.puntos, 0) AS dados,
           CASE WHEN o.customer_id = :c AND o.status = 'confirmed' AND o.payment_status = 'Pagado'
                THEN o.grand_total - o.shipping_total - coalesce((
                    SELECT sum(n.total) FROM sales.credit_notes n
                    WHERE n.order_id = o.id AND n.concept_code <> 2), 0)
                ELSE 0 END AS valor
    FROM sales.orders o LEFT JOIN dados d ON d.id = o.id
    WHERE (o.customer_id = :c OR d.id IS NOT NULL)
      AND o.occurred_at >= :inicio AND o.channel <> 'PORTAL'
      AND NOT EXISTS (SELECT 1 FROM portal.portal_orders p WHERE p.sales_order_id = o.id)
""")


async def bloquear(db, customer_id: uuid.UUID) -> None:
    """Un solo movimiento de puntos a la vez por cliente (doble toque, dos cajas)."""
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"),
        {"k": f"puntos:{customer_id}"},
    )


async def sincronizar_ventas(db, customer_id: uuid.UUID) -> int:
    """Deja los puntos de cada venta del mostrador en lo que deben ser. Se puede repetir.

    Calcular en vez de anotar en cada botón cubre solo todos los caminos: pagada al instante,
    pagada días después, cruzada con el banco, con nota crédito, anulada o pasada a otro
    cliente. Devuelve cuántos puntos subieron o bajaron.
    """
    await bloquear(db, customer_id)
    ventas = (await db.execute(_VENTAS_SQL, {"c": customer_id, "inicio": INICIO})).all()
    cambio = 0
    for v in ventas:
        falta = puntos_de(v.valor) - int(v.dados)
        if falta == 0:
            continue
        cambio += falta
        if falta < 0:
            # Primero se quitan los de esa misma venta que sigan sin gastar.
            lotes = (
                await db.scalars(
                    select(LoyaltyPoint).where(
                        LoyaltyPoint.customer_id == customer_id,
                        LoyaltyPoint.reference_type == "sale",
                        LoyaltyPoint.reference_id == v.id,
                        LoyaltyPoint.redeemed_at.is_(None),
                        LoyaltyPoint.points > 0,
                    )
                )
            ).all()
            for lote in lotes:
                if falta == 0:
                    break
                quita = min(lote.points, -falta)
                falta += quita
                if quita == lote.points:
                    await db.delete(lote)
                else:
                    lote.points -= quita
            if falta == 0:
                continue
        db.add(
            LoyaltyPoint(
                customer_id=customer_id,
                points=falta,
                reason="purchase",
                reference_type="sale",
                reference_id=v.id,
                description=f"Compra {v.order_number}"
                if falta > 0
                else f"Devolución de la compra {v.order_number}",
                # Lo que se debe por una devolución de puntos ya gastados no caduca.
                expires_at=v.occurred_at + VIGENCIA if falta > 0 else _NUNCA,
            )
        )
    if cambio:
        await db.flush()
    if cambio > 0:
        # La primera compra de un invitado premia a quien lo invitó, también si fue en caja.
        from app.services.portal_order_actions import process_referral_reward

        await process_referral_reward(SimpleNamespace(customer_id=customer_id), db)
    return cambio


async def acreditar_cita(db, appt) -> None:
    """50 puntos por baño o peluquería completada, una sola vez por cita."""
    if appt.customer_id is None:
        return
    await bloquear(db, appt.customer_id)
    ya = await db.scalar(
        select(LoyaltyPoint.id)
        .where(LoyaltyPoint.reference_type == "appointment", LoyaltyPoint.reference_id == appt.id)
        .limit(1)
    )
    if ya is None:
        db.add(
            LoyaltyPoint(
                customer_id=appt.customer_id,
                points=50,
                reason="appointment",
                reference_type="appointment",
                reference_id=appt.id,
                description="Cita completada",
                expires_at=datetime.now(UTC) + VIGENCIA,
            )
        )
        await db.flush()


# ── catálogo de premios ────────────────────────────────────────────────────────

_CATALOGO_SQL = """
    SELECT l.id AS nivel_id, l.nombre AS nivel, l.puntos, l.precio_min, l.precio_max, l.activo,
           p.id AS producto_id, p.name AS producto, p.slug, p.pet_type, p.price, p.cost,
           p.primary_image_url AS imagen,
           p.quantity AS stock, p.id = ANY(l.excluidos) AS excluido
    FROM portal.reward_levels l
    LEFT JOIN LATERAL (
        SELECT p.*, s.quantity FROM catalog.products p
        JOIN catalog.categories c ON c.id = p.category_id AND c.slug IN ('snacks', 'alimento-humedo')
        JOIN inventory.stock s ON s.product_id = p.id AND s.location_id = :loc
        WHERE p.deleted_at IS NULL AND p.is_active AND p.is_published AND s.quantity > 0
          AND p.primary_image_url IS NOT NULL AND p.price BETWEEN l.precio_min AND l.precio_max
    ) p ON true
    ORDER BY l.puntos, p.price, p.name
"""


async def filas_catalogo(db):
    loc = await notas_credito._ubicacion(db)
    return (await db.execute(text(_CATALOGO_SQL), {"loc": loc})).all()


async def catalogo(db) -> list[dict]:
    """Lo que ve el público: niveles activos y sus snacks disponibles. Sin costos."""
    niveles: dict = {}
    for f in await filas_catalogo(db):
        if not f.activo:
            continue
        n = niveles.setdefault(f.nivel_id, {"nombre": f.nivel, "puntos": f.puntos, "premios": []})
        if f.producto_id and not f.excluido:
            n["premios"].append(
                {
                    "id": str(f.producto_id),
                    "nombre": f.producto,
                    "slug": f.slug,
                    "imagen": f.imagen,
                    "precio": float(f.price),
                    "especie": f.pet_type,
                }
            )
    return list(niveles.values())


# ── reclamar, entregar, cancelar ───────────────────────────────────────────────


async def reclamar(
    db, customer_id: uuid.UUID, product_id: uuid.UUID, *, entrega: str, usuario: str
) -> dict:
    """Descuenta puntos, aparta el snack y crea el premio pendiente."""
    await bloquear(db, customer_id)
    # Un doble toque o un reintento de la red no reclama dos veces.
    repetido = (
        await db.execute(
            text("""SELECT * FROM portal.redemptions WHERE customer_id = :c AND product_id = :p
                    AND estado = 'pendiente' AND created_at > now() - interval '30 seconds' LIMIT 1"""),
            {"c": customer_id, "p": product_id},
        )
    ).first()
    if repetido:
        return a_dict(repetido)

    await sincronizar_ventas(db, customer_id)
    loc = await notas_credito._ubicacion(db)
    stock = await db.scalar(
        select(Stock)
        .where(Stock.product_id == product_id, Stock.location_id == loc)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    # Se lee DESPUÉS de tomar el candado: si otra persona se llevó el último, ya no aparece.
    f = next(
        (x for x in await filas_catalogo(db)
         if x.producto_id == product_id and x.activo and not x.excluido),
        None,
    )  # fmt: skip
    if f is None or stock is None or stock.quantity < 1:
        raise HTTPException(409, "Ese premio se acaba de agotar. Escoge otro.")
    tiene = await saldo(db, customer_id)
    if tiene < f.puntos:
        raise HTTPException(409, f"Te faltan {f.puntos - tiene} puntos para este premio.")

    ahora = datetime.now(UTC)
    r = (
        await db.execute(
            text("""INSERT INTO portal.redemptions
                (customer_id, product_id, producto, nivel, puntos, precio, costo, codigo, entrega, vence_at)
                VALUES (:c, :p, :producto, :nivel, :puntos, :precio, :costo, :codigo, :entrega, :vence)
                RETURNING *"""),
            {
                "c": customer_id, "p": product_id, "producto": f.producto, "nivel": f.nivel,
                "puntos": f.puntos, "precio": f.price, "costo": f.cost or 0,
                "codigo": "BP-" + "".join(secrets.choice(_LETRAS) for _ in range(5)),
                "entrega": entrega, "vence": ahora + timedelta(days=DIAS_PARA_RECOGER),
            },
        )
    ).one()  # fmt: skip

    lotes = (
        await db.scalars(
            select(LoyaltyPoint)
            .where(*_vivos(customer_id), LoyaltyPoint.points > 0)
            .order_by(LoyaltyPoint.expires_at, LoyaltyPoint.created_at)
        )
    ).all()
    for lote, usa in zip(lotes, repartir([x.points for x in lotes], f.puntos), strict=True):
        if usa == 0:
            break
        if usa < lote.points:  # el lote se parte: lo que sobra sigue disponible
            db.add(
                LoyaltyPoint(
                    customer_id=customer_id,
                    points=lote.points - usa,
                    reason=lote.reason,
                    reference_type=lote.reference_type,
                    reference_id=lote.reference_id,
                    description=lote.description,
                    created_at=lote.created_at,
                    expires_at=lote.expires_at,
                )
            )
            lote.points = usa
        lote.redeemed_at = ahora
        lote.redemption_id = r.id

    stock.quantity -= 1
    db.add(
        StockMovement(
            product_id=product_id,
            location_id=loc,
            movement_type="REWARD",
            quantity_delta=-1,
            quantity_after=stock.quantity,
            unit_cost=f.cost,
            reference_type="redemption",
            reference_id=r.id,
            notes=f"Premio por puntos {r.codigo}",
            occurred_at=ahora,
            created_by=usuario,
        )
    )
    await db.flush()
    return a_dict(r)


async def _pendiente(db, premio_id: uuid.UUID, customer_id: uuid.UUID | None = None):
    r = (
        await db.execute(
            text("SELECT * FROM portal.redemptions WHERE id = :i FOR UPDATE"), {"i": premio_id}
        )
    ).first()
    if r is None or (customer_id is not None and r.customer_id != customer_id):
        raise HTTPException(404, "Premio no encontrado")
    if r.estado != "pendiente":
        raise HTTPException(409, f"Este premio ya está {r.estado}.")
    return r


async def _cerrar(db, r, estado: str, usuario: str) -> dict:
    fila = (
        await db.execute(
            text("""UPDATE portal.redemptions SET estado = :e, cerrado_at = now(), cerrado_por = :u
                    WHERE id = :i RETURNING *"""),
            {"e": estado, "u": usuario, "i": r.id},
        )
    ).one()
    return a_dict(fila)


async def entregar(db, premio_id: uuid.UUID, *, usuario: str) -> dict:
    """El cliente ya tiene su snack. Su costo queda como gasto del día (no sale de caja)."""
    from app.models.finance import Expense

    r = await _pendiente(db, premio_id)
    if r.costo > 0:
        db.add(
            Expense(
                fecha=_hoy(),
                monto=r.costo,
                categoria="Fidelización",
                tipo="Operativo",
                descripcion=f"Premio por puntos {r.codigo}: {r.producto}",
                metodo_pago="Inventario",
                es_fijo=False,
                created_by=usuario,
            )
        )
    return await _cerrar(db, r, "entregado", usuario)


async def cancelar(
    db, premio_id: uuid.UUID, *, usuario: str, customer_id=None, estado: str = "cancelado"
) -> dict:
    """Devuelve los puntos al cliente y el snack al inventario."""
    r = await _pendiente(db, premio_id, customer_id)
    # Si alguno iba a vencer mientras tanto, se le dan 30 días más para usarlo.
    await db.execute(
        text("""UPDATE portal.loyalty_points
                SET redeemed_at = NULL, redemption_id = NULL,
                    expires_at = greatest(expires_at, now() + interval '30 days')
                WHERE redemption_id = :i"""),
        {"i": r.id},
    )
    await notas_credito.reingresar(
        db,
        product_id=r.product_id,
        cantidad=1,
        unit_cost=r.costo,
        nota=f"Premio por puntos {r.codigo} {estado}",
        ref_type="redemption",
        ref_id=r.id,
        usuario=usuario,
    )
    return await _cerrar(db, r, estado, usuario)


async def vencer(db) -> int:
    """Lo que nadie recogió en 30 días vuelve al estante, con sus puntos al cliente."""
    ids = (
        await db.scalars(
            text("""SELECT id FROM portal.redemptions WHERE estado = 'pendiente' AND vence_at < now()
                    ORDER BY id FOR UPDATE SKIP LOCKED""")
        )
    ).all()
    for i in ids:
        await cancelar(db, i, usuario="sistema", estado="vencido")
    return len(ids)


def _hoy() -> date:
    return (datetime.now(UTC) - timedelta(hours=5)).date()


def a_dict(r) -> dict:
    return {
        "id": str(r.id),
        "codigo": r.codigo,
        "producto": r.producto,
        "product_id": str(r.product_id),
        "nivel": r.nivel,
        "puntos": r.puntos,
        "entrega": r.entrega,
        "estado": r.estado,
        "creado": r.created_at.isoformat(),
        "vence": r.vence_at.isoformat(),
        "cerrado": r.cerrado_at.isoformat() if r.cerrado_at else None,
    }


async def de_cliente(db, customer_id: uuid.UUID, limite: int = 20) -> list[dict]:
    filas = (
        await db.execute(
            text("""SELECT r.*, p.primary_image_url AS imagen
                    FROM portal.redemptions r JOIN catalog.products p ON p.id = r.product_id
                    WHERE r.customer_id = :c ORDER BY r.created_at DESC LIMIT :n"""),
            {"c": customer_id, "n": limite},
        )
    ).all()
    return [{**a_dict(f), "imagen": f.imagen} for f in filas]


async def historial(db, customer_id: uuid.UUID) -> list[dict]:
    """Cada compra una sola vez, aunque sus puntos se hayan partido al reclamar un premio."""
    clave = func.coalesce(LoyaltyPoint.reference_id, LoyaltyPoint.id)
    filas = (
        await db.execute(
            select(
                clave.label("id"),
                LoyaltyPoint.reason,
                func.sum(LoyaltyPoint.points).label("puntos"),
                func.min(LoyaltyPoint.description).label("descripcion"),
                func.min(LoyaltyPoint.created_at).label("creado"),
                func.min(LoyaltyPoint.expires_at).label("vence"),
            )
            .where(LoyaltyPoint.customer_id == customer_id)
            .group_by(clave, LoyaltyPoint.reason)
            .having(func.sum(LoyaltyPoint.points) != 0)
            .order_by(func.min(LoyaltyPoint.created_at).desc())
            .limit(50)
        )
    ).all()
    return [
        {
            "id": f"{f.id}-{f.reason}",
            "points": int(f.puntos),
            "reason": f.reason,
            "description": f.descripcion,
            "expires_at": f.vence.isoformat(),
            "created_at": f.creado.isoformat(),
        }
        for f in filas
    ]


async def avisar_venta(db, customer_id: uuid.UUID) -> None:
    """Tras facturar: suma los puntos y, si el cliente usa la app, se lo cuenta."""
    from app.api.v1.portal_notifications import notify_customer

    sumo = await sincronizar_ventas(db, customer_id)
    usa_app = await db.scalar(
        text("SELECT 1 FROM portal.portal_sessions WHERE customer_id = :c LIMIT 1"),
        {"c": customer_id},
    )
    if sumo > 0 and usa_app:
        tiene = await saldo(db, customer_id)
        puntos = (
            await db.scalars(
                text("SELECT puntos FROM portal.reward_levels WHERE activo ORDER BY puntos")
            )
        ).all()
        if puntos and tiene >= puntos[0]:
            cuerpo = f"Tienes {tiene}: ya puedes reclamar un snack gratis."
        elif puntos:
            cuerpo = f"Tienes {tiene}. Te faltan {puntos[0] - tiene} para tu primer snack gratis."
        else:
            cuerpo = f"Tienes {tiene}."
        await notify_customer(
            db,
            customer_id,
            notif_type="loyalty",
            title=f"Sumaste {sumo} Puntos Bigotes",
            body=cuerpo,
        )
    await db.commit()
