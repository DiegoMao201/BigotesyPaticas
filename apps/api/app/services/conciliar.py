"""Cada transferencia que avisa el banco, con su venta (30-dic-2026).

Diego: *"lo estás mostrando pero solo mostrando… necesito que todas esas transferencias que llegan
al correo las concilies con las ventas"*. cruce_pagos.py cobra las ventas pendientes; aquí se
amarran las que YA estaban pagadas (se anotaron en el POS) con el aviso del banco que las prueba.
Casi nunca toca plata: solo deja la señal en `orders.metadata.cruce` con `amarre: true`.

SE AMARRA SOLA cuando:
1. mismo valor y (nombre del cliente, alguien que ya paga por él, o su comprobante en el chat);
2. mismo valor a menos de 30 minutos y sin otra pareja posible. Medido el 30-dic con 90 días:
   252 parejas; corriendo el reloj días enteros, que es la pura casualidad, salen de 0 a 3;
3. de la misma persona: un pago que suma varias ventas, o varios pagos que suman una;
4. de la misma persona a menos de 3 horas, con un poco de más (excedente) o de menos.
Lo demás se propone (`proponer`) y Diego decide en Finanzas → Movimientos del correo.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from itertools import combinations

from sqlalchemy import select, text

from app.models.sales import Order, Payment
from app.services import cruce_bold
from app.services.cruce_pagos import (
    ANTES,
    CONCEPTO_EXTRA,
    Mov,
    Recibo,
    Venta,
    _palabras,
    _recibo_de,
    _tel,
    _tope_extra,
    cargar,
    mismo_nombre,
    pagadores,
    registrar_pago,
)

DIAS = cruce_bold.DIAS
SEGUIDO = timedelta(minutes=30)
CERCA = timedelta(hours=3)
TRANSFERENCIA = ("Transferencia", "Nequi")


@dataclass
class Libre(Venta):
    """Venta sin prueba de por dónde entró la plata. `metodo` None = por cobrar."""

    metodo: str | None = None


@dataclass
class Amarre:
    ventas: list[Libre]
    movs: list[Mov]
    recibo: Recibo | None
    motivo: str
    sobra: int = 0
    por_hora: bool = False  # sin nombre: no enseña quién paga por quién hasta que se repita


def de_la_persona(v: Venta, quien: str | None) -> bool:
    return any(mismo_nombre(n, quien) for n in v.nombres) or (
        bool(quien) and _palabras(quien) in [_palabras(p) for p in v.pagadores]
    )


def amarrar(
    ventas: list[Libre], movs: list[Mov], recibos: list[Recibo], usadas: set[str]
) -> list[Amarre]:
    """Parejas seguras entre avisos del banco y ventas pagadas por transferencia. Función pura."""
    pagadas = {v.id: v for v in ventas if v.metodo in TRANSFERENCIA}
    por_cobrar = [v for v in ventas if v.metodo is None]
    movs = {m.id: m for m in movs if m.clave not in usadas}
    usadas = set(usadas)
    res: list[Amarre] = []

    def tomar(a: Amarre) -> None:
        res.append(a)
        for v in a.ventas:
            pagadas.pop(v.id)
        for m in a.movs:
            movs.pop(m.id)
            usadas.add(m.clave)
        if a.recibo:
            usadas.update(a.recibo.claves)

    def recibo(v: Venta, m: Mov) -> Recibo | None:
        return _recibo_de(recibos, v.tel, m, usadas) if v.tel else None

    def puede(v: Venta, m: Mov, antes: timedelta, despues: timedelta) -> bool:
        return -antes <= m.cuando - v.cuando <= despues and m.clave not in v.rechazados

    # 1. Mismo valor y es de esa persona. De la más cercana en el tiempo a la más lejana
    pares = []
    for m in movs.values():
        for v in pagadas.values():
            if v.saldo == m.monto and puede(v, m, ANTES, timedelta(days=3)):
                suyo = de_la_persona(v, m.quien)
                if suyo or recibo(v, m):
                    # el nombre que da el banco manda sobre un comprobante del mismo valor
                    pares.append((not suyo, abs(m.cuando - v.cuando), m.id, v.id))
    for sin_nombre, _, mid, vid in sorted(pares, key=lambda p: p[:3]):
        if mid in movs and vid in pagadas:
            m, v = movs[mid], pagadas[vid]
            r = recibo(v, m)
            if sin_nombre and not r:
                continue  # ese comprobante ya probó otro pago
            tomar(
                Amarre(
                    [v],
                    [m],
                    r,
                    "Aviso del banco y comprobante en el chat"
                    if r
                    else "Mismo valor y a nombre del cliente",
                )
            )

    # 2. Mismo valor en la misma media hora, y nadie más con quien confundirse
    juntos = [
        (m, v)
        for m in movs.values()
        for v in pagadas.values()
        if v.saldo == m.monto
        and puede(v, m, SEGUIDO, SEGUIDO)
        and not (m.quien and m.quien in v.no_son)
    ]
    for m, v in juntos:
        if sum(x is m for x, _ in juntos) > 1 or sum(x is v for _, x in juntos) > 1:
            continue
        # Hay una venta por cobrar que sí es de quien pagó: esa plata es de ella
        if any(
            p.saldo == m.monto
            and puede(p, m, ANTES, timedelta(days=45))
            and (de_la_persona(p, m.quien) or recibo(p, m))
            for p in por_cobrar
        ):
            continue
        tomar(Amarre([v], [m], None, "Mismo valor y a la misma hora de la venta", por_hora=True))

    # 3. Un pago por varias ventas de la persona, o varios pagos por una sola
    for m in list(movs.values()):
        suyas = [
            v
            for v in pagadas.values()
            if v.saldo < m.monto
            and puede(v, m, ANTES, timedelta(days=3))
            and de_la_persona(v, m.quien)
        ][:8]
        grupos = [
            c
            for n in (2, 3, 4)
            for c in combinations(suyas, n)
            if sum(v.saldo for v in c) == m.monto and len({v.cliente for v in c}) == 1
        ]
        if len(grupos) == 1:
            tomar(Amarre(list(grupos[0]), [m], None, "Un solo pago por varias ventas"))
    for v in list(pagadas.values()):
        suyos = [
            m
            for m in movs.values()
            if m.monto < v.saldo
            and puede(v, m, timedelta(days=1), timedelta(days=1))
            and de_la_persona(v, m.quien)
        ][:8]
        partes = [
            c for n in (2, 3) for c in combinations(suyos, n) if sum(m.monto for m in c) == v.saldo
        ]
        if len(partes) == 1:
            tomar(Amarre([v], list(partes[0]), None, "Pagó esta venta en varias partes"))

    # 4. Es de la persona y fue ahí mismo, pero el valor varía un poco
    casi = [
        (m, v)
        for m in movs.values()
        for v in pagadas.values()
        if puede(v, m, CERCA, CERCA)
        and -min(1000, v.saldo * 0.02) <= m.monto - v.saldo <= _tope_extra(v)
        and de_la_persona(v, m.quien)
    ]
    for m, v in casi:
        if sum(x is m for x, _ in casi) > 1 or sum(x is v for _, x in casi) > 1:
            continue
        dif = m.monto - v.saldo
        tomar(
            Amarre(
                [v],
                [m],
                None,
                "El cliente pagó de más" if dif > 0 else "El cliente pagó un poco menos",
                sobra=max(dif, 0),
            )
        )
    return res


def pesos(n: int) -> str:
    return "$" + f"{n:,}".replace(",", ".")


def proponer(m: Mov, ventas: list[Libre]) -> dict | None:
    """La venta que más se le parece a un pago que no se pudo amarrar solo, y por qué."""
    mejores, suyas, seguidas = [], [], 0
    for v in ventas:
        lejos = abs(m.cuando - v.cuando)
        if (
            m.clave in v.rechazados
            or (m.quien and m.quien in v.no_son)
            or not -ANTES <= m.cuando - v.cuando <= timedelta(days=5)
        ):
            continue
        igual = m.monto == v.saldo
        seguidas += igual and lejos <= SEGUIDO
        # comparar nombres es lo caro: solo si el valor deja alguna opción
        if not igual and lejos > timedelta(days=3):
            continue
        suyo = de_la_persona(v, m.quien)
        if suyo and v.saldo < m.monto:
            suyas.append(v)
        dice = f"dice {v.metodo}" if v.metodo else "está por cobrar"
        falta = 0
        if igual and (suyo or lejos <= CERCA):
            nivel, motivo = (0 if suyo else 1), f"El valor es igual y {dice}"
        elif suyo and v.saldo < m.monto <= v.saldo * 3:
            falta = m.monto - v.saldo
            nivel, motivo = 2, f"Pagó {pesos(falta)} más: pudo faltar facturar algo"
        elif suyo and v.saldo * 0.2 <= m.monto < v.saldo:
            nivel, motivo = 3, f"Pagó {pesos(v.saldo - m.monto)} menos que la venta"
        elif igual and lejos <= timedelta(days=2) and v.metodo in (*TRANSFERENCIA, None):
            nivel, motivo = 4, f"El valor es igual, pero el nombre no coincide y {dice}"
        else:
            continue
        mejores.append((nivel, lejos, str(v.id), v, motivo, falta))
    if not mejores:
        return None
    nivel, lejos, _, v, motivo, falta = min(mejores, key=lambda x: x[:3])
    juntas = [v]
    if nivel > 1:  # ninguna vale lo mismo: ¿y varias de esa persona sumadas?
        suman = [
            g
            for n in (2, 3, 4)
            for g in combinations(sorted(suyas, key=lambda x: abs(m.cuando - x.cuando))[:8], n)
            if sum(x.saldo for x in g) == m.monto
        ]
        if len(suman) == 1:
            juntas, nivel, falta = list(suman[0]), 0, 0
            v, motivo = juntas[0], f"Suma exacta de {len(juntas)} ventas de esa persona"
    total = sum(x.saldo for x in juntas)
    return {
        "ventas": [str(x.id) for x in juntas],
        "confianza": "alta"
        if nivel == 0 or (nivel == 1 and lejos <= SEGUIDO and seguidas == 1)
        else "baja"
        if nivel == 4 or lejos > timedelta(days=1)
        else "media",
        "fecha": v.cuando.isoformat(timespec="minutes"),
        "venta_id": str(v.id),
        "order_number": ", ".join(x.numero for x in juntas),
        "cliente": v.nombres[0] if v.nombres else None,
        "valor": total,
        "motivo": motivo,
        "falta": falta,
        # se puede confirmar con un toque: el pago alcanza para la venta
        "confirmar": m.monto >= total * 0.98,
        "parte": m.monto < total * 0.98 and v.metodo is not None,
    }


# ───────────────────────── Base de datos ─────────────────────────


async def libres(db, dias: int = DIAS) -> list[Libre]:
    base = {v.id: v for v in await cruce_bold.ventas_libres(db, dias)}
    sabido, no_son = await pagadores(db)
    res = []
    for f in (
        await db.execute(
            text("""
        SELECT o.id, o.order_number, o.customer_id, c.full_name, c.phone,
               o.metadata->'cruces_descartados' AS no, w.perfiles
        FROM sales.orders o LEFT JOIN crm.customers c ON c.id = o.customer_id
        LEFT JOIN (SELECT right(telefono, 10) AS tel, array_agg(nombre_perfil) AS perfiles
                     FROM wa.conversaciones
                    WHERE canal = 'whatsapp' AND nombre_perfil IS NOT NULL GROUP BY 1) w
               ON length(w.tel) = 10 AND w.tel = right(regexp_replace(c.phone, '\\D', '', 'g'), 10)
        WHERE o.id = ANY(:ids)"""),
            {"ids": list(base)},
        )
    ).all():
        v, tel = base[f.id], _tel(f.phone)
        no = no_son.get(tel, set())
        res.append(
            Libre(
                f.id,
                f.order_number,
                tel or str(f.customer_id or f.id),
                [n for n in (f.full_name, *(f.perfiles or [])) if n],
                tel,
                v.monto,
                v.cuando,
                set(f.no or []),
                sabido.get(tel, set()) - no if tel else set(),
                no if tel else set(),
                v.metodo,
            )
        )
    return res


def _senal(a: Amarre, por: str) -> dict:
    m = a.movs[0]
    return {
        "estado": "pagada",
        "amarre": True,  # la venta ya estaba pagada: aquí no se registró plata
        "fuente": "banco+whatsapp" if a.recibo else "banco",
        "claves": [x.clave for x in a.movs] + (a.recibo.claves if a.recibo else []),
        "monto": sum(x.monto for x in a.movs),
        "fecha": m.cuando.isoformat(timespec="minutes"),
        "quien": m.quien,
        "metodo": "Nequi" if m.fuente == "Nequi" else "Transferencia",
        "motivo": a.motivo,
        "por_hora": a.por_hora,
        "por": por,
        "cruzado_en": datetime.now(UTC).isoformat(),
    }


def _excedente(meta: dict, valor: int, fecha: str) -> dict:
    if valor < 1 or meta.get("ingreso_adicional"):
        return meta
    return {
        **meta,
        "ingreso_adicional": {"valor": valor, "concepto": CONCEPTO_EXTRA, "fecha": fecha},
    }


async def amarrar_pagadas(db) -> int:
    """La parte automática. Va dentro de cruce_pagos.pasada, con su candado."""
    _, movs, recibos, _, usadas = await cargar(db, DIAS)
    n = 0
    for a in amarrar(await libres(db), movs, recibos, usadas):
        for v in a.ventas:
            o = (
                await db.execute(select(Order).where(Order.id == v.id).with_for_update())
            ).scalar_one()
            if o.status in ("cancelled", "refunded") or o.balance_due > 0:
                continue  # la cambiaron en este instante
            senal = _senal(a, "sistema")
            o.metadata_ = _excedente(
                {**(o.metadata_ or {}), "cruce": senal}, a.sobra, senal["fecha"]
            )
            n += 1
    return n


async def movimiento(db, mid: int) -> Mov | None:
    f = (
        await db.execute(
            text("""
        SELECT id, fuente, monto, fecha, contraparte FROM finance.movimientos_correo
        WHERE id = :i AND direccion = 'entra' AND NOT oculto AND duplicado_de IS NULL
          AND fuente <> 'Bold'"""),
            {"i": mid},
        )
    ).one_or_none()
    return Mov(f.id, f.fuente, int(f.monto), f.fecha, f.contraparte) if f else None


async def amarradas(db, clave: str | None = None) -> dict[str, list]:
    """Qué ventas tiene cada aviso del banco (solo las firmes)."""
    res: dict[str, list] = {}
    for f in (
        await db.execute(
            text("""
        SELECT o.id, o.order_number, o.grand_total, c.full_name, o.metadata->'cruce' AS cruce,
               o.metadata->'ingreso_adicional'->>'valor' AS extra
        FROM sales.orders o LEFT JOIN crm.customers c ON c.id = o.customer_id
        WHERE o.metadata->'cruce'->>'estado' = 'pagada' AND o.status NOT IN ('cancelled', 'refunded')
          AND (CAST(:c AS text) IS NULL OR o.metadata->'cruce'->'claves' ? :c)"""),
            {"c": clave},
        )
    ).all():
        for k in f.cruce.get("claves") or []:
            if k.startswith("correo:"):
                res.setdefault(k, []).append(f)
    return res


async def aplicar(
    db, m: Mov, ids: list[uuid.UUID], falta_facturar: bool, por: str, parcial: bool = False
) -> dict:
    """Una persona dice de qué venta (o ventas) es este pago. ValueError = no se puede.
    `parcial`: pagó una parte por transferencia y el resto de otra forma; la venta no cambia."""
    ya = (await amarradas(db, m.clave)).get(m.clave, [])
    pendiente = sum(f.cruce.get("falta") or 0 for f in ya)
    if ya and not pendiente:
        raise ValueError("Ese pago ya está en una venta")
    disponible = pendiente or m.monto
    todas = {v.id: v for v in await libres(db, cruce_bold.DIAS_LISTA)}
    if any(i not in todas for i in ids):
        raise ValueError("Una de esas ventas ya tiene su pago identificado")
    elegidas = [todas[i] for i in ids]
    suma = sum(v.saldo for v in elegidas)
    # Ya pagadas se perdona un 2 % ($90.800 por una de $91.000). Por cobrar, no
    minimo = suma if any(v.metodo is None for v in elegidas) else suma * 0.98
    if parcial and (len(elegidas) != 1 or elegidas[0].metodo is None or ya):
        raise ValueError("Una parte del pago solo se anota en una venta que ya esté pagada")
    if disponible < minimo and not parcial:
        raise ValueError("El pago es menor que lo que suman esas ventas")
    sobra = max(0, disponible - suma)
    if sobra > min(15000, suma * 0.3) and not falta_facturar:
        raise ValueError(
            "El pago es bastante mayor: marca otra venta o deja la diferencia por facturar"
        )
    falta = sobra if falta_facturar else 0
    ordenes = []
    for v in elegidas:
        o = (await db.execute(select(Order).where(Order.id == v.id).with_for_update())).scalar_one()
        debe = round(o.balance_due) if o.balance_due > 0 else round(o.grand_total)
        if o.status in ("cancelled", "refunded") or debe != v.saldo:
            raise ValueError("La venta cambió: actualiza y vuelve a intentar")
        ordenes.append(o)
    for f in ya:  # se facturó lo que faltaba
        o = (await db.execute(select(Order).where(Order.id == f.id).with_for_update())).scalar_one()
        o.metadata_ = {**o.metadata_, "cruce": {**o.metadata_["cruce"], "falta": 0}}
        o.updated_by = por
    for n, (v, o) in enumerate(zip(elegidas, ordenes, strict=True)):
        extra = sobra if n == 0 and not falta else 0
        motivo = "Pagó una parte por transferencia" if parcial else "Confirmado a mano"
        senal = _senal(Amarre([v], [m], None, motivo), por)
        if n == 0 and falta:
            senal["falta"] = falta
        if v.metodo is None:
            senal.pop("amarre")
            registrar_pago(
                db, o, {**senal, "monto": v.saldo, "pago_total": m.monto, "sobra": extra}, por
            )
            continue
        if v.metodo not in TRANSFERENCIA and not parcial:
            p = (await db.execute(select(Payment).where(Payment.order_id == v.id))).scalars().one()
            senal |= {
                "corrigio": p.method,
                "antes": {"pago": str(p.id), "referencia": p.reference},
            }
            p.method = o.payment_method = senal["metodo"]
            p.reference = p.reference or m.clave
            p.updated_by = por
        o.metadata_ = _excedente({**(o.metadata_ or {}), "cruce": senal}, extra, senal["fecha"])
        o.updated_by = por
    return {"ventas": [o.order_number for o in ordenes], "falta": falta}


async def soltar(db, o: Order, por: str) -> None:
    """Ese pago no era de esta venta: vuelve a como estaba y no se repite. `o` con FOR UPDATE."""
    from app.api.v1.sales import _normalizar_estado_pago

    meta = o.metadata_ or {}
    c = meta["cruce"]
    if c.get("corrigio"):
        p = await db.get(Payment, uuid.UUID(c["antes"]["pago"]))
        if p is None or p.order_id != o.id:
            raise ValueError("El pago de esta venta ya cambió")
        p.method = o.payment_method = c["corrigio"]
        p.reference = c["antes"]["referencia"]
        p.updated_by = por
    elif not c.get("amarre"):
        # El sistema la cobró con este pago: se quita y vuelve a quedar por cobrar
        for p in (await db.execute(select(Payment).where(Payment.order_id == o.id))).scalars():
            if p.reference in c["claves"]:
                o.paid_amount = Decimal(str(o.paid_amount)) - p.amount
                o.balance_due = Decimal(str(o.balance_due)) + p.amount
                await db.delete(p)
        o.payment_status = _normalizar_estado_pago(o.balance_due, Decimal(str(o.grand_total)))
        if o.paid_amount <= 0:
            o.payment_method = None
        meta = {**meta, "marked_paid_at": None, "marked_paid_by": None}
    extra = meta.get("ingreso_adicional") or {}
    o.metadata_ = {
        **meta,
        "cruce": None,
        "ingreso_adicional": None if extra.get("concepto") == CONCEPTO_EXTRA else extra or None,
        "cruces_descartados": [*(meta.get("cruces_descartados") or []), *c["claves"]],
    }
    o.updated_by = por
