"""Visitas al portal y a la app (29-dic-2026).

Play Console solo dice cuántos testers aceptaron, no quiénes ni si la usan. Como la app abre
el portal, el portal sí puede saberlo: una fila por cliente, día y origen (`app` = la app de
Android, `pwa` = instalada desde el navegador, `web` = navegador), con cuántas veces la abrió
y cuántas pantallas vio. Sin rutas ni contenido: solo cuándo y desde dónde.
"""

from alembic import op

revision = "0070_visitas_portal"
down_revision = "0069_comentarios_con_cuenta"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS portal.visitas (
        customer_id uuid NOT NULL REFERENCES crm.customers(id) ON DELETE CASCADE,
        dia date NOT NULL,
        origen varchar(10) NOT NULL CHECK (origen IN ('app','pwa','web')),
        aperturas integer NOT NULL DEFAULT 0,
        pantallas integer NOT NULL DEFAULT 0,
        primera_at timestamptz NOT NULL DEFAULT now(),
        ultima_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (customer_id, dia, origen)
    );
    CREATE INDEX IF NOT EXISTS ix_visitas_dia ON portal.visitas (dia, origen);
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS portal.visitas;")
