"""Amarra cada cobro de Bold (datáfono, tarjeta web, PSE, QR, enlaces) con su venta (28-dic-2026).

Diego: *"necesitamos que cruces y muestres esos pagos que entran con la tarjeta"* y *"ahí es donde
necesito que el sistema entre a corregir, porque todo debe estar sincronizado"*.

Bold avisa CADA cobro por el webhook (`portal.payment_events`); si alguno falta, queda su correo en
`finance.movimientos_correo`. El datáfono no dice quién pagó, así que la venta se reconoce por el
valor y la hora; los cobros en línea sí traen el cliente.

Qué hace solo, cuando no hay duda (un solo cobro y una sola venta posibles):
- venta por cobrar → pagada;
- venta anotada en otro medio (Efectivo, Transferencia…) → se corrige a Tarjeta o Bold;
- venta ya anotada como Tarjeta → solo se amarra;
- si cobraron más que la venta (el recargo de la tarjeta), la diferencia es ingreso adicional.
Con duda queda como `posible` y lo decide una persona. Una venta que ya tiene aviso del banco o
comprobante NO se toca. Todo se puede deshacer: `metadata.bold.antes` guarda cómo estaba.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from sqlalchemy import delete, select, text

from app.models.portal import PaymentApplication, PortalOrder
from app.models.sales import Order, Payment
from app.services.pagos_correo import BOGOTA

DIAS = 120
DIAS_LISTA = 200  # hasta dónde se puede mirar hacia atrás en la pantalla
CONCEPTO_RECARGO = "Recargo de datáfono"
CONCEPTO_EXTRA = "Excedente de pago"
RECARGO = 0.055  # lo más que se ha cobrado de más por pagar con tarjeta
# Cobros que son plata y no un pedido (cobros_a_ventas.py). Un pedido web crea su propia venta
SIN_PEDIDO = ("libre", "link")
CERCA = timedelta(hours=3)
GRANDE = 100_000  # un valor así de alto no se repite por casualidad el mismo día


@dataclass
class Cobro:
    id: str
    monto: int
    cuando: datetime  # hora Bogotá, sin zona
    datafono: bool
    medio: str  # texto para la pantalla: "Datáfono · Visa débito ··1234"
    metodo: str  # cómo queda anotado en la venta: Tarjeta | Bold
    clientes: set[str] = field(default_factory=set)  # solo los cobros en línea


@dataclass
class VentaB:
    id: uuid.UUID
    monto: int  # lo que falta por cobrar, o el total si ya está pagada
    cuando: datetime
    metodo: str | None  # None = por cobrar
    clientes: set[str] = field(default_factory=set)
    dudosa: bool = False  # hay una transferencia del banco por el mismo valor esos días
    no: set[str] = field(default_factory=set)  # cobros que una persona ya descartó

    @property
    def en_bold(self) -> bool:
        return (self.metodo or "").lower() in ("tarjeta", "bold")


@dataclass
class CruceB:
    cobro: Cobro
    venta: VentaB
    seguro: bool
    motivo: str


def decidir(cobros: list[Cobro], ventas: list[VentaB]) -> list[CruceB]:
    """Decisión pura. Va de lo más cierto a lo menos cierto; lo que se toma sale del juego."""
    res: list[CruceB] = []
    lc = {c.id: c for c in cobros}
    lv = {v.id: v for v in ventas}

    def fase(sirve, seguro: bool, motivo: str) -> None:
        """Toma solo las parejas únicas: ese cobro tiene una venta y esa venta tiene un cobro."""
        while True:
            pares = [
                (c, v) for c in lc.values() for v in lv.values() if c.id not in v.no and sirve(c, v)
            ]
            nc: dict = {}
            nv: dict = {}
            for c, v in pares:
                nc[c.id] = nc.get(c.id, 0) + 1
                nv[v.id] = nv.get(v.id, 0) + 1
            unicas = [(c, v) for c, v in pares if nc[c.id] == 1 and nv[v.id] == 1]
            if not unicas:
                return
            for c, v in unicas:
                res.append(CruceB(c, v, seguro, motivo))
                del lc[c.id], lv[v.id]

    def dif(c: Cobro, v: VentaB) -> timedelta:
        return abs(c.cuando - v.cuando)

    def recargo(c: Cobro, v: VentaB) -> float:
        return (c.monto - v.monto) / v.monto

    def dia(c: Cobro, v: VentaB) -> bool:
        return c.datafono and c.cuando.date() == v.cuando.date()

    def de_el(c: Cobro, v: VentaB, dias: int) -> bool:
        d = c.cuando - v.cuando
        return (
            not c.datafono
            and bool(c.clientes & v.clientes)
            and timedelta(days=-2) <= d <= timedelta(days=dias)
        )

    # En línea: sabemos quién pagó
    igual = "Mismo cliente y mismo valor"
    fase(lambda c, v: de_el(c, v, 30) and c.monto == v.monto and v.metodo is None, True, igual)
    fase(lambda c, v: de_el(c, v, 20) and c.monto == v.monto and not v.dudosa, True, igual)
    fase(
        lambda c, v: (
            de_el(c, v, 5)
            and v.metodo is None
            and v.monto < c.monto <= v.monto + min(15000, v.monto * 0.3)
        ),
        True,
        "Mismo cliente; pagó un poco de más",
    )

    # Datáfono: valor y hora. Primero las que ya dicen Tarjeta, que son las esperadas
    exacto = "Mismo valor y misma hora en el datáfono"
    for ventana, otras in ((10, 10), (180, 60)):  # minutos: más margen si ya dice Tarjeta
        for solo_tarjeta in (True, False):
            tope = timedelta(minutes=ventana if solo_tarjeta else otras)

            def sirve(c, v, tope=tope, solo=solo_tarjeta):
                return (
                    dia(c, v)
                    and c.monto == v.monto
                    and dif(c, v) <= tope
                    and (v.en_bold if solo else not v.dudosa)
                )

            fase(sirve, True, exacto)
    fase(
        lambda c, v: (
            dia(c, v) and c.monto == v.monto and not v.dudosa and (v.en_bold or c.monto >= GRANDE)
        ),
        True,
        "Mismo valor y mismo día en el datáfono",
    )
    con = "El datáfono cobró la venta más un recargo"
    fase(
        lambda c, v: (
            dia(c, v) and v.en_bold and 0 < recargo(c, v) <= RECARGO and dif(c, v) <= CERCA
        ),
        True,
        con,
    )
    fase(
        lambda c, v: (
            dia(c, v)
            and not v.dudosa
            and 0 < recargo(c, v) <= RECARGO
            # a los pocos minutos, o con el 5 % clavado que se le suma a la tarjeta
            and (
                dif(c, v) <= timedelta(minutes=10)
                or (abs(recargo(c, v) - 0.05) < 0.0005 and dif(c, v) <= timedelta(hours=1))
            )
        ),
        True,
        con,
    )

    # Dice Tarjeta, no tiene cobro y el valor es idéntico, aunque se registrara al otro día
    fase(
        lambda c, v: (
            c.datafono and v.en_bold and c.monto == v.monto and dif(c, v) <= timedelta(hours=24)
        ),
        True,
        "Mismo valor en el datáfono, registrada otro día",
    )

    # Con duda: se propone y decide una persona
    fase(lambda c, v: dia(c, v) and c.monto == v.monto, False, "mismo valor, pero a otra hora")
    fase(
        lambda c, v: dia(c, v) and 0 < recargo(c, v) <= RECARGO and dif(c, v) <= CERCA,
        False,
        "el valor es parecido, no igual",
    )
    fase(
        lambda c, v: de_el(c, v, 5) and 0 <= recargo(c, v) <= RECARGO,
        False,
        "mismo cliente, pero el valor no es igual",
    )
    fase(
        lambda c, v: bool(c.clientes) and c.monto == v.monto and dif(c, v) <= CERCA,
        False,
        "mismo valor y misma hora, pero pagó otra persona",
    )
    return res


# ───────────────────────── Base de datos ─────────────────────────

_MARCA = {"VISA": "Visa", "MASTER": "Mastercard", "AME": "American Express", "DINERS": "Diners"}
_TIPO = {"DEBIT": "débito", "CREDIT": "crédito"}
_MEDIO = {"NEQUI": "Nequi", "BOTON_BANCOLOMBIA": "Bancolombia", "PSE": "PSE", "QR": "QR"}


def describir(d: dict) -> tuple[bool, str, str]:
    """Datos del webhook → (es datáfono, texto para la pantalla, método de la venta)."""
    canal = (d.get("integration") or "").upper()
    datafono = canal in ("POS", "BOLD_TAP")
    donde = "Datáfono" if datafono else "Enlace" if "LINK" in canal else "En línea"
    pago = (d.get("payment_method") or "").upper()
    if pago in _MEDIO:
        return datafono, f"{donde} · {_MEDIO[pago]}", "Bold"
    t = d.get("card") or {}
    marca = str(t.get("brand") or "").upper()
    ultimos = re.sub(r"\D", "", str(t.get("masked_pan") or ""))[-4:]
    partes = [
        next((n for k, n in _MARCA.items() if k in marca), "Tarjeta"),
        _TIPO.get(str(t.get("card_type") or "").upper(), ""),
        f"··{ultimos}" if len(ultimos) == 4 else "",
    ]
    return (
        datafono,
        f"{donde} · {' '.join(p for p in partes if p)}",
        ("Tarjeta" if datafono else "Bold"),
    )


def huella(d: dict) -> str | None:
    """Identifica la tarjeta entre cobros (6 primeros + 4 últimos). No sale de la API."""
    pan = str((d.get("card") or {}).get("masked_pan") or "")
    return pan if len(re.sub(r"\D", "", pan)) == 10 else None


def correo_pagador(d: dict) -> str | None:
    c = str(d.get("payer_email") or "")
    return c if "@" in c and "XXX" not in c.upper() else None


def _local(d: datetime) -> datetime:
    return d.astimezone(BOGOTA).replace(tzinfo=None) if d.tzinfo else d


def _quien(customer_id, phone: str | None) -> set[str]:
    tel = re.sub(r"\D", "", phone or "")[-10:]
    return {str(customer_id)} | ({tel} if len(tel) == 10 else set()) if customer_id else set()


async def cobros(db, dias: int = DIAS) -> list[dict]:
    """Todos los cobros aprobados de Bold, con el pedido web al que ya pertenecen (si lo hay)."""
    desde = datetime.now(UTC) - timedelta(days=dias)
    filas = (
        await db.execute(
            text("""
        SELECT e.bold_payment_id AS id, e.amount AS monto, e.received_at, e.raw_payload->'data' AS d,
               p.id AS pedido, p.sales_order_id AS venta, p.workflow_status AS paso, p.customer_id, p.origen, c.phone, c.full_name,
               EXISTS (SELECT 1 FROM portal.payment_events a WHERE a.signature_valid
                         AND a.event_type = 'VOID_APPROVED'
                         AND a.raw_payload->'data'->>'payment_id' = e.bold_payment_id) AS anulado
        FROM portal.payment_events e
        LEFT JOIN portal.portal_orders p ON p.order_reference = e.order_reference
        LEFT JOIN crm.customers c ON c.id = p.customer_id
        WHERE e.signature_valid AND e.event_type = 'SALE_APPROVED' AND e.amount > 0
          AND e.received_at >= :d"""),
            {"d": desde},
        )
    ).all()
    res = []
    for f in filas:
        datafono, medio, metodo = describir(f.d or {})
        try:
            cuando = _local(datetime.fromisoformat(f.d["created_at"]))
        except (KeyError, TypeError, ValueError):
            cuando = _local(f.received_at)
        res.append(
            {
                "cobro": Cobro(
                    f.id,
                    int(f.monto),
                    cuando,
                    datafono,
                    medio,
                    metodo,
                    _quien(f.customer_id, f.phone) if f.origen in SIN_PEDIDO else set(),
                ),
                "pedido": f.pedido,
                "venta": f.venta,
                "cliente": f.full_name,
                "cliente_id": str(f.customer_id) if f.customer_id else None,
                "tel": f.phone,
                "procesado": f.paso == "delivered" and f.venta is None,
                "tarjeta": huella(f.d or {}),
                "titular": ((f.d or {}).get("card") or {}).get("cardholder_name"),
                "aprobacion": (f.d or {}).get("approval_number"),
                "cuotas": ((f.d or {}).get("card") or {}).get("installments"),
                "correo": correo_pagador(f.d or {}),
                "anulado": f.anulado,
            }
        )
    # Los que el webhook no trajo (los de antes del 5-oct, o uno que se pierda) están en el correo
    for f in (
        await db.execute(
            text("""
        SELECT DISTINCT ON (m.referencia) m.referencia AS id, m.monto, m.fecha, m.descripcion,
               p.id AS pedido, p.sales_order_id AS venta, p.workflow_status AS paso, p.customer_id, p.origen, c.phone, c.full_name
        FROM finance.movimientos_correo m
        LEFT JOIN portal.portal_orders p ON p.bold_payment_id = m.referencia
        LEFT JOIN crm.customers c ON c.id = p.customer_id
        WHERE m.fuente = 'Bold' AND m.direccion = 'entra' AND NOT m.oculto AND m.referencia <> ''
          AND m.duplicado_de IS NULL AND m.fecha >= :d
          AND NOT EXISTS (SELECT 1 FROM portal.payment_events e WHERE e.bold_payment_id = m.referencia)
        ORDER BY m.referencia, m.fecha"""),
            {"d": _local(desde)},
        )
    ).all():
        datafono = "datáfono" in (f.descripcion or "")
        res.append(
            {
                "cobro": Cobro(
                    f.id,
                    int(f.monto),
                    f.fecha,
                    datafono,
                    "Datáfono · Tarjeta" if datafono else "En línea · Tarjeta",
                    "Tarjeta" if datafono else "Bold",
                    _quien(f.customer_id, f.phone) if f.origen in SIN_PEDIDO else set(),
                ),
                "pedido": f.pedido,
                "venta": f.venta,
                "cliente": f.full_name,
                "cliente_id": str(f.customer_id) if f.customer_id else None,
                "tel": f.phone,
                "procesado": f.paso == "delivered" and f.venta is None,
                "tarjeta": None,
                "titular": None,
                "aprobacion": None,
                "cuotas": None,
                "correo": None,
                "anulado": False,
            }
        )
    revisados = {
        f.bold_payment_id: f.nota
        for f in (
            await db.execute(text("SELECT bold_payment_id, nota FROM portal.cobros_revisados"))
        ).all()
    }
    for r in res:
        r["nota"] = revisados.get(r["cobro"].id)
    return sorted(res, key=lambda r: r["cobro"].cuando, reverse=True)


async def amarrados(db) -> dict[str, list]:
    """Cobro → las ventas donde quedó anotado."""
    res: dict[str, list] = {}
    for f in (
        await db.execute(
            text("""
        SELECT o.id, o.order_number, o.grand_total, o.occurred_at, o.metadata->'bold' AS b, c.full_name
        FROM sales.orders o LEFT JOIN crm.customers c ON c.id = o.customer_id
        WHERE o.metadata->'bold'->>'id' IS NOT NULL AND o.status NOT IN ('cancelled', 'refunded')""")
        )
    ).all():
        for cid in (f.b["id"], *(f.b.get("otros") or [])):
            res.setdefault(cid, []).append(f)
    return res


async def ventas_libres(db, dias: int = DIAS) -> list[VentaB]:
    """Ventas que todavía no tienen una prueba de por dónde entró la plata."""
    filas = (
        await db.execute(
            text("""
        SELECT o.id, o.grand_total, o.balance_due, o.occurred_at, o.payment_method, o.customer_id,
               o.metadata->'cruces_descartados' AS no, c.phone,
               EXISTS (SELECT 1 FROM finance.movimientos_correo m
                         WHERE m.direccion = 'entra' AND NOT m.oculto AND m.fuente <> 'Bold'
                           AND m.monto = round(o.grand_total)
                           AND m.fecha BETWEEN timezone('America/Bogota', o.occurred_at) - interval '1 day'
                                           AND timezone('America/Bogota', o.occurred_at) + interval '3 days'
              ) AS transferencia
        FROM sales.orders o LEFT JOIN crm.customers c ON c.id = o.customer_id
        WHERE o.occurred_at >= :d AND o.status NOT IN ('cancelled', 'refunded')
          AND o.grand_total >= 1
          AND coalesce(o.metadata->'cruce'->>'estado', '') <> 'pagada'
          AND coalesce(o.metadata->'bold'->>'estado', '') <> 'cruzado'
          AND NOT EXISTS (SELECT 1 FROM portal.portal_orders p WHERE p.sales_order_id = o.id
                            AND p.payment_status = 'paid')
          AND NOT EXISTS (SELECT 1 FROM portal.payment_applications a WHERE a.sales_order_id = o.id)
          -- por cobrar entera, o pagada por un solo medio: una venta dividida la decide una persona
          AND (SELECT count(*) FROM sales.payments p WHERE p.order_id = o.id)
              = CASE WHEN o.balance_due > 0 THEN 0 ELSE 1 END"""),
            {"d": datetime.now(UTC) - timedelta(days=dias)},
        )
    ).all()
    return [
        VentaB(
            f.id,
            round(f.balance_due if f.balance_due > 0 else f.grand_total),
            _local(f.occurred_at),
            None if f.balance_due > 0 else f.payment_method,
            _quien(f.customer_id, f.phone),
            # "Efectivo" con una transferencia igual esos días: puede ser cualquiera de las dos
            bool(f.transferencia) and (f.payment_method or "").lower() not in ("tarjeta", "bold"),
            {x.removeprefix("bold:") for x in f.no or [] if x.startswith("bold:")},
        )
        for f in filas
    ]


async def aplicar(
    db,
    o: Order,
    c: Cobro,
    motivo: str,
    por: str,
    extra: int,
    pedido=None,
    falta: int = 0,
    otros: list[str] | None = None,
) -> None:
    """Deja el cobro anotado en la venta y la corrige si hace falta. `o` viene con FOR UPDATE.
    `falta`: lo que se cobró y no se facturó. No es ingreso adicional: es una venta por hacer.
    `otros`: más cobros que pagaron esta misma venta (`c.monto` ya los trae sumados)."""
    pagos = list((await db.execute(select(Payment).where(Payment.order_id == o.id))).scalars())
    saldo = Decimal(str(o.balance_due or 0))
    antes: dict = {"metodo": o.payment_method}
    corrigio = None
    cobrado = None
    if saldo > 0:
        cobrado = Payment(
            id=uuid.uuid4(),
            order_id=o.id,
            method=c.metodo,
            amount=saldo,
            received_at=c.cuando.replace(tzinfo=BOGOTA),
            reference=f"bold:{c.id}",
            notes=f"Cruce automático con Bold: {motivo}",
            created_by=por,
        )
        db.add(cobrado)
        antes["pago_nuevo"] = str(cobrado.id)
        antes["saldo"] = str(saldo)
        antes["estado"] = o.payment_status
        o.paid_amount = Decimal(str(o.paid_amount or 0)) + saldo
        o.balance_due = Decimal("0")
        o.payment_status = "Pagado"
        o.payment_method = c.metodo
    elif len(pagos) == 1:
        p = pagos[0]
        antes["pago"] = {"id": str(p.id), "metodo": p.method, "referencia": p.reference}
        if (p.method or "").lower() not in ("tarjeta", "bold"):
            corrigio = p.method
            p.method = c.metodo
            p.updated_by = por
            o.payment_method = c.metodo
        p.reference = p.reference or f"bold:{c.id}"
    meta = dict(o.metadata_ or {})
    if (meta.get("cruce") or {}).get("estado") == "posible":
        meta["cruce"] = None  # ya se sabe por dónde entró
    if extra >= 1 and not meta.get("ingreso_adicional"):
        meta["ingreso_adicional"] = {
            "valor": extra,
            "concepto": CONCEPTO_RECARGO if c.datafono else CONCEPTO_EXTRA,
            "fecha": c.cuando.isoformat(timespec="minutes"),
        }
        antes["puso_adicional"] = True
    if pedido:
        # El mismo rastro que deja "Aplicar a ventas"; a Google no se le vuelve a contar
        app = PaymentApplication(
            portal_order_id=pedido,
            sales_order_id=o.id,
            amount=int(saldo),
            sales_payment_id=cobrado.id if cobrado else (pagos[0].id if len(pagos) == 1 else None),
            created_by=por,
            note="Cruce automático con Bold",
        )
        await db.flush()
        db.add(app)
        po = (await db.execute(select(PortalOrder).where(PortalOrder.id == pedido))).scalar_one()
        if po.sales_order_id is None:
            po.sales_order_id = o.id
            antes["pedido"] = str(pedido)
        if po.workflow_status != "delivered":  # sale de la bandeja: facturarlo duplicaría la venta
            po.workflow_status = po.status = "delivered"
            po.delivered_at = po.delivered_at or datetime.now(UTC)
    meta["bold"] = {
        "estado": "cruzado",
        "id": c.id,
        "monto": c.monto,
        "fecha": c.cuando.isoformat(timespec="minutes"),
        "medio": c.medio,
        "motivo": motivo,
        "corrigio": corrigio,
        "cobro": saldo > 0,
        "extra": max(extra, 0),
        "falta": max(falta, 0),
        "otros": otros or [],
        "por": por,
        "cruzado_en": datetime.now(UTC).isoformat(),
        "antes": antes,
    }
    o.metadata_ = meta
    o.updated_by = por


async def deshacer(db, o: Order, por: str) -> None:
    """La venta vuelve a como estaba antes del cruce, y ese cobro no se le vuelve a poner."""
    meta = dict(o.metadata_ or {})
    b = meta["bold"]
    antes = b.get("antes") or {}
    if antes.get("pago_nuevo"):
        await db.execute(
            delete(Payment).where(
                Payment.id == uuid.UUID(antes["pago_nuevo"]), Payment.order_id == o.id
            )
        )
        saldo = Decimal(antes["saldo"])
        o.paid_amount = Decimal(str(o.paid_amount or 0)) - saldo
        o.balance_due = Decimal(str(o.balance_due or 0)) + saldo
        o.payment_status = antes["estado"]
        o.payment_method = antes.get("metodo")
    elif antes.get("pago"):
        p = (
            await db.execute(select(Payment).where(Payment.id == uuid.UUID(antes["pago"]["id"])))
        ).scalar_one_or_none()
        if p is not None:
            p.method = antes["pago"]["metodo"]
            p.reference = antes["pago"]["referencia"]
            p.updated_by = por
            o.payment_method = antes.get("metodo")
    if antes.get("puso_adicional"):
        meta["ingreso_adicional"] = None
    await db.execute(
        delete(PaymentApplication).where(
            PaymentApplication.sales_order_id == o.id,
            PaymentApplication.note == "Cruce automático con Bold",
        )
    )
    if antes.get("pedido"):
        po = (
            await db.execute(
                select(PortalOrder).where(PortalOrder.id == uuid.UUID(antes["pedido"]))
            )
        ).scalar_one_or_none()
        if po is not None and po.sales_order_id == o.id:
            po.sales_order_id = None
    meta["bold"] = None
    meta["cruces_descartados"] = [*(meta.get("cruces_descartados") or []), f"bold:{b['id']}"]
    o.metadata_ = meta
    o.updated_by = por


async def pasada(db) -> dict:
    """Una vuelta completa. Idempotente; quien llama hace commit y ya tiene el candado."""
    todos = {r["cobro"].id: r for r in await cobros(db)}
    ya = await amarrados(db)
    firmes = {k for k, vs in ya.items() if any(f.b["estado"] == "cruzado" for f in vs)}
    libres = [
        r["cobro"]
        for r in todos.values()
        if not r["venta"] and not r["anulado"] and not r["nota"] and r["cobro"].id not in firmes
    ]
    res = {"amarradas": 0, "pagadas": 0, "corregidas": 0, "posibles": 0, "adicional": 0}
    propuestas: dict = {}
    for x in decidir(libres, await ventas_libres(db)):
        o = (
            await db.execute(select(Order).where(Order.id == x.venta.id).with_for_update())
        ).scalar_one()
        debe = round(o.balance_due) if o.balance_due > 0 else round(o.grand_total)
        if (
            o.status in ("cancelled", "refunded")
            or debe != x.venta.monto
            or (o.balance_due > 0) != (x.venta.metodo is None)
        ):
            continue  # la cobraron, cambiaron o anularon en este instante
        extra = x.cobro.monto - x.venta.monto
        if not x.seguro:
            propuestas[o.id] = {
                "estado": "posible",
                "id": x.cobro.id,
                "monto": x.cobro.monto,
                "fecha": x.cobro.cuando.isoformat(timespec="minutes"),
                "medio": x.cobro.medio,
                "motivo": x.motivo,
            }
            res["posibles"] += 1
            if (o.metadata_ or {}).get("bold") != propuestas[o.id]:
                o.metadata_ = {**(o.metadata_ or {}), "bold": propuestas[o.id]}
            continue
        await aplicar(db, o, x.cobro, x.motivo, "sistema", extra, todos[x.cobro.id]["pedido"])
        b = o.metadata_["bold"]
        res["pagadas" if b["cobro"] else "corregidas" if b["corrigio"] else "amarradas"] += 1
        res["adicional"] += extra
    # Propuestas que ya no valen (el cobro encontró su venta, o la venta cambió)
    for vs in ya.values():
        for f in vs:
            if f.b["estado"] == "posible" and f.id not in propuestas:
                o = (
                    await db.execute(select(Order).where(Order.id == f.id).with_for_update())
                ).scalar_one()
                if ((o.metadata_ or {}).get("bold") or {}).get("estado") == "posible":
                    o.metadata_ = {**o.metadata_, "bold": None}
    await db.flush()
    return res
