"""Schemas Pydantic v2 — sales."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_serializer

from app.deps import sin_costo


class OrderItemIn(BaseModel):
    product_id: uuid.UUID
    quantity: int = Field(gt=0)
    unit_price: Decimal | None = None  # si no se da, toma price del producto
    discount: Decimal = Decimal("0")


class PaymentIn(BaseModel):
    method: str = Field(min_length=1, max_length=40)
    amount: Decimal = Field(gt=0)
    reference: str | None = None
    notes: str | None = None


class OrderCreate(BaseModel):
    customer_id: uuid.UUID | None = None
    channel: str = "POS_NEW"
    items: list[OrderItemIn] = Field(min_length=1)
    payments: list[PaymentIn] = []
    shipping_total: Decimal = Decimal("0")
    notes: str | None = None
    occurred_at: datetime | None = None  # si None → now()
    # Bono de bienvenida PRIMERAPATA: se canjea con el correo del suscriptor
    # (ver app/services/bono_bienvenida.py).
    bono_email: str | None = None


class OrderItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    product_id: uuid.UUID
    sku_snapshot: str
    name_snapshot: str
    quantity: int
    unit_price: Decimal
    unit_cost: Decimal
    discount: Decimal
    line_total: Decimal

    @field_serializer("unit_cost")
    def _ocultar_costo(self, v):
        return sin_costo(v)


class PaymentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    method: str
    amount: Decimal
    received_at: datetime
    reference: str | None = None


class OrderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    order_number: str
    channel: str
    status: str
    customer_id: uuid.UUID | None = None
    customer_name: str | None = None
    customer_phone: str | None = None
    # Diego (5-oct-2026): "ver el número del documento no me dice nada si no puedo
    # ver el cliente, quién me compró, su dirección, su teléfono". Un listado de
    # ventas donde solo se ve BP-20261005-0007 obliga a abrir cada una para saber
    # de qué se trata, y así no se puede leer el día de un vistazo.
    customer_address: str | None = None
    customer_city: str | None = None
    subtotal: Decimal
    discount_total: Decimal
    tax_total: Decimal
    shipping_total: Decimal
    grand_total: Decimal
    paid_amount: Decimal
    balance_due: Decimal
    payment_status: str
    payment_method: str | None = None
    occurred_at: datetime
    notes: str | None = None
    items: list[OrderItemOut] = []
    payments: list[PaymentOut] = []
    metadata_: dict | None = Field(default=None, exclude=True)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def bono(self) -> dict | None:
        """Bono de bienvenida aplicado a la venta, aparte de los descuentos de línea."""
        return (self.metadata_ or {}).get("bono")

    @computed_field  # type: ignore[prop-decorator]
    @property
    def ingreso_adicional(self) -> dict | None:
        """Lo que el cliente pagó de más en esta venta: {valor, concepto, fecha}."""
        return (self.metadata_ or {}).get("ingreso_adicional")

    @computed_field  # type: ignore[prop-decorator]
    @property
    def bold(self) -> dict | None:
        """El cobro de Bold (datáfono o en línea) de esta venta (services/cruce_bold.py)."""
        b = (self.metadata_ or {}).get("bold")
        return {k: v for k, v in b.items() if k != "antes"} if b else None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def cruce(self) -> dict | None:
        """El pago que el sistema encontró para esta venta (services/cruce_pagos.py)."""
        c = (self.metadata_ or {}).get("cruce")
        return {k: v for k, v in c.items() if k not in ("claves", "antes")} if c else None
