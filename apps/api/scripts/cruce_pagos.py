"""Pasada automática (cada ~5 min, desde start.sh, después de leer los correos): cruza las ventas
por cobrar con los avisos del banco y los comprobantes de WhatsApp. El log lleva solo conteos."""

import asyncio
import logging
import sys

sys.path.insert(0, "/app")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")


async def main() -> None:
    from app.db import AsyncSessionLocal
    from app.services.cruce_pagos import pasada

    async with AsyncSessionLocal() as db:
        r = await pasada(db)
        await db.commit()
    if r["pagadas"] or r["confirmadas"]:
        logging.getLogger("cruce_pagos").info("pasada: %s", r)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception:
        logging.getLogger("cruce_pagos").exception("fallo")
