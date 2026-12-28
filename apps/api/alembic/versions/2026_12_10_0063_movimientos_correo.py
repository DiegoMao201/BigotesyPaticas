"""Movimientos de dinero leídos de los avisos de pago que llegan al correo (10-dic-2026).

Diego: "cada vez que llegue un correo de notificación de pago necesito ver qué me pagan
y qué pago cada día, con un total por día y filtros, de los dos correos".

Una fila por aviso de banco/billetera/pasarela. `duplicado_de` evita contar dos veces la misma
plata cuando llegan dos correos del mismo pago (p. ej. PSE + comprobante del comercio).
"""

from alembic import op

revision = "0063_movimientos_correo"
down_revision = "0062_sombra_catalogo"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS finance.movimientos_correo (
            id            bigserial PRIMARY KEY,
            cuenta        varchar(20)  NOT NULL,            -- negocio | personal
            gmail_id      varchar(40)  NOT NULL UNIQUE,
            fuente        varchar(40)  NOT NULL,            -- Bancolombia, Nequi, PSE, Bold...
            direccion     varchar(10)  NOT NULL,            -- entra | sale
            monto         numeric(14,2) NOT NULL,
            fecha         timestamp    NOT NULL,            -- hora Bogotá (naive)
            contraparte   varchar(200),
            descripcion   varchar(300),
            referencia    varchar(80),
            asunto        varchar(300),
            duplicado_de  bigint REFERENCES finance.movimientos_correo(id),
            oculto        boolean      NOT NULL DEFAULT false,
            creado        timestamp    NOT NULL DEFAULT now()
        )
    """)
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_movcorreo_fecha ON finance.movimientos_correo (fecha)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS finance.movimientos_correo;")
