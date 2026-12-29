"""Cobros de Bold que una persona ya revisó y no llevan venta (28-dic-2026): una prueba, un
abono, una devolución. Sin esta marca seguirían para siempre en "por revisar"."""

from alembic import op

revision = "0068_cobros_revisados"
down_revision = "0067_moderacion_comunidad"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS portal.cobros_revisados (
            bold_payment_id text PRIMARY KEY,
            nota varchar(300) NOT NULL,
            por varchar(150) NOT NULL,
            creado timestamptz NOT NULL DEFAULT now()
        )""")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS portal.cobros_revisados")
