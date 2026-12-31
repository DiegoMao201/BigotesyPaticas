"""Portal Service Status — horarios y disponibilidad de despacho."""

from __future__ import annotations

import os
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter

from app.deps import DBSession
from app.services.calendario import CIERRE_TEMPRANO, motivo_cierre, proximo_abierto

router = APIRouter(prefix="/portal/service-status", tags=["portal"])

_TZ = ZoneInfo("America/Bogota")
_DAY_NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
_DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
_MESES = (
    "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre"
).split()


@router.get("")
async def service_status(db: DBSession) -> dict:
    """Retorna el estado del servicio de despacho según horario y día configurados."""
    now_co = datetime.now(_TZ)

    delivery_days = os.getenv(
        "PORTAL_DELIVERY_DAYS",
        "monday,tuesday,wednesday,thursday,friday,saturday",
    ).split(",")
    current_day = _DAY_NAMES[now_co.weekday()]

    hours_start = int(os.getenv("PORTAL_DELIVERY_HOURS_START", "9"))
    hours_end = int(os.getenv("PORTAL_DELIVERY_HOURS_END", "19"))
    min_order = int(os.getenv("PORTAL_MIN_ORDER_AMOUNT", "25000"))
    cities = os.getenv("PORTAL_DELIVERY_CITIES", "Pereira,Dosquebradas").split(",")

    # Festivos, días que Diego cierra desde el admin y cierres tempranos (31-dic-2026): antes
    # un 1 de enero la portada decía "Despachando ahora".
    hoy = now_co.date()
    cierre = await motivo_cierre(db, hoy)
    hours_end = min(hours_end, CIERRE_TEMPRANO.get(hoy, hours_end))

    is_delivery_day = current_day in delivery_days and cierre is None
    is_delivery_hour = hours_start <= now_co.hour < hours_end

    # Mensaje contextual
    message: str | None = None
    if now_co.weekday() == 6:  # Domingo
        message = (
            "Hoy domingo no hacemos entregas. "
            "Haz tu pedido y lo despachamos el lunes a primera hora 🐾"
        )
    elif not is_delivery_day:
        message = (
            "Hoy no es día de despacho. " "Recibimos tu pedido y lo enviamos el próximo día hábil."
        )
    elif not is_delivery_hour:
        if now_co.hour >= hours_end:
            message = (
                "Estamos fuera de horario. "
                f"Recibimos tu pedido y lo enviamos mañana entre las {hours_start}am y {hours_end - 12}pm."
            )
        else:
            message = (
                f"Aún no hemos iniciado despachos. "
                f"Tu pedido saldrá hoy a partir de las {hours_start}am."
            )

    # Estimado de entrega
    if is_delivery_day and is_delivery_hour:
        next_delivery = "hoy mismo" if now_co.hour < 16 else "hoy en la tarde o mañana temprano"
    elif now_co.weekday() == 6:
        next_delivery = "lunes en la mañana"
    else:
        next_delivery = "mañana en el día"

    # El próximo día que de verdad se abre, saltando domingos y festivos.
    if not (is_delivery_day and (is_delivery_hour or now_co.hour < hours_start)):
        abre = await proximo_abierto(db, hoy + timedelta(days=1))
        if abre != hoy + timedelta(days=1):
            dia = f"{_DIAS[abre.weekday()]} {abre.day} de {_MESES[abre.month - 1]}"
            next_delivery = f"{dia} en la mañana"
            message = f"Hoy no hay más despachos. Recibimos tu pedido y lo enviamos el {dia} 🐾"

    return {
        "now_co": now_co.isoformat(),
        "is_delivery_day": is_delivery_day,
        "is_delivery_hour": is_delivery_hour,
        "next_delivery_window": next_delivery,
        "min_order_amount": min_order,
        "delivery_cities": cities,
        "message": message,
    }
