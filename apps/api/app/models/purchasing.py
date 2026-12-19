"""Modelos del bounded context `purchasing` (Compras a proveedores)."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.common import (
    AuditMixin,
    Base,
    TimestampMixin,
    UUIDPKMixin,
)


class Purchase(UUIDPKMixin, TimestampMixin, AuditMixin, Base):
    """Orden / factura de compra a proveedor."""

    __tablename__ = "purchases"
    __table_args__ = (
        CheckConstraint(
            "payment_status IN ('pagada','pendiente')", name="ck_purchases_payment_status"
        ),
        {"schema": "purchasing"},
    )

    # Número de referencia / folio (ej: número de factura DIAN)
    folio: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)

    # Proveedor (snapshot + FK opcional a tabla suppliers)
    supplier_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True, index=True
    )
    supplier_name: Mapped[str] = mapped_column(String(200), nullable=False)

    # Estado: draft, confirmed, received, cancelled
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="received", index=True)

    # Totales
    subtotal: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    tax_amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    total: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)

    # Pago: efectivo | transferencia | credito_15 | credito_30 (validado en el
    # schema Pydantic de la API, ver PurchaseCreate).
    payment_method: Mapped[str] = mapped_column(String(40), nullable=False, default="efectivo")
    payment_reference: Mapped[str | None] = mapped_column(String(120), nullable=True)

    # Cartera con proveedores: 'pagada' (efectivo/transferencia, o crédito ya
    # saldado) | 'pendiente' (crédito por pagar). due_date se calcula al crear
    # la compra a partir de purchased_at + 15/30 días según payment_method.
    payment_status: Mapped[str] = mapped_column(String(20), nullable=False, default="pagada")
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Notas / observaciones
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Fecha de la factura / compra
    purchased_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )

    # Relación con ítems
    items: Mapped[list[PurchaseItem]] = relationship(
        "PurchaseItem",
        back_populates="purchase",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class PurchaseItem(UUIDPKMixin, TimestampMixin, Base):
    """Línea de producto dentro de una compra."""

    __tablename__ = "purchase_items"
    __table_args__ = ({"schema": "purchasing"},)

    purchase_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("purchasing.purchases.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # FK a catálogo (nullable: podría ser un producto no catalogado)
    product_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("catalog.products.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )

    # Snapshots en el momento de la compra
    sku_proveedor: Mapped[str | None] = mapped_column(String(80), nullable=True)
    sku_interno: Mapped[str | None] = mapped_column(String(80), nullable=True)
    product_name: Mapped[str] = mapped_column(String(300), nullable=False)

    # Cantidades y costos
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    factor_pack: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    unit_cost: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False)
    tax_pct: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False, default=0)
    total_cost: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False)
    # Unidades que llegaron y se contaron al recibir; None = las de la factura (19-dic-2026)
    received_units: Mapped[int | None] = mapped_column(Integer, nullable=True)

    # Relación inversa
    purchase: Mapped[Purchase] = relationship("Purchase", back_populates="items")


class Supplier(UUIDPKMixin, TimestampMixin, AuditMixin, Base):
    """Proveedor (maestro). Crear inline desde Compras o desde /suppliers."""

    __tablename__ = "suppliers"
    __table_args__ = (
        UniqueConstraint("nit", name="uq_suppliers_nit"),
        {"schema": "purchasing"},
    )

    nit: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    email: Mapped[str | None] = mapped_column(String(200), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    address: Mapped[str | None] = mapped_column(Text, nullable=True)
    contact_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    payment_terms_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)


class SupplierSkuMap(UUIDPKMixin, TimestampMixin, Base):
    """Memoria SKU proveedor → producto interno (para auto-match en parser XML)."""

    __tablename__ = "supplier_sku_map"
    __table_args__ = (
        UniqueConstraint("supplier_id", "sku_proveedor", name="uq_supplier_sku"),
        {"schema": "purchasing"},
    )

    supplier_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("purchasing.suppliers.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    sku_proveedor: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    product_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("catalog.products.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    factor_pack: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    last_unit_cost: Mapped[float | None] = mapped_column(Numeric(14, 2), nullable=True)
    last_tax_pct: Mapped[float | None] = mapped_column(Numeric(5, 2), nullable=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
