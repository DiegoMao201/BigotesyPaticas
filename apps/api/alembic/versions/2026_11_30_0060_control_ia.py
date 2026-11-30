"""Control del agente: cuánto gasta la IA y qué tan bien lee los pendientes (30-nov-2026).

Diego: *"mídelo claro, todo debe tener control y estar totalmente completo cada
proceso, sin huecos ni vacíos ni malas lecturas"*.

- wa.uso_ia: cada llamada a Claude (agente, Don Bigotes, simulador, pendientes,
  aprendizaje, examen) con sus tokens y su costo en dólares, calculado con la tabla de
  precios de Anthropic. Se llena hacia atrás con lo que ya guardaban los mensajes.
- wa.pendientes_eventos: la bitácora de cada pendiente (lo detectó la IA, lo cerró sola,
  Diego lo cumplió, no era, se le pasó a la IA y Diego lo anotó). De aquí sale el
  acierto y los ejemplos con que la IA se corrige.
"""

from alembic import op

revision = "0060_control_ia"
down_revision = "0059_don_bigotes_web"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS wa.uso_ia (
            id bigserial PRIMARY KEY,
            at timestamptz NOT NULL DEFAULT now(),
            tarea varchar(20) NOT NULL,
            conversacion_id uuid,  -- sin llave foránea: el gasto queda aunque el chat se borre
            modelo varchar(40) NOT NULL,
            entrada integer NOT NULL DEFAULT 0,
            salida integer NOT NULL DEFAULT 0,
            cache_lee integer NOT NULL DEFAULT 0,
            cache_escribe integer NOT NULL DEFAULT 0,
            usd numeric(12, 6) NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS ix_uso_ia_at ON wa.uso_ia (at DESC);

        CREATE TABLE IF NOT EXISTS wa.pendientes_eventos (
            id bigserial PRIMARY KEY,
            at timestamptz NOT NULL DEFAULT now(),
            conversacion_id uuid REFERENCES wa.conversaciones(id) ON DELETE CASCADE,
            evento varchar(16) NOT NULL CHECK (evento IN
                ('detectado', 'cambio', 'cerrado_solo', 'cumplido', 'no_era', 'anotado', 'manana')),
            que text,
            motivo text,
            contexto text,
            por varchar(120)
        );
        CREATE INDEX IF NOT EXISTS ix_pend_ev_at ON wa.pendientes_eventos (at DESC);

        -- Lo que el agente ya gastó (los mensajes guardaban sus tokens): Haiku 5.5,
        -- $0,10 entrada / $0,50 salida / $0,01 caché leída / $0,125 caché escrita por millón.
        INSERT INTO wa.uso_ia (at, tarea, conversacion_id, modelo, entrada, salida, cache_lee, cache_escribe, usd)
        SELECT m.created_at,
               CASE WHEN c.telefono LIKE 'sim%' THEN 'simulador' WHEN c.canal <> 'whatsapp' THEN 'don_bigotes' ELSE 'agente' END,
               c.id, 'claude-haiku-5-5',
               coalesce((m.uso->>'input')::int, 0), coalesce((m.uso->>'output')::int, 0),
               coalesce((m.uso->>'cache_read')::int, 0), coalesce((m.uso->>'cache_write')::int, 0),
               (coalesce((m.uso->>'input')::int, 0) * 0.10 + coalesce((m.uso->>'output')::int, 0) * 0.50
                + coalesce((m.uso->>'cache_read')::int, 0) * 0.01 + coalesce((m.uso->>'cache_write')::int, 0) * 0.125) / 1e6
        FROM wa.mensajes m JOIN wa.conversaciones c ON c.id = m.conversacion_id
        WHERE m.autor = 'agente' AND m.uso ? 'input'
          AND NOT EXISTS (SELECT 1 FROM wa.uso_ia);
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS wa.pendientes_eventos; DROP TABLE IF EXISTS wa.uso_ia;")
