"""Favoritos: guardar, listar y avisar (31-dic-2026).

El aviso es de quien lo pide: solo sale con `notification_prefs.favoritos = true`, que el cliente
prende en su pantalla de favoritos (Ley 1581 y la regla 4.5.4 de Apple piden permiso expreso).
Un aviso al día como máximo, de 9:00 a 19:00 de Bogotá, y junta todas las novedades.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import text

TOPE = 200
BAJA_MINIMA = Decimal("0.05")  # una rebaja menor no vale interrumpir a nadie

_STOCK = "coalesce((SELECT sum(s.quantity) FROM inventory.stock s WHERE s.product_id = p.id), 0)"
_VISIBLE = "p.is_published AND p.deleted_at IS NULL"


async def listar(db, customer_id: uuid.UUID) -> list[dict]:
    """Los guardados que se pueden mostrar. Uno despublicado se esconde y vuelve si se publica."""
    filas = await db.execute(
        text(f"""
            SELECT p.id, p.name, p.slug, p.sku, p.price, p.compare_at_price,
                   p.primary_image_url AS image_url, b.name AS brand, {_STOCK} > 0 AS in_stock,
                   p.rating_avg, p.rating_count, p.short_description,
                   f.precio_guardado, f.created_at AS guardado_at
            FROM portal.favoritos f
            JOIN catalog.products p ON p.id = f.product_id
            LEFT JOIN catalog.brands b ON b.id = p.brand_id
            WHERE f.customer_id = :c AND {_VISIBLE}
            ORDER BY f.created_at DESC, p.name"""),
        {"c": customer_id},
    )
    return [dict(f) for f in filas.mappings()]


async def guardar(db, customer_id: uuid.UUID, ids: list[uuid.UUID]) -> list[uuid.UUID]:
    """Guarda los que existan y estén publicados. Repetir no cambia nada. Devuelve cuáles de
    `ids` quedaron guardados. El candado por cliente hace que el tope aguante dos toques a la vez.
    """
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended('favoritos:' || :c, 0))"),
        {"c": str(customer_id)},
    )
    await db.execute(
        text(f"""
            INSERT INTO portal.favoritos
                   (customer_id, product_id, precio_guardado, precio_aviso, agotado)
            SELECT :c, p.id, p.price, p.price, {_STOCK} <= 0
            FROM catalog.products p
            WHERE p.id = ANY(:ids) AND {_VISIBLE}
              AND NOT EXISTS (SELECT 1 FROM portal.favoritos f
                              WHERE f.customer_id = :c AND f.product_id = p.id)
            LIMIT greatest(0, :tope - (SELECT count(*) FROM portal.favoritos WHERE customer_id = :c))
            ON CONFLICT DO NOTHING"""),
        {"c": customer_id, "ids": ids, "tope": TOPE},
    )
    quedaron = await db.execute(
        text(
            "SELECT product_id FROM portal.favoritos WHERE customer_id = :c AND product_id = ANY(:ids)"
        ),
        {"c": customer_id, "ids": ids},
    )
    return list(quedaron.scalars())


async def quitar(db, customer_id: uuid.UUID, product_id: uuid.UUID) -> None:
    await db.execute(
        text("DELETE FROM portal.favoritos WHERE customer_id = :c AND product_id = :p"),
        {"c": customer_id, "p": product_id},
    )


def _pesos(v) -> str:
    return f"${int(v):,}".replace(",", ".")


def redactar(novedades: list[dict]) -> tuple[str, str]:
    """Título y texto de un aviso. Cada novedad: nombre, precio, antes, volvio."""
    if len(novedades) == 1:
        n = novedades[0]
        if n["volvio"]:
            return (
                "Volvió uno de tus favoritos",
                f"{n['nombre']} ya está disponible a {_pesos(n['precio'])}.",
            )
        return (
            "Bajó de precio uno de tus favoritos",
            f"{n['nombre']} pasó de {_pesos(n['antes'])} a {_pesos(n['precio'])}.",
        )
    volvieron = sum(n["volvio"] for n in novedades)
    bajaron = len(novedades) - volvieron
    partes = []
    if volvieron:
        partes.append(f"{volvieron} {'volvió' if volvieron == 1 else 'volvieron'} a la tienda")
    if bajaron:
        partes.append(f"{bajaron} {'bajó' if bajaron == 1 else 'bajaron'} de precio")
    return "Novedades en tus favoritos", f"{' y '.join(partes)}. Míralos en tu lista."


def es_hora(ahora: datetime | None = None) -> bool:
    ahora = ahora or datetime.now(ZoneInfo("America/Bogota"))
    return 9 <= ahora.hour < 19


async def avisar(db) -> int:
    """Una pasada: cuenta lo que volvió o bajó de precio. Devuelve a cuántos clientes avisó."""
    from app.api.v1.portal_notifications import notify_customer

    # En un despliegue conviven dos contenedores: solo uno avisa.
    if not (
        await db.execute(text("SELECT pg_try_advisory_xact_lock(hashtext('favoritos_avisos'))"))
    ).scalar():
        return 0
    quiere = "coalesce(c.notification_prefs->>'favoritos', '') = 'true'"
    # Quien no pidió avisos queda al día, para que al prenderlos no le llegue algo viejo.
    # A quien sí los pidió solo se le anota que se agotó.
    await db.execute(
        text(f"""
            UPDATE portal.favoritos f
               SET agotado = {_STOCK} <= 0,
                   precio_aviso = CASE WHEN {quiere} THEN f.precio_aviso ELSE p.price END
              FROM catalog.products p, crm.customers c
             WHERE p.id = f.product_id AND c.id = f.customer_id
               AND ((NOT ({quiere}) AND (f.agotado <> ({_STOCK} <= 0) OR f.precio_aviso <> p.price))
                    OR ({quiere} AND NOT f.agotado AND {_STOCK} <= 0))""")
    )
    filas = (
        await db.execute(
            text(f"""
                SELECT f.customer_id, f.product_id, p.name AS nombre, p.price AS precio,
                       f.precio_aviso AS antes, f.agotado AS volvio
                FROM portal.favoritos f
                JOIN catalog.products p ON p.id = f.product_id
                JOIN crm.customers c ON c.id = f.customer_id
                WHERE {quiere} AND c.deleted_at IS NULL AND NOT coalesce(c.extra, '{{}}') ? 'eliminacion'
                  AND {_VISIBLE} AND {_STOCK} > 0
                  AND (f.agotado OR p.price <= f.precio_aviso * (1 - CAST(:baja AS numeric)))
                  AND NOT EXISTS (SELECT 1 FROM portal.favoritos r WHERE r.customer_id = f.customer_id
                                  AND r.avisado_at > now() - interval '20 hours')
                ORDER BY f.customer_id, p.name"""),
            {"baja": BAJA_MINIMA},
        )
    ).mappings()
    por_cliente: dict[uuid.UUID, list[dict]] = {}
    for f in filas:
        por_cliente.setdefault(f["customer_id"], []).append(dict(f))
    for cliente, novedades in por_cliente.items():
        titulo, cuerpo = redactar(novedades)
        await notify_customer(
            db,
            cliente,
            notif_type="general",
            title=titulo,
            body=cuerpo,
            data={"url": "/favoritos"},
        )
        await db.execute(
            text("""UPDATE portal.favoritos f
                       SET agotado = false, precio_aviso = p.price, avisado_at = now()
                      FROM catalog.products p
                     WHERE p.id = f.product_id AND f.customer_id = :c AND f.product_id = ANY(:ids)"""),
            {"c": cliente, "ids": [n["product_id"] for n in novedades]},
        )
    await db.commit()
    return len(por_cliente)


async def ranking(db) -> dict:
    """Para el admin: qué está guardando la gente, con existencias y ventas al lado."""
    filas = (
        await db.execute(
            text(f"""
                SELECT p.id, p.name AS nombre, p.sku, p.slug, p.primary_image_url AS imagen,
                       p.price AS precio, {_STOCK}::int AS stock, {_VISIBLE} AS publicado,
                       count(*)::int AS clientes, max(f.created_at) AS ultimo,
                       coalesce((SELECT sum(i.quantity) FROM sales.order_items i
                                 JOIN sales.orders o ON o.id = i.order_id
                                 WHERE i.product_id = p.id AND o.status <> 'cancelled'
                                   AND o.occurred_at > now() - interval '90 days'), 0)::float AS vendidos_90d
                FROM portal.favoritos f
                JOIN catalog.products p ON p.id = f.product_id
                JOIN crm.customers c ON c.id = f.customer_id AND c.deleted_at IS NULL
                GROUP BY p.id
                ORDER BY count(*) DESC, max(f.created_at) DESC
                LIMIT 300""")
        )
    ).mappings()
    resumen = (
        (
            await db.execute(
                text("""SELECT count(*)::int AS guardados,
                           count(DISTINCT f.customer_id)::int AS clientes,
                           count(DISTINCT f.customer_id) FILTER (
                               WHERE c.notification_prefs->>'favoritos' = 'true')::int AS con_avisos
                    FROM portal.favoritos f
                    JOIN crm.customers c ON c.id = f.customer_id AND c.deleted_at IS NULL""")
            )
        )
        .mappings()
        .one()
    )
    return {**resumen, "productos": [{**f, "precio": float(f["precio"])} for f in filas]}


async def quienes(db, product_id: uuid.UUID) -> list[dict]:
    filas = await db.execute(
        text("""SELECT c.id, c.full_name AS nombre, c.phone AS telefono, f.created_at AS guardado,
                       coalesce(c.notification_prefs->>'favoritos', '') = 'true' AS con_avisos
                FROM portal.favoritos f JOIN crm.customers c ON c.id = f.customer_id
                WHERE f.product_id = :p AND c.deleted_at IS NULL
                ORDER BY f.created_at DESC LIMIT 200"""),
        {"p": product_id},
    )
    return [dict(f) for f in filas.mappings()]
