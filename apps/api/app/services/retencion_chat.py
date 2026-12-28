"""Retención del chat de Don Bigotes (web y app): 12 meses, luego se borra solo.

Lo dice la política de privacidad v3 (27-dic-2026). WhatsApp no entra aquí: esas
conversaciones son el historial de ventas de la tienda y las reglas de Angela.
Al cerrar la cuenta, el chat de la app se borra de inmediato.
"""

from __future__ import annotations

import asyncio
import logging
import uuid

from sqlalchemy import text

from app.db import AsyncSessionLocal

log = logging.getLogger(__name__)

RETENCION_MESES = 12

_PURGA = f"""
    WITH viejas AS (
        DELETE FROM wa.mensajes m USING wa.conversaciones c
        WHERE m.conversacion_id = c.id AND c.canal IN ('web', 'portal')
          AND m.created_at < now() - interval '{RETENCION_MESES} months'
        RETURNING m.id)
    SELECT count(*) FROM viejas"""

_VACIAS = f"""
    DELETE FROM wa.conversaciones c
    WHERE c.canal IN ('web', 'portal')
      AND coalesce(c.ultimo_mensaje_at, c.created_at) < now() - interval '{RETENCION_MESES} months'
      AND NOT EXISTS (SELECT 1 FROM wa.mensajes m WHERE m.conversacion_id = c.id)"""


async def purgar(db) -> tuple[int, int]:
    mensajes = (await db.execute(text(_PURGA))).scalar_one()
    convs = (await db.execute(text(_VACIAS))).rowcount
    return mensajes, convs


async def borrar_chat_de_cliente(db, customer_id: uuid.UUID) -> None:
    """Cuenta cerrada: su chat de la app se va con ella (los mensajes caen en cascada)."""
    await db.execute(
        text("DELETE FROM wa.conversaciones WHERE canal = 'portal' AND customer_id = :c"),
        {"c": customer_id},
    )


async def bucle() -> None:
    await asyncio.sleep(600)
    while True:
        try:
            async with AsyncSessionLocal() as db:
                if (
                    await db.execute(
                        text("SELECT pg_try_advisory_xact_lock(hashtext('retencion:chat'))")
                    )
                ).scalar():
                    m, c = await purgar(db)
                    await db.commit()
                    if m or c:
                        log.info(
                            "retención chat: %s mensajes y %s conversaciones de más de %s meses",
                            m,
                            c,
                            RETENCION_MESES,
                        )
        except Exception:
            log.exception("retención chat falló")
        await asyncio.sleep(24 * 3600)
