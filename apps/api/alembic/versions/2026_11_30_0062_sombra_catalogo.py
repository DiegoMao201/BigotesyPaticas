"""Modo sombra: cuando lo que dijo Diego no cuadra con el catálogo (30-nov-2026).

Ej.: Diego le dijo a un cliente que la arena vale $75.000 y en el catálogo está a
$72.500. No es que Angela invente: es el catálogo que hay que revisar (o Diego que
redondeó). Se guarda aparte para que no se confunda con un error de Angela.
"""

from alembic import op

revision = "0062_sombra_catalogo"
down_revision = "0061_modo_sombra"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE wa.sombra ADD COLUMN IF NOT EXISTS catalogo_vs_diego text;")


def downgrade() -> None:
    op.execute("ALTER TABLE wa.sombra DROP COLUMN IF EXISTS catalogo_vs_diego;")
