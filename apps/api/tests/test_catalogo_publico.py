"""Sin sesión del equipo no salen productos ocultos ni el proveedor (30-dic-2026).

/v1/products le mostraba a cualquiera los 458 productos sin publicar y a quién se le compra cada uno.
"""

import uuid
from types import SimpleNamespace

import pytest
from app.api.v1.products import _no_visible
from app.deps import es_equipo
from app.schemas.catalog import ProductOut


@pytest.fixture(params=[False, True])
def equipo(request):
    marca = es_equipo.set(request.param)
    yield request.param
    es_equipo.reset(marca)


def test_producto_oculto(equipo):
    oculto = SimpleNamespace(deleted_at=None, is_published=False)
    publicado = SimpleNamespace(deleted_at=None, is_published=True)
    borrado = SimpleNamespace(deleted_at="ayer", is_published=True)
    assert _no_visible(oculto) is not equipo
    assert not _no_visible(publicado)
    assert _no_visible(borrado)
    assert _no_visible(None)


def test_proveedor(equipo):
    p = ProductOut.model_construct(supplier_id=uuid.uuid4(), supplier_name="Proveedor X")
    datos = p.model_dump(include={"supplier_id", "supplier_name"}, warnings=False)
    assert all(bool(v) is equipo for v in datos.values())
