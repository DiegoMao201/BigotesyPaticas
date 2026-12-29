"""Comentarios de la comunidad con autor (29-dic-2026).

El foro dentro de la app: quien comenta con su cuenta queda como autor del comentario, así
puede borrarlo después, y bloquear a alguien también esconde lo que esa persona comenta.
Los comentarios de la web (sin cuenta) siguen con `customer_id` vacío.

Además `sos_events.description`: las señas particulares de la mascota perdida (collar, chip,
carácter, dónde se soltó). El reporte solo guardaba nombre, raza y color.
"""

from alembic import op

revision = "0069_comentarios_con_cuenta"
down_revision = "0068_cobros_revisados"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    ALTER TABLE community.comments
        ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES crm.customers(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS idx_community_comments_customer
        ON community.comments (customer_id) WHERE customer_id IS NOT NULL;
    ALTER TABLE community.sos_events ADD COLUMN IF NOT EXISTS description text;
    """)


def downgrade() -> None:
    op.execute("""
    DROP INDEX IF EXISTS community.idx_community_comments_customer;
    ALTER TABLE community.comments DROP COLUMN IF EXISTS customer_id;
    ALTER TABLE community.sos_events DROP COLUMN IF EXISTS description;
    """)
