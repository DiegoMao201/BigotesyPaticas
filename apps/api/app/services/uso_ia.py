"""Cuánto cuesta cada llamada a Claude, medido con los tokens que devuelve la API (30-nov-2026).

Precios por millón de tokens, copiados de platform.claude.com/docs/en/about-claude/pricing
el 30-nov-2026. Haiku 5.5 tiene dos tarifas: hasta 100.000 tokens de prompt y por encima
(cuenta toda la entrada, incluida la caché). Si Anthropic cambia precios, se cambian aquí.
"""

from __future__ import annotations

import logging
import uuid

from sqlalchemy import text

log = logging.getLogger(__name__)

# entrada, salida, caché leída, caché escrita (5 min)
PRECIOS = {
    "claude-haiku-5-5": (0.10, 0.50, 0.01, 0.125),
    "claude-haiku-5-5>100k": (0.50, 2.50, 0.05, 0.625),
    "claude-sonnet-5-5": (2.00, 10.00, 0.10, 2.50),
}


def costo(
    modelo: str, entrada: int, salida: int, cache_lee: int = 0, cache_escribe: int = 0
) -> float:
    clave = modelo
    if modelo == "claude-haiku-5-5" and entrada + cache_lee + cache_escribe > 100_000:
        clave = "claude-haiku-5-5>100k"
    pe, ps, pl, pw = PRECIOS.get(
        clave, PRECIOS["claude-sonnet-5-5"]
    )  # desconocido: el caro, nunca subestimar
    return (entrada * pe + salida * ps + cache_lee * pl + cache_escribe * pw) / 1e6


async def anotar(tarea: str, modelo: str, usage, conversacion_id: uuid.UUID | None = None) -> float:
    """Guarda una llamada en su propia sesión: aunque el turno que la hizo se deshaga
    (rollback), lo que se gastó queda contado. Medir nunca tumba la respuesta al cliente."""
    from app.db import AsyncSessionLocal

    e = usage.input_tokens or 0
    s = usage.output_tokens or 0
    lee = getattr(usage, "cache_read_input_tokens", 0) or 0
    esc = getattr(usage, "cache_creation_input_tokens", 0) or 0
    usd = costo(modelo, e, s, lee, esc)
    try:
        async with AsyncSessionLocal() as db:
            await db.execute(
                text(
                    "INSERT INTO wa.uso_ia (tarea, conversacion_id, modelo, entrada, salida, cache_lee, cache_escribe, usd) "
                    "VALUES (:t, :c, :m, :e, :s, :l, :w, :u)"
                ),
                {
                    "t": tarea[:20],
                    "c": conversacion_id,
                    "m": modelo,
                    "e": e,
                    "s": s,
                    "l": lee,
                    "w": esc,
                    "u": usd,
                },
            )
            await db.commit()
    except Exception:
        log.exception("USO IA · no se pudo anotar")
    return usd
