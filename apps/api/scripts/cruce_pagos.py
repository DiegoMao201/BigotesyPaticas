"""Pasada automática (cada ~5 min, desde start.sh, después de leer los correos): cruza las ventas
por cobrar con los avisos del banco y los comprobantes de WhatsApp. El log lleva solo conteos."""

import asyncio
import logging
import sys

sys.path.insert(0, "/app")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")


async def contar_a_google(db) -> None:
    """Cobros por enlace que el cruce acaba de atar a su venta y Google aún no conoce."""
    from app.models.portal import PaymentApplication, PortalOrder
    from app.models.sales import Order
    from app.services.ga4 import enviar_purchase_de_venta
    from sqlalchemy import select, text

    filas = await db.execute(
        select(PaymentApplication, PortalOrder, Order)
        .join(PortalOrder, PortalOrder.id == PaymentApplication.portal_order_id)
        .join(Order, Order.id == PaymentApplication.sales_order_id)
        .where(
            PaymentApplication.created_by == "sistema",
            PaymentApplication.purchase_sent_at.is_(None),
            PortalOrder.purchase_sent_at.is_(None),
            PaymentApplication.created_at > text("now() - interval '1 day'"),
        )
    )
    for aplicacion, pago, venta in filas.all():
        await enviar_purchase_de_venta(db, venta, pago, aplicacion=aplicacion)
    await db.commit()


async def main() -> None:
    from app.db import AsyncSessionLocal
    from app.services.clasificar import propagar
    from app.services.cruce_pagos import pasada

    async with AsyncSessionLocal() as db:
        r = await pasada(db)
        await propagar(db)
        await db.commit()
        await contar_a_google(db)
    if (
        r["pagadas"]
        or r["confirmadas"]
        or r["corregidas"]
        or r["amarradas"]
        or any(r["bold"][k] for k in ("pagadas", "corregidas"))
    ):
        logging.getLogger("cruce_pagos").info("pasada: %s", r)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception:
        logging.getLogger("cruce_pagos").exception("fallo")
