"""¿Abre la tienda ese día? Domingos, festivos de Colombia y los días que Diego cierre.

Diego (29-nov-2026): *"los domingos y festivos no abrimos, y que yo en el admin le diga
qué días no vamos a abrir por algún suceso"*.

Lo usan el agente de WhatsApp (para decir cuándo sale un pedido) y la agenda de
peluquería (compute_slots): un festivo ya no se ofrece para cita en la web ni en el portal.

Festivos: Ley 51 de 1983 ("Ley Emiliani"). Unos son fijos, otros se corren al lunes y
otros dependen de la Pascua.
"""

from __future__ import annotations

from datetime import date, timedelta
from functools import lru_cache

from sqlalchemy import text

_FIJOS = {
    (1, 1): "Año Nuevo",
    (5, 1): "Día del Trabajo",
    (7, 20): "Independencia",
    (8, 7): "Batalla de Boyacá",
    (12, 8): "Inmaculada Concepción",
    (12, 25): "Navidad",
}
_AL_LUNES = {
    (1, 6): "Reyes Magos",
    (3, 19): "San José",
    (6, 29): "San Pedro y San Pablo",
    (8, 15): "Asunción de la Virgen",
    (10, 12): "Día de la Raza",
    (11, 1): "Todos los Santos",
    (11, 11): "Independencia de Cartagena",
}


def _pascua(y: int) -> date:
    """Domingo de Pascua (algoritmo anónimo gregoriano)."""
    a, b, c = y % 19, y // 100, y % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l_ = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l_) // 451
    mes = (h + l_ - 7 * m + 114) // 31
    dia = (h + l_ - 7 * m + 114) % 31 + 1
    return date(y, mes, dia)


def _lunes(d: date) -> date:
    return d + timedelta(days=(7 - d.weekday()) % 7)


@lru_cache(maxsize=32)
def festivos(y: int) -> dict[date, str]:
    out = {date(y, m, d): n for (m, d), n in _FIJOS.items()}
    out.update({_lunes(date(y, m, d)): n for (m, d), n in _AL_LUNES.items()})
    p = _pascua(y)
    out[p - timedelta(days=3)] = "Jueves Santo"
    out[p - timedelta(days=2)] = "Viernes Santo"
    out[_lunes(p + timedelta(days=39))] = "Ascensión del Señor"
    out[_lunes(p + timedelta(days=60))] = "Corpus Christi"
    out[_lunes(p + timedelta(days=68))] = "Sagrado Corazón"
    return dict(sorted(out.items()))


# Días que se abre pero se cierra antes: fecha → hora de cierre (Bogotá).
CIERRE_TEMPRANO = {date(2026, 12, 31): 13}


async def cerrados_por_diego(db) -> dict[date, str]:
    """Los días que Diego marcó cerrados en el admin: [{"fecha": "2026-12-24", "motivo": "…"}]."""
    fila = (
        await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = 'dias_cerrados'"))
    ).scalar()
    out = {}
    for x in fila or []:
        if isinstance(x, dict) and x.get("hasta"):
            continue  # ese día SÍ se abre, solo que hasta más temprano (`cierra_a`)
        try:
            out[date.fromisoformat(x["fecha"])] = x.get("motivo") or "Cerrado"
        except (KeyError, ValueError, TypeError):
            continue
    return out


def hora_especial(d: date, marcados: list | None) -> int | None:
    """La hora a la que se cierra ese día si es antes de lo normal: 13 = "hoy hasta la 1"."""
    for x in marcados or []:
        if isinstance(x, dict) and x.get("fecha") == d.isoformat() and x.get("hasta"):
            return int(x["hasta"])
    return CIERRE_TEMPRANO.get(d)


async def cierra_a(db, d: date) -> int | None:
    """Lo que Diego marcó en el admin ("abrimos solo hasta las…") o `CIERRE_TEMPRANO`."""
    fila = (
        await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = 'dias_cerrados'"))
    ).scalar()
    return hora_especial(d, fila)


async def motivo_cierre(db, d: date, extra: dict[date, str] | None = None) -> str | None:
    """None si abre; si no, por qué está cerrado."""
    extra = extra if extra is not None else await cerrados_por_diego(db)
    if d in extra:
        return extra[d]
    if d in festivos(d.year):
        return f"festivo ({festivos(d.year)[d]})"
    if d.weekday() == 6:
        return "domingo"
    return None


async def proximo_abierto(db, desde: date) -> date:
    extra = await cerrados_por_diego(db)
    d = desde
    for _ in range(30):
        if await motivo_cierre(db, d, extra) is None:
            return d
        d += timedelta(days=1)
    return d


async def cierres_proximos(db, desde: date, dias: int = 21) -> list[tuple[date, str]]:
    extra = await cerrados_por_diego(db)
    out = []
    for n in range(dias):
        d = desde + timedelta(days=n)
        m = await motivo_cierre(db, d, extra)
        if m and m != "domingo":
            out.append((d, m))
    return out
