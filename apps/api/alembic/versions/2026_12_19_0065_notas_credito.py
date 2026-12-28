"""Notas crédito: devolver uno o varios productos de una venta, rebajas y anulaciones (19-dic-2026).

Diego: "no puedo hacer devoluciones de un solo ítem en facturas y enviar corregido el mensaje de
venta [...] deja todo como si fuera electrónico porque en enero vamos a facturar electrónico".

La venta (factura) no se toca nunca. Cada corrección es una nota crédito con consecutivo propio
(NC-000001), el concepto de corrección de la DIAN y la referencia a la venta. `dian` queda listo
para guardar CUDE, estado y respuesta del proveedor tecnológico cuando se conecte.
"""

from alembic import op

revision = "0065_notas_credito"
down_revision = "0064_accesos_colaboradores"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE SEQUENCE IF NOT EXISTS sales.credit_note_seq START 1")
    op.execute("""
        CREATE TABLE IF NOT EXISTS sales.credit_notes (
            id              uuid PRIMARY KEY,
            number          varchar(20) NOT NULL UNIQUE,
            order_id        uuid NOT NULL REFERENCES sales.orders(id) ON DELETE RESTRICT,
            concept_code    integer NOT NULL CHECK (concept_code BETWEEN 1 AND 6),
            reason          text NOT NULL,
            total           numeric(14,2) NOT NULL CHECK (total > 0),
            cost_total      numeric(14,2) NOT NULL DEFAULT 0,
            debt_reduction  numeric(14,2) NOT NULL DEFAULT 0,
            refund_amount   numeric(14,2) NOT NULL DEFAULT 0,
            refund_method   varchar(40),
            issued_at       timestamptz NOT NULL,
            created_by      varchar(255),
            dian            jsonb NOT NULL DEFAULT '{}'::jsonb,
            created_at      timestamptz NOT NULL DEFAULT now(),
            updated_at      timestamptz NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_credit_notes_order ON sales.credit_notes (order_id)")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_credit_notes_issued ON sales.credit_notes (issued_at)"
    )
    op.execute("""
        CREATE TABLE IF NOT EXISTS sales.credit_note_items (
            id              uuid PRIMARY KEY,
            credit_note_id  uuid NOT NULL REFERENCES sales.credit_notes(id) ON DELETE CASCADE,
            order_item_id   uuid NOT NULL REFERENCES sales.order_items(id) ON DELETE RESTRICT,
            product_id      uuid NOT NULL,
            sku_snapshot    varchar(64) NOT NULL,
            name_snapshot   varchar(255) NOT NULL,
            quantity        integer NOT NULL CONSTRAINT cn_quantity_positive CHECK (quantity > 0),
            unit_price      numeric(14,2) NOT NULL,
            unit_cost       numeric(14,2) NOT NULL DEFAULT 0,
            line_total      numeric(14,2) NOT NULL,
            restocked       boolean NOT NULL DEFAULT true
        )
    """)
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_cn_items_note ON sales.credit_note_items (credit_note_id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_cn_items_order_item ON sales.credit_note_items (order_item_id)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS sales.credit_note_items")
    op.execute("DROP TABLE IF EXISTS sales.credit_notes")
    op.execute("DROP SEQUENCE IF EXISTS sales.credit_note_seq")
