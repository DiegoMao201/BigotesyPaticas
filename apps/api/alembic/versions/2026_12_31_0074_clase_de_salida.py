"""Qué es cada pago que sale del banco (31-dic-2026): proveedor, gasto, deuda, personal o entre mis
cuentas. La nota, quién lo dijo y "siempre" usan las columnas sin_venta* de la 0073."""

from alembic import op

revision = "0074_clase_de_salida"
down_revision = "0073_entradas_sin_venta"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE finance.movimientos_correo ADD COLUMN IF NOT EXISTS clase varchar(20)")


def downgrade() -> None:
    op.execute("ALTER TABLE finance.movimientos_correo DROP COLUMN IF EXISTS clase")
