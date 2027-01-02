"""«Marcar entregado» manda el correo de gracias con las estrellas por producto."""

import asyncio
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from app.api.v1 import admin_portal as ap


@pytest.mark.parametrize(("nuevo", "correos"), [("delivered", 1), ("in_transit", 0)])
def test_boton_marcar_entregado(monkeypatch, nuevo, correos):
    pedido = SimpleNamespace(
        workflow_status="in_transit" if nuevo == "delivered" else "ready_for_delivery",
        origen="portal",
        shipping_mode="local",
        internal_notes=None,
    )
    db = MagicMock(commit=AsyncMock())
    db.execute = AsyncMock(return_value=SimpleNamespace(scalar_one_or_none=lambda: pedido))
    for f in ("credit_loyalty_points", "process_referral_reward", "enviar_purchase", "_log"):
        monkeypatch.setattr(ap, f, AsyncMock())
    monkeypatch.setattr(ap, "queue_customer_notification", AsyncMock(return_value=None))
    enviar = AsyncMock()
    monkeypatch.setattr(ap.correo_satisfaccion, "enviar", enviar)
    datos = ap.ChangeWorkflowPayload(new_status=nuevo)
    r = asyncio.run(ap.change_workflow_status(uuid.uuid4(), datos, db))
    assert r["workflow_status"] == nuevo
    assert enviar.await_count == correos
