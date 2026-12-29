"""Pagos que entran por Bold (datáfono y en línea), la venta de cada uno y las pistas de los que
no tienen (services/pistas_bold.py)."""

from __future__ import annotations

import re
import uuid
from dataclasses import replace
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select, text

from app.deps import CurrentUser, DBSession, require_permission
from app.models.sales import Order
from app.services import cruce_bold as cb
from app.services.cruce_pagos import _palabras
from app.services.pagos_correo import BOGOTA
from app.services.pistas_bold import pistas_de

router = APIRouter(
    prefix="/sales/cobros-bold",
    tags=["sales"],
    dependencies=[Depends(require_permission("sales:refund"))],
)

# El mismo candado de la pasada automática: nadie amarra un cobro dos veces a la vez
_CANDADO = text("SELECT pg_advisory_xact_lock(hashtext('cruce_pagos'))")


async def _nombres(db, ids: list[uuid.UUID]) -> dict:
    return {
        f.id: f
        for f in (
            await db.execute(
                text("""
        SELECT o.id, o.order_number, o.grand_total, o.occurred_at, c.full_name
        FROM sales.orders o LEFT JOIN crm.customers c ON c.id = o.customer_id
        WHERE o.id = ANY(:v)"""),
                {"v": ids},
            )
        ).all()
    }


def _venta(v: cb.VentaB, f) -> dict:
    return {
        "id": str(v.id),
        "order_number": f.order_number,
        "cliente": f.full_name,
        "valor": v.monto,
        "fecha": v.cuando.isoformat(timespec="minutes"),
        "metodo": v.metodo,
    }


@router.get("")
async def listar(
    db: DBSession, desde: date | None = Query(None), hasta: date | None = Query(None)
) -> dict:
    hoy = datetime.now(BOGOTA).date()
    hasta = hasta or hoy
    desde = max(desde or hoy - timedelta(days=30), hoy - timedelta(days=cb.DIAS_LISTA))
    # Todo el historial, no solo el rango: la misma tarjeta pudo pagar hace dos meses
    todos = await cb.cobros(db, cb.DIAS_LISTA)
    ya = await cb.amarrados(db)
    libres = await cb.ventas_libres(db, cb.DIAS_LISTA)
    datos = await _nombres(db, [v.id for v in libres] + [r["venta"] for r in todos if r["venta"]])

    def estado_de(r: dict) -> tuple[str, list]:
        vs = ya.get(r["cobro"].id, [])
        firmes = [f for f in vs if f.b["estado"] == "cruzado"]
        if r["anulado"]:
            return "anulado", firmes
        if firmes:
            return (
                "incompleto"
                if any(f.b.get("falta") and f.b["id"] == r["cobro"].id for f in firmes)
                else "cruzado"
            ), firmes
        if r["venta"]:
            return "cruzado", [datos[r["venta"]]] if r["venta"] in datos else []
        if r["nota"]:
            return "revisado", []
        return ("posible", vs) if vs else ("sin_venta", [])

    rango = [r for r in todos if desde <= r["cobro"].cuando.date() <= hasta]
    estados = {r["cobro"].id: estado_de(r) for r in todos}
    huerfanos = [r for r in rango if estados[r["cobro"].id][0] in ("posible", "sin_venta")]
    pistas = await pistas_de(db, huerfanos, todos, libres)

    for r in huerfanos:  # lo que ya propone el cruce manda sobre lo que se deduce aquí
        _, vs = estados[r["cobro"].id]
        if vs and pistas[r["cobro"].id]["tipo"] not in ("venta", "dos_pagos"):
            f = vs[0]
            pistas[r["cobro"].id].update(
                tipo="venta",
                conclusion=f"Puede ser la venta {f.order_number} de {f.full_name or 'sin cliente'}: "
                f"{f.b['motivo']}",
                confianza="media",
                falta=0,
                venta_id=str(f.id),
                productos=[],
            )

    items = []
    for r in rango:
        c: cb.Cobro = r["cobro"]
        estado, filas = estados[c.id]
        b = next((f.b for f in filas if hasattr(f, "b")), None) or {}
        falta = sum((f.b.get("falta") or 0) for f in filas if hasattr(f, "b") and f.b["id"] == c.id)
        items.append(
            {
                "id": c.id,
                "fecha": c.cuando.isoformat(timespec="minutes"),
                "monto": c.monto,
                "medio": c.medio,
                "datafono": c.datafono,
                "cliente": r["cliente"],
                "correo": r["correo"],
                "aprobacion": r["aprobacion"],
                "cuotas": r["cuotas"],
                "estado": estado,
                "nota": r["nota"],
                "ventas": [
                    {
                        "id": str(f.id),
                        "order_number": f.order_number,
                        "cliente": f.full_name,
                        "total": float(f.grand_total),
                    }
                    for f in filas
                ],
                "motivo": b.get("motivo"),
                "corrigio": b.get("corrigio"),
                "cobro_venta": bool(b.get("cobro")),
                "extra": (b.get("extra") or 0) if b.get("id") == c.id else 0,
                "falta": falta,
                "por": b.get("por"),
                "deshacer": estado in ("cruzado", "incompleto") and bool(b),
                "investigacion": pistas.get(c.id),
            }
        )
    vivos = [i for i in items if i["estado"] != "anulado"]
    revisar = [i for i in vivos if i["estado"] in ("posible", "sin_venta", "incompleto")]
    # El revés: la venta dice Tarjeta y Bold no tiene ese cobro
    inicio = min((r["cobro"].cuando for r in todos), default=datetime.max)
    sin_cobro = [
        _venta(v, datos[v.id])
        for v in sorted(libres, key=lambda v: v.cuando, reverse=True)
        if v.en_bold and v.cuando >= inicio and desde <= v.cuando.date() <= hasta
    ]
    return {
        "items": items,
        "ventas_sin_cobro": sin_cobro,
        "total": sum(i["monto"] for i in vivos),
        "cruzados": sum(i["estado"] == "cruzado" for i in vivos),
        "corregidas": sum(bool(i["corrigio"]) for i in vivos),
        "por_revisar": len(revisar),
        "monto_por_revisar": sum(i["falta"] or i["monto"] for i in revisar),
        # Solo lo que las pistas dicen que faltó facturar, no todo lo que está sin venta
        "sin_facturar": sum(
            i["falta"]
            or (
                i["investigacion"]["falta"]
                if i["investigacion"]["tipo"] in ("incompleta", "sin_facturar")
                and i["investigacion"]["confianza"] != "baja"
                else 0
            )
            for i in revisar
        ),
        "extra": sum(i["extra"] for i in vivos),
    }


@router.get("/ventas")
async def buscar_ventas(
    db: DBSession, cobro: str = Query(...), q: str = Query("", max_length=80)
) -> dict:
    """Ventas sin su pago identificado: por número, cliente o valor. Sin texto, las más cercanas."""
    r = next((x for x in await cb.cobros(db, cb.DIAS_LISTA) if x["cobro"].id == cobro), None)
    if r is None:
        raise HTTPException(404, "No encontré ese cobro de Bold")
    c: cb.Cobro = r["cobro"]
    libres = await cb.ventas_libres(db, cb.DIAS_LISTA)
    datos = await _nombres(db, [v.id for v in libres])
    q = q.strip()
    valor = (
        int(re.sub(r"\D", "", q)) if re.fullmatch(r"[\s$\d.,]+", q) and re.search(r"\d", q) else 0
    )
    palabras = _palabras(q)

    def sirve(v: cb.VentaB) -> bool:
        f = datos[v.id]
        if valor:
            return v.monto == valor or str(v.monto).startswith(str(valor))
        if q:
            nombre = _palabras(f.full_name)
            return q.upper() in f.order_number or (
                bool(palabras) and all(any(n.startswith(p) for n in nombre) for p in palabras)
            )
        return abs(v.cuando - c.cuando) <= timedelta(days=2)

    cerca = sorted(
        filter(sirve, libres),
        key=lambda v: (
            abs(v.monto - c.monto) / c.monto + abs(v.cuando - c.cuando).total_seconds() / 86400
        ),
    )
    return {"ventas": [_venta(v, datos[v.id]) for v in cerca[:15]]}


class AsignarIn(BaseModel):
    ventas: list[uuid.UUID] = Field(min_length=1, max_length=10)
    #: Otros cobros que pagaron la misma venta (pagó en dos partes)
    otros: list[str] = Field(default_factory=list, max_length=4)
    #: El cobro es mayor porque llevó algo que no se facturó: la diferencia queda por facturar
    falta_facturar: bool = False


@router.post("/{cobro_id}/asignar")
async def asignar(cobro_id: str, payload: AsignarIn, db: DBSession, user: CurrentUser) -> dict:
    """Una persona dice de qué venta (o ventas) es este cobro."""
    await db.execute(_CANDADO)
    todos = {x["cobro"].id: x for x in await cb.cobros(db, cb.DIAS_LISTA)}
    ya = await cb.amarrados(db)

    def firmes_de(i: str) -> list:
        return [f for f in ya.get(i, []) if f.b["estado"] == "cruzado"]

    otros = [i for i in dict.fromkeys(payload.otros) if i != cobro_id]
    for i in (cobro_id, *otros):
        if i not in todos:
            raise HTTPException(404, "No encontré ese cobro de Bold")
        if todos[i]["anulado"]:
            raise HTTPException(409, "Ese cobro fue anulado en Bold")
        if todos[i]["venta"] and not firmes_de(i):
            raise HTTPException(409, "Ese cobro ya está en una venta")
    r = todos[cobro_id]
    c: cb.Cobro = r["cobro"]
    # Un cobro incompleto se puede terminar con la venta que se hizo después
    incompletas = [f for f in firmes_de(cobro_id) if f.b.get("falta")]
    if any(firmes_de(i) for i in otros) or (firmes_de(cobro_id) and not incompletas):
        raise HTTPException(409, "Ese cobro ya está en una venta")
    if incompletas and otros:
        raise HTTPException(409, "Ese cobro ya tiene una venta: complétalo sin sumar otros")
    disponible = (
        sum(f.b["falta"] for f in incompletas)
        if incompletas
        else c.monto + sum(todos[i]["cobro"].monto for i in otros)
    )
    libres = {v.id: v for v in await cb.ventas_libres(db, cb.DIAS_LISTA)}
    ids = list(dict.fromkeys(payload.ventas))
    if any(i not in libres for i in ids):
        raise HTTPException(409, "Una de esas ventas ya tiene su pago identificado")
    suma = sum(libres[i].monto for i in ids)
    # Ya pagadas: se perdona un 2 % de diferencia (273.000 por una de 273.900). Por cobrar: no
    minimo = suma if any(libres[i].metodo is None for i in ids) else suma * 0.98
    if disponible < minimo:
        raise HTTPException(409, "El cobro es menor que lo que suman esas ventas")
    sobra = max(0, disponible - suma)
    if sobra > suma * 0.1 and not payload.falta_facturar:
        raise HTTPException(
            409,
            "El cobro es bastante mayor: falta marcar otra venta o dejar la diferencia por facturar",
        )
    falta = sobra if payload.falta_facturar else 0
    ventas = []
    for i in ids:
        o = (await db.execute(select(Order).where(Order.id == i).with_for_update())).scalar_one()
        debe = round(o.balance_due) if o.balance_due > 0 else round(o.grand_total)
        if o.status in ("cancelled", "refunded") or debe != libres[i].monto:
            raise HTTPException(409, "La venta cambió: actualiza y vuelve a intentar")
        ventas.append(o)
    for f in incompletas:
        o = (await db.execute(select(Order).where(Order.id == f.id).with_for_update())).scalar_one()
        o.metadata_ = {**o.metadata_, "bold": {**o.metadata_["bold"], "falta": 0}}
        o.updated_by = user.email
    junto = replace(c, monto=c.monto + sum(todos[i]["cobro"].monto for i in otros))
    for n, o in enumerate(ventas):
        await cb.aplicar(
            db,
            o,
            junto,
            "Confirmado a mano",
            user.email,
            0 if n or falta else sobra,
            r["pedido"],
            0 if n else falta,
            otros,
        )
    await db.commit()
    return {"ok": True, "ventas": [o.order_number for o in ventas], "falta": falta}


@router.post("/{cobro_id}/quitar")
async def quitar(cobro_id: str, db: DBSession, user: CurrentUser) -> dict:
    """Ese cobro no era de esa venta: la venta vuelve a como estaba."""
    await db.execute(_CANDADO)
    filas = (await cb.amarrados(db)).get(cobro_id, [])
    if not filas:
        raise HTTPException(404, "Ese cobro no está en ninguna venta")
    for f in filas:
        o = (await db.execute(select(Order).where(Order.id == f.id).with_for_update())).scalar_one()
        await cb.deshacer(db, o, user.email)
    await db.commit()
    return {"ok": True, "ventas": [f.order_number for f in filas]}


class NotaIn(BaseModel):
    nota: str = Field(max_length=300)


@router.post("/{cobro_id}/nota")
async def anotar(cobro_id: str, payload: NotaIn, db: DBSession, user: CurrentUser) -> dict:
    """ "Esto no lleva venta" (una prueba, un abono), con el porqué. Nota vacía = vuelve a revisar."""
    await db.execute(_CANDADO)
    nota = payload.nota.strip()
    if not any(x["cobro"].id == cobro_id for x in await cb.cobros(db, cb.DIAS_LISTA)):
        raise HTTPException(404, "No encontré ese cobro de Bold")
    if not nota:
        await db.execute(
            text("DELETE FROM portal.cobros_revisados WHERE bold_payment_id = :i"), {"i": cobro_id}
        )
    else:
        if any(f.b["estado"] == "cruzado" for f in (await cb.amarrados(db)).get(cobro_id, [])):
            raise HTTPException(409, "Ese cobro ya está en una venta")
        await db.execute(
            text("""INSERT INTO portal.cobros_revisados (bold_payment_id, nota, por)
                    VALUES (:i, :n, :p)
                    ON CONFLICT (bold_payment_id) DO UPDATE SET nota = :n, por = :p, creado = now()"""),
            {"i": cobro_id, "n": nota, "p": user.email[:150]},
        )
    await db.commit()
    return {"ok": True}
