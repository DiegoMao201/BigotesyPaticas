"""Endpoints financieros: gastos, cierres de caja, P&L, cash flow."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select, text

from app.api.v1._date_ranges import resolve_window
from app.config import get_settings
from app.deps import CurrentUser, DBSession, require_permission
from app.models.finance import CashClosing as CashClosingModel
from app.models.finance import Expense
from app.models.ops import LegacyIdMap
from app.services import contabilidad
from app.services.notas_credito import NOTA_QUE_RESTA, REEMBOLSO_QUE_SALE

# Leer finanzas pide finance:read (14-dic-2026: antes bastaba con estar logueado, y con el
# colaborador eso le abría el P&L, los gastos y los cierres de caja).
_LEER = [Depends(require_permission("finance:read"))]
router = APIRouter(prefix="/finance", tags=["finance"], dependencies=_LEER)
expenses_router = APIRouter(prefix="/expenses", tags=["finance"], dependencies=_LEER)
suppliers_router = APIRouter(prefix="/suppliers", tags=["finance"], dependencies=_LEER)
closings_router = APIRouter(prefix="/cash-closings", tags=["finance"], dependencies=_LEER)


# ────────────────── Schemas ──────────────────────


class ExpenseOut(BaseModel):
    id: str
    legacy_id: str
    fecha: str
    tipo: str
    categoria: str
    descripcion: str
    monto: float
    metodo_pago: str
    banco_origen: str = ""


class ExpenseCreate(BaseModel):
    fecha: date
    tipo: str = "Operativo"
    categoria: str = "General"
    descripcion: str = ""
    monto: float = Field(gt=0)
    metodo_pago: str = "Efectivo"
    banco_origen: str = ""
    #: None = se deduce de la categoría (arriendo, nómina y servicios son fijos).
    es_fijo: bool | None = None


_CATEGORIAS_FIJAS = {"arriendo", "nómina", "nomina", "servicios"}


class CashClosingOut(BaseModel):
    id: str
    fecha: str
    status: str
    saldo_inicial: float
    gastos_efectivo: float
    consignaciones: float
    base_caja: float
    ventas_por_metodo: dict[str, float]
    creditos_por_metodo: dict[str, float]
    total_ventas: float
    order_count: int
    ventas_efectivo: float
    creditos_efectivo: float
    compras_efectivo: float
    saldo_final_efectivo: float
    consignacion_sugerida: float
    saldo_contado: float | None
    diferencia: float | None
    notas: str | None
    closed_at: str | None
    closed_by: str | None
    alterado: bool = False
    desviacion_por_metodo: dict[str, float] = {}
    alerta_apertura: str | None = None


class CashClosingOpenPayload(BaseModel):
    fecha: date | None = None
    # None = usar el fondo fijo por defecto (ver _resolve_apertura); si el
    # usuario manda un valor explícito (incluido 0), se respeta.
    saldo_inicial: float | None = Field(default=None, ge=0)


class CashClosingClosePayload(BaseModel):
    saldo_contado: float = Field(ge=0)
    gastos_efectivo: float = Field(default=0, ge=0)
    consignaciones: float = Field(default=0, ge=0)
    notas: str | None = None


class CashClosingPatchPayload(BaseModel):
    gastos_efectivo: float | None = Field(default=None, ge=0)
    saldo_inicial: float | None = Field(default=None, ge=0)
    base_caja: float | None = Field(default=None, ge=0)
    notas: str | None = None


class SupplierOut(BaseModel):
    id_proveedor: str
    nombre_proveedor: str
    sku_proveedor: str
    sku_interno: str = ""
    factor_pack: float = 1
    costo_unidad: float = 0


class FinanceSummary(BaseModel):
    period_start: date
    period_end: date
    revenue: float = 0
    cogs: float = 0
    gross_profit: float = 0
    gross_margin_pct: float = 0
    expenses_total: float = 0
    net_profit: float = 0
    net_margin_pct: float = 0
    expenses_by_category: list[dict[str, Any]] = []
    revenue_by_method: list[dict[str, Any]] = []
    daily_cashflow: list[dict[str, Any]] = []


# ────────────────── Helpers ──────────────────────


def _f(x: Any, default: float = 0.0) -> float:
    try:
        if x is None or x == "":
            return default
        return float(x)
    except (TypeError, ValueError):
        return default


# ────────────────── Expenses ──────────────────────


@expenses_router.get("", response_model=dict)
async def list_expenses(
    db: DBSession,
    user: CurrentUser,
    start: date | None = Query(None),
    end: date | None = Query(None),
    categoria: str | None = None,
    metodo_pago: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
):
    """Lista desde `finance.expenses` (tabla propia desde el 5-oct-2026).

    Filtra, ordena y pagina EN LA BASE. Antes se traían las 478 filas del JSON
    viejo a memoria para devolver 50.
    """
    conds = ["true"]
    params: dict[str, Any] = {}
    if start:
        conds.append("fecha >= :start")
        params["start"] = start
    if end:
        conds.append("fecha <= :end")
        params["end"] = end
    if categoria:
        conds.append("lower(categoria) = lower(:categoria)")
        params["categoria"] = categoria
    if metodo_pago:
        conds.append("lower(coalesce(metodo_pago, '')) = lower(:metodo)")
        params["metodo"] = metodo_pago
    where = " AND ".join(conds)

    tot = (
        await db.execute(
            text(
                f"SELECT count(*) AS n, coalesce(sum(monto), 0) AS total FROM finance.expenses WHERE {where}"
            ),
            params,
        )
    ).one()
    rows = (
        await db.execute(
            text(f"""
                SELECT id, legacy_id, fecha, tipo, categoria, descripcion, monto,
                       metodo_pago, banco_origen, es_fijo
                FROM finance.expenses WHERE {where}
                ORDER BY fecha DESC, created_at DESC
                LIMIT :limit OFFSET :offset
            """),
            {**params, "limit": page_size, "offset": (page - 1) * page_size},
        )
    ).all()
    items = [
        {
            "id": str(r.id),
            "legacy_id": r.legacy_id or "",
            "fecha": r.fecha.isoformat(),
            "tipo": r.tipo or "",
            "categoria": r.categoria or "",
            "descripcion": r.descripcion or "",
            "monto": float(r.monto),
            "metodo_pago": r.metodo_pago or "",
            "banco_origen": r.banco_origen or "",
            "es_fijo": bool(r.es_fijo),
        }
        for r in rows
    ]
    return {
        "items": items,
        "total": int(tot.n),
        "page": page,
        "page_size": page_size,
        "total_monto": float(tot.total),
    }


@expenses_router.post(
    "", response_model=ExpenseOut, dependencies=[Depends(require_permission("finance:write"))]
)
async def create_expense(
    payload: ExpenseCreate,
    db: DBSession,
    user: CurrentUser,
):
    """Escribe en `finance.expenses`. Hasta el 15-oct seguía escribiendo en el JSON
    viejo y por eso los gastos nuevos no contaban en el punto de equilibrio."""
    legacy_id = f"GASTO-{datetime.utcnow().strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:6]}"
    es_fijo = (
        payload.es_fijo
        if payload.es_fijo is not None
        else payload.categoria.strip().lower() in _CATEGORIAS_FIJAS
    )
    record = Expense(
        fecha=payload.fecha,
        monto=Decimal(str(payload.monto)),
        categoria=payload.categoria.strip() or "Sin categoría",
        tipo=payload.tipo.strip() or "Operativo",
        descripcion=payload.descripcion.strip() or None,
        metodo_pago=payload.metodo_pago.strip() or None,
        banco_origen=payload.banco_origen.strip() or None,
        es_fijo=es_fijo,
        created_by=user.email,
        legacy_id=legacy_id,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    return ExpenseOut(
        id=str(record.id),
        legacy_id=legacy_id,
        fecha=payload.fecha.isoformat(),
        tipo=record.tipo,
        categoria=record.categoria,
        descripcion=record.descripcion or "",
        monto=float(record.monto),
        metodo_pago=record.metodo_pago or "",
        banco_origen=record.banco_origen or "",
    )


@expenses_router.get("/categories")
async def list_expense_categories(db: DBSession, user: CurrentUser):
    rows = (
        await db.execute(
            text("""
                SELECT coalesce(nullif(categoria, ''), 'Sin categoría') AS name,
                       count(*) AS count, coalesce(sum(monto), 0) AS total
                FROM finance.expenses GROUP BY 1 ORDER BY 3 DESC
            """)
        )
    ).all()
    return [{"name": r.name, "count": int(r.count), "total": float(r.total)} for r in rows]


# ────────────────── Cash Closings (real — finance.cash_closings) ──────────────────────

_TZ = "America/Bogota"
_TZINFO = ZoneInfo(_TZ)


def _today_in_business_tz() -> date:
    """Fecha de negocio en timezone local (no UTC del servidor)."""
    return datetime.now(_TZINFO).date()


_EMPTY_LIVE: dict[str, Any] = {
    "ventas_por_metodo": {},
    "creditos_por_metodo": {},
    "total_ventas": 0.0,
    "order_count": 0,
    "compras_efectivo": 0.0,
}

# Fondo fijo de caja por defecto para días nuevos sin cierre previo del que
# heredar base_caja (ver _resolve_apertura).
DEFAULT_BASE_CAJA = Decimal("300000")


async def _compute_live_totals_bulk(
    db: DBSession, fecha_ini: date, fecha_fin: date
) -> dict[date, dict[str, Any]]:
    """Como _compute_live_totals pero para un rango de fechas en una sola
    pasada (3 queries totales, no 3xN) — usado por list_cash_closings para
    detectar alteraciones sin reventar el número de queries con la página
    completa de cierres.

    NOTA (fuentes de ventas vs. devoluciones): ventas_por_metodo sale de
    sales.payments (permite pagos divididos por método); creditos_por_metodo
    sale de sales.credit_notes (19-dic-2026: monto y método reales del reembolso).
    Lo que sigue es la nota histórica de antes de las notas crédito: antes salía
    de sales.orders.payment_method + grand_total con status='refunded'.
    Son dos fuentes distintas para el mismo cierre. Verificado contra
    producción: hoy no hay ninguna orden en status='refunded' (solo
    confirmed/cancelled/completed) y ningún endpoint del backend asigna ese
    status — es una rama de código escrita pero nunca ejercida. Por lo tanto
    HOY no se desalinean (creditos_por_metodo siempre da {}), pero el riesgo
    de diseño es real para cuando se implemente devoluciones: payment_method
    es un solo campo por orden (no distingue pagos divididos) y grand_total
    asume que se devolvió el 100% del pedido (no contempla devoluciones
    parciales). Recomendación para cuando se construya ese flujo: derivar
    tanto el monto como el método del/los pago(s) reversados realmente, no
    de campos agregados de la orden.
    """
    method_rows = (
        await db.execute(
            text("""
            WITH base AS (
                SELECT o.id AS order_id,
                       DATE(o.occurred_at AT TIME ZONE 'America/Bogota') AS fecha,
                       o.grand_total::numeric AS grand_total,
                       p.method AS method,
                       COALESCE(SUM(p.amount), 0)::numeric AS method_paid
                FROM sales.orders o
                JOIN sales.payments p ON p.order_id = o.id
                WHERE DATE(o.occurred_at AT TIME ZONE 'America/Bogota') BETWEEN :ini AND :fin
                  AND o.status NOT IN ('cancelled')
                GROUP BY o.id, o.grand_total, p.method
            ),
            totals AS (
                SELECT order_id, fecha, grand_total,
                       COALESCE(SUM(method_paid), 0)::numeric AS total_paid
                FROM base
                GROUP BY order_id, fecha, grand_total
            ),
            normalized AS (
                SELECT b.fecha, b.method,
                       CASE
                           WHEN t.total_paid <= 0 THEN 0::numeric
                           WHEN t.total_paid <= t.grand_total THEN b.method_paid
                           ELSE b.method_paid * (t.grand_total / t.total_paid)
                       END AS effective_amount
                FROM base b
                JOIN totals t ON t.order_id = b.order_id
            )
            SELECT fecha, method, COALESCE(SUM(effective_amount), 0) AS total
            FROM normalized
            GROUP BY fecha, method
        """),
            {"ini": fecha_ini, "fin": fecha_fin},
        )
    ).all()

    # Devoluciones = lo que de verdad se le devolvió al cliente con notas crédito, por el
    # medio en que se le devolvió y en el día en que se emitió la nota (19-dic-2026).
    refund_rows = (
        await db.execute(
            text(f"""
            SELECT DATE(nc.issued_at AT TIME ZONE 'America/Bogota') AS fecha,
                   nc.refund_method AS method,
                   COALESCE(SUM(nc.refund_amount), 0) AS total
            FROM sales.credit_notes nc
            JOIN sales.orders o ON o.id = nc.order_id
            WHERE DATE(nc.issued_at AT TIME ZONE 'America/Bogota') BETWEEN :ini AND :fin
              AND {NOTA_QUE_RESTA} AND {REEMBOLSO_QUE_SALE}
            GROUP BY fecha, nc.refund_method
        """),
            {"ini": fecha_ini, "fin": fecha_fin},
        )
    ).all()

    order_count_rows = (
        await db.execute(
            text("""
            SELECT DATE(occurred_at AT TIME ZONE 'America/Bogota') AS fecha, COUNT(*) AS cnt
            FROM sales.orders
            WHERE DATE(occurred_at AT TIME ZONE 'America/Bogota') BETWEEN :ini AND :fin
              AND status NOT IN ('cancelled')
            GROUP BY fecha
        """),
            {"ini": fecha_ini, "fin": fecha_fin},
        )
    ).all()

    # Compras a proveedor pagadas en EFECTIVO: ese dinero sale físicamente de
    # caja el mismo día de la compra, hay que restarlo del cuadre.
    # Transferencia es informativo (ya salió de banco) y crédito no toca caja
    # hasta que se pague — por eso solo se suma payment_method='efectivo'.
    compras_rows = (
        await db.execute(
            text("""
            SELECT DATE(purchased_at AT TIME ZONE 'America/Bogota') AS fecha,
                   COALESCE(SUM(total), 0) AS total
            FROM purchasing.purchases
            WHERE DATE(purchased_at AT TIME ZONE 'America/Bogota') BETWEEN :ini AND :fin
              AND payment_method = 'efectivo'
              AND status != 'cancelled'
            GROUP BY fecha
        """),
            {"ini": fecha_ini, "fin": fecha_fin},
        )
    ).all()

    result: dict[date, dict[str, Any]] = {}

    def _bucket(fecha: date) -> dict[str, Any]:
        return result.setdefault(
            fecha,
            {
                "ventas_por_metodo": {},
                "creditos_por_metodo": {},
                "total_ventas": 0.0,
                "order_count": 0,
                "compras_efectivo": 0.0,
            },
        )

    for r in method_rows:
        _bucket(r.fecha)["ventas_por_metodo"][r.method] = float(r.total)
    for r in refund_rows:
        _bucket(r.fecha)["creditos_por_metodo"][r.method] = float(r.total)
    for r in order_count_rows:
        _bucket(r.fecha)["order_count"] = int(r.cnt or 0)
    for r in compras_rows:
        _bucket(r.fecha)["compras_efectivo"] = float(r.total)
    for bucket in result.values():
        bucket["total_ventas"] = sum(bucket["ventas_por_metodo"].values())

    return result


async def _compute_live_totals(db: DBSession, fecha: date) -> dict[str, Any]:
    """Calcula totales en vivo desde sales.payments para una única fecha."""
    bulk = await _compute_live_totals_bulk(db, fecha, fecha)
    return bulk.get(fecha, dict(_EMPTY_LIVE))


def _check_alteration(
    snap_ventas: dict[str, float],
    snap_creditos: dict[str, float],
    live_ventas: dict[str, float],
    live_creditos: dict[str, float],
    snap_compras_efectivo: float = 0.0,
    live_compras_efectivo: float = 0.0,
) -> tuple[bool, dict[str, float]]:
    """Compara el snapshot guardado al cerrar contra un recálculo en vivo de
    esa misma fecha. Si alguien edita una factura de un día ya cerrado (ej.
    cambia el método de pago de Efectivo a Nequi), el snapshot deja de
    reflejar la realidad — esto lo detecta.

    Compara el NETO (ventas - créditos) por método, no solo ventas, porque un
    cambio en devoluciones desalinea el cuadre igual que un cambio en ventas.
    También compara las compras en efectivo, por si una compra de ese día se
    edita/cancela después de cerrado (ej. cambia de efectivo a transferencia).
    """
    metodos = set(snap_ventas) | set(live_ventas) | set(snap_creditos) | set(live_creditos)
    desviacion: dict[str, float] = {}
    for m in metodos:
        snap_net = snap_ventas.get(m, 0.0) - snap_creditos.get(m, 0.0)
        live_net = live_ventas.get(m, 0.0) - live_creditos.get(m, 0.0)
        delta = round(live_net - snap_net, 2)
        if abs(delta) >= 0.01:
            desviacion[m] = delta
    compras_delta = round(live_compras_efectivo - snap_compras_efectivo, 2)
    if abs(compras_delta) >= 0.01:
        desviacion["Compras (efectivo)"] = compras_delta
    return (bool(desviacion), desviacion)


async def _snapshot_with_alteration(
    db: DBSession, closing: CashClosingModel
) -> tuple[dict[str, Any], bool, dict[str, float]]:
    """Para un cierre no-abierto (closed/sin_conteo): arma el payload desde el
    snapshot (registro oficial e inmutable) y compara contra un recálculo en
    vivo para detectar alteraciones posteriores al cierre."""
    live_now = await _compute_live_totals(db, closing.fecha)
    snapshot = {
        "ventas_por_metodo": closing.snap_ventas_por_metodo or {},
        "creditos_por_metodo": closing.snap_creditos_por_metodo or {},
        "total_ventas": float(closing.snap_total_ventas or 0),
        "order_count": 0,
        "compras_efectivo": float(closing.snap_compras_efectivo or 0),
    }
    alterado, desviacion = _check_alteration(
        snapshot["ventas_por_metodo"],
        snapshot["creditos_por_metodo"],
        live_now["ventas_por_metodo"],
        live_now["creditos_por_metodo"],
        snapshot["compras_efectivo"],
        live_now["compras_efectivo"],
    )
    return snapshot, alterado, desviacion


async def _resolve_apertura(db: DBSession, target_date: date) -> tuple[Decimal, str | None]:
    """Determina base_caja/saldo_inicial por defecto para un día nuevo y arma
    una advertencia (no bloqueante) si el cierre anterior no dejó exactamente
    el fondo fijo en caja después de consignar el excedente.

    base_caja se hereda del último cierre CERRADO anterior (si la base fija
    cambia algún día, los días siguientes heredan la nueva base); si no hay
    ninguno, se usa DEFAULT_BASE_CAJA.
    """
    prev = (
        (
            await db.execute(
                select(CashClosingModel)
                .where(CashClosingModel.fecha < target_date, CashClosingModel.status == "closed")
                .order_by(CashClosingModel.fecha.desc())
            )
        )
        .scalars()
        .first()
    )

    base_caja = prev.base_caja if prev else DEFAULT_BASE_CAJA
    alerta: str | None = None
    if prev is not None and prev.saldo_contado is not None:
        caja_real = prev.saldo_contado - prev.consignaciones
        if caja_real != prev.base_caja:
            alerta = (
                f"El cierre del {prev.fecha.strftime('%d/%m/%Y')} quedó con "
                f"${caja_real:,.0f} en caja en vez de ${prev.base_caja:,.0f} "
                "(fondo fijo)."
            )
    return base_caja, alerta


def _build_closing_out(
    closing: CashClosingModel,
    live: dict[str, Any],
    alterado: bool = False,
    desviacion_por_metodo: dict[str, float] | None = None,
    alerta_apertura: str | None = None,
) -> CashClosingOut:
    ventas_pm = live["ventas_por_metodo"]
    creditos_pm = live["creditos_por_metodo"]
    ventas_efectivo = ventas_pm.get("Efectivo", 0.0)
    creditos_efectivo = creditos_pm.get("Efectivo", 0.0)
    compras_efectivo = live.get("compras_efectivo", 0.0)

    # saldo_esperado = saldo_inicial + ventas_ef - devoluciones_ef - gastos_ef
    #                  - compras_ef (a proveedor, en efectivo) - consignaciones
    bruto_antes_consignacion = (
        float(closing.saldo_inicial)
        + ventas_efectivo
        - creditos_efectivo
        - float(closing.gastos_efectivo)
        - compras_efectivo
    )
    saldo_esperado = bruto_antes_consignacion - float(closing.consignaciones)
    # Lo que sobraría de caja si se consignara TODO el excedente sobre el
    # fondo fijo — es lo que el frontend precarga en "Consignado a cuenta".
    consignacion_sugerida = bruto_antes_consignacion - float(closing.base_caja)

    return CashClosingOut(
        id=str(closing.id),
        fecha=str(closing.fecha),
        status=closing.status,
        saldo_inicial=float(closing.saldo_inicial),
        gastos_efectivo=float(closing.gastos_efectivo),
        consignaciones=float(closing.consignaciones),
        base_caja=float(closing.base_caja),
        ventas_por_metodo=ventas_pm,
        creditos_por_metodo=creditos_pm,
        total_ventas=live["total_ventas"],
        order_count=live["order_count"],
        ventas_efectivo=ventas_efectivo,
        creditos_efectivo=creditos_efectivo,
        compras_efectivo=compras_efectivo,
        saldo_final_efectivo=saldo_esperado,
        consignacion_sugerida=round(consignacion_sugerida, 2),
        saldo_contado=float(closing.saldo_contado) if closing.saldo_contado is not None else None,
        diferencia=float(closing.diferencia) if closing.diferencia is not None else None,
        notas=closing.notas,
        closed_at=closing.closed_at.isoformat() if closing.closed_at else None,
        closed_by=closing.closed_by,
        alterado=alterado,
        desviacion_por_metodo=desviacion_por_metodo or {},
        alerta_apertura=alerta_apertura,
    )


@closings_router.get("/today", response_model=CashClosingOut)
async def get_today_closing(db: DBSession, user: CurrentUser):
    """Retorna el cierre de hoy (lo crea automáticamente si no existe)."""
    today = _today_in_business_tz()
    result = await db.execute(select(CashClosingModel).where(CashClosingModel.fecha == today))
    closing = result.scalar_one_or_none()
    alerta_apertura: str | None = None
    if not closing:
        base_caja, alerta_apertura = await _resolve_apertura(db, today)
        closing = CashClosingModel(
            fecha=today,
            status="open",
            saldo_inicial=base_caja,
            base_caja=base_caja,
            created_by=user.email,
        )
        db.add(closing)
        await db.commit()
        await db.refresh(closing)
    elif closing.status == "open":
        _, alerta_apertura = await _resolve_apertura(db, today)

    live = await _compute_live_totals(db, today)
    return _build_closing_out(closing, live, alerta_apertura=alerta_apertura)


@closings_router.get("/by-date", response_model=CashClosingOut)
async def get_closing_by_date(
    db: DBSession,
    user: CurrentUser,
    fecha: date = Query(..., description="Fecha del cierre (zona horaria Colombia)"),
):
    """Retorna el cierre de una fecha específica SIN crearlo.

    Permite cuadrar la caja de días pasados. Si no existe un cierre persistido
    para esa fecha, devuelve un cierre 'virtual' (id vacío) con los totales en
    vivo calculados en zona horaria de Colombia y el saldo inicial heredado del
    último cierre cerrado anterior. El frontend usa el id vacío para ofrecer
    'Abrir caja de este día'.
    """
    result = await db.execute(select(CashClosingModel).where(CashClosingModel.fecha == fecha))
    closing = result.scalar_one_or_none()

    if closing:
        if closing.status == "open":
            live = await _compute_live_totals(db, closing.fecha)
            _, alerta_apertura = await _resolve_apertura(db, closing.fecha)
            return _build_closing_out(closing, live, alerta_apertura=alerta_apertura)
        live, alterado, desviacion = await _snapshot_with_alteration(db, closing)
        return _build_closing_out(
            closing, live, alterado=alterado, desviacion_por_metodo=desviacion
        )

    # Cierre virtual (no persistido): fondo fijo por defecto, con advertencia
    # de apertura si el cierre anterior no lo dejó exacto.
    base_caja, alerta_apertura = await _resolve_apertura(db, fecha)
    virtual = CashClosingModel(
        fecha=fecha,
        status="open",
        saldo_inicial=base_caja,
        base_caja=base_caja,
        gastos_efectivo=Decimal("0"),
        consignaciones=Decimal("0"),
    )
    live = await _compute_live_totals(db, fecha)
    out = _build_closing_out(virtual, live, alerta_apertura=alerta_apertura)
    out.id = ""  # Señal de "no persistido" para el frontend
    return out


@closings_router.get("", response_model=dict)
async def list_cash_closings(
    db: DBSession,
    user: CurrentUser,
    page: int = Query(1, ge=1),
    page_size: int = Query(30, ge=1, le=200),
):
    total_result = await db.execute(text("SELECT COUNT(*) FROM finance.cash_closings"))
    total = int(total_result.scalar() or 0)

    rows_result = await db.execute(
        select(CashClosingModel)
        .order_by(CashClosingModel.fecha.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    closings = rows_result.scalars().all()

    items: list[dict] = []
    if closings:
        # Una sola pasada (3 queries) para TODA la página, en vez de 3xN —
        # necesario porque ahora también recalculamos en vivo los cierres
        # cerrados (no solo los abiertos) para detectar alteraciones.
        fechas = [c.fecha for c in closings]
        live_bulk = await _compute_live_totals_bulk(db, min(fechas), max(fechas))

        for closing in closings:
            if closing.status == "open":
                live = live_bulk.get(closing.fecha, dict(_EMPTY_LIVE))
                items.append(_build_closing_out(closing, live).model_dump())
                continue

            snapshot = {
                "ventas_por_metodo": closing.snap_ventas_por_metodo or {},
                "creditos_por_metodo": closing.snap_creditos_por_metodo or {},
                "total_ventas": float(closing.snap_total_ventas or 0),
                "order_count": 0,
            }
            live_now = live_bulk.get(closing.fecha, dict(_EMPTY_LIVE))
            alterado, desviacion = _check_alteration(
                snapshot["ventas_por_metodo"],
                snapshot["creditos_por_metodo"],
                live_now["ventas_por_metodo"],
                live_now["creditos_por_metodo"],
            )
            items.append(
                _build_closing_out(
                    closing, snapshot, alterado=alterado, desviacion_por_metodo=desviacion
                ).model_dump()
            )

    return {"items": items, "total": total, "page": page, "page_size": page_size}


@closings_router.get("/{closing_id}", response_model=CashClosingOut)
async def get_cash_closing(closing_id: uuid.UUID, db: DBSession, user: CurrentUser):
    result = await db.execute(select(CashClosingModel).where(CashClosingModel.id == closing_id))
    closing = result.scalar_one_or_none()
    if not closing:
        raise HTTPException(status_code=404, detail="Cierre no encontrado")
    if closing.status == "open":
        live = await _compute_live_totals(db, closing.fecha)
        _, alerta_apertura = await _resolve_apertura(db, closing.fecha)
        return _build_closing_out(closing, live, alerta_apertura=alerta_apertura)
    live, alterado, desviacion = await _snapshot_with_alteration(db, closing)
    return _build_closing_out(closing, live, alterado=alterado, desviacion_por_metodo=desviacion)


@closings_router.post(
    "", response_model=CashClosingOut, dependencies=[Depends(require_permission("finance:write"))]
)
async def open_cash_closing(
    payload: CashClosingOpenPayload,
    db: DBSession,
    user: CurrentUser,
):
    """Abre un cierre de caja para una fecha (hoy por defecto).

    saldo_inicial por defecto es el fondo fijo (base_caja) — la caja NO
    encadena el efectivo sobrante del día anterior, ese excedente se
    consigna al banco al cerrar (ver _resolve_apertura).
    """
    target_date = payload.fecha or _today_in_business_tz()
    existing = (
        await db.execute(select(CashClosingModel).where(CashClosingModel.fecha == target_date))
    ).scalar_one_or_none()
    if existing:
        live = await _compute_live_totals(db, target_date)
        alerta_apertura = None
        if existing.status == "open":
            _, alerta_apertura = await _resolve_apertura(db, target_date)
        return _build_closing_out(existing, live, alerta_apertura=alerta_apertura)

    base_caja, alerta_apertura = await _resolve_apertura(db, target_date)
    saldo_inicial = (
        Decimal(str(payload.saldo_inicial)) if payload.saldo_inicial is not None else base_caja
    )

    closing = CashClosingModel(
        fecha=target_date,
        status="open",
        saldo_inicial=saldo_inicial,
        base_caja=base_caja,
        created_by=user.email,
    )
    db.add(closing)
    await db.commit()
    await db.refresh(closing)
    live = await _compute_live_totals(db, target_date)
    return _build_closing_out(closing, live, alerta_apertura=alerta_apertura)


@closings_router.patch(
    "/{closing_id}",
    response_model=CashClosingOut,
    dependencies=[Depends(require_permission("finance:write"))],
)
async def patch_cash_closing(
    closing_id: uuid.UUID,
    payload: CashClosingPatchPayload,
    db: DBSession,
    user: CurrentUser,
):
    """Actualiza gastos en efectivo, saldo inicial, base de caja o notas de un
    cierre abierto."""
    result = await db.execute(select(CashClosingModel).where(CashClosingModel.id == closing_id))
    closing = result.scalar_one_or_none()
    if not closing:
        raise HTTPException(status_code=404, detail="Cierre no encontrado")
    if closing.status != "open":
        raise HTTPException(status_code=400, detail="El cierre ya está cerrado")
    if payload.gastos_efectivo is not None:
        closing.gastos_efectivo = Decimal(str(payload.gastos_efectivo))
    if payload.saldo_inicial is not None:
        closing.saldo_inicial = Decimal(str(payload.saldo_inicial))
    if payload.base_caja is not None:
        closing.base_caja = Decimal(str(payload.base_caja))
    if payload.notas is not None:
        closing.notas = payload.notas
    closing.updated_by = user.email
    await db.commit()
    await db.refresh(closing)
    live = await _compute_live_totals(db, closing.fecha)
    return _build_closing_out(closing, live)


@closings_router.post(
    "/{closing_id}/close",
    response_model=CashClosingOut,
    dependencies=[Depends(require_permission("finance:write"))],
)
async def close_cash_closing(
    closing_id: uuid.UUID,
    payload: CashClosingClosePayload,
    db: DBSession,
    user: CurrentUser,
):
    """Finaliza el cierre: guarda saldo_contado, consignaciones, diferencia y
    snapshot de ventas.

    saldo_esperado = saldo_inicial + ventas_ef - devoluciones_ef - gastos_ef
                     - compras_ef (a proveedor, en efectivo) - consignaciones
    diferencia     = saldo_contado - saldo_esperado
    """
    result = await db.execute(select(CashClosingModel).where(CashClosingModel.id == closing_id))
    closing = result.scalar_one_or_none()
    if not closing:
        raise HTTPException(status_code=404, detail="Cierre no encontrado")
    if closing.status != "open":
        raise HTTPException(status_code=400, detail="El cierre ya está cerrado")

    live = await _compute_live_totals(db, closing.fecha)

    if payload.gastos_efectivo:
        closing.gastos_efectivo = Decimal(str(payload.gastos_efectivo))
    closing.consignaciones = Decimal(str(payload.consignaciones))

    ventas_efectivo = live["ventas_por_metodo"].get("Efectivo", 0.0)
    creditos_efectivo = live["creditos_por_metodo"].get("Efectivo", 0.0)
    compras_efectivo = live.get("compras_efectivo", 0.0)
    bruto_antes_consignacion = (
        float(closing.saldo_inicial)
        + ventas_efectivo
        - creditos_efectivo
        - float(closing.gastos_efectivo)
        - compras_efectivo
    )
    saldo_esperado = bruto_antes_consignacion - float(closing.consignaciones)

    closing.snap_ventas_por_metodo = live["ventas_por_metodo"]
    closing.snap_creditos_por_metodo = live["creditos_por_metodo"]
    closing.snap_total_ventas = Decimal(str(live["total_ventas"]))
    closing.snap_compras_efectivo = Decimal(str(compras_efectivo))
    closing.saldo_final_efectivo = Decimal(str(saldo_esperado))
    closing.saldo_contado = Decimal(str(payload.saldo_contado))
    closing.diferencia = Decimal(str(payload.saldo_contado)) - Decimal(str(saldo_esperado))
    closing.notas = payload.notas
    closing.status = "closed"
    closing.closed_at = datetime.utcnow()
    closing.closed_by = user.email
    closing.updated_by = user.email

    await db.commit()
    await db.refresh(closing)
    return _build_closing_out(closing, live)


# ────────────────── Impacto del datáfono (Bold) ──────────────────────
# NO se carga el histórico real de Bold todavía — se calcula sobre las
# ventas de tarjeta que ya están en sales.payments (method='Tarjeta'),
# aplicando una tarifa plana configurable (app/config.py, override por env).
# Son ESTIMADOS hasta que se cargue el histórico real. El negocio no es
# responsable de IVA, así que la tarifa es costo completo, sin descontar.
# IMPORTANTE: esto NO toca el cierre de caja — el cuadre solo cuenta
# efectivo, esto es puramente informativo.


class DatafonoDayOut(BaseModel):
    fecha: str
    ventas_tarjeta: float
    n_transacciones: int
    comision_variable: float
    comision_fija: float
    comision_total: float
    comision_pct: float
    neto_recibido: float


class DatafonoImpactOut(BaseModel):
    period_start: str
    period_end: str
    tasa_pct: float
    fijo_por_txn: float
    ventas_tarjeta_total: float
    comision_total: float
    comision_pct: float
    neto_recibido_total: float
    daily: list[DatafonoDayOut]


def _resolve_date_range(
    start_date: date | None, end_date: date | None, default_days: int
) -> tuple[date, date]:
    """Rango de fechas simple (nivel día, no datetime) en America/Bogota.
    El frontend siempre manda start_date/end_date explícitos; default_days
    es solo un respaldo si se llama sin parámetros."""
    end = end_date or _today_in_business_tz()
    start = start_date or (end - timedelta(days=default_days - 1))
    if start > end:
        start, end = end, start
    return start, end


async def _fetch_datafono_daily(db: DBSession, start: date, end: date) -> list[dict[str, Any]]:
    """Ventas de tarjeta por día (America/Bogota) en [start, end] inclusive,
    con la comisión estimada aplicada. Usa Order.occurred_at (no
    Payment.received_at) para ser consistente con el resto del sistema
    (_compute_live_totals usa el mismo campo como "fecha de negocio")."""
    rows = (
        await db.execute(
            text("""
            SELECT DATE(o.occurred_at AT TIME ZONE 'America/Bogota') AS fecha,
                   COALESCE(SUM(p.amount), 0) AS ventas_tarjeta,
                   COUNT(*) AS n_transacciones
            FROM sales.payments p
            JOIN sales.orders o ON o.id = p.order_id
            WHERE p.method = 'Tarjeta'
              AND o.status NOT IN ('cancelled')
              AND DATE(o.occurred_at AT TIME ZONE 'America/Bogota') BETWEEN :start AND :end
            GROUP BY 1
            ORDER BY 1
        """),
            {"start": start, "end": end},
        )
    ).all()

    settings = get_settings()
    tasa = settings.datafono_tasa_pct
    fijo = settings.datafono_fijo_por_txn

    out = []
    for r in rows:
        ventas = float(r.ventas_tarjeta or 0)
        n = int(r.n_transacciones or 0)
        comision_variable = ventas * tasa / 100
        comision_fija = n * fijo
        comision_total = comision_variable + comision_fija
        out.append(
            {
                "fecha": r.fecha.isoformat(),
                "ventas_tarjeta": round(ventas, 2),
                "n_transacciones": n,
                "comision_variable": round(comision_variable, 2),
                "comision_fija": round(comision_fija, 2),
                "comision_total": round(comision_total, 2),
                "comision_pct": round(comision_total / ventas * 100, 2) if ventas else 0.0,
                "neto_recibido": round(ventas - comision_total, 2),
            }
        )
    return out


@router.get(
    "/datafono-impact",
    response_model=DatafonoImpactOut,
    dependencies=[Depends(require_permission("finance:read"))],
)
async def datafono_impact(
    db: DBSession,
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
) -> DatafonoImpactOut:
    start, end = _resolve_date_range(start_date, end_date, default_days=30)
    daily = await _fetch_datafono_daily(db, start, end)

    ventas_total = sum(d["ventas_tarjeta"] for d in daily)
    comision_total = sum(d["comision_total"] for d in daily)

    return DatafonoImpactOut(
        period_start=start.isoformat(),
        period_end=end.isoformat(),
        tasa_pct=get_settings().datafono_tasa_pct,
        fijo_por_txn=get_settings().datafono_fijo_por_txn,
        ventas_tarjeta_total=round(ventas_total, 2),
        comision_total=round(comision_total, 2),
        comision_pct=round(comision_total / ventas_total * 100, 2) if ventas_total else 0.0,
        neto_recibido_total=round(ventas_total - comision_total, 2),
        daily=[DatafonoDayOut(**d) for d in daily],
    )


# ────────────────── Estados financieros ──────────────────────


@router.get(
    "/estados",
    dependencies=[Depends(require_permission("finance:read"))],
)
async def estados_financieros(
    db: DBSession,
    days: int | None = Query(None, ge=1, le=730),
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
) -> dict:
    """Estado de resultados, balance a hoy, flujo de caja, historial e indicadores,
    todos con las mismas reglas (`app/services/contabilidad.py`). Es lo que
    muestra la pantalla "Estados financieros" del admin."""
    since, until = resolve_window(days, start_date, end_date, default_days=30)
    return await contabilidad.estados_financieros(db, since, until)


# ────────────────── Suppliers ──────────────────────


@suppliers_router.get("", response_model=dict)
async def list_suppliers(
    db: DBSession,
    user: CurrentUser,
    q: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
):
    rows = (
        (await db.execute(select(LegacyIdMap).where(LegacyIdMap.entity == "proveedor_sku")))
        .scalars()
        .all()
    )

    items = []
    for r in rows:
        e = r.extra or {}
        item = {
            "id_proveedor": str(e.get("id_proveedor", "")),
            "nombre_proveedor": str(e.get("nombre_proveedor", "")),
            "sku_proveedor": str(e.get("sku_proveedor", "")),
            "sku_interno": str(e.get("sku_interno", "")),
            "factor_pack": _f(e.get("factor_pack"), 1),
            "costo_unidad": _f(e.get("costo_unidad")),
        }
        if q:
            ql = q.lower()
            text_blob = " ".join(str(v).lower() for v in item.values())
            if ql not in text_blob:
                continue
        items.append(item)

    # Agrupar por proveedor para vista resumen
    items.sort(key=lambda x: x["nombre_proveedor"])
    total = len(items)
    start_idx = (page - 1) * page_size
    return {
        "items": items[start_idx : start_idx + page_size],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@suppliers_router.get("/grouped")
async def suppliers_grouped(db: DBSession, user: CurrentUser):
    """Lista proveedores únicos con conteo de SKUs."""
    rows = (
        (await db.execute(select(LegacyIdMap).where(LegacyIdMap.entity == "proveedor_sku")))
        .scalars()
        .all()
    )
    by_prov: dict[str, dict] = {}
    for r in rows:
        e = r.extra or {}
        nom = str(e.get("nombre_proveedor", "Sin nombre")) or "Sin nombre"
        if nom not in by_prov:
            by_prov[nom] = {
                "nombre_proveedor": nom,
                "id_proveedor": str(e.get("id_proveedor", "")),
                "sku_count": 0,
                "skus": [],
            }
        by_prov[nom]["sku_count"] += 1
        by_prov[nom]["skus"].append(
            {
                "sku_proveedor": str(e.get("sku_proveedor", "")),
                "sku_interno": str(e.get("sku_interno", "")),
                "costo": _f(e.get("costo_unidad")),
            }
        )
    return sorted(by_prov.values(), key=lambda x: -x["sku_count"])


# ────────────────── Finance Summary (P&L) ──────────────────────


@router.get("/summary", response_model=FinanceSummary)
async def finance_summary(
    db: DBSession,
    user: CurrentUser,
    start: date | None = None,
    end: date | None = None,
):
    today = date.today()
    if not end:
        end = today
    if not start:
        start = today.replace(day=1)

    start_dt = datetime.combine(start, datetime.min.time())
    end_dt = datetime.combine(end, datetime.max.time())

    # Revenue + COGS via raw SQL
    rev_row = (
        await db.execute(
            text(
                """
            SELECT
              COALESCE(SUM(o.grand_total), 0) AS revenue,
              COALESCE(SUM(oi.unit_cost * oi.quantity), 0) AS cogs
            FROM sales.orders o
            LEFT JOIN sales.order_items oi ON oi.order_id = o.id
            WHERE o.occurred_at BETWEEN :start_dt AND :end_dt
              AND COALESCE(o.status, '') <> 'cancelled'
            """
            ),
            {"start_dt": start_dt, "end_dt": end_dt},
        )
    ).one()
    revenue = float(rev_row.revenue or 0)
    cogs = float(rev_row.cogs or 0)

    # Expenses — desde finance.expenses, agrupados en la base
    exp_rows = (
        await db.execute(
            text(f"""
                SELECT fecha, coalesce(nullif(categoria, ''), 'Sin categoría') AS categoria,
                       sum(monto) AS total
                FROM finance.expenses
                WHERE fecha BETWEEN :start AND :end
                  AND ({contabilidad.CLASE_GASTO_SQL}) = 'operativo'
                GROUP BY 1, 2
            """),
            {"start": start, "end": end},
        )
    ).all()
    expenses_total = 0.0
    by_cat: dict[str, float] = {}
    for r in exp_rows:
        m = float(r.total or 0)
        expenses_total += m
        by_cat[r.categoria] = by_cat.get(r.categoria, 0) + m

    # Revenue by payment method
    method_rows = (
        await db.execute(
            text(
                """
            SELECT p.method, COALESCE(SUM(p.amount), 0) as total
            FROM sales.payments p
            JOIN sales.orders o ON o.id = p.order_id
            WHERE o.occurred_at BETWEEN :start_dt AND :end_dt
              AND COALESCE(o.status, '') <> 'cancelled'
            GROUP BY p.method
            ORDER BY total DESC
            """
            ),
            {"start_dt": start_dt, "end_dt": end_dt},
        )
    ).all()
    revenue_by_method = [
        {"method": r.method or "Sin método", "total": float(r.total)} for r in method_rows
    ]

    # Daily cashflow
    daily_rows = (
        await db.execute(
            text(
                """
            SELECT DATE(o.occurred_at) AS d, COALESCE(SUM(o.grand_total), 0) AS revenue
            FROM sales.orders o
            WHERE o.occurred_at BETWEEN :start_dt AND :end_dt
              AND COALESCE(o.status, '') <> 'cancelled'
            GROUP BY DATE(o.occurred_at)
            ORDER BY d
            """
            ),
            {"start_dt": start_dt, "end_dt": end_dt},
        )
    ).all()
    daily = [{"date": str(r.d), "revenue": float(r.revenue), "expenses": 0.0} for r in daily_rows]
    # Add daily expenses
    daily_map = {d["date"]: d for d in daily}
    for r in exp_rows:
        ds = r.fecha.isoformat()
        if ds not in daily_map:
            daily_map[ds] = {"date": ds, "revenue": 0.0, "expenses": 0.0}
        daily_map[ds]["expenses"] += float(r.total or 0)
    daily_sorted = sorted(daily_map.values(), key=lambda x: x["date"])

    gross_profit = revenue - cogs
    net_profit = gross_profit - expenses_total
    return FinanceSummary(
        period_start=start,
        period_end=end,
        revenue=revenue,
        cogs=cogs,
        gross_profit=gross_profit,
        gross_margin_pct=(gross_profit / revenue * 100) if revenue else 0,
        expenses_total=expenses_total,
        net_profit=net_profit,
        net_margin_pct=(net_profit / revenue * 100) if revenue else 0,
        expenses_by_category=sorted(
            [{"category": k, "total": v} for k, v in by_cat.items()],
            key=lambda x: -x["total"],
        ),
        revenue_by_method=revenue_by_method,
        daily_cashflow=daily_sorted,
    )


# ═══════════════════════════════════════════════════════════════
#  META DIARIA (P5) — objetivo inteligente auto-calculado
# ═══════════════════════════════════════════════════════════════


class DailyGoalOut(BaseModel):
    fecha: str
    target: float  # meta del día (auto o manual)
    achieved: float  # vendido hoy
    progress_pct: float  # % de avance
    remaining: float  # falta para la meta
    orders_today: int
    projection_eod: float  # proyección al cierre según ritmo del día
    status: str  # "logrado" | "en_camino" | "atrasado"
    target_source: str  # "manual" | "auto_weekday"
    weekday_avg: float  # promedio histórico de ese día de semana


@router.get(
    "/daily-goal",
    response_model=DailyGoalOut,
    dependencies=[Depends(require_permission("finance:read"))],
)
async def daily_goal(
    db: DBSession,
    fecha: date | None = Query(None, description="Día a evaluar (default: hoy en Colombia)"),
    target: float | None = Query(None, description="Meta manual; si se omite, se auto-calcula"),
    uplift: float = Query(1.10, ge=0.5, le=3.0, description="Factor sobre el promedio histórico"),
) -> DailyGoalOut:
    if fecha is None:
        fecha = datetime.now(_TZINFO).date()

    # Vendido hoy (TZ Colombia)
    achieved_row = (
        await db.execute(
            text(
                """
            SELECT COALESCE(SUM(o.grand_total), 0) AS total, COUNT(*) AS cnt
            FROM sales.orders o
            WHERE DATE(o.occurred_at AT TIME ZONE 'America/Bogota') = :fecha
              AND COALESCE(o.status, '') NOT IN ('cancelled', 'refunded')
            """
            ),
            {"fecha": fecha},
        )
    ).one()
    achieved = float(achieved_row.total or 0)
    orders_today = int(achieved_row.cnt or 0)

    # Promedio del mismo día de semana en las últimas 8 semanas
    weekday = fecha.weekday()  # 0=lunes
    since = fecha - timedelta(days=70)
    hist_rows = (
        await db.execute(
            text(
                """
            SELECT DATE(o.occurred_at AT TIME ZONE 'America/Bogota') AS d,
                   SUM(o.grand_total) AS total
            FROM sales.orders o
            WHERE DATE(o.occurred_at AT TIME ZONE 'America/Bogota') >= :since
              AND DATE(o.occurred_at AT TIME ZONE 'America/Bogota') < :fecha
              AND COALESCE(o.status, '') NOT IN ('cancelled', 'refunded')
            GROUP BY DATE(o.occurred_at AT TIME ZONE 'America/Bogota')
            """
            ),
            {"since": since, "fecha": fecha},
        )
    ).all()
    same_weekday = [float(r.total or 0) for r in hist_rows if r.d.weekday() == weekday]
    weekday_avg = sum(same_weekday) / len(same_weekday) if same_weekday else 0.0
    if weekday_avg <= 0 and hist_rows:
        # Sin histórico de ese weekday: usar promedio general
        weekday_avg = sum(float(r.total or 0) for r in hist_rows) / len(hist_rows)

    if target is not None and target > 0:
        the_target = float(target)
        source = "manual"
    else:
        the_target = round(weekday_avg * uplift, -2) if weekday_avg > 0 else 0.0
        source = "auto_weekday"

    # Proyección al cierre según hora local
    now_local = datetime.now(_TZINFO)
    if fecha == now_local.date():
        # fracción del horario comercial transcurrido (8:00-20:00)
        open_h, close_h = 8.0, 20.0
        cur_h = now_local.hour + now_local.minute / 60.0
        frac = min(max((cur_h - open_h) / (close_h - open_h), 0.05), 1.0)
        projection = achieved / frac if frac > 0 else achieved
    else:
        projection = achieved

    remaining = max(the_target - achieved, 0.0)
    progress = round(achieved / the_target * 100, 1) if the_target > 0 else 0.0
    if the_target <= 0:
        status = "en_camino"
    elif achieved >= the_target:
        status = "logrado"
    elif projection >= the_target * 0.95:
        status = "en_camino"
    else:
        status = "atrasado"

    return DailyGoalOut(
        fecha=fecha.isoformat(),
        target=round(the_target, 2),
        achieved=round(achieved, 2),
        progress_pct=progress,
        remaining=round(remaining, 2),
        orders_today=orders_today,
        projection_eod=round(projection, 2),
        status=status,
        target_source=source,
        weekday_avg=round(weekday_avg, 2),
    )


# ────────────────── Punto de equilibrio ──────────────────────


class PuntoEquilibrioOut(BaseModel):
    """Cuánto hay que vender para no perder plata, con los números reales."""

    meses_analizados: int
    gasto_mensual_promedio: float
    gasto_por_categoria: list[dict[str, Any]]
    ventas_mes_actual: float
    venta_diaria_actual: float
    margen_bruto_pct: float
    ventas_90d: float
    costo_90d: float
    punto_equilibrio_mensual: float
    punto_equilibrio_diario: float
    dias_habiles_mes: int
    sobre_equilibrio: float
    estado: str
    alerta_sin_categoria: float


@expenses_router.get(
    "/punto-equilibrio",
    response_model=PuntoEquilibrioOut,
    dependencies=[Depends(require_permission("finance:read"))],
)
async def punto_equilibrio(db: DBSession, user: CurrentUser, meses: int = Query(4, ge=2, le=12)):
    """El número que de verdad dice si el negocio va bien.

    Diego (5-oct-2026): *"necesito afinar mucho el informe de ventas, de dónde sale
    el presupuesto diario, que tengamos claridad de cómo vamos, para dónde vamos y
    cuál es nuestro punto de equilibrio con los gastos promedios mensuales"*.

    LA CUENTA, Y POR QUÉ ES ASÍ:

        punto de equilibrio = gastos fijos del mes ÷ margen bruto

    El margen bruto sale de las ventas reales menos lo que costó esa mercancía
    —no de un porcentaje supuesto—, porque es lo único que queda para pagar
    arriendo, sueldos y todo lo demás. Vender más no sirve si se vende con un
    margen que no cubre el local.

    **Las compras de mercancía NO son gasto fijo aquí.** Ya están descontadas en el
    margen; sumarlas otra vez contaría el mismo peso dos veces e inflaría el punto
    de equilibrio hasta volverlo inalcanzable.

    El mes en curso se excluye del promedio de gastos: está a medias y arrastraría
    la media hacia abajo, haciendo parecer que se necesita vender menos de lo real.
    """
    hoy = date.today()
    mes_actual = hoy.strftime("%Y-%m")

    # ── Gastos: los meses COMPLETOS anteriores al actual ──
    #
    # Se agrupan EN LA BASE, no en Python. Antes esto se traía las 478 filas enteras
    # y las recorría dos veces; con la tabla propia y su índice por fecha, la base
    # devuelve una fila por mes.
    #
    # El mes en curso se excluye: está a medias y arrastraría la media hacia abajo,
    # haciendo parecer que hace falta vender menos de lo real.
    #
    # Y solo entran los gastos OPERATIVOS (contabilidad.CLASE_GASTO_SQL): las compras
    # de mercancía ya están en el margen bruto, y las inversiones y los abonos a
    # crédito no son gasto. Antes se filtraba `tipo <> 'Mercancía'`, una etiqueta
    # que nunca existió en la base, así que no excluía nada.
    gastos_mes = (
        await db.execute(
            text(f"""
                SELECT to_char(fecha, 'YYYY-MM') AS mes, sum(monto) AS total
                FROM finance.expenses
                WHERE to_char(fecha, 'YYYY-MM') < :mes_actual
                  AND ({contabilidad.CLASE_GASTO_SQL}) = 'operativo'
                GROUP BY 1 ORDER BY 1 DESC LIMIT :n
            """),
            {"mes_actual": mes_actual, "n": meses},
        )
    ).all()

    por_mes = {r.mes: float(r.total or 0) for r in gastos_mes}
    meses_orden = sorted(por_mes.keys(), reverse=True)
    n_meses = len(meses_orden) or 1
    gasto_mensual = sum(por_mes.values()) / n_meses

    por_cat: dict[str, float] = {}
    sin_cat = 0.0
    if meses_orden:
        cats = (
            await db.execute(
                text(f"""
                    SELECT categoria, sum(monto) AS total
                    FROM finance.expenses
                    WHERE to_char(fecha, 'YYYY-MM') = ANY(:meses)
                      AND ({contabilidad.CLASE_GASTO_SQL}) = 'operativo'
                    GROUP BY 1 ORDER BY 2 DESC
                """),
                {"meses": meses_orden},
            )
        ).all()
        for r in cats:
            cat = r.categoria or "Sin categoría"
            por_cat[cat] = float(r.total or 0)
            if cat in ("Sin categoría", "Otros"):
                sin_cat += float(r.total or 0)

    # ── Margen bruto real: 90 días de ventas contra lo que costó esa mercancía ──
    margen_row = (
        await db.execute(
            text("""
                SELECT coalesce(sum(oi.line_total), 0) AS venta,
                       coalesce(sum(coalesce(p.cost, 0) * oi.quantity), 0) AS costo
                FROM sales.order_items oi
                JOIN sales.orders o ON o.id = oi.order_id
                LEFT JOIN catalog.products p ON p.id = oi.product_id
                WHERE o.occurred_at > now() - interval '90 days'
                  AND o.status <> 'cancelled'
            """)
        )
    ).one()
    venta_90 = float(margen_row.venta or 0)
    costo_90 = float(margen_row.costo or 0)
    margen_pct = ((venta_90 - costo_90) / venta_90 * 100) if venta_90 > 0 else 0.0

    # ── Ventas del último mes y su ritmo diario ──
    v_row = (
        await db.execute(
            text("""
                SELECT coalesce(sum(grand_total), 0) AS total,
                       count(DISTINCT date(occurred_at)) AS dias
                FROM sales.orders
                WHERE occurred_at > now() - interval '30 days' AND status <> 'cancelled'
            """)
        )
    ).one()
    ventas_mes = float(v_row.total or 0)
    dias_venta = int(v_row.dias or 0) or 26

    # ── La cuenta ──
    pe_mes = (gasto_mensual / (margen_pct / 100)) if margen_pct > 0 else 0.0
    pe_dia = pe_mes / dias_venta if dias_venta else 0.0
    sobre = ventas_mes - pe_mes

    if margen_pct <= 0:
        estado = "sin_datos"
    elif sobre < 0:
        estado = "en_perdida"
    elif sobre < pe_mes * 0.1:
        estado = "ajustado"  # menos del 10% de colchón
    else:
        estado = "sano"

    return PuntoEquilibrioOut(
        meses_analizados=n_meses,
        gasto_mensual_promedio=round(gasto_mensual, 2),
        gasto_por_categoria=[
            {"categoria": c, "total": round(v, 2), "mensual": round(v / n_meses, 2)}
            for c, v in sorted(por_cat.items(), key=lambda x: -x[1])
        ],
        ventas_mes_actual=round(ventas_mes, 2),
        venta_diaria_actual=round(ventas_mes / dias_venta, 2) if dias_venta else 0.0,
        margen_bruto_pct=round(margen_pct, 2),
        ventas_90d=round(venta_90, 2),
        costo_90d=round(costo_90, 2),
        punto_equilibrio_mensual=round(pe_mes, 2),
        punto_equilibrio_diario=round(pe_dia, 2),
        dias_habiles_mes=dias_venta,
        sobre_equilibrio=round(sobre, 2),
        estado=estado,
        # Lo que está en "Otros"/"Sin categoría" no se puede analizar. Si es mucho,
        # el diagnóstico pierde precisión y conviene saberlo antes de confiar en él.
        alerta_sin_categoria=round(sin_cat / n_meses, 2),
    )
