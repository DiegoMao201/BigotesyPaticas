"""Recibir la mercancía de una compra contándola con el lector (19-dic-2026).

Diego: "no puedo hacer recepción de mercancía desde compras". Hasta hoy la compra sumaba al
inventario lo que decía la factura en el instante de cargarla, sin contar nada.

`received_units`: unidades que de verdad llegaron y se contaron. NULL = las de la factura
(todas las compras anteriores). Entrada y anulación de la compra usan este número.
"""

from alembic import op

revision = "0066_recepcion_compras"
down_revision = "0065_notas_credito"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE purchasing.purchase_items ADD COLUMN IF NOT EXISTS received_units integer "
        "CHECK (received_units IS NULL OR received_units >= 0)"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE purchasing.purchase_items DROP COLUMN IF EXISTS received_units")
