"""Cambiar la clave no daña los enlaces de calificación ya enviados (29-dic-2026)."""

from app.services import correo_satisfaccion as cs


def test_enlaces_de_antes_del_cambio(monkeypatch):
    viejo = cs._firma("pedido-1", "clave-de-antes")
    assert cs.token_valido("pedido-1", cs.token("pedido-1"))
    assert not cs.token_valido("pedido-1", viejo)
    monkeypatch.setenv("CALIFICAR_SECRETO_ANTERIOR", "clave-de-antes")
    assert cs.token_valido("pedido-1", viejo)
    assert not cs.token_valido("pedido-2", viejo)
    assert not cs.token_valido("pedido-1", "")
    assert not cs.token_valido("pedido-1", "ñ")
