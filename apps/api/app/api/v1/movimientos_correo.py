"""Admin → Finanzas → "Movimientos del correo" (10-dic-2026).

Lo que me pagan y lo que pago, leído de los avisos de los bancos que llegan a los dos correos
(ver app/services/pagos_correo.py). Solo el superadmin: incluye la cuenta personal de Diego.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import text

from app.deps import DBSession, require_superadmin
from app.services.pagos_correo import sincronizar

router = APIRouter(
    prefix="/finance/movimientos-correo",
    tags=["finance"],
    dependencies=[Depends(require_superadmin)],
)

DIRECCIONES = {"entra", "sale", "interno", "revisar"}


@router.get("")
async def listar(
    db: DBSession,
    desde: date = Query(...),
    hasta: date = Query(...),
    direccion: str | None = None,  # entra | sale | interno | revisar
    cuenta: str | None = None,  # negocio | personal
    fuente: str | None = None,
    q: str | None = None,
    duplicados: bool = False,
):
    if hasta < desde:
        raise HTTPException(400, "La fecha final es anterior a la inicial")
    cond = ["fecha >= :d", "fecha < :h", "direccion <> 'ignorado'", "NOT oculto"]
    p: dict = {
        "d": datetime.combine(desde, time()),
        "h": datetime.combine(hasta + timedelta(days=1), time()),
    }
    if not duplicados:
        cond.append("duplicado_de IS NULL")
    if direccion in DIRECCIONES:
        cond.append("direccion = :dir")
        p["dir"] = direccion
    if cuenta in ("negocio", "personal"):
        cond.append("cuenta = :cu")
        p["cu"] = cuenta
    if fuente:
        cond.append("fuente = :fu")
        p["fu"] = fuente
    if q and q.strip():
        cond.append("(contraparte ILIKE :q OR descripcion ILIKE :q OR referencia ILIKE :q)")
        p["q"] = f"%{q.strip()}%"
    w = " AND ".join(cond)
    filas = (
        (
            await db.execute(
                text(f"""
        SELECT id, cuenta, fuente, direccion, monto, fecha, contraparte, descripcion, referencia,
               asunto, duplicado_de
        FROM finance.movimientos_correo WHERE {w} ORDER BY fecha DESC LIMIT 3000"""),
                p,
            )
        )
        .mappings()
        .all()
    )
    dias = (
        (
            await db.execute(
                text(f"""
        SELECT fecha::date AS dia,
               COALESCE(SUM(monto) FILTER (WHERE direccion = 'entra' AND duplicado_de IS NULL), 0) AS entra,
               COALESCE(SUM(monto) FILTER (WHERE direccion = 'sale'  AND duplicado_de IS NULL), 0) AS sale,
               COUNT(*) FILTER (WHERE direccion = 'entra' AND duplicado_de IS NULL) AS n_entra,
               COUNT(*) FILTER (WHERE direccion = 'sale'  AND duplicado_de IS NULL) AS n_sale
        FROM finance.movimientos_correo WHERE {w} GROUP BY 1 ORDER BY 1 DESC"""),
                p,
            )
        )
        .mappings()
        .all()
    )
    tot = (
        (
            await db.execute(
                text(f"""
        SELECT COALESCE(SUM(monto) FILTER (WHERE direccion = 'entra'   AND duplicado_de IS NULL), 0) AS entra,
               COALESCE(SUM(monto) FILTER (WHERE direccion = 'sale'    AND duplicado_de IS NULL), 0) AS sale,
               COALESCE(SUM(monto) FILTER (WHERE direccion = 'interno' AND duplicado_de IS NULL), 0) AS interno,
               COUNT(*) FILTER (WHERE direccion = 'revisar') AS por_revisar
        FROM finance.movimientos_correo WHERE {w}"""),
                p,
            )
        )
        .mappings()
        .one()
    )
    fuentes = [
        r[0]
        for r in (
            await db.execute(
                text(
                    "SELECT DISTINCT fuente FROM finance.movimientos_correo WHERE direccion <> 'ignorado' ORDER BY 1"
                )
            )
        ).all()
    ]
    ultimo = (await db.execute(text("SELECT max(creado) FROM finance.movimientos_correo"))).scalar()
    return {
        "items": [{**dict(f), "monto": float(f["monto"])} for f in filas],
        "dias": [
            {
                **dict(d),
                "entra": float(d["entra"]),
                "sale": float(d["sale"]),
                "neto": float(d["entra"] - d["sale"]),
            }
            for d in dias
        ],
        "totales": {
            "entra": float(tot["entra"]),
            "sale": float(tot["sale"]),
            "neto": float(tot["entra"] - tot["sale"]),
            "interno": float(tot["interno"]),
            "por_revisar": tot["por_revisar"],
        },
        "fuentes": fuentes,
        "ultima_lectura": ultimo,
    }


class CambioIn(BaseModel):
    direccion: str | None = None
    oculto: bool | None = None


@router.patch("/{mid}")
async def cambiar(mid: int, body: CambioIn, db: DBSession):
    """Corregir a mano: cambiar el sentido (p. ej. un 'revisar') u ocultar un aviso que no es plata real."""
    sets, p = [], {"id": mid}
    if body.direccion is not None:
        if body.direccion not in DIRECCIONES:
            raise HTTPException(400, "Dirección no válida")
        sets.append("direccion = :d")
        p["d"] = body.direccion
    if body.oculto is not None:
        sets.append("oculto = :o")
        p["o"] = body.oculto
    if not sets:
        raise HTTPException(400, "Nada que cambiar")
    r = await db.execute(
        text(f"UPDATE finance.movimientos_correo SET {', '.join(sets)} WHERE id = :id"), p
    )
    if not r.rowcount:
        raise HTTPException(404, "No existe")
    await db.commit()
    return {"ok": True}


@router.post("/leer")
async def leer_ahora(db: DBSession):
    """Leer los correos ya, sin esperar la pasada automática de cada 5 minutos."""
    return await sincronizar(db, dias=2)
