"""Don Bigotes: el mismo agente en la web y en el portal (29-nov-2026).

Las conversaciones de la web y del portal viven en la misma bandeja que WhatsApp
(wa.conversaciones), con su canal. El "telefono" de un chat web es su sesión
("web-…") o el cliente del portal ("portal-<uuid>"): se agranda la columna.
"""

from alembic import op

revision = "0059_don_bigotes_web"
down_revision = "0058_whatsapp_agente"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE wa.conversaciones ALTER COLUMN telefono TYPE varchar(64);
        ALTER TABLE wa.conversaciones ADD COLUMN IF NOT EXISTS canal varchar(10) NOT NULL DEFAULT 'whatsapp';
        ALTER TABLE wa.conversaciones DROP CONSTRAINT IF EXISTS ck_wa_conv_canal;
        ALTER TABLE wa.conversaciones ADD CONSTRAINT ck_wa_conv_canal CHECK (canal IN ('whatsapp', 'web', 'portal'));
        CREATE INDEX IF NOT EXISTS ix_wa_conv_canal ON wa.conversaciones (canal, ultimo_mensaje_at DESC);
        INSERT INTO wa.ajustes (clave, valor) VALUES ('modo_web', '"activo"'::jsonb)
        ON CONFLICT (clave) DO NOTHING;
    """)


def downgrade() -> None:
    op.execute("""
        DELETE FROM wa.conversaciones WHERE canal <> 'whatsapp';
        ALTER TABLE wa.conversaciones DROP CONSTRAINT IF EXISTS ck_wa_conv_canal;
        ALTER TABLE wa.conversaciones DROP COLUMN IF EXISTS canal;
        ALTER TABLE wa.conversaciones ALTER COLUMN telefono TYPE varchar(20);
    """)
