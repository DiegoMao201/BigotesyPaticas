"""Pasada automática de los avisos de pago (cada 5 min, desde start.sh).

Lee los dos correos (solo lectura) y deja los movimientos nuevos de los últimos 2 días en
finance.movimientos_correo. `python3 scripts/pagos_correo.py 90` trae el histórico.
Un fallo del correo no rompe el ciclo. El log lleva solo conteos, nunca contenido.
"""

import asyncio
import logging
import sys

sys.path.insert(0, "/app")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # no anotar cada consulta a Gmail


async def main(dias: int) -> None:
    from app.db import AsyncSessionLocal
    from app.services.pagos_correo import sincronizar

    async with AsyncSessionLocal() as db:
        r = await sincronizar(db, dias=dias)
    if any(c.get("nuevos") for c in r.values()):
        logging.getLogger("pagos_correo").info("pasada: %s", r)


if __name__ == "__main__":
    try:
        asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 2))
    except Exception as e:
        logging.getLogger("pagos_correo").error("fallo: %s", type(e).__name__)
