"""¿De quién y de qué es un cobro de Bold que no tiene venta? (28-dic-2026)

Diego: *"la mayor información para identificar si es producto sin facturar… que cruce con los
WhatsApp… meterle mucha inteligencia"*.

Aquí no se adivina ni se llama a una IA: cada pista es un hecho con su evidencia.
- **Quién**: el titular que trae el chip, y la misma tarjeta en otras compras ya identificadas.
- **Qué venta**: las que se anotaron como Tarjeta y no tienen cobro, las de esa persona esos días,
  las anuladas por el mismo valor.
- **WhatsApp**: el chat donde se escribió ese valor, o donde pidieron el datáfono (desde el 29-nov).
- **Qué producto**: lo que cuesta lo que falta, primero lo que esa persona suele llevar y lo que
  salió faltante en un conteo o ajuste de inventario posterior.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from sqlalchemy import text

from app.services.cruce_bold import RECARGO, Cobro, VentaB, _local
from app.services.cruce_pagos import mismo_nombre, parecido

_VALOR = re.compile(r"(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+|\d{4,7})(?![\d]|[.,]\d{3})")
_FACTURA = re.compile(r"Gracias por (?:visitarnos|tu compra)", re.I)


def valores_en(t: str | None) -> set[int]:
    """Los valores en pesos que dice un mensaje: 384.900 · $384,900 · 384900."""
    return {int(re.sub(r"\D", "", x)) for x in _VALOR.findall(t or "")}


def titular(crudo: str | None) -> str | None:
    """PRUEBA/ANA MARIA → Ana Maria Prueba. Los genéricos del contactless no sirven."""
    if not crudo or "PAYWAVE" in crudo.upper() or "*" in crudo or "XXX" in crudo.upper():
        return None
    apellido, _, nombre = crudo.partition("/")
    return f"{nombre} {apellido}".strip().title() or None


@dataclass
class Venta:
    v: VentaB
    numero: str
    cliente: str | None


@dataclass
class Persona:
    id: str | None
    nombre: str
    tel: str
    por: str


@dataclass
class Mensaje:
    cuando: datetime
    mio: bool
    texto: str
    chat: str
    nombre: str
    tel: str
    cliente_id: str | None
    valores: set[int] = field(default_factory=set)


@dataclass
class Producto:
    nombre: str
    precio: int
    vendidos: int = 0
    falto: str | None = None  # "faltó en el conteo del 6 nov"


def dinero(n: int) -> str:
    return "$" + f"{n:,}".replace(",", ".")


def _dif(a: datetime, b: datetime) -> str:
    m = round(abs((a - b).total_seconds()) / 60)
    return (
        "en el mismo minuto"
        if m == 0
        else f"a {m} min"
        if m < 90
        else f"a {round(m / 60)} h"
        if m < 36 * 60
        else f"a {round(m / 1440)} días"
    )


def es_de(p: Persona | None, v: Venta) -> bool:
    if p is None:
        return False
    if p.id:
        return p.id in v.v.clientes or (bool(p.tel) and p.tel in v.v.clientes)
    return mismo_nombre(p.nombre, v.cliente)


def cuadra(precio: int, valor: int, recargo: float = RECARGO) -> bool:
    """Ese precio explica el valor cobrado: igual, o con el recargo de la tarjeta."""
    return precio > 0 and 0 <= (valor - precio) / precio <= recargo


def productos_para(
    valor: int,
    habituales: list[Producto],
    catalogo: list[Producto],
    n: int = 4,
    recargo: float = RECARGO,
) -> list[dict]:
    """Qué producto (o qué dos de los que ya lleva esa persona) explican ese valor."""
    res = []
    for p in habituales:
        if cuadra(p.precio, valor, recargo):
            res.append((0, p.precio != valor, p, "ya lo ha comprado antes"))
    vistos = {x[2].nombre for x in res}
    for p in catalogo:
        if p.nombre not in vistos and cuadra(p.precio, valor, recargo):
            if p.falto:
                res.append((1, p.precio != valor, p, p.falto))
            elif p.precio == valor and p.vendidos:
                res.append((2, -p.vendidos, p, f"vale eso; se han vendido {p.vendidos}"))
    res.sort(key=lambda x: (x[0], x[1], -x[2].vendidos))
    salida = [{"nombre": p.nombre, "precio": p.precio, "por": por} for _, _, p, por in res]
    if not salida:
        for i, a in enumerate(habituales[:25]):
            for b in habituales[i:25]:
                if a.precio + b.precio == valor:
                    salida.append(
                        {
                            "nombre": f"{a.nombre} + {b.nombre}",
                            "precio": valor,
                            "por": "los dos los ha comprado antes",
                        }
                    )
    return salida[:n]


def investigar(
    c: Cobro,
    nombre_tarjeta: str | None,
    persona: Persona | None,
    ventas: list[Venta],
    de_persona: list[dict],
    anuladas: list[dict],
    mensajes: list[Mensaje],
    hermanos: list[Cobro],
    habituales: list[Producto],
    catalogo: list[Producto],
    procesado: bool = False,
    transferencia: bool = False,
) -> dict:
    """Todas las pistas de un cobro y la conclusión más probable. Función pura.
    `transferencia`: no es de Bold sino un aviso del banco (sin recargo ni datáfono)."""
    pistas: list[dict] = []
    recargo = 0.0 if transferencia else RECARGO
    cobro = "pago" if transferencia else "cobro"
    # Solo las de esos días: lo demás no puede ser
    ventas = [
        v for v in ventas if timedelta(days=-5) <= c.cuando - v.v.cuando <= timedelta(days=15)
    ]

    def pista(tipo: str, texto: str, detalle: str | None = None, **k) -> None:
        pistas.append({"tipo": tipo, "texto": texto, "detalle": detalle, **k})

    # ── WhatsApp: alguien escribió ese valor
    con_valor = [
        m
        for m in mensajes
        if c.monto in m.valores
        and timedelta(days=-3) <= m.cuando - c.cuando <= timedelta(days=1)
        and not _FACTURA.search(m.texto)  # el recibo automático de otra venta
        and not (m.texto.startswith("Comprobante") and "Bold" not in m.texto)
    ]
    chats: dict[str, Mensaje] = {}
    for m in con_valor:
        chats.setdefault(m.chat, m)
    if persona is None and len(chats) == 1:
        m = next(iter(chats.values()))
        persona = Persona(m.cliente_id, m.nombre, m.tel, "en su chat se escribió ese valor exacto")
    if nombre_tarjeta:
        pista(
            "titular",
            f"{'Transfirió' if transferencia else 'La tarjeta está a nombre de'} {nombre_tarjeta}",
        )
    if persona:
        pista("persona", f"Probablemente es {persona.nombre}", persona.por)
    for m in list(chats.values())[:3]:
        pista(
            "whatsapp",
            f"En el chat con {m.nombre} {'escribiste' if m.mio else 'escribió'} "
            f"{dinero(c.monto)} {_dif(m.cuando, c.cuando)} del {cobro}",
            m.texto[:220],
            tel=m.tel,
        )

    # ── Ventas que pueden ser: anotadas como Tarjeta y sin cobro, o de esa persona
    def orden(v: Venta) -> tuple:
        return (not es_de(persona, v), abs(v.v.cuando - c.cuando))

    huerfanas = sorted(
        (
            v
            for v in ventas
            if (v.v.metodo in (None, "Transferencia", "Nequi") if transferencia else v.v.en_bold)
            and abs(v.v.cuando - c.cuando)
            <= (timedelta(days=2) if es_de(persona, v) else timedelta(minutes=45))
        ),
        key=orden,
    )
    suyas = sorted(
        (v for v in ventas if v not in huerfanas and es_de(persona, v)),
        key=orden,
    )
    for v in (huerfanas + suyas)[:4]:
        falta = c.monto - v.v.monto
        como = v.v.metodo or "por cobrar"
        pista(
            "venta",
            f"{v.numero} de {v.cliente or 'sin cliente'} por {dinero(v.v.monto)}, "
            f"{_dif(v.v.cuando, c.cuando)} del {cobro}",
            f"Dice {como} y no tiene {'su pago identificado' if transferencia else 'cobro'}"
            + (
                f". El {cobro} fue {dinero(falta)} más"
                if falta > 0
                else f". El {cobro} fue {dinero(-falta)} menos"
                if falta < 0
                else ". El valor es igual"
            ),
            venta_id=str(v.v.id),
            falta=max(falta, 0),
        )
    for a in anuladas[:2]:
        pista(
            "anulada",
            f"La venta anulada {a['numero']} de {a['cliente'] or 'sin cliente'} era por "
            f"{dinero(a['valor'])}, {_dif(a['cuando'], c.cuando)} del {cobro}",
            "Puede que se anulara y no se volviera a hacer",
        )
    for h in hermanos[:2]:
        pista(
            "hermano",
            f"La misma persona pagó además {dinero(h.monto)} {_dif(h.cuando, c.cuando)}, "
            "también sin venta",
            f"Los dos suman {dinero(h.monto + c.monto)}",
            cobro_id=h.id,
        )
    cerca = [d for d in de_persona if abs(d["cuando"] - c.cuando) <= timedelta(days=2)]
    if persona and persona.id and not cerca:
        ultima = max(
            (d for d in de_persona if d["cuando"] < c.cuando),
            key=lambda d: d["cuando"],
            default=None,
        )
        pista(
            "sin_factura",
            f"{persona.nombre} no tiene ninguna venta registrada en esos días",
            f"La anterior fue {ultima['numero']} por {dinero(ultima['valor'])}, "
            f"{_dif(ultima['cuando'], c.cuando)}"
            if ultima
            else None,
        )

    # ── Pidieron datáfono por WhatsApp ese día (solo si todavía no se sabe quién es)
    if not persona and not transferencia:
        vistos: set[str] = set()
        for m in sorted(mensajes, key=lambda m: abs(m.cuando - c.cuando)):
            if len(vistos) == 3 or not timedelta(hours=-30) <= m.cuando - c.cuando <= timedelta(
                hours=2
            ):
                continue
            if m.chat not in vistos and re.search(r"dat[aá]fono", m.texto, re.I):
                vistos.add(m.chat)
                pista(
                    "datafono",
                    f"En el chat con {m.nombre} se habló del datáfono {_dif(m.cuando, c.cuando)}",
                    m.texto[:220],
                    tel=m.tel,
                )

    # ── Conclusión
    mejor = huerfanas[0] if huerfanas else None
    igual = next((v for v in suyas if 0 <= (c.monto - v.v.monto) / v.v.monto <= recargo), None)
    falta, confianza = c.monto, "baja"
    # Pagó en dos partes: la suma de sus cobros sí da una venta
    partes = [
        (v, h)
        for h in hermanos
        for v in ventas
        if cuadra(v.v.monto, c.monto + h.monto, recargo)
        and (es_de(persona, v) or abs(v.v.cuando - c.cuando) <= timedelta(hours=3))
    ]
    otros: list[str] = []
    if len(partes) == 1:
        mejor, h = partes[0]
        tipo, falta, otros = "dos_pagos", 0, [h.id]
        confianza = "alta" if es_de(persona, mejor) else "media"
        texto = (
            f"Con el otro pago de {dinero(h.monto)} suma {dinero(c.monto + h.monto)}: es la venta "
            f"{mejor.numero} de {mejor.cliente or 'sin cliente'} por {dinero(mejor.v.monto)}"
        )
    elif igual and not (mejor and es_de(persona, mejor)):
        tipo, falta, confianza = "venta", 0, "alta"
        texto = f"Es la venta {igual.numero} de {igual.cliente}"
        mejor = igual
    elif mejor and c.monto > mejor.v.monto * (1 + recargo) and c.monto <= mejor.v.monto * 2.5:
        falta = c.monto - mejor.v.monto
        minutos = abs((mejor.v.cuando - c.cuando).total_seconds()) / 60
        confianza = (
            "alta" if es_de(persona, mejor) or (persona is None and minutos <= 3) else "media"
        )
        tipo = "incompleta"
        texto = (
            f"A la venta {mejor.numero} de {mejor.cliente or 'sin cliente'} le "
            f"{'faltó' if confianza == 'alta' else 'pudo faltar'} facturar {dinero(falta)}"
        )
    elif mejor and 0 <= (c.monto - mejor.v.monto) / mejor.v.monto <= recargo:
        tipo, falta, confianza = "venta", 0, "media"
        texto = f"Parece la venta {mejor.numero} de {mejor.cliente or 'sin cliente'}"
    elif procesado:
        tipo, confianza = "procesado", "media"
        texto = "Ya lo marcaste como recibido y procesado, pero no quedó en ninguna venta"
        mejor = None
    elif persona and persona.id and not cerca:
        tipo, confianza = "sin_facturar", "alta" if con_valor or nombre_tarjeta else "media"
        texto = (
            f"{persona.nombre} pagó {dinero(c.monto)} y no tiene ninguna venta esos días: "
            "lo más probable es que falte facturar"
        )
        mejor = None
    elif anuladas:
        tipo, confianza = "anulada", "media"
        texto = f"Puede ser la venta anulada {anuladas[0]['numero']}, que no se volvió a hacer"
        mejor = None
    elif persona:
        tipo, confianza = "revisar", "media"
        texto = f"Pagó {persona.nombre}, pero ninguna de sus ventas da ese valor"
        mejor = None
    else:
        tipo = "sin_pistas"
        texto = "No hay una venta cercana por ese valor: puede ser producto sin facturar"
        mejor = None

    prods = productos_para(falta, habituales, catalogo, recargo=recargo) if falta >= 1000 else []
    return {
        "tipo": tipo,
        "conclusion": texto,
        "confianza": confianza,
        "falta": falta,
        "venta_id": str(mejor.v.id) if mejor else None,
        "otros": otros,
        "persona": {"nombre": persona.nombre, "tel": persona.tel} if persona else None,
        "pistas": pistas,
        "productos": prods,
    }


# ───────────────────────── Base de datos ─────────────────────────


async def pistas_de(db, huerfanos: list[dict], todos: list[dict], ventas: list[VentaB]) -> dict:
    """Investiga los cobros sin venta. `huerfanos` y `todos` salen de `cruce_bold.cobros`."""
    if not huerfanos:
        return {}
    desde = min(r["cobro"].cuando for r in huerfanos) - timedelta(days=5)
    filas = (
        await db.execute(
            text("""
        SELECT o.id, o.order_number, o.grand_total, o.occurred_at, o.status, o.customer_id,
               c.full_name, c.phone, o.metadata->'bold' AS b
        FROM sales.orders o LEFT JOIN crm.customers c ON c.id = o.customer_id
        WHERE o.occurred_at >= :d ORDER BY o.occurred_at"""),
            {"d": desde - timedelta(days=120)},
        )
    ).all()
    datos = {f.id: f for f in filas}
    libres = [
        Venta(v, datos[v.id].order_number, datos[v.id].full_name) for v in ventas if v.id in datos
    ]

    # Dueño de cada tarjeta, por los cobros que ya tienen venta (o pedido web) con cliente
    de_cobro = {f.b["id"]: f for f in filas if (f.b or {}).get("estado") == "cruzado"}
    duenos: dict[str, list] = {}
    for r in todos:
        f = de_cobro.get(r["cobro"].id) or datos.get(r["venta"])
        if r["tarjeta"] and f is not None and f.customer_id:
            duenos.setdefault(r["tarjeta"], []).append((f, r["cobro"].cuando))

    clientes = (
        await db.execute(
            text("SELECT id, full_name, phone FROM crm.customers WHERE full_name IS NOT NULL")
        )
    ).all()
    tel = lambda p: re.sub(r"\D", "", p or "")[-10:]  # noqa: E731

    mensajes = []
    for f in (
        await db.execute(
            text("""
        SELECT m.created_at, m.direccion, coalesce(nullif(m.texto, ''), m.media->>'descripcion') AS cuerpo,
               w.id, w.telefono, w.customer_id, coalesce(c.full_name, w.nombre_perfil, w.telefono) AS nombre
        FROM wa.mensajes m JOIN wa.conversaciones w ON w.id = m.conversacion_id
        LEFT JOIN crm.customers c ON c.id = w.customer_id
        WHERE w.canal = 'whatsapp' AND m.created_at >= :d
          AND coalesce(nullif(m.texto, ''), m.media->>'descripcion') ~* '\\d{2,3}[.,]?\\d{3}|dat[aá]fono'
        ORDER BY m.created_at"""),
            {"d": desde},
        )
    ).all():
        mensajes.append(
            Mensaje(
                _local(f.created_at),
                f.direccion == "out",
                re.sub(r"\s+", " ", f.cuerpo),
                str(f.id),
                f.nombre,
                tel(f.telefono),
                str(f.customer_id) if f.customer_id else None,
                valores_en(f.cuerpo),
            )
        )

    # Precio real al que se vendió cada producto, y lo que salió faltante después
    compras = (
        await db.execute(
            text("""
        SELECT o.customer_id, p.id AS pid, p.name, round(i.unit_price)::int AS precio, o.occurred_at
        FROM sales.order_items i JOIN sales.orders o ON o.id = i.order_id
        JOIN catalog.products p ON p.id = i.product_id
        WHERE o.status NOT IN ('cancelled', 'refunded') AND o.occurred_at >= :d
        ORDER BY o.occurred_at DESC"""),
            {"d": desde - timedelta(days=180)},
        )
    ).all()
    faltantes: dict = {}
    for f in (
        await db.execute(
            text("""
        SELECT product_id, movement_type, occurred_at FROM inventory.stock_movements
        WHERE movement_type IN ('COUNT_ADJUST', 'ADJUSTMENT') AND quantity_delta < 0
          AND coalesce(notes, '') !~* 'devoluci' AND occurred_at >= :d ORDER BY occurred_at"""),
            {"d": desde},
        )
    ).all():
        faltantes.setdefault(f.product_id, []).append((f.movement_type, _local(f.occurred_at)))
    actuales = (
        await db.execute(
            text(
                "SELECT id, name, round(price)::int AS precio FROM catalog.products WHERE price > 0"
            )
        )
    ).all()

    vendido = [(f.pid, f.precio, _local(f.occurred_at)) for f in compras]

    def catalogo_en(cuando: datetime) -> list[Producto]:
        precio, vendidos = {}, {}
        for pid, valor, dia in vendido:  # de la más nueva a la más vieja
            vendidos[pid] = vendidos.get(pid, 0) + 1
            if pid not in precio or dia >= cuando:
                precio[pid] = valor
        res = []
        for p in actuales:
            falto = next(
                (
                    f"salió faltante en {'el conteo' if t == 'COUNT_ADJUST' else 'un ajuste'} "
                    f"del {d.day}/{d.month}"
                    for t, d in faltantes.get(p.id, [])
                    if timedelta(0) <= d - cuando <= timedelta(days=45)
                ),
                None,
            )
            res.append(Producto(p.name, precio.get(p.id, p.precio), vendidos.get(p.id, 0), falto))
        return res

    res = {}
    for r in huerfanos:
        c: Cobro = r["cobro"]
        nombre = r["titular"] if r.get("transferencia") else titular(r["titular"])
        persona = None
        otros = duenos.get(r["tarjeta"] or "", [])
        unicos = {f.customer_id for f, _ in otros}
        if r["cliente"]:
            persona = Persona(
                r["cliente_id"],
                r["cliente"],
                tel(r["tel"]),
                r.get("por") or "Es el cliente que hizo el pago en línea",
            )
        elif len(unicos) == 1:
            f, cuando = otros[0]
            persona = Persona(
                str(f.customer_id),
                f.full_name,
                tel(f.phone),
                f"Con esa misma tarjeta pagó {f.order_number} el {cuando.day}/{cuando.month}",
            )
        elif nombre:
            iguales = [x for x in clientes if mismo_nombre(x.full_name, nombre)]
            mejor = max((parecido(x.full_name, nombre) for x in iguales), default=0)
            iguales = [x for x in iguales if parecido(x.full_name, nombre) == mejor]
            if len(iguales) == 1:
                x = iguales[0]
                persona = Persona(
                    str(x.id), x.full_name, tel(x.phone), "Quien pagó se llama como este cliente"
                )
            elif not iguales:
                persona = Persona(None, nombre, "", "Es quien pagó; no está en tus clientes")
        suyos = [
            {
                "numero": f.order_number,
                "valor": round(f.grand_total),
                "cuando": _local(f.occurred_at),
            }
            for f in filas
            if persona
            and persona.id == str(f.customer_id)
            and f.status not in ("cancelled", "refunded")
        ]
        anuladas = [
            {
                "numero": f.order_number,
                "valor": round(f.grand_total),
                "cliente": f.full_name,
                "cuando": _local(f.occurred_at),
            }
            for f in filas
            if f.status == "cancelled"
            and cuadra(round(f.grand_total), c.monto)
            and abs(_local(f.occurred_at) - c.cuando) <= timedelta(days=2)
        ]
        hermanos = [
            h["cobro"]
            for h in huerfanos
            if h is not r
            and abs(h["cobro"].cuando - c.cuando) <= timedelta(hours=12)
            and (
                (r["tarjeta"] and h["tarjeta"] == r["tarjeta"])
                or bool(c.clientes & h["cobro"].clientes)
            )
        ]
        habituales: dict[str, Producto] = {}
        for f in compras:
            if persona and persona.id == str(f.customer_id):
                habituales.setdefault(f.name, Producto(f.name, f.precio, 1))
        res[c.id] = investigar(
            c,
            nombre,
            persona,
            libres,
            suyos,
            anuladas,
            mensajes,
            hermanos,
            list(habituales.values()),
            catalogo_en(c.cuando),
            bool(r["procesado"]),
            bool(r.get("transferencia")),
        )
    return res
