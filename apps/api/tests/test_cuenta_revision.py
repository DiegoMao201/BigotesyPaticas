"""La cuenta de revisión se cierra como cualquiera, pero vuelve a servir a los 15 minutos."""

from datetime import UTC, datetime, timedelta

from app.api.v1.portal_codigo import REVISORES, reabrir_revisor
from app.models.crm import Customer


def _cuenta(doc: str, minutos: int) -> Customer:
    cierre = (datetime.now(UTC) - timedelta(minutes=minutos)).isoformat()
    return Customer(
        document_id=doc,
        extra={"prueba": True, "apple_sub": "x", "eliminacion": {"solicitada_en": cierre}},
    )


def test_revisor_vuelve_a_entrar_a_los_15_minutos():
    doc = next(iter(REVISORES))
    c = _cuenta(doc, 16)
    reabrir_revisor(c)
    assert c.extra == {"prueba": True}


def test_revisor_recien_cerrado_sigue_cerrado():
    c = _cuenta(next(iter(REVISORES)), 2)
    reabrir_revisor(c)
    assert "eliminacion" in c.extra


def test_cliente_real_nunca_se_reabre():
    c = _cuenta("42000000", 9999)
    reabrir_revisor(c)
    assert "eliminacion" in c.extra
