"""Tablero ejecutivo del admin: una ruta por pestaña de /analytics.

Los cálculos viven en `app/services/tablero.py`; aquí solo se resuelve el rango.
"""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.v1._date_ranges import resolve_window
from app.deps import DBSession, require_permission
from app.services import tablero

router = APIRouter(
    prefix="/analytics/tablero",
    tags=["analytics"],
    dependencies=[Depends(require_permission("analytics:read"))],
)


@router.get("/{seccion}")
async def get_tablero(
    seccion: str,
    db: DBSession,
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
) -> dict:
    calcular = tablero.SECCIONES.get(seccion)
    if not calcular:
        raise HTTPException(status_code=404, detail="Sección desconocida")
    since, until = resolve_window(None, start_date, end_date, default_days=30)
    return await calcular(db, since, until)
