"""Bitácora de lo que hace cada usuario del admin (14-dic-2026).

Se anota: cada ingreso, cada clave errada y cada petición que cambia algo (POST/PUT/PATCH/DELETE).
Las consultas (GET) no: serían miles y no cambian nada. Un 403 queda como "intentó … (no permitido)".
Nunca rompe la petición: si anotar falla, se registra en el log y sigue.
"""

from __future__ import annotations

import re
import uuid

import structlog
from sqlalchemy import text

from app.db import AsyncSessionLocal
from app.security import decode_token

log = structlog.get_logger("actividad")

# (método, patrón de ruta, qué hizo) — la primera que coincide gana
_ACCIONES: list[tuple[str, str, str]] = [
    ("POST", r"^/v1/sales/orders$", "Facturó una venta"),
    ("POST", r"^/v1/sales/orders/[^/]+/cancel$", "Anuló una venta"),
    ("POST", r"^/v1/sales/orders/[^/]+/mark-paid$", "Marcó una venta como pagada"),
    ("POST", r"^/v1/sales/orders/[^/]+/mark-pending$", "Devolvió una venta a pendiente"),
    ("POST", r"^/v1/sales/orders/[^/]+/cliente$", "Le puso cliente a una venta"),
    ("POST", r"^/v1/inventory-counts$", "Abrió un conteo de inventario"),
    ("POST", r"^/v1/inventory-counts/[^/]+/contar$", "Contó un producto"),
    ("POST", r"^/v1/inventory-counts/[^/]+/apply$", "Aplicó un conteo al inventario"),
    ("POST", r"^/v1/products/[^/]+/barcodes$", "Asoció un código de barras"),
    ("POST", r"^/v1/products/[^/]+/barcodes/mover$", "Movió un código de barras a otro producto"),
    ("DELETE", r"^/v1/products/[^/]+/barcodes/", "Quitó un código de barras"),
    ("POST", r"^/v1/customers$", "Creó un cliente"),
    ("PATCH", r"^/v1/customers/", "Editó un cliente"),
    ("PATCH", r"^/v1/products/", "Editó un producto"),
    ("POST", r"^/v1/products$", "Creó un producto"),
    ("POST", r"^/v1/inventory/adjust", "Ajustó el stock"),
    ("PATCH", r"^/v1/inventory/", "Cambió precio o costo"),
    ("POST", r"^/v1/purchases", "Registró una compra"),
    ("POST", r"^/v1/nomina/empleados/[^/]+/acceso$", "Dio o cambió un acceso al admin"),
    ("DELETE", r"^/v1/nomina/empleados/[^/]+/acceso$", "Quitó un acceso al admin"),
    ("POST", r"^/v1/nomina/", "Movió algo de nómina"),
    ("POST", r"^/v1/auth/refresh$", ""),  # renovar la sesión no es una acción
]


def describir(metodo: str, ruta: str, estado: int) -> str:
    accion = next((a for m, p, a in _ACCIONES if m == metodo and re.search(p, ruta)), None)
    if accion == "":
        return ""
    accion = accion or f"{metodo} {ruta}"
    if estado == 403:
        return f"Intentó: {accion} (no permitido)"
    if estado >= 400:
        return f"{accion} (falló, {estado})"
    return accion


async def anotar(
    user_id: str | uuid.UUID,
    accion: str,
    *,
    metodo: str | None = None,
    ruta: str | None = None,
    estado: int | None = None,
    ip: str | None = None,
) -> None:
    if not accion:
        return
    try:
        async with AsyncSessionLocal() as db:
            await db.execute(
                text(
                    "INSERT INTO auth.actividad (user_id, accion, metodo, ruta, estado, ip) "
                    "SELECT CAST(:u AS uuid), :a, :m, :r, :e, :ip "
                    "WHERE EXISTS (SELECT 1 FROM auth.users WHERE id = CAST(:u AS uuid))"
                ),
                {
                    "u": str(user_id),
                    "a": accion[:120],
                    "m": metodo,
                    "r": (ruta or "")[:300],
                    "e": estado,
                    "ip": (ip or "")[:64],
                },
            )
            await db.commit()
    except Exception as exc:
        log.warning("actividad_fallo", error=str(exc)[:200])


async def anotar_peticion(token: str, metodo: str, ruta: str, estado: int, ip: str | None) -> None:
    """Desde el middleware: solo tokens del admin (no portal, no aliados)."""
    try:
        payload = decode_token(token)
    except ValueError:
        return
    if payload.get("type") != "access" or payload.get("scope") or not payload.get("sub"):
        return
    await anotar(
        payload["sub"],
        describir(metodo, ruta, estado),
        metodo=metodo,
        ruta=ruta,
        estado=estado,
        ip=ip,
    )


def ip_de(headers) -> str | None:
    """La IP real: detrás de Cloudflare/Traefik la API ve a todos como la misma IP interna."""
    return (
        headers.get("cf-connecting-ip")
        or (headers.get("x-forwarded-for") or "").split(",")[0].strip()
        or None
    )
