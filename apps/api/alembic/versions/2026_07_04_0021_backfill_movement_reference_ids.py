"""Backfill reference_id NULL en stock_movements de tipo SALE.

El bug: db.new está vacío tras db.flush(), así que reference_id nunca se seteó.
Este migration lo repara usando product_id + occurred_at para mapear orden.

Revision ID: 0021
Revises: 0020
Create Date: 2026-07-04
"""

from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Usa DISTINCT ON para evitar duplicados si un producto aparece en múltiples ordenes cercanas.
    # Ventana de ±5 segundos en vez de igualdad exacta (previene problemas de precisión).
    op.execute("""
        UPDATE inventory.stock_movements sm
        SET reference_id = subq.order_id
        FROM (
            SELECT DISTINCT ON (sm2.id)
                sm2.id   AS movement_id,
                o.id     AS order_id
            FROM inventory.stock_movements sm2
            JOIN sales.order_items oi ON oi.product_id = sm2.product_id
            JOIN sales.orders o       ON o.id = oi.order_id
            WHERE sm2.reference_type = 'ORDER'
              AND sm2.reference_id IS NULL
              AND sm2.movement_type = 'SALE'
              AND ABS(EXTRACT(EPOCH FROM (sm2.occurred_at - o.occurred_at))) < 5
            ORDER BY sm2.id, ABS(EXTRACT(EPOCH FROM (sm2.occurred_at - o.occurred_at)))
        ) subq
        WHERE sm.id = subq.movement_id
    """)


def downgrade() -> None:
    pass
