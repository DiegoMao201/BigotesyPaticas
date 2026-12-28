"""Schema `wa`: conversaciones del agente de WhatsApp (migración 0058)."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.common import Base, UUIDPKMixin


class WaConversacion(UUIDPKMixin, Base):
    __tablename__ = "conversaciones"
    __table_args__ = ({"schema": "wa"},)

    # WhatsApp: el número (573…). Web: "web-<sesión>". Portal: "portal-<customer_id>".
    telefono: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    canal: Mapped[str] = mapped_column(
        String(10), nullable=False, default="whatsapp"
    )  # whatsapp|web|portal
    nombre_perfil: Mapped[str | None] = mapped_column(String(160))
    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("crm.customers.id", ondelete="SET NULL")
    )
    # 'agente' = la atiende el agente; 'humano' = Diego la tomó hasta que la suelte.
    modo: Mapped[str] = mapped_column(String(12), nullable=False, default="agente")
    # Diego escribió desde el celular: el agente se calla hasta esta hora.
    pausado_hasta: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # El agente le dijo al cliente "ya te confirmo": Diego tiene que mirar.
    necesita_humano: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    motivo_humano: Mapped[str | None] = mapped_column(Text)
    datos: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    ultimo_entrante_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ultimo_mensaje_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    no_leidos: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class WaMensaje(UUIDPKMixin, Base):
    __tablename__ = "mensajes"
    __table_args__ = ({"schema": "wa"},)

    conversacion_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("wa.conversaciones.id", ondelete="CASCADE"), nullable=False
    )
    wa_id: Mapped[str | None] = mapped_column(String(160), unique=True)
    direccion: Mapped[str] = mapped_column(String(3), nullable=False)  # in | out
    autor: Mapped[str] = mapped_column(
        String(12), nullable=False
    )  # cliente|agente|diego|admin|sistema
    tipo: Mapped[str] = mapped_column(String(20), nullable=False, default="text")
    texto: Mapped[str | None] = mapped_column(Text)
    media: Mapped[dict | None] = mapped_column(JSONB)
    # recibido | enviado | entregado | leido | fallido | retenido (modo prueba: no salió)
    estado: Mapped[str] = mapped_column(String(20), nullable=False, default="recibido")
    error: Mapped[str | None] = mapped_column(Text)
    correccion: Mapped[str | None] = mapped_column(Text)
    corregido_por: Mapped[str | None] = mapped_column(String(160))
    corregido_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    uso: Mapped[dict | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )


class WaRegla(UUIDPKMixin, Base):
    __tablename__ = "reglas"
    __table_args__ = ({"schema": "wa"},)

    texto: Mapped[str] = mapped_column(Text, nullable=False)
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    origen_mensaje_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("wa.mensajes.id", ondelete="SET NULL")
    )
    creada_por: Mapped[str | None] = mapped_column(String(160))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
