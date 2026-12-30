"""Carné de la mascota: foto derecha, teléfono para quien la encuentre y una sola hoja."""

import asyncio
import io
import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from app.api.v1 import portal_pets
from app.services import pdf_seguro
from PIL import Image
from weasyprint import HTML


@pytest.mark.parametrize(
    ("escrito", "marcar", "leer"),
    [
        ("3001234567", "+573001234567", "300 123 4567"),
        ("+57 300 123 4567", "+573001234567", "300 123 4567"),
        ("", "", ""),
        (None, "", ""),
        ("123", "", ""),
    ],
)
def test_telefono(escrito, marcar, leer):
    assert portal_pets._telefono_carnet(escrito) == (marcar, leer)


class _DB:
    async def commit(self): ...
    async def refresh(self, _): ...


class _Archivo:
    content_type = "image/jpeg"

    def __init__(self, datos):
        self.datos = datos

    async def read(self):
        return self.datos


def test_la_foto_acostada_queda_derecha(monkeypatch, tmp_path):
    """El celular guarda 40x20 con la nota "girar": debe quedar de 20x40."""
    exif = Image.Exif()
    exif[0x0112] = 6
    buf = io.BytesIO()
    Image.new("RGB", (40, 20), "red").save(buf, format="JPEG", exif=exif)
    pet = SimpleNamespace(photo_url=None, thumb_url=None)

    async def _propia(*_):
        return pet

    monkeypatch.setattr(portal_pets, "_get_own_pet", _propia)
    monkeypatch.setattr(portal_pets, "_pet_out", lambda p: p)
    monkeypatch.setattr(portal_pets, "_UPLOAD_DIR", tmp_path)
    pid = uuid.uuid4()
    subir = next(
        r.endpoint for r in portal_pets.router.routes if r.path.endswith("/{pet_id}/photo")
    )
    asyncio.run(subir(pid, file=_Archivo(buf.getvalue()), db=_DB(), customer=None))
    with Image.open(tmp_path / f"pets/{pid}.jpg") as img:
        assert img.size == (20, 40)


@pytest.mark.parametrize("vacunas", [0, 12])
def test_el_carnet_cabe_en_una_hoja(monkeypatch, vacunas):
    hoy = date.today()
    regs = [
        SimpleNamespace(
            name=f"Vacuna con nombre largo {i} <b>", record_type=t,
            applied_at=hoy, next_due_at=hoy + timedelta(days=i * 20 - 40),
        )
        for t in ("vacuna", "desparasitacion")
        for i in range(vacunas)
    ]  # fmt: skip
    pet = SimpleNamespace(
        id=uuid.uuid4(), name="Bartolomé de las Casas Tercero", species="gato", breed="criollo",
        birth_date=date(2015, 1, 31), weight_kg=4.5, food_brand="Un alimento de nombre muy largo",
        food_freq_days=None, color_theme="teal", photo_url=None, health_records=regs,
    )  # fmt: skip

    async def _propia(*_):
        return pet

    monkeypatch.setattr(portal_pets, "_get_own_pet", _propia)
    hojas = []

    def _contar(html):
        doc = HTML(string=html, base_url=pdf_seguro.PLANTILLAS.as_uri() + "/").render()
        hojas.append(len(doc.pages))
        return b"%PDF"

    monkeypatch.setattr(pdf_seguro, "html_a_pdf", _contar)
    cliente = SimpleNamespace(full_name="ana pérez", phone="3001234567")
    asyncio.run(portal_pets.carnet_pdf(pet.id, db=None, customer=cliente))
    assert hojas == [1]
