"""Modo sombra (30-nov-2026).

Diego: *"podríamos ver lo que el agente contestaría y compararlo con lo que vamos
respondiendo realmente, y así el agente aprendería… cliente por cliente"*.

Cada vez que un cliente escribe y Angela NO contesta (está en prueba o el chat es de
Diego), escribe en silencio lo que habría respondido. Cuando Diego contesta de verdad,
se comparan las dos respuestas y queda la lección. Nada de esto sale por WhatsApp.
"""

from alembic import op

revision = "0061_modo_sombra"
down_revision = "0060_control_ia"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS wa.sombra (
            id bigserial PRIMARY KEY,
            conversacion_id uuid NOT NULL REFERENCES wa.conversaciones(id) ON DELETE CASCADE,
            mensaje_id uuid,                -- el último mensaje del cliente que Angela contestó
            at_cliente timestamptz NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now(),
            borrador text NOT NULL,
            herramientas jsonb,             -- qué consultó, qué fotos habría mandado, si habría pasado el chat
            respuesta_real text,            -- lo que contestó Diego
            at_real timestamptz,
            veredicto varchar(16),          -- igual | parecida | distinta | sin_respuesta | reemplazado
            mejor varchar(10),              -- angela | diego | empate
            error_angela text,
            leccion text,
            comparado_at timestamptz,
            calificacion_diego varchar(10)  -- lo que diga Diego al revisarla: bien | mal
        );
        CREATE INDEX IF NOT EXISTS ix_sombra_conv ON wa.sombra (conversacion_id, at_cliente DESC);
        CREATE INDEX IF NOT EXISTS ix_sombra_pend ON wa.sombra (veredicto) WHERE veredicto IS NULL;
        INSERT INTO wa.ajustes (clave, valor) VALUES ('sombra', 'true'::jsonb) ON CONFLICT (clave) DO NOTHING;
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS wa.sombra; DELETE FROM wa.ajustes WHERE clave = 'sombra';")
