"""Pasada automática (cada ~5 min, desde start.sh): avisa a quien lo pidió que un favorito volvió
o bajó de precio. Fuera de 9:00-19:00 (Bogotá) no hace nada. El log lleva solo conteos."""

import asyncio
import logging
import sys

sys.path.insert(0, "/app")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")


async def main() -> None:
    from app.services import favoritos, push

    if not favoritos.es_hora():
        return
    from app.db import AsyncSessionLocal

    async with AsyncSessionLocal() as db:
        n = await favoritos.avisar(db)
    # El push sale en segundo plano: hay que esperarlo antes de que el proceso termine.
    await asyncio.gather(*push._tareas, return_exceptions=True)
    if n:
        logging.getLogger("favoritos").info("avisos a %s clientes", n)


if __name__ == "__main__":
    asyncio.run(main())
