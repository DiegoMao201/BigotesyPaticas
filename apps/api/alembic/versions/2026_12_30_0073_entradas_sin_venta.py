"""Entradas del banco que no son una venta (30-dic-2026): nómina, familia, un préstamo. Sin esta
marca seguirían para siempre en "sin venta". `sin_venta_siempre`: todo lo que mande esa persona."""

from alembic import op

revision = "0073_entradas_sin_venta"
down_revision = "0072_premios"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE finance.movimientos_correo
            ADD COLUMN IF NOT EXISTS sin_venta varchar(300),
            ADD COLUMN IF NOT EXISTS sin_venta_por varchar(150),
            ADD COLUMN IF NOT EXISTS sin_venta_siempre boolean NOT NULL DEFAULT false""")


def downgrade() -> None:
    op.execute("""
        ALTER TABLE finance.movimientos_correo
            DROP COLUMN IF EXISTS sin_venta,
            DROP COLUMN IF EXISTS sin_venta_por,
            DROP COLUMN IF EXISTS sin_venta_siempre""")
