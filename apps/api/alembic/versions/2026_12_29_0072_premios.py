"""Premios por puntos (29-dic-2026): compra, acumula y reclama un snack.

- `reward_levels`: cuántos puntos vale cada nivel y qué rango de precio de snacks cubre. Los
  premios no se escogen a mano: son los snacks CON existencias de ese rango, así que nunca se
  ofrece algo que no hay. `excluidos` son los que Diego no quiere regalar.
- `redemptions`: cada reclamo. El snack sale del inventario al reclamarlo (queda apartado) y
  vuelve si se cancela o si nadie lo recoge en 30 días.
- `loyalty_points.redemption_id`: en qué premio se gastó cada lote de puntos.

De paso amplía dos listas cerradas. `ck_loyalty_reason` no admitía `welcome_bonus` ni
`referral_signup`, que el código usa desde el 30-oct-2026: el registro de un cliente nuevo
(POST /v1/portal/auth/signup) fallaba completo al darle los 50 puntos de bienvenida.
"""

from alembic import op

revision = "0072_premios"
down_revision = "0071_google_tablero"
branch_labels = None
depends_on = None

RAZONES = (
    "purchase", "portal_order", "appointment", "referral", "manual", "review", "gbp_review",
    "review_gbp", "welcome_bonus", "referral_signup",
)  # fmt: skip


def _razones(lista) -> None:
    op.execute("ALTER TABLE portal.loyalty_points DROP CONSTRAINT IF EXISTS ck_loyalty_reason")
    op.execute(
        "ALTER TABLE portal.loyalty_points ADD CONSTRAINT ck_loyalty_reason CHECK (reason IN ("
        + ",".join(f"'{r}'" for r in lista)
        + "))"
    )


def upgrade() -> None:
    _razones(RAZONES)
    op.execute("""
    CREATE TABLE portal.reward_levels (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        nombre varchar(40) NOT NULL,
        puntos integer NOT NULL UNIQUE CHECK (puntos > 0),
        precio_min integer NOT NULL CHECK (precio_min >= 0),
        precio_max integer NOT NULL,
        excluidos uuid[] NOT NULL DEFAULT '{}',
        activo boolean NOT NULL DEFAULT true,
        CHECK (precio_max >= precio_min)
    );
    INSERT INTO portal.reward_levels (nombre, puntos, precio_min, precio_max) VALUES
        ('Antojo', 400, 11000, 13000),
        ('Festín', 600, 13001, 19000),
        ('Banquete', 900, 19001, 30000);

    CREATE TABLE portal.redemptions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        created_at timestamptz NOT NULL DEFAULT now(),
        customer_id uuid NOT NULL REFERENCES crm.customers(id) ON DELETE CASCADE,
        product_id uuid NOT NULL REFERENCES catalog.products(id) ON DELETE RESTRICT,
        producto varchar(300) NOT NULL,
        nivel varchar(40) NOT NULL,
        puntos integer NOT NULL CHECK (puntos > 0),
        precio numeric(14,2) NOT NULL,
        costo numeric(14,2) NOT NULL DEFAULT 0,
        codigo varchar(12) NOT NULL UNIQUE,
        entrega varchar(10) NOT NULL CHECK (entrega IN ('tienda', 'pedido')),
        estado varchar(12) NOT NULL DEFAULT 'pendiente'
            CHECK (estado IN ('pendiente', 'entregado', 'cancelado', 'vencido')),
        vence_at timestamptz NOT NULL,
        cerrado_at timestamptz,
        cerrado_por varchar(100)
    );
    CREATE INDEX ix_redemptions_customer ON portal.redemptions (customer_id, created_at DESC);
    CREATE INDEX ix_redemptions_pendientes ON portal.redemptions (vence_at) WHERE estado = 'pendiente';

    ALTER TABLE portal.loyalty_points
        ADD COLUMN redemption_id uuid REFERENCES portal.redemptions(id) ON DELETE SET NULL;
    CREATE INDEX ix_loyalty_points_referencia ON portal.loyalty_points (reference_id);
    """)


def downgrade() -> None:
    op.execute("""
    ALTER TABLE portal.loyalty_points DROP COLUMN IF EXISTS redemption_id;
    DROP INDEX IF EXISTS portal.ix_loyalty_points_referencia;
    DROP TABLE IF EXISTS portal.redemptions;
    DROP TABLE IF EXISTS portal.reward_levels;
    """)
