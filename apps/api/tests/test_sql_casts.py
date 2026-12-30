"""`:dato::tipo` no es un parámetro para SQLAlchemy: la consulta falla siempre. Va CAST(:dato AS tipo)."""

import re
from pathlib import Path


def test_ningun_parametro_con_dos_puntos_dobles():
    app = Path(__file__).parents[1] / "app"
    malos = [
        f"{f.name}:{i}"
        for f in app.rglob("*.py")
        for i, linea in enumerate(f.read_text().splitlines(), 1)
        if re.search(r"(?<![:\w]):[a-z_]\w*::[a-z]", linea)
    ]
    assert not malos, malos
