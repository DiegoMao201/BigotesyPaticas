"""Accesos de colaboradores al admin, ligados a su ficha de nómina, con bitácora (14-dic-2026).

Diego: "dame usuario y contraseña para pasársela por WhatsApp desde su perfil de nómina, y así
cada colaborador queda con logs y con todo controlado desde el admin".

- `auth.users.employee_id`: el usuario del admin de cada empleado (uno por empleado).
- `finance.employees.telefono`: para mandarle el acceso por WhatsApp.
- `auth.actividad`: cada ingreso, clave errada y cada acción que cambia algo (POST/PUT/PATCH/DELETE),
  con su resultado: 403 = intentó algo que no tiene permitido.
"""

from alembic import op

revision = "0064_accesos_colaboradores"
down_revision = "0063_movimientos_correo"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE finance.employees ADD COLUMN IF NOT EXISTS telefono varchar(20)")
    op.execute(
        "ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS employee_id uuid "
        "REFERENCES finance.employees(id) ON DELETE SET NULL"
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_employee ON auth.users (employee_id) "
        "WHERE employee_id IS NOT NULL"
    )
    op.execute("""
        CREATE TABLE IF NOT EXISTS auth.actividad (
            id       bigserial PRIMARY KEY,
            user_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
            accion   varchar(120) NOT NULL,
            metodo   varchar(8),
            ruta     varchar(300),
            estado   integer,
            ip       varchar(64),
            creado   timestamptz NOT NULL DEFAULT now()
        )
    """)
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_actividad_user ON auth.actividad (user_id, creado DESC)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS auth.actividad")
    op.execute("DROP INDEX IF EXISTS auth.uq_users_employee")
    op.execute("ALTER TABLE auth.users DROP COLUMN IF EXISTS employee_id")
    op.execute("ALTER TABLE finance.employees DROP COLUMN IF EXISTS telefono")
