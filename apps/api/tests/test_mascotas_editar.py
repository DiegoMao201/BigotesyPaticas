"""Editar la ficha de la mascota (1-ene-2027): lo que se acepta y lo que no."""

from datetime import date, timedelta

import pytest
from app.api.v1.portal_pets import HealthRecordIn, PetUpdate
from pydantic import ValidationError


@pytest.mark.parametrize(
    "malo",
    [
        {"name": "   "},
        {"birth_date": "ayer"},
        {"birth_date": str(date.today() + timedelta(days=30))},
        {"weight_kg": 4500},
        {"breed": "x" * 101},
    ],
)
def test_no_se_guarda_lo_imposible(malo):
    with pytest.raises(ValidationError):
        PetUpdate(**malo)


def test_los_campos_se_pueden_vaciar():
    p = PetUpdate(name=" Olaf ", birth_date="", breed="", weight_kg=None)
    assert p.name == "Olaf" and p.birth_date is None and p.weight_kg is None


def test_registro_de_salud():
    assert (
        HealthRecordIn(record_type="vacuna", name="Rabia", applied_at="2026-06-15").next_due_at
        is None
    )
    with pytest.raises(ValidationError):
        HealthRecordIn(record_type="inventado", name="Rabia", applied_at="2026-06-15")
