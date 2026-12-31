"""A qué bandeja va cada movimiento del correo (31-dic-2026).

Diego: *"clasificar las notificaciones, separarlas para que no salgan todas en la misma vista"*.

Lo que ENTRA ya lo concilia conciliar.py con las ventas; aquí solo se mira si quien pagó es cliente.
Lo que SALE se concilia con las compras y los gastos. Medido el 31-dic con 394 salidas: 118 tienen
el valor exacto de una compra; sumándole una cantidad cualquiera, 0. Una cuenta a la que se le han
pagado varias compras del mismo proveedor ES ese proveedor, aunque el banco solo dé el número.
Una sola coincidencia no basta (un almuerzo costó lo mismo que una compra): se pregunta.

Aquí no se mueve plata: la compra se calcula al leer; lo único que se guarda es lo que dice Diego.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from itertools import combinations

from sqlalchemy import text

from app.services.cruce_pagos import _palabras, mismo_nombre

CLASES = {"proveedor", "gasto", "deuda", "personal", "interna"}
TIENDA = "3206876633"  # el WhatsApp público de la tienda: una cuenta con ese número es propia
ANTES, DESPUES = 3, 60  # días entre la compra y su pago: hay crédito a 30 y pagos atrasados
_SERVICIOS = re.compile(
    r"claro|comcel|efigas|\bchec\b|hidroel[eé]ctrica|\bepm\b|serviciudad|telecomunicaciones|movistar"
    r"|\btigo\b|energ[ií]a|acueducto|aguas y aguas|pago factura",
    re.I,
)
# Lo que el banco pone cuando no dice a quién: detrás hay gente distinta, no se aprende nada
_GENERICO = re.compile(r"^(app |llaves bre-b|pse\b|datáfono)|zona pagos", re.I)
_DEUDA = re.compile(r"tarjeta de cr[eé]dito|pago a cr[eé]dito", re.I)


@dataclass(frozen=True)
class Sale:
    id: int
    monto: int
    fecha: datetime
    quien: str | None
    descripcion: str | None = None
    clase: str | None = None
    nota: str | None = None
    siempre: bool = False


@dataclass(frozen=True)
class Compra:
    folio: str
    total: int
    fecha: datetime
    proveedor: str


@dataclass(frozen=True)
class Gasto:
    monto: int
    fecha: date
    categoria: str
    descripcion: str | None
    mov: int | None = None  # se registró desde este mismo aviso


def generico(quien: str | None) -> bool:
    return not (quien or "").strip() or bool(_GENERICO.search(quien or ""))


def cuenta(quien: str | None) -> str:
    """El destinatario tal cual: de "Cuenta *123" lo que importa es el número, no la palabra."""
    return re.sub(r"\s+", " ", (quien or "").strip().upper())


def proveedor(nombre: str) -> str:
    """El mismo proveedor escrito "SAS", "S.A.S." o "S.A.S BIC" es uno solo."""
    s = re.sub(r"\s+", " ", re.sub(r"[^A-ZÑÁÉÍÓÚ0-9 ]", "", nombre.upper())).strip()
    return re.sub(r"( SAS| SA)?( BIC)?$", "", s)


def _es_el_proveedor(quien: str | None, prov: str) -> bool:
    return len(_palabras(quien)) > 0 and proveedor(quien or "") == prov


def salidas(movs: list[Sale], compras: list[Compra], gastos: list[Gasto]) -> dict[int, dict]:
    """La bandeja de cada salida. Pura. Mira TODO el historial: de ahí aprende las cuentas."""
    reglas = {cuenta(m.quien): m for m in movs if m.siempre and m.clase and not generico(m.quien)}
    res: dict[int, dict] = {}
    libres = {c.folio: c for c in compras}

    def exactas(m: Sale, prov: str | None = None) -> list[Compra]:
        return sorted(
            (
                c
                for c in libres.values()
                if c.total == m.monto
                and -ANTES <= (m.fecha.date() - c.fecha.date()).days <= DESPUES
                and (prov is None or proveedor(c.proveedor) == prov)
            ),
            key=lambda c: abs(m.fecha - c.fecha),
        )

    # ¿De quién es cada cuenta?
    veces: dict[str, Counter] = defaultdict(Counter)
    pagos = Counter(cuenta(m.quien) for m in movs)
    for m in movs:
        for p in {proveedor(c.proveedor) for c in exactas(m)}:
            veces[cuenta(m.quien)][p] += 1
    todos = {proveedor(c.proveedor): c.proveedor for c in compras}
    es: dict[str, str] = {}
    for q in pagos:
        (p, n) = veces[q].most_common(1)[0] if veces[q] else ("", 0)
        if generico(q):
            continue
        if n >= 2 and n >= pagos[q] * 0.3 and n >= sum(veces[q].values()) * 0.8:
            es[q] = p
        elif nombre := next((x for x in todos if _es_el_proveedor(q, x)), None):
            es[q] = nombre
    for q, r in reglas.items():
        if r.clase == "proveedor" and r.nota:
            es[q] = proveedor(r.nota)
            todos.setdefault(es[q], r.nota)
        else:
            es.pop(q, None)

    def poner(m: Sale, prov: str, cs: list[Compra], motivo: str) -> None:
        for c in cs:
            libres.pop(c.folio)
        res[m.id] = {
            "grupo": "proveedores",
            "proveedor": todos.get(prov, prov),
            "compras": [
                {"folio": c.folio, "total": c.total, "fecha": c.fecha.date().isoformat()}
                for c in cs
            ],
            "motivo": motivo,
        }

    def suyo(m: Sale) -> str | None:
        if m.clase:
            return proveedor(m.nota) if m.clase == "proveedor" and m.nota else None
        return es.get(cuenta(m.quien))

    orden = sorted(movs, key=lambda m: m.fecha)
    for m in orden:
        if (p := suyo(m)) and (c := exactas(m, p)):
            poner(m, p, c[:1], "Mismo valor de la compra")
    for m in orden:
        if m.id in res or not (p := suyo(m)):
            continue
        cerca = sorted(
            (
                c
                for c in libres.values()
                if proveedor(c.proveedor) == p
                and -ANTES <= (m.fecha.date() - c.fecha.date()).days <= DESPUES
            ),
            key=lambda c: c.fecha,
            reverse=True,
        )[:12]
        grupo: list[Compra] = []
        for n in (2, 3, 4, 5):
            # el banco redondea: hasta un peso por factura
            g = [x for x in combinations(cerca, n) if abs(sum(c.total for c in x) - m.monto) <= n]
            if g:
                grupo = list(g[0]) if len(g) == 1 else []
                break
        poner(
            m,
            p,
            grupo,
            f"Suma exacta de {len(grupo)} compras"
            if grupo
            else "No cuadra con una compra: puede ser un abono o faltar la factura",
        )

    # Los gastos: primero los que se registraron desde aquí, luego por valor y fecha
    sueltos = [g for g in gastos if g.mov is None]
    propios = {g.mov: g for g in gastos if g.mov is not None}

    def gasto(m: Sale) -> Gasto | None:
        if m.id in propios:
            return propios[m.id]
        g = min(
            (
                g
                for g in sueltos
                if g.monto == m.monto and abs((g.fecha - m.fecha.date()).days) <= 4
            ),
            key=lambda g: abs((g.fecha - m.fecha.date()).days),
            default=None,
        )
        if g:
            sueltos.remove(g)
        return g

    for m in orden:
        if m.id in res:
            continue
        r = m if m.clase else reglas.get(cuenta(m.quien))
        letrero = f"{m.quien or ''} {m.descripcion or ''}"
        if r and r.clase in ("personal", "deuda", "interna"):
            grupo = {"personal": "no_ventas", "deuda": "gastos", "interna": "internas"}[r.clase]
            res[m.id] = {"grupo": grupo, "clase": r.clase, "nota": r.nota, "mia": True}
        elif g := gasto(m):
            res[m.id] = {
                "grupo": "gastos",
                "clase": "gasto",
                "registrado": True,
                "categoria": g.categoria,
                "nota": g.descripcion,
                "mia": g.mov == m.id,
            }
        elif r and r.clase == "gasto":
            res[m.id] = {
                "grupo": "decidir",
                "tipo": "gasto",
                "categoria": r.nota or "Otros",
                "mia": True,
            }
        elif _DEUDA.search(letrero):
            res[m.id] = {"grupo": "gastos", "clase": "deuda", "nota": "Tarjeta o crédito"}
        elif _SERVICIOS.search(letrero):
            res[m.id] = {"grupo": "decidir", "tipo": "gasto", "categoria": "Servicios"}
        else:
            c = exactas(m)
            res[m.id] = {
                "grupo": "decidir",
                "tipo": "salida",
                "sugerencia": c[0].proveedor if c and abs(m.fecha - c[0].fecha).days <= 3 else None,
                "de_la_tienda": cuenta(m.quien).endswith(TIENDA),
            }
    return res


async def clasificar_salidas(db) -> dict[int, dict]:
    movs = [
        Sale(
            f.id,
            int(f.monto),
            f.fecha,
            f.contraparte,
            f.descripcion,
            f.clase,
            f.sin_venta,
            f.sin_venta_siempre,
        )
        for f in (
            await db.execute(
                text("""SELECT id, monto, fecha, contraparte, descripcion, clase, sin_venta, sin_venta_siempre
                        FROM finance.movimientos_correo
                        WHERE direccion = 'sale' AND duplicado_de IS NULL AND NOT oculto""")
            )
        ).all()
    ]
    if not movs:
        return {}
    desde = min(m.fecha for m in movs) - timedelta(days=DESPUES)
    compras = [
        Compra(f.folio, int(f.total), f.fecha, f.supplier_name)
        for f in (
            await db.execute(
                text("""SELECT folio, round(total) AS total, supplier_name,
                               timezone('America/Bogota', purchased_at) AS fecha
                        FROM purchasing.purchases
                        WHERE status <> 'cancelled' AND total > 0 AND supplier_name IS NOT NULL
                          AND purchased_at >= :d"""),
                {"d": desde},
            )
        ).all()
    ]
    gastos = [
        Gasto(
            int(f.monto),
            f.fecha,
            f.categoria,
            f.descripcion,
            int(f.legacy_id.removeprefix("movcorreo:"))
            if (f.legacy_id or "").startswith("movcorreo:")
            else None,
        )
        for f in (
            await db.execute(
                text("""SELECT monto, fecha, categoria, descripcion, legacy_id FROM finance.expenses
                        WHERE fecha >= :d AND coalesce(metodo_pago, '') <> 'Provisión'"""),
                {"d": desde.date()},
            )
        ).all()
    ]
    return salidas(movs, compras, gastos)


async def propagar(db) -> int:
    """Lo que va a otra cuenta de Diego no es un gasto: deja de sumar, también lo que llegue mañana."""
    r = await db.execute(
        text("""UPDATE finance.movimientos_correo m
                SET direccion = 'interno', clase = 'interna'
                WHERE m.direccion = 'sale' AND m.clase IS NULL AND EXISTS (
                  SELECT 1 FROM finance.movimientos_correo r
                  WHERE r.clase = 'interna' AND r.sin_venta_siempre AND r.contraparte = m.contraparte)""")
    )
    return r.rowcount


# ───────────────────────── Lo que entra ─────────────────────────


@dataclass
class Persona:
    pagos: int = 0
    con_venta: int = 0
    cliente: str | None = None
    cliente_id: str | None = None


def quien_es(nombres: set[str], clientes: list[tuple], pagadores: Counter, pagos: Counter):
    """¿Quien pagó ya es cliente? Compara solo con quien comparte alguna palabra del nombre."""
    por_palabra: dict[str, list[int]] = defaultdict(list)
    for n, (_, nombre) in enumerate(clientes):
        for p in set(_palabras(nombre)):
            por_palabra[p].append(n)
    res = {}
    for q in nombres:
        cerca = {n for p in set(_palabras(q)) for n in por_palabra.get(p, [])}
        suyos = [clientes[n] for n in cerca if mismo_nombre(clientes[n][1], q)]
        c = suyos[0] if len(suyos) == 1 else None
        res[q] = Persona(pagos[q], pagadores[q], c and c[1], c and str(c[0]))
        if len(suyos) > 1:
            res[q].cliente = "varios clientes con ese nombre"
    return res


async def personas(db, nombres: set[str], ya: dict[str, list]) -> dict[str, Persona]:
    if not nombres:
        return {}
    clientes = [
        tuple(f)
        for f in (
            await db.execute(
                text("SELECT id, full_name FROM crm.customers WHERE full_name IS NOT NULL")
            )
        ).all()
    ]
    filas = (
        await db.execute(
            text("""SELECT id, contraparte FROM finance.movimientos_correo
                    WHERE direccion = 'entra' AND duplicado_de IS NULL AND NOT oculto
                      AND contraparte = ANY(:n)"""),
            {"n": list(nombres)},
        )
    ).all()
    return quien_es(
        nombres,
        clientes,
        Counter(f.contraparte for f in filas if f"correo:{f.id}" in ya),
        Counter(f.contraparte for f in filas),
    )


def tipo_de_duda(c: dict, p: Persona | None) -> str:
    """Las preguntas de "Por decidir": la misma pregunta va junta."""
    if c["estado"] == "incompleta":
        return "facturar"
    if x := c.get("propuesta"):
        if x["falta"]:
            return "facturar"
        return "confirmar" if x["confirmar"] else "parte"
    return "cliente" if p and (p.con_venta or p.cliente) else "desconocido"
