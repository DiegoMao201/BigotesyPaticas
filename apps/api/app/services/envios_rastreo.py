"""Seguimiento automático de las guías nacionales (1-ene-2027).

Traído de Ferreinox, donde ya corre con guías reales: cada hora se le pregunta a Envia por
cada guía viva. Si el estado cambió, el pedido avanza solo, al cliente le llega el aviso a la
app y al correo cuando lo recogen, cuando sale a reparto y cuando llega, y a la tienda le
llega una alerta si hay un problema (dirección mala, devuelto, perdido).

Envia también puede avisar por webhook, pero un aviso se pierde y hay que registrarlo en su
panel: con preguntar cada hora alcanza para los envíos de la tienda.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime

from sqlalchemy import select

from app.models.portal import ActivityLog, PortalOrder, Shipment
from app.services import correos_envio, envia

log = logging.getLogger(__name__)
INTERVALO_S = 3600

#: Estados del catálogo de Envia («Track Shipments») → (grupo, lo que lee el cliente).
#: El grupo decide qué se hace: «camino» y «entregado» mueven el pedido; «problema» avisa a la tienda.
ESTADOS: dict[str, tuple[str, str]] = {
    "created": ("creado", "Guía creada, esperando que la transportadora la recoja"),
    "pending": ("creado", "Pendiente de recogida"),
    "out for pickup": ("creado", "La transportadora va a recogerlo"),
    "picked up": ("camino", "Recogido por la transportadora"),
    "shipped": ("camino", "En camino"),
    "in transit": ("camino", "En camino"),
    "information": ("camino", "En camino"),
    "out for delivery": ("camino", "En reparto: llega hoy"),
    "redirected": ("camino", "Redirigido a otra dirección"),
    "partially shipped": ("camino", "Despachado en parte"),
    "delivered": ("entregado", "Entregado"),
    "canceled": ("cancelado", "Guía cancelada"),
    "cancelled": ("cancelado", "Guía cancelada"),
    "partially delivered": ("problema", "Entregado en parte"),
    "lost": ("problema", "Perdido por la transportadora"),
    "returned": ("problema", "Devuelto"),
    "return problem": ("problema", "Problema con la devolución"),
    "delivered at origin": ("problema", "Devuelto a la tienda"),
    "pickup at office": ("problema", "Para reclamar en la oficina de la transportadora"),
    "damaged": ("problema", "Dañado en el transporte"),
    "1 delivery attempt": ("problema", "Primer intento de entrega fallido"),
    "2 delivery attempts": ("problema", "Segundo intento de entrega fallido"),
    "3 delivery attempts": ("problema", "Tercer intento de entrega fallido"),
    "delivery attempt": ("problema", "Intento de entrega fallido"),
    "address error": ("problema", "Error en la dirección"),
    "undeliverable": ("problema", "No se pudo entregar"),
    "delayed": ("problema", "Retrasado"),
    "rejected": ("problema", "Rechazado por quien recibe"),
    "1 pickup attempt": ("problema", "La transportadora no pudo recogerlo"),
}

#: Problemas que el cliente puede resolver y por eso también se le cuentan a él.
_AVISAR_CLIENTE = ("pickup at office", "address error", "delivery attempt")


def leer_estado(estado: str | None) -> tuple[str, str]:
    e = (estado or "").strip()
    return ESTADOS.get(e.lower(), ("camino", e or "Sin novedad"))


def _eventos(d: dict) -> list[dict]:
    return [
        {
            "fecha": e.get("date") or e.get("datetime") or e.get("createdAt") or e.get("timestamp"),
            "estado": e.get("description") or e.get("event") or e.get("status"),
            "lugar": e.get("location") or e.get("city"),
        }
        for e in (d.get("eventHistory") or d.get("events") or [])
    ][:50]


async def actualizar(db, guia: Shipment, order: PortalOrder) -> bool:
    """Pregunta por una guía y aplica el cambio. True si el estado cambió. Hace commit."""
    # La API corre con varios procesos y cada uno tiene su bucle: sin candado, los cuatro
    # verían el mismo cambio y el cliente recibiría cuatro avisos y cuatro correos.
    await db.refresh(guia, with_for_update=True)
    await db.refresh(order, with_for_update=True)
    datos = await envia.rastrear([guia.tracking_number])
    d = datos[0] if datos else {}
    nuevo = str(d.get("status") or "").strip()[:60]
    if ev := _eventos(d):
        guia.events = ev
    if not nuevo or nuevo.lower() == (guia.status or "").lower():
        await db.commit()
        return False

    guia.status, guia.status_at = nuevo, datetime.now(UTC)
    grupo, texto = leer_estado(nuevo)
    clave = nuevo.lower()
    antes = order.workflow_status or "received"
    salio = entregado = False
    ahora = datetime.now(UTC)
    if grupo == "camino" and antes in ("invoiced", "in_preparation", "ready_for_delivery"):
        order.workflow_status, order.last_status_change_at = "in_transit", ahora
        salio = True
    elif grupo == "entregado" and antes in (
        "invoiced",
        "in_preparation",
        "ready_for_delivery",
        "in_transit",
    ):
        from app.services import correo_satisfaccion
        from app.services.ga4 import enviar_purchase
        from app.services.portal_order_actions import credit_loyalty_points, process_referral_reward

        # Lo mismo que hace el botón «Marcar entregado»; las cuatro cosas son idempotentes.
        order.workflow_status, order.last_status_change_at = "delivered", ahora
        order.status, order.delivered_at = "delivered", ahora
        order.delivery_notes = order.delivery_notes or "Entrega confirmada por la transportadora"
        await credit_loyalty_points(order, db)
        await process_referral_reward(order, db)
        await enviar_purchase(db, order)
        await correo_satisfaccion.enviar(db, order)
        entregado = True
    db.add(
        ActivityLog(
            entity_type="order",
            entity_id=order.id,
            action="status_changed",
            actor_type="system",
            actor_name=envia.NOMBRES.get(guia.carrier, guia.carrier),
            notes=texto,
            visible_to_customer=True,
        )
    )

    from app.api.v1.portal_notifications import notify_admins, notify_customer

    ref = order.order_reference or str(order.id)[:8].upper()
    titulo = None
    if entregado:
        titulo = "Tu pedido llegó"
    elif clave == "out for delivery":
        titulo = "Tu pedido llega hoy"
    elif salio:
        titulo = "Tu pedido va en camino"
    elif grupo == "problema" and any(x in clave for x in _AVISAR_CLIENTE):
        titulo = "Novedad con tu envío"
    if titulo:
        await notify_customer(
            db,
            order.customer_id,
            notif_type="order_update",
            title=titulo,
            body=f"{texto} · guía {guia.tracking_number}",
            data={"order_id": str(order.id)},
        )
    if grupo == "problema":
        await notify_admins(
            db,
            notif_type="order_update",
            title=f"⚠️ Envío {ref}: {texto}",
            body=f"Guía {guia.tracking_number}. Llama al cliente y revísala en Envia.com.",
            data={"order_id": str(order.id), "customer_id": str(order.customer_id)},
        )
    await db.commit()
    if titulo:
        await correos_envio.novedad(order, guia, titulo, texto)
    return True


async def refrescar_vivas() -> dict:
    """Una pasada por las guías sin entregar ni cancelar."""
    from app.db import AsyncSessionLocal

    r = {"guias": 0, "cambios": 0, "errores": 0}
    async with AsyncSessionLocal() as db:
        ids = (
            (
                await db.execute(
                    select(Shipment.id)
                    .join(PortalOrder, PortalOrder.id == Shipment.portal_order_id)
                    .where(
                        Shipment.cancelled_at.is_(None),
                        Shipment.tracking_number.isnot(None),
                        PortalOrder.workflow_status.notin_(("delivered", "cancelled", "returned")),
                    )
                    .order_by(Shipment.created_at.desc())
                    .limit(50)
                )
            )
            .scalars()
            .all()
        )
    for gid in ids:
        r["guias"] += 1
        try:  # una sesión por guía: la que falle no arrastra a las demás
            async with AsyncSessionLocal() as db:
                guia = await db.get(Shipment, gid, with_for_update={"skip_locked": True})
                if guia is None:  # otro proceso ya la está consultando
                    continue
                order = await db.get(PortalOrder, guia.portal_order_id)
                r["cambios"] += await actualizar(db, guia, order)
        except Exception:
            r["errores"] += 1
            log.exception("ENVIA · falló el rastreo de la guía %s", gid)
    return r


async def bucle() -> None:
    await asyncio.sleep(120)
    while True:
        try:
            r = await refrescar_vivas()
            if r["guias"]:
                log.info("ENVIA · rastreo: %s", r)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("ENVIA · el rastreo falló; se reintenta en una hora")
        await asyncio.sleep(INTERVALO_S)
