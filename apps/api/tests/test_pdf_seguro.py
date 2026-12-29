"""El PDF no puede abrir archivos del servidor ni direcciones ajenas (28-dic-2026)."""

import re
import zlib

import pytest
from app.services.pdf_seguro import PLANTILLAS, html_a_pdf, permitida
from pydantic import ValidationError


def _contiene(pdf: bytes, buscado: bytes) -> bool:
    for bloque in re.findall(rb"stream\r?\n(.*?)\r?\nendstream", pdf, re.S):
        try:
            if buscado in zlib.decompress(bloque):
                return True
        except zlib.error:
            pass
    return buscado in pdf


def test_solo_direcciones_propias():
    assert permitida("data:image/png;base64,AAAA")
    assert permitida("https://fonts.googleapis.com/css2?family=Inter")
    assert permitida((PLANTILLAS / "assets" / "logo.png").as_uri())
    for mala in (
        "file:///etc/passwd",
        "file:///proc/self/environ",
        PLANTILLAS.as_uri() + "/../config.py",
        PLANTILLAS.as_uri() + "/%2e%2e/config.py",
        "file://otro/etc/passwd",
        "http://169.254.169.254/",
        "http://bp-api:8000/health",
        "https://fonts.googleapis.com.malo.example/x",
        "ftp://x/y",
    ):
        assert not permitida(mala), mala


def test_no_adjunta_archivos_del_servidor(tmp_path):
    secreto = tmp_path / "secreto.txt"
    secreto.write_text("SECRETO-DE-PRUEBA")
    u = secreto.as_uri()
    pdf = html_a_pdf(
        f'<link rel="attachment" href="{u}"><h1><a rel="attachment" href="{u}">x</a><img src="{u}"></h1>'
    )
    assert pdf.startswith(b"%PDF")
    assert not _contiene(pdf, b"SECRETO-DE-PRUEBA")


def test_el_carne_escapa_lo_que_escribe_el_cliente():
    from app.api.v1.portal_pets import _make_jinja_env

    assert _make_jinja_env().from_string("{{ n }}").render(n="<img src=x>") == "&lt;img src=x&gt;"


def test_la_foto_solo_puede_ser_la_subida():
    from app.api.v1.portal_pets import PetUpdate

    assert PetUpdate(photo_url="/media/pets/ab-12.jpg").photo_url == "/media/pets/ab-12.jpg"
    assert PetUpdate(photo_url="").photo_url is None
    for mala in ("http://bp-api:8000/", "/media/../../etc/passwd", "/media/pets/../x.jpg"):
        with pytest.raises(ValidationError):
            PetUpdate(photo_url=mala)
