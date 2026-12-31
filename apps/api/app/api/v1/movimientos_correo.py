"""Admin → Finanzas → "Movimientos del correo" (10-dic-2026).

Lo que me pagan y lo que pago, leído de los avisos de los bancos que llegan a los dos correos
(ver app/services/pagos_correo.py). Solo el superadmin: incluye la cuenta personal de Diego.
"""

from __future__ import annotations

import re
import uuid
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select, text

from app.deps import CurrentUser, DBSession, require_superadmin
from app.models.sales import Order
from app.services import conciliar as co
from app.services import cruce_bold as cb
from app.services.cruce_pagos import Mov, _palabras
from app.services.pagos_correo import sincronizar
from app.services.pistas_bold import pistas_de

router = APIRouter(
    prefix="/finance/movimientos-correo",
    tags=["finance"],
    dependencies=[Depends(require_superadmin)],
)

DIRECCIONES = {"entra", "sale", "interno", "revisar"}

# El mismo candado de la pasada automática: nadie amarra un pago dos veces a la vez
_CANDADO = text("SELECT pg_advisory_xact_lock(hashtext('cruce_pagos'))")


def _venta(v: co.Libre) -> dict:
    return {
        "id": str(v.id),
        "order_number": v.numero,
        "cliente": v.nombres[0] if v.nombres else None,
        "valor": v.saldo,
        "fecha": v.cuando.isoformat(timespec="minutes"),
        "metodo": v.metodo,
    }


async def _conciliacion(db, filas, libres: list[co.Libre]) -> dict[int, dict]:
    """La venta de cada entrada: con_venta | incompleta | no_venta | posible | sin_venta.
    Lo de Bold no va aquí: se concilia en Pagos con tarjeta."""
    entran = [
        f
        for f in filas
        if f["direccion"] == "entra" and f["fuente"] != "Bold" and f["duplicado_de"] is None
    ]
    if not entran:
        return {}
    ya = await co.amarradas(db)
    siempre = {
        tuple(_palabras(x)): nota
        for x, nota in (
            await db.execute(
                text("""SELECT contraparte, sin_venta FROM finance.movimientos_correo
                        WHERE sin_venta_siempre AND sin_venta IS NOT NULL""")
            )
        ).all()
        if _palabras(x)
    }
    res = {}
    for f in entran:
        m = Mov(f["id"], f["fuente"], int(f["monto"]), f["fecha"], f["contraparte"])
        ventas = ya.get(m.clave, [])
        nota = (
            f["sin_venta"]
            or siempre.get(tuple(_palabras(m.quien)))
            or ("Nómina" if re.search(r"n[oó]mina", f["descripcion"] or "", re.I) else None)
        )
        if ventas:
            falta = sum(v.cruce.get("falta") or 0 for v in ventas)
            c = ventas[0].cruce
            res[m.id] = {
                "estado": "incompleta" if falta else "con_venta",
                "falta": falta,
                "motivo": c.get("motivo"),
                "por": c.get("por"),
                "corrigio": c.get("corrigio"),
                "extra": sum(int(float(v.extra or 0)) for v in ventas),
                "ventas": [
                    {
                        "id": str(v.id),
                        "order_number": v.order_number,
                        "cliente": v.full_name,
                        "total": float(v.grand_total),
                    }
                    for v in ventas
                ],
            }
        elif nota:
            res[m.id] = {"estado": "no_venta", "nota": nota, "mia": bool(f["sin_venta"])}
        else:
            p = co.proponer(m, libres)
            res[m.id] = {"estado": "posible" if p else "sin_venta", "propuesta": p}
    return res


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
               asunto, duplicado_de, sin_venta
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
    libres = await co.libres(db, cb.DIAS_LISTA)
    conc = await _conciliacion(db, filas, libres)
    # El revés: la venta dice Transferencia y ningún banco avisó
    inicio = (
        await db.execute(text("SELECT min(fecha) FROM finance.movimientos_correo"))
    ).scalar() or datetime.max
    sin_aviso = [
        _venta(v)
        for v in sorted(libres, key=lambda v: v.cuando, reverse=True)
        if v.metodo in co.TRANSFERENCIA and v.cuando >= inicio and desde <= v.cuando.date() <= hasta
    ]

    def suma(*estados: str) -> dict:
        ms = [float(f["monto"]) for f in filas if conc.get(f["id"], {}).get("estado") in estados]
        return {"n": len(ms), "monto": sum(ms)}

    return {
        "items": [
            {**dict(f), "monto": float(f["monto"]), "conciliacion": conc.get(f["id"])}
            for f in filas
        ],
        "conciliacion": {
            "con_venta": suma("con_venta"),
            "por_revisar": suma("posible", "sin_venta", "incompleta"),
            "no_venta": suma("no_venta"),
        },
        "ventas_sin_aviso": sin_aviso,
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


async def _mov(db, mid: int) -> Mov:
    m = await co.movimiento(db, mid)
    if m is None:
        raise HTTPException(404, "No encontré ese pago")
    return m


@router.get("/{mid}/pistas")
async def pistas(mid: int, db: DBSession) -> dict:
    """De quién y de qué puede ser un pago que no tiene venta (services/pistas_bold.py)."""
    m = await _mov(db, mid)
    libres = await co.libres(db, cb.DIAS_LISTA)
    dueno = None
    if m.quien:  # alguien que ya pagó por un solo cliente
        suyos = {
            f.id: f
            for f in (
                await db.execute(
                    text("""
                SELECT DISTINCT c.id, c.full_name, c.phone FROM sales.orders o
                JOIN crm.customers c ON c.id = o.customer_id
                WHERE o.metadata->'cruce'->>'estado' = 'pagada'
                  AND o.metadata->'cruce'->>'quien' = :q AND o.status <> 'cancelled'"""),
                    {"q": m.quien},
                )
            ).all()
        }
        dueno = next(iter(suyos.values())) if len(suyos) == 1 else None
    fila = {
        "cobro": cb.Cobro(m.clave, m.monto, m.cuando, False, m.fuente, "Transferencia"),
        "transferencia": True,
        "tarjeta": None,
        "titular": m.quien,
        "venta": None,
        "cliente": dueno.full_name if dueno else None,
        "cliente_id": str(dueno.id) if dueno else None,
        "tel": dueno.phone if dueno else None,
        "por": f"{m.quien} ya ha pagado compras de este cliente",
        "procesado": False,
    }
    sirven = [
        cb.VentaB(v.id, v.saldo, v.cuando, v.metodo, {x for x in (v.cliente, v.tel) if x})
        for v in libres
        if m.clave not in v.rechazados
    ]
    return (await pistas_de(db, [fila], [], sirven))[m.clave]


@router.get("/{mid}/ventas")
async def buscar_ventas(mid: int, db: DBSession, q: str = Query("", max_length=80)) -> dict:
    """Ventas sin su pago identificado: por número, cliente o valor. Sin texto, las más parecidas."""
    m = await _mov(db, mid)
    q = q.strip()
    valor = re.sub(r"\D", "", q) if re.fullmatch(r"[\s$\d.,]+", q) else ""
    palabras = _palabras(q)

    def sirve(v: co.Libre) -> bool:
        if valor:
            return str(v.saldo).startswith(valor)
        if q:
            nombre = _palabras(" ".join(v.nombres))
            return q.upper() in v.numero or (
                bool(palabras) and all(any(n.startswith(p) for n in nombre) for p in palabras)
            )
        return abs(v.cuando - m.cuando) <= timedelta(days=2)

    cerca = sorted(
        filter(sirve, await co.libres(db, cb.DIAS_LISTA)),
        key=lambda v: (
            not co.de_la_persona(v, m.quien),
            abs(v.saldo - m.monto) / m.monto + abs(v.cuando - m.cuando).total_seconds() / 86400,
        ),
    )
    return {"ventas": [_venta(v) for v in cerca[:15]]}


class AsignarIn(BaseModel):
    ventas: list[uuid.UUID] = Field(min_length=1, max_length=10)
    #: Pagó más porque llevó algo que no se facturó: la diferencia queda por facturar
    falta_facturar: bool = False
    #: Pagó una parte por transferencia y el resto en efectivo
    parcial: bool = False


@router.post("/{mid}/asignar")
async def asignar(mid: int, body: AsignarIn, db: DBSession, user: CurrentUser) -> dict:
    """Una persona dice de qué venta (o ventas) es este pago."""
    await db.execute(_CANDADO)
    m = await _mov(db, mid)
    try:
        r = await co.aplicar(
            db, m, list(dict.fromkeys(body.ventas)), body.falta_facturar, user.email, body.parcial
        )
    except ValueError as e:
        raise HTTPException(409, str(e)) from e
    await db.execute(
        text("""UPDATE finance.movimientos_correo
                SET sin_venta = NULL, sin_venta_por = NULL, sin_venta_siempre = false WHERE id = :i"""),
        {"i": mid},
    )
    await db.commit()
    return {"ok": True, **r}


@router.post("/{mid}/quitar")
async def quitar(mid: int, db: DBSession, user: CurrentUser) -> dict:
    """Ese pago no era de esa venta: la venta vuelve a como estaba."""
    await db.execute(_CANDADO)
    m = await _mov(db, mid)
    filas = (await co.amarradas(db, m.clave)).get(m.clave, [])
    if not filas:
        raise HTTPException(404, "Ese pago no está en ninguna venta")
    try:
        for f in filas:
            o = (
                await db.execute(select(Order).where(Order.id == f.id).with_for_update())
            ).scalar_one()
            await co.soltar(db, o, user.email)
    except ValueError as e:
        raise HTTPException(409, str(e)) from e
    await db.commit()
    return {"ok": True, "ventas": [f.order_number for f in filas]}


class NoEsVentaIn(BaseModel):
    nota: str = Field(max_length=300)
    #: Nada de lo que mande esta persona es una venta (salvo que cuadre con una)
    siempre: bool = False


@router.post("/{mid}/no-es-venta")
async def no_es_venta(mid: int, body: NoEsVentaIn, db: DBSession, user: CurrentUser) -> dict:
    """Un préstamo, la familia, otro negocio. Nota vacía = vuelve a "por revisar"."""
    await db.execute(_CANDADO)
    m = await _mov(db, mid)
    nota = body.nota.strip()
    if nota and m.clave in await co.amarradas(db, m.clave):
        raise HTTPException(409, "Ese pago ya está en una venta")
    if nota:
        await db.execute(
            text("""UPDATE finance.movimientos_correo SET sin_venta = :n, sin_venta_por = :p,
                    sin_venta_siempre = :s WHERE id = :i"""),
            {"n": nota, "p": user.email[:150], "s": body.siempre, "i": mid},
        )
    else:  # también la regla de esa persona, si la había
        quienes = {
            x
            for (x,) in (
                await db.execute(
                    text(
                        "SELECT contraparte FROM finance.movimientos_correo WHERE sin_venta_siempre"
                    )
                )
            ).all()
            if _palabras(x) == _palabras(m.quien)
        }
        await db.execute(
            text("""UPDATE finance.movimientos_correo SET sin_venta = NULL, sin_venta_por = NULL,
                    sin_venta_siempre = false
                    WHERE id = :i OR (sin_venta_siempre AND contraparte = ANY(:q))"""),
            {"i": mid, "q": list(quienes)},
        )
    await db.commit()
    return {"ok": True}
