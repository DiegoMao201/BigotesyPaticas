"""Google en el tablero del admin (29-dic-2026).

Search Console, GA4, la ficha de Google y Merchant. Los números los trae un script desde el
Mac de Diego (`tablero_google.py`), que es donde vive el permiso de Google: el servidor nunca
guarda esa credencial, solo recibe lo ya consultado.

- `google_dia`: una fila por día y fuente (`gsc`, `ga4`, `ficha`, `merchant`).
- `google_tabla`: tablas completas que no son por día (consultas, páginas, términos de la
  ficha, reseñas, estado de Merchant y de la última corrida).
"""

from alembic import op

revision = "0071_google_tablero"
down_revision = "0070_visitas_portal"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS analytics.google_dia (
        dia date NOT NULL,
        fuente varchar(12) NOT NULL,
        datos jsonb NOT NULL,
        PRIMARY KEY (dia, fuente)
    );
    CREATE TABLE IF NOT EXISTS analytics.google_tabla (
        clave varchar(40) PRIMARY KEY,
        datos jsonb NOT NULL,
        actualizado_at timestamptz NOT NULL DEFAULT now()
    );
    """)


def downgrade() -> None:
    op.execute(
        "DROP TABLE IF EXISTS analytics.google_tabla; DROP TABLE IF EXISTS analytics.google_dia;"
    )
