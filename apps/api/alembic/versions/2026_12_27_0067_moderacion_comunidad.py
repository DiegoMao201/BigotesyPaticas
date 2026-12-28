"""Moderación de la comunidad: reportes, bloqueos y publicaciones ocultas (27-dic-2026).

Google Play exige, para el contenido que publican los usuarios (mascotas perdidas, animales
encontrados, adopción y comentarios), que se pueda reportar desde la app, que el usuario
pueda bloquear a otro y que la tienda modere. Hasta hoy todo salía al instante y solo el
admin podía cerrar adopciones o perdidos.

- `community.reports`: un reporte por persona y publicación (cuenta del portal o, en la web
  sin cuenta, la huella de la IP). Con 3 reportes distintos abiertos la publicación se oculta
  sola hasta que la tienda la revise.
- `community.blocks`: quien bloquea deja de ver lo que publica el bloqueado y deja de recibir
  sus avistamientos.
- `hidden_at` / `hidden_reason` en perdidos, rescates y adopción: ocultar sin borrar.
"""

from alembic import op

revision = "0067_moderacion_comunidad"
down_revision = "0066_recepcion_compras"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS community.reports (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        entity_type varchar(20) NOT NULL
            CHECK (entity_type IN ('lost','found','adoption','comment','sighting')),
        entity_id uuid NOT NULL,
        reporter_customer_id uuid REFERENCES crm.customers(id) ON DELETE SET NULL,
        reporter_ip_hash varchar(64),
        reason varchar(30) NOT NULL
            CHECK (reason IN ('venta_animales','maltrato','fraude','ofensivo','datos_personales',
                              'spam','no_es_mascota','otro')),
        details text,
        status varchar(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','actioned')),
        resolved_at timestamptz,
        resolved_by varchar(200),
        created_at timestamptz NOT NULL DEFAULT now(),
        CHECK (reporter_customer_id IS NOT NULL OR reporter_ip_hash IS NOT NULL)
    )""")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_community_reports_entity ON community.reports (entity_type, entity_id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_community_reports_open ON community.reports (status) WHERE status = 'open'"
    )
    # Una persona reporta una publicación una sola vez (con cuenta o, sin cuenta, por IP).
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_community_reports_cliente ON community.reports "
        "(entity_type, entity_id, reporter_customer_id) WHERE reporter_customer_id IS NOT NULL"
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_community_reports_ip ON community.reports "
        "(entity_type, entity_id, reporter_ip_hash) WHERE reporter_customer_id IS NULL"
    )

    op.execute("""
    CREATE TABLE IF NOT EXISTS community.blocks (
        blocker_customer_id uuid NOT NULL REFERENCES crm.customers(id) ON DELETE CASCADE,
        blocked_customer_id uuid NOT NULL REFERENCES crm.customers(id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (blocker_customer_id, blocked_customer_id),
        CHECK (blocker_customer_id <> blocked_customer_id)
    )""")

    for t in ("sos_events", "rescue_events", "adoption_listings"):
        op.execute(f"ALTER TABLE community.{t} ADD COLUMN IF NOT EXISTS hidden_at timestamptz")
        op.execute(f"ALTER TABLE community.{t} ADD COLUMN IF NOT EXISTS hidden_reason varchar(300)")


def downgrade() -> None:
    for t in ("sos_events", "rescue_events", "adoption_listings"):
        op.execute(f"ALTER TABLE community.{t} DROP COLUMN IF EXISTS hidden_reason")
        op.execute(f"ALTER TABLE community.{t} DROP COLUMN IF EXISTS hidden_at")
    op.execute("DROP TABLE IF EXISTS community.blocks")
    op.execute("DROP TABLE IF EXISTS community.reports")
