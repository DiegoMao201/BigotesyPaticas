"""Favoritos (31-dic-2026). El corazón de la web existía desde el rediseño del catálogo y no
guardaba nada. Una fila por cliente y producto.

`precio_guardado` es el de ese día (para decirle "bajó desde que lo guardaste"); `precio_aviso` y
`agotado` son lo último que se le contó, y con eso se decide el siguiente aviso.
"""

from alembic import op

revision = "0075_favoritos"
down_revision = "0074_clase_de_salida"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS portal.favoritos (
        customer_id uuid NOT NULL REFERENCES crm.customers(id) ON DELETE CASCADE,
        product_id uuid NOT NULL REFERENCES catalog.products(id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        precio_guardado numeric(14,2) NOT NULL,
        precio_aviso numeric(14,2) NOT NULL,
        agotado boolean NOT NULL DEFAULT false,
        avisado_at timestamptz,
        PRIMARY KEY (customer_id, product_id)
    );
    CREATE INDEX IF NOT EXISTS ix_favoritos_producto ON portal.favoritos (product_id);
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS portal.favoritos;")
