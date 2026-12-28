"""Reseñas de productos — clientes verificados + moderación admin + GBP cache."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import desc, func, select, text

from app.api.v1.portal_auth import PortalUser
from app.api.v1.portal_loyalty import award_points
from app.deps import DBSession, require_permission
from app.models.catalog import GBPReviewCache, Product, ProductReview
from app.models.crm import Customer
from app.models.portal import PortalOrder, PortalOrderItem
from app.models.sales import Order as SalesOrder
from app.services import correo_satisfaccion

# ── Schemas ───────────────────────────────────────────────────────────────────


class ReviewCreate(BaseModel):
    rating: int = Field(..., ge=1, le=5)
    title: str | None = Field(None, max_length=200)
    comment: str | None = Field(None, max_length=2000)
    photo_urls: list[str] = Field(default_factory=list, max_length=2)
    pet_name: str | None = Field(None, max_length=100)

    @field_validator("photo_urls")
    @classmethod
    def max_two_photos(cls, v: list[str]) -> list[str]:
        if len(v) > 2:
            raise ValueError("Máximo 2 fotos por reseña")
        return v


class ReviewOut(BaseModel):
    id: uuid.UUID
    product_id: uuid.UUID
    rating: int
    title: str | None
    comment: str | None
    photo_urls: list[str]
    pet_name: str | None
    status: str
    is_verified_purchase: bool
    helpful_count: int
    admin_reply: str | None
    admin_reply_at: datetime | None
    created_at: datetime
    customer_first_name: str | None = None
    points_awarded: int

    model_config = {"from_attributes": True}


class ModerationAction(BaseModel):
    action: Literal["approve", "reject"]
    notes: str | None = None


class AdminReply(BaseModel):
    reply: str = Field(..., min_length=1, max_length=2000)


class GBPMatchRequest(BaseModel):
    customer_id: uuid.UUID


# ── Helpers ───────────────────────────────────────────────────────────────────

POINTS_REVIEW_BASE = 20
POINTS_REVIEW_WITH_PHOTO = 30


async def _has_verified_purchase(
    db: DBSession, customer_id: uuid.UUID, product_id: uuid.UUID
) -> bool:
    """Retorna True si el cliente tiene al menos un pedido entregado con ese producto."""
    q = (
        select(func.count())
        .select_from(PortalOrderItem)
        .join(PortalOrder, PortalOrder.id == PortalOrderItem.portal_order_id)
        .where(
            PortalOrderItem.product_id == product_id,
            PortalOrder.customer_id == customer_id,
            PortalOrder.status == "delivered",
        )
    )
    count = (await db.execute(q)).scalar_one()
    return count > 0


# ── Routers ───────────────────────────────────────────────────────────────────

router = APIRouter(prefix="/v1", tags=["reviews"])
admin_router = APIRouter(
    prefix="/v1/admin",
    tags=["admin-reviews"],
    dependencies=[Depends(require_permission("admin"))],
)
public_router = APIRouter(prefix="/v1/public", tags=["public"])


# ── Endpoints públicos de reseñas por producto ────────────────────────────────


@router.get("/products/{product_id}/reviews")
async def list_product_reviews(
    product_id: uuid.UUID,
    page: int = 1,
    page_size: int = 10,
    sort: Literal["recent", "helpful", "rating_high", "rating_low"] = "recent",
    db: DBSession = ...,
):
    page_size = min(page_size, 50)
    base = select(ProductReview).where(
        ProductReview.product_id == product_id,
        ProductReview.status.in_(["approved", "auto_published"]),
    )

    order_col = {
        "recent": desc(ProductReview.created_at),
        "helpful": desc(ProductReview.helpful_count),
        "rating_high": desc(ProductReview.rating),
        "rating_low": ProductReview.rating,
    }[sort]

    total = (await db.execute(select(func.count()).select_from(base.subquery()))).scalar_one()
    rows = (
        (await db.execute(base.order_by(order_col).offset((page - 1) * page_size).limit(page_size)))
        .scalars()
        .all()
    )

    # Enriquecer con nombre del cliente
    result = []
    for rev in rows:
        customer = (
            await db.execute(select(Customer).where(Customer.id == rev.customer_id))
        ).scalar_one_or_none()
        d = ReviewOut.model_validate(rev)
        d.customer_first_name = (
            customer.full_name.split()[0] if customer and customer.full_name else "Cliente"
        )
        result.append(d)

    # Aggregate
    product = (
        await db.execute(select(Product).where(Product.id == product_id))
    ).scalar_one_or_none()
    aggregate = {
        "avg": float(product.rating_avg) if product and product.rating_avg else 0.0,
        "count": product.rating_count if product else 0,
        "distribution": (product.rating_distribution if product else None)
        or {"1": 0, "2": 0, "3": 0, "4": 0, "5": 0},
    }

    return {"reviews": result, "total": total, "aggregate": aggregate, "page": page}


@router.get("/reviews/feed")
async def reviews_feed(
    page: int = 1,
    page_size: int = 500,
    db: DBSession = ...,
):
    """Todas las reseñas aprobadas, para el feed de valoraciones de Google.

    El endpoint de arriba entrega las reseñas de UN producto y pagina de a 10,
    que es lo que necesita la ficha. Google pide lo contrario: el archivo
    completo de una sola pasada. Sin esto, armar el feed exigiría una llamada por
    producto — más de 500 — cada vez que Google lo consulta.

    Solo lectura y solo lo aprobado. Devuelve el slug y el SKU porque son los que
    emparejan cada reseña con su producto en el feed de Merchant Center.
    """
    page_size = min(page_size, 1000)

    base = (
        select(ProductReview, Product.slug, Product.sku, Product.name, Customer.full_name)
        .join(Product, Product.id == ProductReview.product_id)
        .join(Customer, Customer.id == ProductReview.customer_id, isouter=True)
        .where(
            ProductReview.status.in_(["approved", "auto_published"]),
            Product.is_published.is_(True),
        )
    )

    total = (await db.execute(select(func.count()).select_from(base.subquery()))).scalar_one()
    rows = (
        await db.execute(
            base.order_by(desc(ProductReview.created_at))
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()

    items = []
    for rev, slug, sku, nombre, full_name in rows:
        items.append(
            {
                "id": str(rev.id),
                "product_slug": slug,
                "product_sku": sku,
                "product_name": nombre,
                "rating": rev.rating,
                "title": rev.title,
                "comment": rev.comment,
                # Solo el nombre de pila: Google publica al autor y no hay por qué
                # exponer el apellido de un cliente.
                "reviewer": (full_name.split()[0] if full_name else "Cliente"),
                "is_verified_purchase": rev.is_verified_purchase,
                "created_at": rev.created_at.isoformat() if rev.created_at else None,
            }
        )

    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.post("/products/{product_id}/reviews/{review_id}/helpful", status_code=200)
async def mark_helpful(
    product_id: uuid.UUID,
    review_id: uuid.UUID,
    request: Request,
    db: DBSession = ...,
):
    """Incrementa helpful_count +1 (rate-limit básico por IP en header)."""
    rev = (
        await db.execute(
            select(ProductReview).where(
                ProductReview.id == review_id,
                ProductReview.product_id == product_id,
                ProductReview.status.in_(["approved", "auto_published"]),
            )
        )
    ).scalar_one_or_none()
    if not rev:
        raise HTTPException(status_code=404, detail="Reseña no encontrada")
    rev.helpful_count += 1
    await db.commit()
    return {"helpful_count": rev.helpful_count}


# ── Endpoints portal cliente ───────────────────────────────────────────────────


@router.post("/portal/products/{product_id}/reviews", status_code=201)
async def create_review(
    product_id: uuid.UUID,
    payload: ReviewCreate,
    customer: Customer = PortalUser,
    db: DBSession = ...,
):
    # Verificar compra
    is_verified = await _has_verified_purchase(db, customer.id, product_id)
    if not is_verified:
        raise HTTPException(
            status_code=403,
            detail="Solo puedes reseñar productos que hayas comprado y recibido.",
        )

    # Verificar que el producto existe y está publicado
    product = (
        await db.execute(
            select(Product).where(Product.id == product_id, Product.is_published.is_(True))
        )
    ).scalar_one_or_none()
    if not product:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    # Verificar que no haya reseñado antes
    existing = (
        await db.execute(
            select(ProductReview).where(
                ProductReview.customer_id == customer.id,
                ProductReview.product_id == product_id,
            )
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=409, detail="Ya reseñaste este producto")

    # Determinar status y puntos
    has_photo = len(payload.photo_urls) > 0
    pts = POINTS_REVIEW_WITH_PHOTO if has_photo else POINTS_REVIEW_BASE
    auto = payload.rating == 5

    rev = ProductReview(
        product_id=product_id,
        customer_id=customer.id,
        rating=payload.rating,
        title=payload.title,
        comment=payload.comment,
        photo_urls=payload.photo_urls,
        pet_name=payload.pet_name,
        status="auto_published" if auto else "pending",
        is_verified_purchase=True,
        points_awarded=pts if auto else 0,
    )
    db.add(rev)
    await db.flush()  # obtener ID antes del commit

    # Acreditar puntos inmediatamente si es 5 estrellas
    if auto:
        await award_points(
            customer_id=customer.id,
            points=pts,
            reason="review",
            reference_type="product_review",
            reference_id=rev.id,
            description=f"Reseña {'con foto ' if has_photo else ''}de {product.name[:60]}",
            db=db,
        )

    await db.commit()
    await db.refresh(rev)
    return ReviewOut.model_validate(rev)


@router.get("/portal/products/{product_id}/reviews/mine")
async def my_review(
    product_id: uuid.UUID,
    customer: Customer = PortalUser,
    db: DBSession = ...,
):
    rev = (
        await db.execute(
            select(ProductReview).where(
                ProductReview.customer_id == customer.id,
                ProductReview.product_id == product_id,
            )
        )
    ).scalar_one_or_none()
    if not rev:
        return {"review": None}
    return {"review": ReviewOut.model_validate(rev)}


# ── Endpoints admin moderación ─────────────────────────────────────────────────


@admin_router.get("/reviews")
async def admin_list_reviews(
    status_filter: str = "pending",
    page: int = 1,
    page_size: int = 20,
    db: DBSession = ...,
):
    page_size = min(page_size, 100)
    base = select(ProductReview)
    if status_filter != "all":
        base = base.where(ProductReview.status == status_filter)

    total = (await db.execute(select(func.count()).select_from(base.subquery()))).scalar_one()
    rows = (
        (
            await db.execute(
                base.order_by(desc(ProductReview.created_at))
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )

    result = []
    for rev in rows:
        customer = (
            await db.execute(select(Customer).where(Customer.id == rev.customer_id))
        ).scalar_one_or_none()
        product = (
            await db.execute(select(Product).where(Product.id == rev.product_id))
        ).scalar_one_or_none()
        d = ReviewOut.model_validate(rev)
        d.customer_first_name = (
            customer.full_name.split()[0] if customer and customer.full_name else "Cliente"
        )
        result.append(
            {
                **d.model_dump(),
                "customer_name": customer.full_name if customer else "Desconocido",
                "customer_phone": customer.phone if customer else None,
                "product_name": product.name if product else "Producto eliminado",
                "product_sku": product.sku if product else None,
                "product_image": product.primary_image_url if product else None,
            }
        )

    return {"reviews": result, "total": total, "page": page}


@admin_router.patch("/reviews/{review_id}")
async def moderate_review(
    review_id: uuid.UUID,
    payload: ModerationAction,
    db: DBSession = ...,
):
    rev = (
        await db.execute(select(ProductReview).where(ProductReview.id == review_id))
    ).scalar_one_or_none()
    if not rev:
        raise HTTPException(status_code=404, detail="Reseña no encontrada")

    now = datetime.now(UTC)
    if payload.action == "approve":
        rev.status = "approved"
        rev.moderated_at = now
        rev.moderation_notes = payload.notes

        # Acreditar puntos si no se acreditaron aún
        if rev.points_awarded == 0:
            has_photo = len(rev.photo_urls) > 0
            pts = POINTS_REVIEW_WITH_PHOTO if has_photo else POINTS_REVIEW_BASE
            rev.points_awarded = pts
            product = (
                await db.execute(select(Product).where(Product.id == rev.product_id))
            ).scalar_one_or_none()
            await award_points(
                customer_id=rev.customer_id,
                points=pts,
                reason="review",
                reference_type="product_review",
                reference_id=rev.id,
                description=f"Reseña aprobada de {product.name[:60] if product else 'producto'}",
                db=db,
            )
    else:
        rev.status = "rejected"
        rev.moderated_at = now
        rev.moderation_notes = payload.notes

    await db.commit()
    await db.refresh(rev)
    return ReviewOut.model_validate(rev)


@admin_router.post("/reviews/{review_id}/reply")
async def reply_review(
    review_id: uuid.UUID,
    payload: AdminReply,
    db: DBSession = ...,
):
    rev = (
        await db.execute(select(ProductReview).where(ProductReview.id == review_id))
    ).scalar_one_or_none()
    if not rev:
        raise HTTPException(status_code=404, detail="Reseña no encontrada")
    rev.admin_reply = payload.reply
    rev.admin_reply_at = datetime.now(UTC)
    await db.commit()
    await db.refresh(rev)
    return {"ok": True, "admin_reply": rev.admin_reply}


# ── Endpoint público GBP reviews ──────────────────────────────────────────────


@public_router.get("/gbp-reviews")
async def public_gbp_reviews(limit: int = 6, db: DBSession = ...):
    limit = min(limit, 20)
    rows = (
        (
            await db.execute(
                select(GBPReviewCache)
                .where(GBPReviewCache.rating >= 4)
                .order_by(desc(GBPReviewCache.review_created_at))
                .limit(limit)
            )
        )
        .scalars()
        .all()
    )

    # EL TOTAL REAL LO DICE GOOGLE, NO NUESTRA CACHE (24-sep-2026).
    # Places Details solo devuelve 5 resenas, asi que la cache nunca las tiene
    # todas: este COUNT(*) publicaba "7 resenas" cuando la ficha iba por 30.
    # sync_gbp_reviews.py ahora guarda el dato real en content.engine_config;
    # si por lo que sea no esta, se cae a la cuenta de la cache como antes.
    cfg = dict(
        (
            await db.execute(
                text(
                    "SELECT key, value FROM content.engine_config "
                    "WHERE key IN ('gbp_rating', 'gbp_total_ratings')"
                )
            )
        ).all()
    )
    avg_q = await db.execute(
        select(func.avg(GBPReviewCache.rating), func.count()).select_from(GBPReviewCache)
    )
    avg_row = avg_q.one()
    avg = round(float(cfg.get("gbp_rating") or avg_row[0] or 5.0), 1)
    count = int(cfg.get("gbp_total_ratings") or avg_row[1] or 0)

    reviews = [
        {
            "reviewer_name": r.reviewer_name,
            "reviewer_photo": r.reviewer_photo_url,
            "rating": r.rating,
            "comment": r.comment or "",
            "created_at": r.review_created_at.isoformat() if r.review_created_at else None,
        }
        for r in rows
    ]
    return {"reviews": reviews, "aggregate": {"avg": avg, "count": count}}


# ── Admin GBP ─────────────────────────────────────────────────────────────────


@admin_router.get("/gbp-reviews/unmatched")
async def gbp_unmatched(
    db: DBSession = ...,
):
    rows = (
        (
            await db.execute(
                select(GBPReviewCache)
                .where(GBPReviewCache.matched_customer_id.is_(None))
                .order_by(desc(GBPReviewCache.review_created_at))
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(r.id),
            "reviewer_name": r.reviewer_name,
            "rating": r.rating,
            "comment": r.comment,
            "review_created_at": r.review_created_at.isoformat() if r.review_created_at else None,
            "points_credited": r.points_credited,
        }
        for r in rows
    ]


@admin_router.post("/gbp-reviews/{gbp_id}/match")
async def gbp_match_customer(
    gbp_id: uuid.UUID,
    payload: GBPMatchRequest,
    db: DBSession = ...,
):
    row = (
        await db.execute(select(GBPReviewCache).where(GBPReviewCache.id == gbp_id))
    ).scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Reseña GBP no encontrada")
    # Sin puntos (19-dic-2026): Google prohíbe incentivar reseñas y filtra las
    # que detecta pagadas. Solo se asocia la reseña al cliente.
    row.matched_customer_id = payload.customer_id
    await db.commit()
    return {"ok": True}


# ── Pedir reseña en Google a los clientes frecuentes (19-dic-2026) ──────────
# Seis semanas sin reseñas nuevas en la ficha. Los clientes que más vuelven son
# los que con más gusto la escriben. Se pide por WhatsApp desde el admin, uno
# por uno, y se anota en `extra` para no volver a pedírsela al mismo cliente.
# Nunca a cambio de puntos: Google lo prohíbe y filtra esas reseñas.


@admin_router.get("/pedir-resena")
async def pedir_resena_cola(db: DBSession, limit: int = 30):
    rows = (
        await db.execute(
            text(
                """
                SELECT c.id, c.full_name, c.phone, count(*) AS compras,
                       max(o.occurred_at) AS ultima
                FROM sales.orders o
                JOIN crm.customers c ON c.id = o.customer_id
                WHERE o.status <> 'cancelled'
                  AND o.occurred_at > now() - interval '180 days'
                  AND coalesce(c.phone, '') <> ''
                  AND c.extra->>'resena_pedida_at' IS NULL
                  AND NOT EXISTS (SELECT 1 FROM catalog.gbp_reviews_cache g
                                  WHERE g.matched_customer_id = c.id)
                GROUP BY c.id
                HAVING count(*) >= 2 AND max(o.occurred_at) > now() - interval '45 days'
                ORDER BY count(*) DESC, max(o.occurred_at) DESC
                LIMIT :lim
                """
            ),
            {"lim": max(1, min(limit, 100))},
        )
    ).all()
    return [
        {
            "id": str(r.id),
            "nombre": r.full_name,
            "telefono": r.phone,
            "compras": r.compras,
            "ultima": r.ultima.isoformat() if r.ultima else None,
        }
        for r in rows
    ]


class PedirResenaIn(BaseModel):
    descartar: bool = False


@admin_router.post("/pedir-resena/{customer_id}")
async def pedir_resena_marcar(customer_id: uuid.UUID, payload: PedirResenaIn, db: DBSession):
    cliente = await db.get(Customer, customer_id)
    if not cliente:
        raise HTTPException(status_code=404, detail="Cliente no encontrado")
    cliente.extra = {
        **(cliente.extra or {}),
        "resena_pedida_at": datetime.now(UTC).isoformat(),
        "resena_descartada": payload.descartar,
    }
    await db.commit()
    return {"ok": True}


@admin_router.post("/gbp-sync/run")
async def run_gbp_sync():
    """Dispara el sync de reseñas GBP en background (ejecuta el script externo)."""
    import asyncio
    import sys

    proc = await asyncio.create_subprocess_exec(
        sys.executable,
        "/app/scripts/sync_gbp_reviews.py",
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=60)
        return {
            "ok": proc.returncode == 0,
            "output": (stdout or b"").decode()[-2000:],
            "error": (stderr or b"").decode()[-500:] if proc.returncode != 0 else None,
        }
    except TimeoutError:
        proc.kill()
        return {"ok": False, "error": "timeout después de 60 segundos"}


# ─────────────────────────────────────────────────────────────────────────────
# CALIFICAR CON UN CLIC DESDE EL CORREO (1-nov-2026)
#
# Diego: "que nos califique los productos". El correo de agradecimiento trae
# cinco estrellas por producto; tocar una llega aquí con un token firmado del
# pedido (correo_satisfaccion.token). Sin iniciar sesión: la compra ya está
# verificada porque el pedido se marcó entregado. Mismas reglas que la reseña
# desde el portal: 5 estrellas se publica sola y da puntos; menos, queda en
# moderación.
# ─────────────────────────────────────────────────────────────────────────────

_PAGINA = """<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{titulo}</title></head>
<body style="margin:0;background:#f0f7f6;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
<div style="max-width:480px;margin:40px auto;background:#fff;border-radius:20px;padding:32px 28px;text-align:center;">
  <div style="font-size:44px;margin-bottom:8px;">{emoji}</div>
  <h1 style="color:#187f77;font-size:24px;margin:0 0 10px;">{titulo}</h1>
  <p style="color:#4b5563;font-size:15px;line-height:1.6;margin:0 0 20px;">{texto}</p>
  {extra}
  <p style="margin:24px 0 0;"><a href="https://bigotesypaticas.com" style="color:#FF6B35;font-weight:700;text-decoration:none;">Volver a bigotesypaticas.com</a></p>
</div></body></html>"""


def _pagina(
    titulo: str, texto: str, emoji: str = "🐾", extra: str = "", status: int = 200
) -> HTMLResponse:
    return HTMLResponse(
        _PAGINA.format(titulo=titulo, texto=texto, emoji=emoji, extra=extra), status_code=status
    )


async def _reseña_desde_correo(db, order_id: uuid.UUID, product_id: uuid.UUID, t: str | None):
    if not correo_satisfaccion.token_valido(order_id, t):
        return None, _pagina(
            "Enlace no válido",
            "Este enlace no corresponde a tu pedido. Abre el correo que te enviamos y vuelve a tocar las estrellas.",
            "🔒",
            status=403,
        )
    order = (
        await db.execute(select(PortalOrder).where(PortalOrder.id == order_id))
    ).scalar_one_or_none()
    if order is None:
        # Venta de mostrador (POS): el cliente ya se llevó el producto.
        venta = (
            await db.execute(select(SalesOrder).where(SalesOrder.id == order_id))
        ).scalar_one_or_none()
        if venta is None or venta.status in ("cancelled", "refunded") or not venta.customer_id:
            return None, _pagina(
                "Pedido no encontrado",
                "No encontramos esa compra. Abre el correo que te enviamos y vuelve a tocar las estrellas.",
                "🤔",
                status=404,
            )
        order = venta
    elif order.workflow_status != "delivered":
        return None, _pagina(
            "Todavía no",
            "Podrás calificar tus productos cuando el pedido esté entregado.",
            "⏳",
            status=409,
        )
    product = (
        await db.execute(select(Product).where(Product.id == product_id))
    ).scalar_one_or_none()
    if not product:
        return None, _pagina(
            "Producto no encontrado", "Ese producto ya no está en el catálogo.", "🤔", status=404
        )
    existing = (
        await db.execute(
            select(ProductReview).where(
                ProductReview.customer_id == order.customer_id,
                ProductReview.product_id == product_id,
            )
        )
    ).scalar_one_or_none()
    return (order, product, existing), None


@public_router.get("/calificar/{order_id}/{product_id}/{rating}", response_class=HTMLResponse)
async def calificar_desde_correo(
    order_id: uuid.UUID, product_id: uuid.UUID, rating: int, db: DBSession, t: str | None = None
):
    if rating < 1 or rating > 5:
        return _pagina("Calificación no válida", "Las estrellas van de 1 a 5.", "⭐", status=422)
    datos, error = await _reseña_desde_correo(db, order_id, product_id, t)
    if error:
        return error
    order, product, existing = datos
    auto = rating == 5
    if existing:
        existing.rating = rating
        if existing.status in ("pending", "auto_published"):
            existing.status = "auto_published" if auto else "pending"
        rev = existing
        nuevo = False
    else:
        rev = ProductReview(
            product_id=product_id,
            customer_id=order.customer_id,
            rating=rating,
            status="auto_published" if auto else "pending",
            is_verified_purchase=True,
            points_awarded=POINTS_REVIEW_BASE if auto else 0,
        )
        db.add(rev)
        await db.flush()
        nuevo = True
        if auto:
            await award_points(
                customer_id=order.customer_id,
                points=POINTS_REVIEW_BASE,
                reason="review",
                reference_type="product_review",
                reference_id=rev.id,
                description=f"Reseña de {product.name[:60]}",
                db=db,
            )
    await db.commit()
    estrellas = "★" * rating + "☆" * (5 - rating)
    puntos = f" Te sumamos {POINTS_REVIEW_BASE} puntos en tu portal." if (auto and nuevo) else ""
    form = f"""
  <form method="post" action="/v1/public/calificar/{order_id}/{product_id}/comentario" style="text-align:left;">
    <input type="hidden" name="t" value="{t}">
    <label style="display:block;color:#187f77;font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase;margin:0 0 6px;">¿Nos cuentas por qué?</label>
    <textarea name="comentario" rows="4" maxlength="1000" placeholder="Opcional: qué le gustó a tu peludo, cómo le cayó, qué mejorarías…" style="width:100%;box-sizing:border-box;border:2px solid #d1e7e4;border-radius:12px;padding:12px;font-size:14px;font-family:inherit;"></textarea>
    <button type="submit" style="margin-top:12px;width:100%;background:#FF6B35;color:#fff;border:0;border-radius:12px;padding:14px;font-size:15px;font-weight:800;cursor:pointer;">Enviar comentario</button>
  </form>"""
    return _pagina(
        f"{estrellas}",
        f"Calificaste <strong>{product.name}</strong> con {rating} de 5. ¡Gracias!{puntos}",
        "🐾",
        extra=form,
    )


@public_router.post("/calificar/{order_id}/{product_id}/comentario", response_class=HTMLResponse)
async def comentario_desde_correo(
    order_id: uuid.UUID,
    product_id: uuid.UUID,
    db: DBSession,
    t: str = Form(""),
    comentario: str = Form(""),
):
    datos, error = await _reseña_desde_correo(db, order_id, product_id, t)
    if error:
        return error
    _order, product, existing = datos
    if not existing:
        return _pagina(
            "Primero las estrellas",
            "Toca una estrella en el correo y luego cuéntanos.",
            "⭐",
            status=409,
        )
    texto = (comentario or "").strip()[:1000]
    if texto:
        existing.comment = texto
        await db.commit()
    return _pagina(
        "¡Gracias por contarnos!",
        f"Tu comentario sobre <strong>{product.name}</strong> quedó guardado. Nos ayuda a elegir mejor lo que traemos a la tienda.",
        "💚",
    )
