"""Tablero ejecutivo (28-dic-2026): los números detrás de /analytics en el admin.

Diego: *"cada pestaña es pobre de análisis y de visual [...] que nos ayude de verdad
como negocio: crecimiento, estancamiento"*.

Una función por pestaña (`resumen`, `ventas`, `clientes`, `productos`,
`rentabilidad`). Reglas:

- **La plata se cuenta como en `contabilidad.py`**: venta válida = no anulada, las
  notas crédito restan en su fecha, el costo es el congelado en la línea.
- **Días y meses en hora de Bogotá.** Día de la semana: 0 = lunes … 6 = domingo.
- **El costo por línea existe desde `costos_desde`** (cuando entró el POS nuevo).
  Antes de esa fecha hay venta pero no utilidad: se devuelve `None`, nunca un
  margen del 100 % inventado.
- Las frases de `diagnostico` y `hallazgos` salen de reglas con los números de la
  base. Aquí no hay IA ni estimaciones sin etiqueta.
"""

from __future__ import annotations

import calendar
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import text

from app.services import contabilidad, tablero_google
from app.services.contabilidad import CLASE_GASTO_SQL
from app.services.contabilidad import VENTA_VALIDA as V
from app.services.notas_credito import NOTA_QUE_RESTA

_TZ = ZoneInfo("America/Bogota")
DIA = "date(timezone('America/Bogota', o.occurred_at))"
MES = "to_char(timezone('America/Bogota', o.occurred_at), 'YYYY-MM')"
#: Primera compra de cada cliente identificado (momento y día en Bogotá).
PRIMERA = f"""
    primera AS (
        SELECT o.customer_id, min(o.occurred_at) AS t, min({DIA}) AS d
        FROM sales.orders o
        WHERE {V} AND o.customer_id IS NOT NULL
        GROUP BY 1
    )
"""
EN_LINEA = "o.channel IN ('PORTAL', 'STORE_WEB')"


# ───────────────────────── utilidades ─────────────────────────


async def _q(db, sql: str, **params) -> list[dict]:
    return [dict(r) for r in (await db.execute(text(sql), params)).mappings().all()]


async def _uno(db, sql: str, **params) -> dict:
    return (await _q(db, sql, **params))[0]


def _f(v) -> float:
    return float(v or 0)


def _delta(actual: float, anterior: float) -> float | None:
    if not anterior:
        return None
    return round((actual - anterior) / abs(anterior) * 100, 1)


def _kpi(actual: float, anterior: float) -> dict:
    return {"valor": actual, "anterior": anterior, "delta_pct": _delta(actual, anterior)}


def _pct(parte: float, total: float) -> float:
    return round(parte / total * 100, 1) if total else 0.0


def _m(v: float) -> str:
    """Plata para leer en una frase: $32,1 M · $845.000."""
    if abs(v) >= 1_000_000:
        return f"${v / 1_000_000:.1f} M".replace(".", ",")
    return f"${v:,.0f}".replace(",", ".")


def _p(v: float | None) -> str:
    if v is None:
        return "sin dato"
    return f"{v:+.1f} %".replace(".", ",")


def _n1(v: float) -> str:
    """Un decimal con coma, sin ',0': 23,4 · 18."""
    return f"{v:.1f}".replace(".", ",").removesuffix(",0")


def _medianoche(d: date) -> datetime:
    return datetime(d.year, d.month, d.day, tzinfo=_TZ).astimezone(UTC)


def _hoy() -> date:
    return datetime.now(_TZ).date()


def _inicio_mes(d: date, meses_atras: int = 0) -> date:
    y, m = d.year, d.month - meses_atras
    while m <= 0:
        y, m = y - 1, m + 12
    return date(y, m, 1)


def _periodo(since: datetime, until: datetime) -> dict:
    desde = contabilidad.fecha_bogota(since)
    hasta = contabilidad.fecha_bogota(until - timedelta(seconds=1))
    span = until - since
    return {
        "desde": desde.isoformat(),
        "hasta": hasta.isoformat(),
        "dias": (hasta - desde).days + 1,
        "anterior_desde": contabilidad.fecha_bogota(since - span).isoformat(),
        "anterior_hasta": contabilidad.fecha_bogota(since - timedelta(seconds=1)).isoformat(),
    }


async def _costos_desde(db) -> date | None:
    r = await _uno(
        db,
        f"""SELECT min({DIA}) AS d FROM sales.order_items i
            JOIN sales.orders o ON o.id = i.order_id WHERE {V}""",
    )
    return r["d"]


# ───────────────────────── piezas compartidas ─────────────────────────


async def _serie_diaria(db, since: datetime, until: datetime) -> list[dict]:
    """Un renglón por día calendario (también los días sin venta)."""
    ventas = await _q(
        db,
        f"""SELECT {DIA} AS fecha, sum(o.grand_total) AS ventas, count(*) AS n
            FROM sales.orders o
            WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V} GROUP BY 1""",
        s=since,
        u=until,
    )
    costos = await _q(
        db,
        f"""SELECT {DIA} AS fecha, sum(i.unit_cost * i.quantity) AS costo
            FROM sales.order_items i JOIN sales.orders o ON o.id = i.order_id
            WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V} GROUP BY 1""",
        s=since,
        u=until,
    )
    notas = await _q(
        db,
        f"""SELECT date(timezone('America/Bogota', nc.issued_at)) AS fecha,
                   sum(nc.total) AS total, sum(nc.cost_total) AS costo
            FROM sales.credit_notes nc JOIN sales.orders o ON o.id = nc.order_id
            WHERE nc.issued_at >= :s AND nc.issued_at < :u AND {NOTA_QUE_RESTA} GROUP BY 1""",
        s=since,
        u=until,
    )
    v = {r["fecha"]: r for r in ventas}
    c = {r["fecha"]: _f(r["costo"]) for r in costos}
    nd = {r["fecha"]: r for r in notas}
    desde = contabilidad.fecha_bogota(since)
    hasta = contabilidad.fecha_bogota(until - timedelta(seconds=1))
    out = []
    d = desde
    while d <= hasta:
        nota = nd.get(d)
        vt = (_f(v[d]["ventas"]) if d in v else 0.0) - (_f(nota["total"]) if nota else 0.0)
        ct = c.get(d, 0.0) - (_f(nota["costo"]) if nota else 0.0)
        out.append(
            {
                "fecha": d.isoformat(),
                "dow": d.weekday(),
                "ventas": vt,
                "n": int(v[d]["n"]) if d in v else 0,
                "costo": ct,
            }
        )
        d += timedelta(days=1)
    return out


async def _clientes_periodo(db, since: datetime, until: datetime) -> dict:
    r = await _uno(
        db,
        f"""WITH {PRIMERA}
            SELECT count(DISTINCT o.customer_id) AS clientes,
                   count(DISTINCT o.customer_id) FILTER (WHERE p.t >= :s) AS nuevos,
                   coalesce(sum(o.grand_total) FILTER (WHERE p.t >= :s), 0) AS ventas_nuevos,
                   coalesce(sum(o.grand_total) FILTER (WHERE p.t < :s), 0) AS ventas_recurrentes,
                   coalesce(sum(o.grand_total) FILTER (WHERE o.customer_id IS NULL), 0)
                       AS ventas_sin_cliente,
                   count(*) FILTER (WHERE o.customer_id IS NULL) AS n_sin_cliente,
                   count(*) AS n
            FROM sales.orders o LEFT JOIN primera p ON p.customer_id = o.customer_id
            WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V}""",
        s=since,
        u=until,
    )
    clientes, nuevos = int(r["clientes"]), int(r["nuevos"])
    return {
        "clientes": clientes,
        "nuevos": nuevos,
        "recurrentes": clientes - nuevos,
        "ventas_nuevos": _f(r["ventas_nuevos"]),
        "ventas_recurrentes": _f(r["ventas_recurrentes"]),
        "ventas_sin_cliente": _f(r["ventas_sin_cliente"]),
        "n_sin_cliente": int(r["n_sin_cliente"]),
        "n": int(r["n"]),
    }


async def _mensual(db, meses: int = 12) -> list[dict]:
    """Un renglón por mes calendario: venta, clientes y (si hay costo) utilidad."""
    hoy = _hoy()
    desde = _inicio_mes(hoy, meses - 1)
    since = _medianoche(desde)
    cd = await _costos_desde(db)
    ventas = await _q(
        db,
        f"""WITH {PRIMERA}
            SELECT {MES} AS mes, sum(o.grand_total) AS ventas, count(*) AS n,
                   coalesce(sum((o.metadata->'ingreso_adicional'->>'valor')::numeric), 0) AS adicionales,
                   count(DISTINCT o.customer_id) AS clientes,
                   count(DISTINCT o.customer_id)
                       FILTER (WHERE to_char(p.d, 'YYYY-MM') = {MES}) AS nuevos,
                   coalesce(sum(o.grand_total)
                       FILTER (WHERE to_char(p.d, 'YYYY-MM') = {MES}), 0) AS ventas_nuevos,
                   coalesce(sum(o.grand_total) FILTER (WHERE {EN_LINEA}), 0) AS ventas_en_linea,
                   count(*) FILTER (WHERE {EN_LINEA}) AS n_en_linea,
                   count(DISTINCT {DIA}) AS dias_con_venta
            FROM sales.orders o LEFT JOIN primera p ON p.customer_id = o.customer_id
            WHERE o.occurred_at >= :s AND {V} GROUP BY 1""",
        s=since,
    )
    costos = await _q(
        db,
        f"""SELECT {MES} AS mes, sum(i.unit_cost * i.quantity) AS costo
            FROM sales.order_items i JOIN sales.orders o ON o.id = i.order_id
            WHERE o.occurred_at >= :s AND {V} GROUP BY 1""",
        s=since,
    )
    notas = await _q(
        db,
        f"""SELECT to_char(timezone('America/Bogota', nc.issued_at), 'YYYY-MM') AS mes,
                   sum(nc.total) AS total, sum(nc.cost_total) AS costo
            FROM sales.credit_notes nc JOIN sales.orders o ON o.id = nc.order_id
            WHERE nc.issued_at >= :s AND {NOTA_QUE_RESTA} GROUP BY 1""",
        s=since,
    )
    v = {r["mes"]: r for r in ventas}
    c = {r["mes"]: _f(r["costo"]) for r in costos}
    nd = {r["mes"]: r for r in notas}
    out = []
    for k in range(meses):
        d = _inicio_mes(hoy, meses - 1 - k)
        mes = d.strftime("%Y-%m")
        r = v.get(mes)
        nota = nd.get(mes)
        vt = (_f(r["ventas"]) if r else 0.0) - (_f(nota["total"]) if nota else 0.0)
        n = int(r["n"]) if r else 0
        con_costo = bool(cd and d >= cd)
        costo = c.get(mes, 0.0) - (_f(nota["costo"]) if nota else 0.0)
        en_curso = d.year == hoy.year and d.month == hoy.month
        bruta = vt - costo + (_f(r["adicionales"]) if r else 0.0)
        out.append(
            {
                "mes": mes,
                "ventas": vt,
                "n": n,
                "ticket": round(vt / n) if n else 0,
                "clientes": int(r["clientes"]) if r else 0,
                "nuevos": int(r["nuevos"]) if r else 0,
                "ventas_nuevos": _f(r["ventas_nuevos"]) if r else 0.0,
                "ventas_en_linea": _f(r["ventas_en_linea"]) if r else 0.0,
                "n_en_linea": int(r["n_en_linea"]) if r else 0,
                "dias_con_venta": int(r["dias_con_venta"]) if r else 0,
                "utilidad_bruta": bruta if con_costo else None,
                "margen_pct": _pct(bruta, vt) if con_costo else None,
                "en_curso": en_curso,
                "dias": hoy.day if en_curso else calendar.monthrange(d.year, d.month)[1],
            }
        )
    return out


async def _productos_periodo(db, since: datetime, until: datetime) -> list[dict]:
    filas = await _q(
        db,
        f"""SELECT i.product_id AS id, max(p.sku) AS sku,
                   coalesce(max(p.name), max(i.name_snapshot)) AS nombre,
                   coalesce(max(c.name), 'Sin categoría') AS categoria,
                   coalesce(max(b.name), 'Sin marca') AS marca,
                   max(p.pet_type) AS especie,
                   sum(i.quantity) AS unidades, sum(i.line_total) AS ventas,
                   sum(i.unit_cost * i.quantity) AS costo,
                   count(DISTINCT o.id) AS n_ventas,
                   count(DISTINCT o.customer_id) AS clientes
            FROM sales.order_items i
            JOIN sales.orders o ON o.id = i.order_id
            LEFT JOIN catalog.products p ON p.id = i.product_id
            LEFT JOIN catalog.categories c ON c.id = p.category_id
            LEFT JOIN catalog.brands b ON b.id = p.brand_id
            WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V}
            GROUP BY 1""",
        s=since,
        u=until,
    )
    return [
        {
            "id": str(r["id"]),
            "sku": r["sku"],
            "nombre": r["nombre"],
            "categoria": r["categoria"],
            "marca": r["marca"],
            "especie": r["especie"],
            "unidades": int(r["unidades"] or 0),
            "ventas": _f(r["ventas"]),
            "costo": _f(r["costo"]),
            "utilidad": _f(r["ventas"]) - _f(r["costo"]),
            "margen_pct": _pct(_f(r["ventas"]) - _f(r["costo"]), _f(r["ventas"])),
            "n_ventas": int(r["n_ventas"] or 0),
            "clientes": int(r["clientes"] or 0),
        }
        for r in filas
    ]


def _agrupar(productos: list[dict], anteriores: list[dict], clave: str) -> list[dict]:
    """Suma los productos por categoría o marca y los compara con el período anterior."""
    ant: dict[str, float] = {}
    for p in anteriores:
        ant[p[clave]] = ant.get(p[clave], 0.0) + p["ventas"]
    g: dict[str, dict] = {}
    for p in productos:
        k = p[clave]
        a = g.setdefault(
            k, {"nombre": k, "ventas": 0.0, "costo": 0.0, "unidades": 0, "productos": 0}
        )
        a["ventas"] += p["ventas"]
        a["costo"] += p["costo"]
        a["unidades"] += p["unidades"]
        a["productos"] += 1
    for k, va in ant.items():
        g.setdefault(k, {"nombre": k, "ventas": 0.0, "costo": 0.0, "unidades": 0, "productos": 0})
        g[k]["ventas_ant"] = va
    total = sum(a["ventas"] for a in g.values())
    out = []
    for a in g.values():
        a.setdefault("ventas_ant", 0.0)
        a["utilidad"] = a["ventas"] - a["costo"]
        a["margen_pct"] = _pct(a["utilidad"], a["ventas"])
        a["pct"] = _pct(a["ventas"], total)
        a["delta"] = a["ventas"] - a["ventas_ant"]
        a["delta_pct"] = _delta(a["ventas"], a["ventas_ant"])
        out.append(a)
    return sorted(out, key=lambda a: -a["ventas"])


async def _inventario(db) -> dict:
    """Foto de HOY: cuánto hay, qué está quieto y qué se vende pero está agotado."""
    hoy = _hoy()
    filas = await _q(
        db,
        f"""WITH st AS (
                SELECT product_id, sum(quantity - reserved) AS disp
                FROM inventory.stock GROUP BY 1
            ), v AS (
                SELECT i.product_id, max({DIA}) AS ultima,
                       sum(i.line_total) FILTER (WHERE {DIA} > :d45) AS ventas_45,
                       sum(i.quantity) FILTER (WHERE {DIA} > :d45) AS unidades_45,
                       count(DISTINCT {DIA}) FILTER (WHERE {DIA} > :d45) AS dias_venta_45
                FROM sales.order_items i JOIN sales.orders o ON o.id = i.order_id
                WHERE {V} GROUP BY 1
            )
            SELECT p.id, p.sku, p.name AS nombre, coalesce(c.name, 'Sin categoría') AS categoria,
                   coalesce(st.disp, 0) AS disp, p.cost AS costo, p.price AS precio,
                   v.ultima, coalesce(v.ventas_45, 0) AS ventas_45,
                   coalesce(v.unidades_45, 0) AS unidades_45,
                   coalesce(v.dias_venta_45, 0) AS dias_venta_45
            FROM catalog.products p
            LEFT JOIN st ON st.product_id = p.id
            LEFT JOIN v ON v.product_id = p.id
            LEFT JOIN catalog.categories c ON c.id = p.category_id
            WHERE p.is_active AND p.deleted_at IS NULL""",
        d45=hoy - timedelta(days=45),
    )
    valor = 0.0
    valor_venta = 0.0
    con_stock = 0
    por_categoria: dict[str, float] = {}
    stock: dict[str, int] = {}
    quietos, agotados = [], []
    for r in filas:
        disp = int(r["disp"] or 0)
        stock[str(r["id"])] = disp
        if disp > 0:
            capital = disp * _f(r["costo"])
            valor += capital
            valor_venta += disp * _f(r["precio"])
            con_stock += 1
            por_categoria[r["categoria"]] = por_categoria.get(r["categoria"], 0.0) + capital
            dias = (hoy - r["ultima"]).days if r["ultima"] else None
            if dias is None or dias > 90:
                quietos.append(
                    {
                        "id": str(r["id"]),
                        "nombre": r["nombre"],
                        "categoria": r["categoria"],
                        "stock": disp,
                        "capital": capital,
                        "dias_sin_venta": dias,
                    }
                )
        elif int(r["dias_venta_45"]) >= 2:
            # Un bulto que se pide y sale el mismo día vive en cero: eso no es un agotado.
            # Solo cuenta lo que se vendió en 2 o más días distintos de los últimos 45.
            agotados.append(
                {
                    "id": str(r["id"]),
                    "nombre": r["nombre"],
                    "categoria": r["categoria"],
                    "ventas_45": _f(r["ventas_45"]),
                    "unidades_45": int(r["unidades_45"] or 0),
                    "dias_venta_45": int(r["dias_venta_45"]),
                    "dias_sin_venta": (hoy - r["ultima"]).days,
                    "ultima_venta": r["ultima"].isoformat() if r["ultima"] else None,
                }
            )
    quietos.sort(key=lambda x: -x["capital"])
    agotados.sort(key=lambda x: -x["ventas_45"])
    return {
        "valor_costo": valor,
        "valor_venta": valor_venta,
        "skus_con_stock": con_stock,
        "por_categoria": por_categoria,
        "stock": stock,
        "quietos": {
            "n": len(quietos),
            "capital": sum(x["capital"] for x in quietos),
            "top": quietos[:12],
        },
        "agotados": {
            "n": len(agotados),
            "ventas_45": sum(x["ventas_45"] for x in agotados),
            "top": agotados[:12],
        },
    }


async def _recompra(db) -> dict:
    """¿El cliente nuevo vuelve? Segunda compra en un día distinto al de la primera."""
    hoy = _hoy()
    r = await _uno(
        db,
        f"""WITH dias AS (
                SELECT o.customer_id, {DIA} AS d FROM sales.orders o
                WHERE {V} AND o.customer_id IS NOT NULL GROUP BY 1, 2
            ), r AS (
                SELECT customer_id, d,
                       row_number() OVER (PARTITION BY customer_id ORDER BY d) AS rn,
                       d - lag(d) OVER (PARTITION BY customer_id ORDER BY d) AS espera
                FROM dias
            ), pares AS (
                SELECT a.customer_id, a.d AS d1, b.d AS d2
                FROM r a LEFT JOIN r b ON b.customer_id = a.customer_id AND b.rn = 2
                WHERE a.rn = 1
            )
            SELECT (SELECT count(*) FROM pares WHERE d1 <= :c90) AS base,
                   (SELECT count(*) FROM pares WHERE d1 <= :c90 AND d2 - d1 <= 30) AS r30,
                   (SELECT count(*) FROM pares WHERE d1 <= :c90 AND d2 - d1 <= 60) AS r60,
                   (SELECT count(*) FROM pares WHERE d1 <= :c90 AND d2 - d1 <= 90) AS r90,
                   (SELECT count(*) FROM pares WHERE d1 <= :c90 AND d1 > :c180) AS base_rec,
                   (SELECT count(*) FROM pares
                     WHERE d1 <= :c90 AND d1 > :c180 AND d2 - d1 <= 60) AS r60_rec,
                   (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY espera)
                      FROM r WHERE espera IS NOT NULL) AS mediana_espera""",
        c90=hoy - timedelta(days=90),
        c180=hoy - timedelta(days=180),
    )
    base = int(r["base"] or 0)
    return {
        "base": base,
        "pct_30": _pct(int(r["r30"] or 0), base),
        "pct_60": _pct(int(r["r60"] or 0), base),
        "pct_90": _pct(int(r["r90"] or 0), base),
        "base_reciente": int(r["base_rec"] or 0),
        "pct_60_reciente": _pct(int(r["r60_rec"] or 0), int(r["base_rec"] or 0)),
        "mediana_dias_entre_compras": round(_f(r["mediana_espera"]))
        if r["mediana_espera"] is not None
        else None,
    }


async def _cartera(db) -> dict:
    """Ventas que todavía deben plata, por antigüedad."""
    r = await _uno(
        db,
        f"""SELECT count(*) AS n, coalesce(sum(o.balance_due), 0) AS valor,
                   coalesce(sum(o.balance_due) FILTER (
                       WHERE CAST(:hoy AS date) - {DIA} <= 30), 0) AS hasta_30,
                   coalesce(sum(o.balance_due) FILTER (
                       WHERE CAST(:hoy AS date) - {DIA} BETWEEN 31 AND 90), 0) AS de_31_a_90,
                   coalesce(sum(o.balance_due) FILTER (
                       WHERE CAST(:hoy AS date) - {DIA} > 90), 0) AS mas_de_90,
                   count(DISTINCT o.customer_id) AS clientes
            FROM sales.orders o WHERE {V} AND o.balance_due > 0""",
        hoy=_hoy(),
    )
    return {k: (int(v) if k in ("n", "clientes") else _f(v)) for k, v in r.items()}


async def _top10_share(db, since: datetime, until: datetime) -> float:
    r = await _uno(
        db,
        f"""WITH c AS (
                SELECT o.customer_id, sum(o.grand_total) AS v FROM sales.orders o
                WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V}
                  AND o.customer_id IS NOT NULL GROUP BY 1
            )
            SELECT coalesce((SELECT sum(v) FROM (SELECT v FROM c ORDER BY v DESC LIMIT 10) t), 0)
                       AS top, coalesce((SELECT sum(o.grand_total) FROM sales.orders o
                         WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V}), 0) AS total""",
        s=since,
        u=until,
    )
    return _pct(_f(r["top"]), _f(r["total"]))


# ───────────────────────── RESUMEN ─────────────────────────


async def _ritmo(db, mensual: list[dict]) -> dict:
    """Cómo va el mes en curso, sin importar el filtro de fechas."""
    hoy = _hoy()
    inicio = _inicio_mes(hoy)
    dias_mes = calendar.monthrange(hoy.year, hoy.month)[1]
    fin = date(hoy.year, hoy.month, dias_mes)
    serie = await _serie_diaria(
        db, _medianoche(min(inicio, hoy - timedelta(days=56))), datetime.now(UTC)
    )
    por_fecha = {date.fromisoformat(r["fecha"]): r["ventas"] for r in serie}
    # Promedio por día de la semana de las últimas 8 semanas completas (sin hoy).
    prom = [0.0] * 7
    for k in range(1, 57):
        d = hoy - timedelta(days=k)
        prom[d.weekday()] += por_fecha.get(d, 0.0) / 8
    mtd_ayer = sum(v for d, v in por_fecha.items() if inicio <= d < hoy)
    hoy_v = por_fecha.get(hoy, 0.0)
    resto = sum(prom[(hoy + timedelta(days=k)).weekday()] for k in range(1, (fin - hoy).days + 1))
    proyeccion = mtd_ayer + max(hoy_v, prom[hoy.weekday()]) + resto

    ini_ant = _inicio_mes(hoy, 1)
    corte = min(hoy.day, calendar.monthrange(ini_ant.year, ini_ant.month)[1])
    r = await _uno(
        db,
        f"""SELECT coalesce(sum(o.grand_total), 0) AS v FROM sales.orders o
            WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V}""",
        s=_medianoche(ini_ant),
        u=_medianoche(date(ini_ant.year, ini_ant.month, corte) + timedelta(days=1)),
    )
    est_ant = await contabilidad.estado_resultados(db, _medianoche(ini_ant), _medianoche(inicio))
    cerrados = [m for m in mensual if not m["en_curso"]]
    mejor = max(cerrados, key=lambda m: m["ventas"]) if cerrados else None
    acumulado = []
    suma = 0.0
    for k in range(dias_mes):
        d = inicio + timedelta(days=k)
        if d <= hoy:
            suma += por_fecha.get(d, 0.0)
            acumulado.append({"dia": k + 1, "real": suma, "proyectado": suma if d == hoy else None})
        else:
            suma += prom[d.weekday()]
            acumulado.append({"dia": k + 1, "real": None, "proyectado": suma})
    return {
        "mes": inicio.strftime("%Y-%m"),
        "dia": hoy.day,
        "dias_mes": dias_mes,
        "ventas_mtd": mtd_ayer + hoy_v,
        "mismo_corte_mes_anterior": _f(r["v"]),
        "mes_anterior_total": est_ant["ventas_netas"],
        "proyeccion": proyeccion,
        "punto_equilibrio": est_ant["punto_equilibrio"],
        "equilibrio_mes_base": ini_ant.strftime("%Y-%m"),
        "mejor_mes": {"mes": mejor["mes"], "ventas": mejor["ventas"]} if mejor else None,
        "acumulado": acumulado,
    }


async def _diagnostico(db, mensual: list[dict]) -> dict:
    """¿Crece, se estanca o cae? Tres bloques de 28 días (mismos días de la semana)."""
    hoy = _hoy()
    filas = await _q(
        db,
        f"""WITH {PRIMERA}
            SELECT ((CAST(:hoy AS date) - {DIA}) - 1) / 28 AS bloque,
                   sum(o.grand_total) AS ventas, count(*) AS n,
                   count(DISTINCT o.customer_id) AS clientes,
                   count(DISTINCT o.customer_id) FILTER (
                       WHERE ((CAST(:hoy AS date) - p.d) - 1) / 28
                           = ((CAST(:hoy AS date) - {DIA}) - 1) / 28) AS nuevos
            FROM sales.orders o LEFT JOIN primera p ON p.customer_id = o.customer_id
            WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V}
            GROUP BY 1""",
        hoy=hoy,
        s=_medianoche(hoy - timedelta(days=84)),
        u=_medianoche(hoy),
    )
    por = {int(r["bloque"]): r for r in filas}
    bloques = []
    for b in (2, 1, 0):
        r = por.get(b)
        ventas = _f(r["ventas"]) if r else 0.0
        n = int(r["n"]) if r else 0
        bloques.append(
            {
                "desde": (hoy - timedelta(days=28 * (b + 1))).isoformat(),
                "hasta": (hoy - timedelta(days=28 * b + 1)).isoformat(),
                "ventas": ventas,
                "n": n,
                "ticket": round(ventas / n) if n else 0,
                "clientes": int(r["clientes"]) if r else 0,
                "nuevos": int(r["nuevos"]) if r else 0,
            }
        )
    c, b, a = bloques  # a = los 28 días más recientes
    d_ventas = _delta(a["ventas"], b["ventas"])
    d_prev = _delta(b["ventas"], c["ventas"])
    cerrados = [m for m in mensual if not m["en_curso"]]
    d_trim = None
    if len(cerrados) >= 6:
        d_trim = _delta(
            sum(m["ventas"] for m in cerrados[-3:]), sum(m["ventas"] for m in cerrados[-6:-3])
        )
    if d_ventas is None:
        estado, titulo = "estable", "Todavía no hay historia suficiente para comparar"
    elif d_ventas > 5:
        estado, titulo = "creciendo", "El negocio está creciendo"
    elif d_ventas < -5:
        estado, titulo = "cayendo", "Las ventas vienen cayendo"
    else:
        estado, titulo = "estable", "El negocio está estancado: ni crece ni cae"

    razones = [
        f"Últimos 28 días: {_m(a['ventas'])} contra {_m(b['ventas'])} en los 28 anteriores "
        f"({_p(d_ventas)})."
    ]
    d_n, d_t = _delta(a["n"], b["n"]), _delta(a["ticket"], b["ticket"])
    if d_n is not None and d_t is not None:
        if abs(d_n) >= abs(d_t):
            razones.append(
                f"Lo que más pesa es el número de ventas: {a['n']} contra {b['n']} ({_p(d_n)}). "
                f"El ticket se movió {_p(d_t)} ({_m(a['ticket'])})."
            )
        else:
            razones.append(
                f"Lo que más pesa es el ticket: {_m(a['ticket'])} contra {_m(b['ticket'])} "
                f"({_p(d_t)}). El número de ventas se movió {_p(d_n)} ({a['n']})."
            )
    razones.append(
        f"Compraron {a['clientes']} clientes distintos (antes {b['clientes']}); "
        f"{a['nuevos']} eran nuevos (antes {b['nuevos']})."
    )
    if d_prev is not None:
        if d_ventas is not None and d_ventas > 2 and d_prev > 2:
            razones.append("Es el segundo bloque de 28 días seguido al alza.")
        elif d_ventas is not None and d_ventas < -2 and d_prev < -2:
            razones.append("Es el segundo bloque de 28 días seguido a la baja.")
        elif d_ventas is not None and abs(d_ventas) <= 5 and d_prev < -5:
            razones.append(
                f"Viene de una caída de {_p(d_prev)} en el bloque anterior: frenó, no repuntó."
            )
        elif d_ventas is not None and abs(d_ventas) <= 5 and d_prev > 5:
            razones.append(
                f"Viene de crecer {_p(d_prev)} en el bloque anterior: el impulso se detuvo."
            )
    if d_trim is not None:
        razones.append(
            f"Fondo: los últimos 3 meses cerrados contra los 3 anteriores van {_p(d_trim)}."
        )
    return {
        "estado": estado,
        "titulo": titulo,
        "razones": razones,
        "bloques": bloques,
        "delta_pct": d_ventas,
        "delta_trimestre_pct": d_trim,
    }


async def resumen(db, since: datetime, until: datetime) -> dict:
    span = until - since
    antes = since - span
    cd = await _costos_desde(db)
    per = _periodo(since, until)
    est = await contabilidad.estado_resultados(db, since, until)
    ant = await contabilidad.estado_resultados(db, antes, since)
    cli = await _clientes_periodo(db, since, until)
    cli_ant = await _clientes_periodo(db, antes, since)
    mensual = await _mensual(db, 12)
    con_costo = bool(cd and date.fromisoformat(per["anterior_desde"]) >= cd)

    upv = round(est["unidades"] / est["n_ventas"], 2) if est["n_ventas"] else 0.0
    upv_ant = round(ant["unidades"] / ant["n_ventas"], 2) if ant["n_ventas"] else 0.0
    kpis = {
        "ventas": _kpi(est["ventas_netas"], ant["ventas_netas"]),
        "utilidad_bruta": _kpi(est["utilidad_bruta"], ant["utilidad_bruta"]),
        "margen_pct": {
            "valor": est["margen_bruto_pct"],
            "anterior": ant["margen_bruto_pct"],
            "delta_pts": round(est["margen_bruto_pct"] - ant["margen_bruto_pct"], 1),
        },
        "n_ventas": _kpi(est["n_ventas"], ant["n_ventas"]),
        "ticket": _kpi(est["ticket_promedio"], ant["ticket_promedio"]),
        "clientes": _kpi(cli["clientes"], cli_ant["clientes"]),
        "nuevos": _kpi(cli["nuevos"], cli_ant["nuevos"]),
        "unidades_por_venta": _kpi(upv, upv_ant),
        "utilidad_neta": _kpi(est["utilidad_neta"], ant["utilidad_neta"]),
        "gastos": _kpi(
            est["gastos_operativos"] + est["comision_tarjeta"],
            ant["gastos_operativos"] + ant["comision_tarjeta"],
        ),
    }

    # De dónde sale el cambio: más (o menos) ventas, o ventas más grandes.
    n_a, n_b = est["n_ventas"], ant["n_ventas"]
    t_b = ant["ticket_promedio"]
    puente = {
        "anterior": ant["ventas_netas"],
        "actual": est["ventas_netas"],
        "efecto_numero": (n_a - n_b) * t_b,
        "efecto_ticket": est["ventas_netas"] - ant["ventas_netas"] - (n_a - n_b) * t_b,
        "nuevos": cli["ventas_nuevos"] - cli_ant["ventas_nuevos"],
        "recurrentes": cli["ventas_recurrentes"] - cli_ant["ventas_recurrentes"],
        "sin_cliente": cli["ventas_sin_cliente"] - cli_ant["ventas_sin_cliente"],
    }

    # ── Hallazgos: reglas sobre los números, ordenados por lo que más plata mueve ──
    hallazgos: list[dict] = []

    def hallazgo(tono: str, titulo: str, detalle: str, pestana: str) -> None:
        hallazgos.append({"tono": tono, "titulo": titulo, "detalle": detalle, "pestana": pestana})

    inv = await _inventario(db)
    if inv["agotados"]["n"]:
        ag = inv["agotados"]
        hallazgo(
            "malo",
            f"{ag['n']} productos que rotan están en cero",
            f"Se vendieron en 2 o más días distintos de los últimos 45 y hoy no hay "
            f"existencias. Juntos venían vendiendo {_m(ag['ventas_45'] / 45)} por día. "
            f"El primero: {ag['top'][0]['nombre']}.",
            "productos",
        )
    if inv["quietos"]["capital"] > 0:
        qu = inv["quietos"]
        hallazgo(
            "alerta",
            f"{_m(qu['capital'])} en mercancía que no se mueve hace más de 90 días",
            f"Son {qu['n']} productos con existencias, el "
            f"{_n1(_pct(qu['capital'], inv['valor_costo']))} % del inventario a costo "
            f"({_m(inv['valor_costo'])}).",
            "productos",
        )
    if con_costo:
        prods = await _productos_periodo(db, since, until)
        prods_ant = await _productos_periodo(db, antes, since)
        cats = [c for c in _agrupar(prods, prods_ant, "categoria") if c["nombre"]]
        if cats:
            sube = max(cats, key=lambda c: c["delta"])
            baja = min(cats, key=lambda c: c["delta"])
            if sube["delta"] > 0:
                hallazgo(
                    "bueno",
                    f"{sube['nombre'].capitalize()} es lo que más empuja",
                    f"Vendió {_m(sube['ventas'])}, {_m(sube['delta'])} más que el período "
                    f"anterior ({_p(sube['delta_pct'])}), con margen de "
                    f"{_n1(sube['margen_pct'])} %.",
                    "productos",
                )
            if baja["delta"] < 0:
                hallazgo(
                    "alerta",
                    f"{baja['nombre'].capitalize()} es lo que más frena",
                    f"Vendió {_m(baja['ventas'])}, {_m(-baja['delta'])} menos que el período "
                    f"anterior ({_p(baja['delta_pct'])}).",
                    "productos",
                )
        pts = kpis["margen_pct"]["delta_pts"]
        if abs(pts) >= 1:
            hallazgo(
                "bueno" if pts > 0 else "alerta",
                f"El margen {'subió' if pts > 0 else 'bajó'} {_n1(abs(pts))} puntos",
                f"Margen bruto de {_n1(est['margen_bruto_pct'])} % contra "
                f"{_n1(ant['margen_bruto_pct'])} % el período anterior. Cada punto son "
                f"{_m(est['ventas_netas'] / 100)} de utilidad en este período.",
                "rentabilidad",
            )
    rec = await _recompra(db)
    if rec["base"] >= 30:
        de_10 = round(rec["pct_60"] / 10)
        hallazgo(
            "bueno" if rec["pct_60"] >= 45 else "alerta",
            f"{de_10} de cada 10 clientes nuevos vuelven antes de 60 días",
            f"De {rec['base']} clientes con más de 90 días de antigüedad, el "
            f"{rec['pct_60']:.0f} % hizo una segunda compra en 60 días. Los demás compraron "
            "una vez y no regresaron a tiempo: ahí está el crecimiento más barato.",
            "clientes",
        )
    top10 = await _top10_share(db, since, until)
    if top10 >= 20:
        hallazgo(
            "alerta" if top10 >= 30 else "info",
            f"10 clientes hacen el {top10:.0f} % de la venta",
            "Perder a uno solo se nota en el mes. Vale la pena saber quiénes son y cuidar "
            "que no se enfríen.",
            "clientes",
        )
    if est["punto_equilibrio"]:
        cob = est["cobertura_pct"]
        hallazgo(
            "bueno" if cob >= 100 else "malo",
            "El período cubre sus gastos"
            if cob >= 100
            else "El período todavía no cubre sus gastos",
            f"Con este margen había que vender {_m(est['punto_equilibrio'])} para pagar los "
            f"gastos registrados; se vendió {_m(est['ventas_netas'])} ({cob:.0f} %).",
            "rentabilidad",
        )
    cartera = await _cartera(db)
    if cartera["valor"] > 0:
        hallazgo(
            "alerta" if cartera["mas_de_90"] > 0 else "info",
            f"{_m(cartera['valor'])} por cobrar en {cartera['n']} ventas",
            f"{_m(cartera['mas_de_90'])} tienen más de 90 días, {_m(cartera['de_31_a_90'])} entre "
            f"31 y 90, y {_m(cartera['hasta_30'])} son del último mes.",
            "ventas",
        )
    en_linea = await _uno(
        db,
        f"""SELECT coalesce(sum(o.grand_total), 0) AS v, count(*) AS n FROM sales.orders o
            WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V} AND {EN_LINEA}""",
        s=since,
        u=until,
    )
    hallazgo(
        "info",
        f"La venta en línea es el {_n1(_pct(_f(en_linea['v']), est['ventas_netas']))} % del total",
        f"{int(en_linea['n'])} pedidos por la web y el portal ({_m(_f(en_linea['v']))}) en el "
        "período. El resto entra por el mostrador.",
        "ventas",
    )

    return {
        "periodo": per,
        "costos_desde": cd.isoformat() if cd else None,
        "con_costo": con_costo,
        "kpis": kpis,
        "serie": await _serie_diaria(db, since, until),
        "serie_anterior": await _serie_diaria(db, antes, since),
        "mensual": mensual,
        "ritmo": await _ritmo(db, mensual),
        "diagnostico": await _diagnostico(db, mensual),
        "puente": puente,
        "clientes": cli,
        "hallazgos": hallazgos,
    }


# ───────────────────────── VENTAS ─────────────────────────

_METODO = "initcap(lower(trim({col})))"
_TRAMOS = [
    (0, 20_000),
    (20_000, 50_000),
    (50_000, 100_000),
    (100_000, 200_000),
    (200_000, 400_000),
    (400_000, None),
]


async def _metodos(db, since: datetime, until: datetime) -> dict[str, dict]:
    """Por dónde entra la plata. Una venta con dos pagos cuenta cada pago en su método."""
    filas = await _q(
        db,
        f"""SELECT metodo, sum(valor) AS ventas, count(*) AS n FROM (
                SELECT {_METODO.format(col="p.method")} AS metodo, p.amount AS valor
                FROM sales.payments p JOIN sales.orders o ON o.id = p.order_id
                WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V}
                UNION ALL
                SELECT CASE WHEN o.balance_due > 0 THEN 'Por cobrar'
                            ELSE coalesce({_METODO.format(col="o.payment_method")}, 'Sin registrar')
                       END, o.grand_total
                FROM sales.orders o
                WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V}
                  AND NOT EXISTS (SELECT 1 FROM sales.payments p WHERE p.order_id = o.id)
            ) t GROUP BY 1""",
        s=since,
        u=until,
    )
    return {r["metodo"]: {"ventas": _f(r["ventas"]), "n": int(r["n"])} for r in filas}


async def ventas(db, since: datetime, until: datetime) -> dict:
    span = until - since
    antes = since - span
    hoy = _hoy()
    serie = await _serie_diaria(db, since, until)
    serie_ant = await _serie_diaria(db, antes, since)

    # Semanas (lunes a domingo), 26 hacia atrás: el estancamiento se ve aquí antes que en el mes.
    lunes = hoy - timedelta(days=hoy.weekday())
    semanas_raw = await _serie_diaria(
        db, _medianoche(lunes - timedelta(weeks=25)), datetime.now(UTC)
    )
    semanas: dict[str, dict] = {}
    for r in semanas_raw:
        d = date.fromisoformat(r["fecha"])
        k = (d - timedelta(days=d.weekday())).isoformat()
        s = semanas.setdefault(k, {"semana": k, "ventas": 0.0, "n": 0, "en_curso": False})
        s["ventas"] += r["ventas"]
        s["n"] += r["n"]
    semanal = sorted(semanas.values(), key=lambda s: s["semana"])
    if semanal:
        semanal[-1]["en_curso"] = hoy.weekday() < 6

    por_dia = []
    for dow in range(7):
        ds = [r for r in serie if r["dow"] == dow]
        abiertos = [r for r in ds if r["n"] > 0]
        v = sum(r["ventas"] for r in abiertos)
        n = sum(r["n"] for r in abiertos)
        por_dia.append(
            {
                "dow": dow,
                "dias": len(ds),
                "dias_abiertos": len(abiertos),
                "ventas": v,
                "ventas_promedio": round(v / len(abiertos)) if abiertos else 0,
                "n_promedio": round(n / len(abiertos), 1) if abiertos else 0,
                "ticket": round(v / n) if n else 0,
            }
        )

    calor = await _q(
        db,
        f"""SELECT extract(isodow FROM timezone('America/Bogota', o.occurred_at))::int - 1 AS dow,
                   extract(hour FROM timezone('America/Bogota', o.occurred_at))::int AS hora,
                   count(*) AS n, sum(o.grand_total) AS ventas
            FROM sales.orders o
            WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V} GROUP BY 1, 2""",
        s=since,
        u=until,
    )

    casos = " ".join(
        f"WHEN o.grand_total < {hasta} THEN {k}"
        for k, (_, hasta) in enumerate(_TRAMOS)
        if hasta is not None
    )
    tramos_raw = await _q(
        db,
        f"""SELECT CASE {casos} ELSE {len(_TRAMOS) - 1} END AS tramo,
                   count(*) AS n, sum(o.grand_total) AS ventas
            FROM sales.orders o
            WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V} GROUP BY 1""",
        s=since,
        u=until,
    )
    tr = {int(r["tramo"]): r for r in tramos_raw}
    tramos = [
        {
            "desde": a,
            "hasta": b,
            "n": int(tr[k]["n"]) if k in tr else 0,
            "ventas": _f(tr[k]["ventas"]) if k in tr else 0.0,
        }
        for k, (a, b) in enumerate(_TRAMOS)
    ]
    dist = await _uno(
        db,
        f"""SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY o.grand_total) AS mediana,
                   percentile_cont(0.9) WITHIN GROUP (ORDER BY o.grand_total) AS p90,
                   max(o.grand_total) AS maximo
            FROM sales.orders o
            WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V}""",
        s=since,
        u=until,
    )

    async def canasta(s: datetime, u: datetime) -> dict:
        r = await _uno(
            db,
            f"""SELECT count(*) AS n, coalesce(avg(unidades), 0) AS unidades,
                       coalesce(avg(lineas), 0) AS lineas,
                       count(*) FILTER (WHERE lineas = 1) AS una_linea
                FROM (SELECT o.id, sum(i.quantity) AS unidades, count(*) AS lineas
                      FROM sales.order_items i JOIN sales.orders o ON o.id = i.order_id
                      WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V} GROUP BY 1) t""",
            s=s,
            u=u,
        )
        return {
            "unidades_por_venta": round(_f(r["unidades"]), 2),
            "productos_por_venta": round(_f(r["lineas"]), 2),
            "pct_un_solo_producto": _pct(int(r["una_linea"] or 0), int(r["n"] or 0)),
        }

    m_act, m_ant = await _metodos(db, since, until), await _metodos(db, antes, since)
    tot_act = sum(m["ventas"] for m in m_act.values())
    tot_ant = sum(m["ventas"] for m in m_ant.values())
    metodos = sorted(
        (
            {
                "metodo": k,
                "ventas": m["ventas"],
                "n": m["n"],
                "pct": _pct(m["ventas"], tot_act),
                "pct_anterior": _pct(m_ant.get(k, {}).get("ventas", 0.0), tot_ant),
            }
            for k, m in m_act.items()
        ),
        key=lambda m: -m["ventas"],
    )

    canales = await _q(
        db,
        f"""SELECT CASE WHEN {EN_LINEA} THEN 'En línea' ELSE 'Mostrador' END AS canal,
                   sum(o.grand_total) AS ventas, count(*) AS n
            FROM sales.orders o
            WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V} GROUP BY 1""",
        s=since,
        u=until,
    )
    anuladas = await _uno(
        db,
        """SELECT count(*) AS n, coalesce(sum(o.grand_total), 0) AS valor FROM sales.orders o
           WHERE o.occurred_at >= :s AND o.occurred_at < :u
             AND o.status IN ('cancelled', 'refunded')""",
        s=since,
        u=until,
    )
    por_cobrar = await _cartera(db)
    record = await _q(
        db,
        f"""SELECT {DIA} AS fecha, sum(o.grand_total) AS ventas, count(*) AS n
            FROM sales.orders o WHERE {V} AND o.channel NOT LIKE '%LEGACY'
            GROUP BY 1 ORDER BY 2 DESC LIMIT 1""",
    )
    abiertos = [r for r in serie if r["n"] > 0]
    # Hoy va a medias: no puede salir como "el día más flojo".
    orden = sorted(
        (r for r in abiertos if r["fecha"] != hoy.isoformat()), key=lambda r: -r["ventas"]
    )
    total = sum(r["ventas"] for r in serie)
    n_total = sum(r["n"] for r in serie)
    total_ant = sum(r["ventas"] for r in serie_ant)
    n_ant = sum(r["n"] for r in serie_ant)
    abiertos_ant = [r for r in serie_ant if r["n"] > 0]
    return {
        "periodo": _periodo(since, until),
        "kpis": {
            "ventas": _kpi(total, total_ant),
            "n_ventas": _kpi(n_total, n_ant),
            "ticket": _kpi(
                round(total / n_total) if n_total else 0, round(total_ant / n_ant) if n_ant else 0
            ),
            "venta_por_dia": _kpi(
                round(total / len(abiertos)) if abiertos else 0,
                round(total_ant / len(abiertos_ant)) if abiertos_ant else 0,
            ),
            "ventas_por_dia": _kpi(
                round(n_total / len(abiertos), 1) if abiertos else 0,
                round(n_ant / len(abiertos_ant), 1) if abiertos_ant else 0,
            ),
            "dias_abiertos": len(abiertos),
        },
        "serie": serie,
        "serie_anterior": serie_ant,
        "semanal": semanal,
        "por_dia_semana": por_dia,
        "calor": [
            {
                "dow": int(r["dow"]),
                "hora": int(r["hora"]),
                "n": int(r["n"]),
                "ventas": _f(r["ventas"]),
            }
            for r in calor
        ],
        "tickets": {
            "tramos": tramos,
            "mediana": _f(dist["mediana"]),
            "p90": _f(dist["p90"]),
            "maximo": _f(dist["maximo"]),
        },
        "canasta": await canasta(since, until),
        "canasta_anterior": await canasta(antes, since),
        "metodos": metodos,
        "canales": [
            {"canal": r["canal"], "ventas": _f(r["ventas"]), "n": int(r["n"])} for r in canales
        ],
        "mensual": await _mensual(db, 12),
        "mejores_dias": orden[:5],
        "peores_dias": orden[-5:][::-1] if len(orden) > 5 else [],
        "record": {
            "fecha": record[0]["fecha"].isoformat(),
            "ventas": _f(record[0]["ventas"]),
            "n": int(record[0]["n"]),
        }
        if record
        else None,
        "anuladas": {"n": int(anuladas["n"]), "valor": _f(anuladas["valor"])},
        "por_cobrar": por_cobrar,
    }


# ───────────────────────── CLIENTES ─────────────────────────

_RECENCIA = [(0, 30), (31, 60), (61, 120), (121, None)]
_FRECUENCIA = [(1, 1), (2, 4), (5, 9), (10, None)]


async def clientes(db, since: datetime, until: datetime) -> dict:
    span = until - since
    antes = since - span
    hoy = _hoy()
    hace_12m = _medianoche(hoy - timedelta(days=365))

    # ── Cohortes: de los que llegaron un mes, cuántos compraron en cada mes siguiente ──
    filas = await _q(
        db,
        f"""WITH {PRIMERA}, act AS (
                SELECT DISTINCT o.customer_id,
                       date_trunc('month', timezone('America/Bogota', o.occurred_at))::date AS m
                FROM sales.orders o WHERE {V} AND o.customer_id IS NOT NULL
            )
            SELECT date_trunc('month', p.d)::date AS cohorte,
                   ((extract(year FROM a.m) - extract(year FROM p.d)) * 12
                    + extract(month FROM a.m) - extract(month FROM p.d))::int AS k,
                   count(*) AS n
            FROM primera p JOIN act a ON a.customer_id = p.customer_id
            GROUP BY 1, 2""",
    )
    por_cohorte: dict[date, dict[int, int]] = {}
    for r in filas:
        por_cohorte.setdefault(r["cohorte"], {})[int(r["k"])] = int(r["n"])
    cohortes = []
    for c in sorted(por_cohorte)[-12:]:
        tam = por_cohorte[c].get(0, 0)
        edad = (hoy.year - c.year) * 12 + hoy.month - c.month
        cohortes.append(
            {
                "cohorte": c.strftime("%Y-%m"),
                "clientes": tam,
                "retencion": [
                    _pct(por_cohorte[c].get(k, 0), tam) if tam else 0.0
                    for k in range(1, min(edad, 11) + 1)
                ],
            }
        )

    # ── Base de hoy: recencia × frecuencia ──
    base = await _q(
        db,
        f"""SELECT o.customer_id, count(*) AS n, sum(o.grand_total) AS total,
                   sum(o.grand_total) FILTER (WHERE o.occurred_at >= :h12) AS ventas_12m,
                   CAST(:hoy AS date) - max({DIA}) AS recencia
            FROM sales.orders o WHERE {V} AND o.customer_id IS NOT NULL GROUP BY 1""",
        hoy=hoy,
        h12=hace_12m,
    )

    def tramo(valor: int, tramos: list[tuple[int, int | None]]) -> int:
        for k, (_, hasta) in enumerate(tramos):
            if hasta is None or valor <= hasta:
                return k
        return len(tramos) - 1

    matriz = [[{"clientes": 0, "ventas_12m": 0.0} for _ in _RECENCIA] for _ in _FRECUENCIA]
    frecuencia = [{"clientes": 0, "ventas": 0.0} for _ in _FRECUENCIA]
    for r in base:
        f, rc = tramo(int(r["n"]), _FRECUENCIA), tramo(int(r["recencia"]), _RECENCIA)
        matriz[f][rc]["clientes"] += 1
        matriz[f][rc]["ventas_12m"] += _f(r["ventas_12m"])
        frecuencia[f]["clientes"] += 1
        frecuencia[f]["ventas"] += _f(r["total"])
    total_hist = sum(_f(r["total"]) for r in base)
    n_base = len(base)

    # ── Concentración en el período: deciles de clientes por lo que compraron ──
    deciles = await _q(
        db,
        f"""WITH c AS (
                SELECT o.customer_id, sum(o.grand_total) AS v FROM sales.orders o
                WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V}
                  AND o.customer_id IS NOT NULL GROUP BY 1
            ), d AS (SELECT v, ntile(10) OVER (ORDER BY v DESC) AS decil FROM c)
            SELECT decil, count(*) AS clientes, sum(v) AS ventas FROM d GROUP BY 1 ORDER BY 1""",
        s=since,
        u=until,
    )
    tot_dec = sum(_f(r["ventas"]) for r in deciles)

    top = await _q(
        db,
        f"""WITH per AS (
                SELECT o.customer_id, count(*) AS n, sum(o.grand_total) AS ventas
                FROM sales.orders o
                WHERE o.occurred_at >= :s AND o.occurred_at < :u AND {V}
                  AND o.customer_id IS NOT NULL
                GROUP BY 1 ORDER BY 3 DESC LIMIT 25
            )
            SELECT per.customer_id AS id, c.full_name AS nombre, per.n, per.ventas,
                   (SELECT coalesce(sum(o.grand_total), 0) FROM sales.orders o
                     WHERE o.customer_id = per.customer_id AND {V}
                       AND o.occurred_at >= :a AND o.occurred_at < :s) AS ventas_ant,
                   h.n AS n_hist, h.total AS total_hist, h.primera, h.ultima
            FROM per
            JOIN crm.customers c ON c.id = per.customer_id
            JOIN LATERAL (
                SELECT count(*) AS n, sum(o.grand_total) AS total,
                       min({DIA}) AS primera, max({DIA}) AS ultima
                FROM sales.orders o WHERE o.customer_id = per.customer_id AND {V}
            ) h ON true
            ORDER BY per.ventas DESC""",
        s=since,
        u=until,
        a=antes,
    )

    # ── Valiosos que se están enfriando: compraban seguido y llevan más de 45 días sin venir ──
    enfriando = await _q(
        db,
        f"""SELECT c.id, c.full_name AS nombre, count(*) AS n,
                   sum(o.grand_total) FILTER (WHERE o.occurred_at >= :h12) AS ventas_12m,
                   CAST(:hoy AS date) - max({DIA}) AS dias
            FROM sales.orders o JOIN crm.customers c ON c.id = o.customer_id
            WHERE {V} GROUP BY 1, 2
            HAVING count(*) >= 5 AND CAST(:hoy AS date) - max({DIA}) BETWEEN 46 AND 150
            ORDER BY 4 DESC NULLS LAST LIMIT 10""",
        hoy=hoy,
        h12=hace_12m,
    )

    return {
        "periodo": _periodo(since, until),
        "actual": await _clientes_periodo(db, since, until),
        "anterior": await _clientes_periodo(db, antes, since),
        "mensual": await _mensual(db, 12),
        "cohortes": cohortes,
        "recompra": await _recompra(db),
        "base": {
            "clientes": n_base,
            "activos_90d": sum(1 for r in base if int(r["recencia"]) <= 90),
            "venta_promedio_por_cliente": round(total_hist / n_base) if n_base else 0,
            "compras_promedio": round(sum(int(r["n"]) for r in base) / n_base, 1) if n_base else 0,
        },
        "matriz": {
            "recencia": [{"desde": a, "hasta": b} for a, b in _RECENCIA],
            "frecuencia": [{"desde": a, "hasta": b} for a, b in _FRECUENCIA],
            "celdas": matriz,
        },
        "frecuencia": [
            {
                "desde": a,
                "hasta": b,
                "clientes": frecuencia[k]["clientes"],
                "ventas": frecuencia[k]["ventas"],
                "pct_clientes": _pct(frecuencia[k]["clientes"], n_base),
                "pct_ventas": _pct(frecuencia[k]["ventas"], total_hist),
            }
            for k, (a, b) in enumerate(_FRECUENCIA)
        ],
        "deciles": [
            {
                "decil": int(r["decil"]),
                "clientes": int(r["clientes"]),
                "ventas": _f(r["ventas"]),
                "pct": _pct(_f(r["ventas"]), tot_dec),
            }
            for r in deciles
        ],
        "top": [
            {
                "id": str(r["id"]),
                "nombre": r["nombre"],
                "n": int(r["n"]),
                "ventas": _f(r["ventas"]),
                "ventas_ant": _f(r["ventas_ant"]),
                "n_hist": int(r["n_hist"]),
                "total_hist": _f(r["total_hist"]),
                "primera": r["primera"].isoformat(),
                "dias_sin_comprar": (hoy - r["ultima"]).days,
            }
            for r in top
        ],
        "enfriando": [
            {
                "id": str(r["id"]),
                "nombre": r["nombre"],
                "n": int(r["n"]),
                "ventas_12m": _f(r["ventas_12m"]),
                "dias": int(r["dias"]),
            }
            for r in enfriando
        ],
    }


# ───────────────────────── PRODUCTOS ─────────────────────────


async def productos(db, since: datetime, until: datetime) -> dict:
    span = until - since
    antes = since - span
    cd = await _costos_desde(db)
    per = _periodo(since, until)
    prods = await _productos_periodo(db, since, until)
    prods_ant = await _productos_periodo(db, antes, since)
    inv = await _inventario(db)
    ant = {p["id"]: p for p in prods_ant}
    for p in prods:
        a = ant.get(p["id"])
        p["ventas_ant"] = a["ventas"] if a else 0.0
        p["unidades_ant"] = a["unidades"] if a else 0
        p["stock"] = inv["stock"].get(p["id"], 0)
    actuales = {p["id"] for p in prods}
    # Los que vendían el período anterior y en este no vendieron nada.
    desaparecidos = sorted(
        (
            {
                "id": a["id"],
                "nombre": a["nombre"],
                "categoria": a["categoria"],
                "ventas_ant": a["ventas"],
                "stock": inv["stock"].get(a["id"], 0),
            }
            for a in prods_ant
            if a["id"] not in actuales
        ),
        key=lambda x: -x["ventas_ant"],
    )[:10]

    categorias = _agrupar(prods, prods_ant, "categoria")
    costo_dia = {c["nombre"]: c["costo"] / per["dias"] for c in categorias}
    for c in categorias:
        capital = inv["por_categoria"].get(c["nombre"], 0.0)
        c["inventario"] = capital
        c["dias_inventario"] = (
            round(capital / costo_dia[c["nombre"]]) if costo_dia[c["nombre"]] > 0 else None
        )

    especies: dict[str, dict] = {}
    nombres = {"dog": "Perro", "cat": "Gato", "both": "Perro y gato"}
    for p in prods:
        k = nombres.get(p["especie"] or "", "Otros")
        e = especies.setdefault(k, {"nombre": k, "ventas": 0.0, "utilidad": 0.0, "unidades": 0})
        e["ventas"] += p["ventas"]
        e["utilidad"] += p["utilidad"]
        e["unidades"] += p["unidades"]

    # Tendencia mensual por categoría, solo meses con costo completo.
    desde_mes = _inicio_mes(_hoy(), 7)
    if cd and desde_mes < cd:
        desde_mes = _inicio_mes(cd + timedelta(days=31))
    tendencia = await _q(
        db,
        f"""SELECT {MES} AS mes, coalesce(c.name, 'Sin categoría') AS categoria,
                   sum(i.line_total) AS ventas, sum(i.unit_cost * i.quantity) AS costo
            FROM sales.order_items i
            JOIN sales.orders o ON o.id = i.order_id
            LEFT JOIN catalog.products p ON p.id = i.product_id
            LEFT JOIN catalog.categories c ON c.id = p.category_id
            WHERE o.occurred_at >= :s AND {V} GROUP BY 1, 2 ORDER BY 1""",
        s=_medianoche(desde_mes),
    )

    inv.pop("stock")
    inv.pop("por_categoria")
    return {
        "periodo": per,
        "costos_desde": cd.isoformat() if cd else None,
        "con_costo": bool(cd and date.fromisoformat(per["desde"]) >= cd),
        "anterior_con_costo": bool(cd and date.fromisoformat(per["anterior_desde"]) >= cd),
        "totales": {
            "ventas": sum(p["ventas"] for p in prods),
            "ventas_ant": sum(p["ventas"] for p in prods_ant),
            "utilidad": sum(p["utilidad"] for p in prods),
            "unidades": sum(p["unidades"] for p in prods),
            "productos": len(prods),
            "productos_ant": len(prods_ant),
        },
        "productos": sorted(prods, key=lambda p: -p["ventas"]),
        "desaparecidos": desaparecidos,
        "categorias": categorias,
        "marcas": _agrupar(prods, prods_ant, "marca")[:15],
        "especies": sorted(especies.values(), key=lambda e: -e["ventas"]),
        "tendencia": [
            {
                "mes": r["mes"],
                "categoria": r["categoria"],
                "ventas": _f(r["ventas"]),
                "utilidad": _f(r["ventas"]) - _f(r["costo"]),
            }
            for r in tendencia
        ],
        "inventario": inv,
    }


# ───────────────────────── RENTABILIDAD ─────────────────────────


async def rentabilidad(db, since: datetime, until: datetime) -> dict:
    cd = await _costos_desde(db)
    hoy = _hoy()
    historial = await contabilidad.historial_mensual(db, 12)
    for h in historial:
        y, m = (int(x) for x in h["mes"].split("-"))
        h["con_costo"] = bool(cd and date(y, m, 1) >= cd)
    desde = _inicio_mes(hoy, 5)
    gastos = await _q(
        db,
        f"""SELECT to_char(fecha, 'YYYY-MM') AS mes,
                   coalesce(nullif(categoria, ''), 'Sin categoría') AS categoria,
                   sum(monto) AS total
            FROM finance.expenses
            WHERE fecha >= :d AND ({CLASE_GASTO_SQL}) = 'operativo'
            GROUP BY 1, 2 ORDER BY 1""",
        d=desde,
    )
    per = _periodo(since, until)
    return {
        "periodo": per,
        "costos_desde": cd.isoformat() if cd else None,
        "con_costo": bool(cd and date.fromisoformat(per["desde"]) >= cd),
        "historial": historial,
        "serie": await _serie_diaria(db, since, until),
        "gastos_mensual": [
            {"mes": r["mes"], "categoria": r["categoria"], "total": _f(r["total"])} for r in gastos
        ],
    }


# ───────────────────────── App y comunidad ─────────────────────────

META_TESTERS = 12  # Google: 12 personas inscritas en la prueba cerrada…
DIAS_PRUEBA = 14  # …durante 14 días seguidos.


async def app(db, since: datetime, until: datetime) -> dict:
    """Quién usa la app y el portal, y qué pasa en la comunidad.

    Sale de `portal.visitas` (una fila por cliente, día y origen), que el portal llena desde
    el 29-dic-2026. Solo cuenta a quien inició sesión: quien instaló y no entró no aparece.
    """
    per = _periodo(since, until)
    d1, d2 = date.fromisoformat(per["desde"]), date.fromisoformat(per["hasta"])
    a1, a2 = date.fromisoformat(per["anterior_desde"]), date.fromisoformat(per["anterior_hasta"])
    hoy = _hoy()

    async def _totales(x1: date, x2: date) -> dict:
        return await _uno(
            db,
            """
            SELECT count(DISTINCT customer_id) FILTER (WHERE origen = 'app') AS personas_app,
                   count(DISTINCT customer_id) AS personas,
                   coalesce(sum(aperturas) FILTER (WHERE origen = 'app'), 0) AS aperturas_app,
                   coalesce(sum(pantallas) FILTER (WHERE origen = 'app'), 0) AS pantallas_app
            FROM portal.visitas WHERE dia BETWEEN :a AND :b
            """,
            a=x1,
            b=x2,
        )

    act, ant = await _totales(d1, d2), await _totales(a1, a2)

    serie = await _q(
        db,
        """
        SELECT g::date AS dia,
               count(DISTINCT v.customer_id) FILTER (WHERE v.origen = 'app') AS app,
               count(DISTINCT v.customer_id) FILTER (WHERE v.origen = 'pwa') AS pwa,
               count(DISTINCT v.customer_id) FILTER (WHERE v.origen = 'web') AS web
        FROM generate_series(CAST(:a AS date), CAST(:b AS date), interval '1 day') g
        LEFT JOIN portal.visitas v ON v.dia = g::date
        GROUP BY 1 ORDER BY 1
        """,
        a=d1,
        b=min(d2, hoy),
    )

    # Una fila por persona que abrió la app alguna vez; lo del rango y lo de los últimos 14 días.
    personas = await _q(
        db,
        f"""
        WITH v AS (SELECT * FROM portal.visitas WHERE origen = 'app'),
        p AS (
            SELECT customer_id,
                   min(dia) AS primera, max(ultima_at) AS ultima,
                   count(*) FILTER (WHERE dia BETWEEN :a AND :b) AS dias_rango,
                   coalesce(sum(aperturas) FILTER (WHERE dia BETWEEN :a AND :b), 0) AS aperturas,
                   coalesce(sum(pantallas) FILTER (WHERE dia BETWEEN :a AND :b), 0) AS pantallas,
                   count(*) FILTER (WHERE dia > CAST(:hoy AS date) - {DIAS_PRUEBA}) AS dias_14
            FROM v GROUP BY 1
        )
        SELECT p.*, c.full_name AS nombre, c.phone AS telefono, c.email AS correo,
               (SELECT count(*) FROM portal.portal_orders o
                 WHERE o.customer_id = p.customer_id AND o.status <> 'cancelled'
                   AND date(timezone('America/Bogota', o.created_at)) IN
                       (SELECT dia FROM v WHERE v.customer_id = p.customer_id AND dia BETWEEN :a AND :b)
               ) AS pedidos,
               (SELECT count(*) FROM portal.appointments t
                 WHERE t.customer_id = p.customer_id AND t.status <> 'cancelled'
                   AND date(timezone('America/Bogota', t.created_at)) IN
                       (SELECT dia FROM v WHERE v.customer_id = p.customer_id AND dia BETWEEN :a AND :b)
               ) AS citas
        FROM p JOIN crm.customers c ON c.id = p.customer_id
        ORDER BY p.ultima DESC
        LIMIT 200
        """,
        a=d1,
        b=d2,
        hoy=hoy,
    )
    lista = [
        {
            "id": str(r["customer_id"]),
            "nombre": r["nombre"] or "(sin nombre)",
            "telefono": r["telefono"],
            "correo": r["correo"],
            "primera": r["primera"].isoformat(),
            "ultima": r["ultima"].isoformat(),
            "dias_rango": int(r["dias_rango"]),
            "dias_14": int(r["dias_14"]),
            "aperturas": int(r["aperturas"]),
            "pantallas": int(r["pantallas"]),
            "pedidos": int(r["pedidos"]),
            "citas": int(r["citas"]),
        }
        for r in personas
    ]

    con_app_14 = sum(1 for r in lista if r["dias_14"] > 0)
    primera_app = min((r["primera"] for r in lista), default=None)

    com = await _uno(
        db,
        """
        SELECT
          (SELECT count(*) FROM community.sos_events WHERE status = 'active' AND hidden_at IS NULL) AS perdidos,
          (SELECT count(*) FROM community.rescue_events WHERE status = 'open' AND outcome = 'pending' AND hidden_at IS NULL) AS encontrados,
          (SELECT count(*) FROM community.adoption_listings WHERE status = 'open' AND outcome = 'pending' AND hidden_at IS NULL) AS adopcion,
          (SELECT count(*) FROM community.sos_events WHERE created_at >= :s AND created_at < :u)
            + (SELECT count(*) FROM community.rescue_events WHERE created_at >= :s AND created_at < :u)
            + (SELECT count(*) FROM community.adoption_listings WHERE created_at >= :s AND created_at < :u) AS nuevas,
          (SELECT count(*) FROM community.comments WHERE status = 'visible' AND created_at >= :s AND created_at < :u) AS comentarios,
          (SELECT count(*) FROM community.sos_sightings WHERE created_at >= :s AND created_at < :u) AS avistamientos,
          (SELECT count(*) FROM community.sos_events WHERE status = 'found' AND found_at >= :s AND found_at < :u)
            + (SELECT count(*) FROM community.rescue_events WHERE outcome = 'reunited' AND resolved_at >= :s AND resolved_at < :u)
            + (SELECT count(*) FROM community.adoption_listings WHERE outcome = 'matched' AND outcome_at >= :s AND outcome_at < :u) AS finales_felices,
          (SELECT count(*) FROM community.reports WHERE status = 'open') AS reportes_abiertos
        """,
        s=since,
        u=until,
    )

    compraron = sum(1 for r in lista if r["pedidos"] > 0)
    agendaron = sum(1 for r in lista if r["citas"] > 0)
    activos = [r for r in lista if r["dias_rango"] > 0]

    if not lista:
        lectura = (
            "Todavía nadie ha abierto la app con su cuenta. El registro empezó el 29 de diciembre "
            "de 2026: lo anterior no quedó guardado."
        )
    else:
        falta = max(META_TESTERS - con_app_14, 0)
        lectura = (
            f"{con_app_14} persona{'s abrieron' if con_app_14 != 1 else ' abrió'} la app con su cuenta en los "
            f"últimos {DIAS_PRUEBA} días"
            + (
                f"; faltan {falta} para llegar a {META_TESTERS}."
                if falta
                else f": ya son {META_TESTERS} o más."
            )
            + f" En el período, hicieron pedido {compraron} y agendaron cita {agendaron}."
        )

    return {
        "periodo": per,
        "registro_desde": "2026-12-29",
        "lectura": lectura,
        "kpis": {
            "personas_app": _kpi(_f(act["personas_app"]), _f(ant["personas_app"])),
            "personas": _kpi(_f(act["personas"]), _f(ant["personas"])),
            "aperturas_app": _kpi(_f(act["aperturas_app"]), _f(ant["aperturas_app"])),
            "pantallas_por_apertura": (
                round(_f(act["pantallas_app"]) / _f(act["aperturas_app"]), 1)
                if _f(act["aperturas_app"])
                else None
            ),
        },
        "prueba": {
            "meta": META_TESTERS,
            "dias": DIAS_PRUEBA,
            "con_app_14": con_app_14,
            "primera_apertura": primera_app,
        },
        "embudo": {"abrieron": len(activos), "compraron": compraron, "agendaron": agendaron},
        "serie": [
            {
                "dia": r["dia"].isoformat(),
                "app": int(r["app"]),
                "pwa": int(r["pwa"]),
                "web": int(r["web"]),
            }
            for r in serie
        ],
        "personas": lista,
        "comunidad": {k: int(v or 0) for k, v in com.items()},
    }


SECCIONES = {
    "resumen": resumen,
    "ventas": ventas,
    "clientes": clientes,
    "productos": productos,
    "rentabilidad": rentabilidad,
    "app": app,
    "google": tablero_google.google,
}
