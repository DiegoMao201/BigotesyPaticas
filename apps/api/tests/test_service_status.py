"""La portada no puede decir "Despachando ahora" en festivo ni después de un cierre temprano."""

import asyncio
from datetime import datetime

import pytest
from app.api.v1 import portal_service_status as st


class _Res:
    def scalar(self):
        return None


class _DB:
    async def execute(self, *a, **k):
        return _Res()


@pytest.mark.parametrize(
    "ahora, despacha, ventana",
    [
        ("2026-12-31T12:30", True, "hoy mismo"),
        ("2026-12-31T13:05", False, "sábado 2 de enero en la mañana"),
        ("2027-01-01T11:00", False, "mañana en el día"),
        ("2027-01-02T11:00", True, "hoy mismo"),
        ("2027-01-03T11:00", False, "lunes en la mañana"),
        ("2027-01-05T20:00", False, "mañana en el día"),
        ("2027-01-10T11:00", False, "martes 12 de enero en la mañana"),
    ],
)
def test_estado(monkeypatch, ahora, despacha, ventana):
    class _Reloj(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.fromisoformat(ahora).replace(tzinfo=tz)

    monkeypatch.setattr(st, "datetime", _Reloj)
    r = asyncio.run(st.service_status(_DB()))
    assert (r["is_delivery_day"] and r["is_delivery_hour"]) is despacha
    assert r["next_delivery_window"] == ventana
