"""Agente de ventas de WhatsApp (29-nov-2026).

Tres tablas en el schema `wa`:

- conversaciones: una por número que escribe. Dice si la atiende el agente o Diego,
  si el agente la pasó a Diego ("ya te confirmo") y el carrito que va armando.
- mensajes: todo lo que entra y sale, con quién lo escribió (cliente, agente, Diego
  desde el celular, admin) y la corrección que Diego le haga a una respuesta.
- reglas: lo que Diego le enseña al agente desde el admin. Entran al prompt.

Y el tipo de aviso 'whatsapp_handoff' para el admin.
"""

from alembic import op

revision = "0058_whatsapp_agente"
down_revision = "0057_liquidacion_final"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE SCHEMA IF NOT EXISTS wa;")
    op.execute("""
        CREATE TABLE IF NOT EXISTS wa.conversaciones (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            telefono varchar(20) NOT NULL UNIQUE,
            nombre_perfil varchar(160),
            customer_id uuid REFERENCES crm.customers(id) ON DELETE SET NULL,
            modo varchar(12) NOT NULL DEFAULT 'agente' CHECK (modo IN ('agente', 'humano')),
            pausado_hasta timestamptz,
            necesita_humano boolean NOT NULL DEFAULT false,
            motivo_humano text,
            datos jsonb NOT NULL DEFAULT '{}'::jsonb,
            ultimo_entrante_at timestamptz,
            ultimo_mensaje_at timestamptz,
            no_leidos integer NOT NULL DEFAULT 0,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS ix_wa_conv_ultimo ON wa.conversaciones (ultimo_mensaje_at DESC);
        CREATE INDEX IF NOT EXISTS ix_wa_conv_humano ON wa.conversaciones (necesita_humano) WHERE necesita_humano;

        CREATE TABLE IF NOT EXISTS wa.mensajes (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            conversacion_id uuid NOT NULL REFERENCES wa.conversaciones(id) ON DELETE CASCADE,
            wa_id varchar(160) UNIQUE,
            direccion varchar(3) NOT NULL CHECK (direccion IN ('in', 'out')),
            autor varchar(12) NOT NULL CHECK (autor IN ('cliente', 'agente', 'diego', 'admin', 'sistema')),
            tipo varchar(20) NOT NULL DEFAULT 'text',
            texto text,
            media jsonb,
            estado varchar(20) NOT NULL DEFAULT 'recibido',
            error text,
            correccion text,
            corregido_por varchar(160),
            corregido_at timestamptz,
            uso jsonb,
            -- clock_timestamp y no now(): dos mensajes que llegan en el mismo aviso de Meta
            -- quedarían con la misma hora y el chat se vería en desorden.
            created_at timestamptz NOT NULL DEFAULT clock_timestamp()
        );
        CREATE INDEX IF NOT EXISTS ix_wa_msj_conv ON wa.mensajes (conversacion_id, created_at);

        CREATE TABLE IF NOT EXISTS wa.reglas (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            texto text NOT NULL,
            activa boolean NOT NULL DEFAULT true,
            origen_mensaje_id uuid REFERENCES wa.mensajes(id) ON DELETE SET NULL,
            creada_por varchar(160),
            created_at timestamptz NOT NULL DEFAULT now()
        );

        -- Interruptor del agente, editable desde el admin sin desplegar.
        -- modo: apagado (solo registra) | prueba (contesta solo a numeros_prueba) | activo
        CREATE TABLE IF NOT EXISTS wa.ajustes (
            clave varchar(40) PRIMARY KEY,
            valor jsonb NOT NULL,
            updated_at timestamptz NOT NULL DEFAULT now()
        );
        INSERT INTO wa.ajustes (clave, valor) VALUES
            ('modo', '"apagado"'::jsonb),
            ('numeros_prueba', '["573205046277"]'::jsonb),
            ('horas_pausa', '12'::jsonb)
        ON CONFLICT (clave) DO NOTHING;
    """)
    # La restricción de producción tiene MÁS tipos que el modelo (sos_*, web_order_paid,
    # payment_risk, chargeback). Reescribirla con una lista fija los borraría y tumbaría
    # esos avisos: se toma la que está y solo se le agrega el nuevo.
    op.execute("""
        DO $$
        DECLARE def text;
        BEGIN
            SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
             WHERE conname = 'ck_notif_type' AND conrelid = 'portal.notifications'::regclass;
            IF def IS NOT NULL AND position('whatsapp_handoff' in def) = 0 THEN
                EXECUTE 'ALTER TABLE portal.notifications DROP CONSTRAINT ck_notif_type';
                EXECUTE 'ALTER TABLE portal.notifications ADD CONSTRAINT ck_notif_type '
                     || replace(def, ']', ', ''whatsapp_handoff''::text]');
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.execute("DROP SCHEMA IF EXISTS wa CASCADE;")
