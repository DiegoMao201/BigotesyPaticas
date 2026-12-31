"""Cruza las ventas por cobrar con la plata que entró (28-dic-2026).

Diego: *"me toca ir a revisar si pagaron o no… marcarlos como pagados revisando el WhatsApp si
enviaron el comprobante o si llegó una notificación a los correos… con una señal de que el
sistema lo cruzó"*.

Dos fuentes, las dos ya guardadas en la base (aquí no se llama a ninguna IA ni a Gmail):
- `finance.movimientos_correo`: avisos del banco, con remitente verificado (DMARC).
- `wa.mensajes`: comprobantes que mandó el cliente, ya descritos por `pendientes.describir_imagen`.
  Hacen falta porque una transferencia al número de Nequi NO genera aviso por correo.

SE MARCA PAGADA SOLA únicamente con el valor EXACTO del saldo y además:
- banco: quien pagó se llama como el cliente (o ya se aprendió que paga por él), o el cliente
  mandó el comprobante por su chat; o
- comprobante solo: a una cuenta nuestra, con fecha legible y no usado antes en otra venta.
Si pagó un poco de más en los 3 días siguientes, también se marca y el sobrante queda como
"Excedente de pago", ingreso adicional en el margen de esa venta.
Una venta en Efectivo cuya transferencia sí llegó, con nombre o comprobante, se corrige sola.
Todo lo demás (otro valor, otro nombre, dos ventas posibles) queda como `posible`: una propuesta
en ámbar que Diego confirma o descarta. Un pago nunca se usa en dos ventas.

La señal vive en `orders.metadata.cruce`; no toca ventas anuladas. Los pagos de Bold los cruza
cruce_bold.py al comienzo de cada pasada.
"""

from __future__ import annotations

import logging
import re
import unicodedata
import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from difflib import SequenceMatcher
from functools import lru_cache
from itertools import combinations

from sqlalchemy import select, text

from app.models.sales import Order, Payment
from app.services.pagos_correo import BOGOTA, PROPIO, monto

log = logging.getLogger("cruce_pagos")

ANTES = timedelta(hours=36)  # a veces pagan y la venta se registra después
DESPUES = timedelta(days=45)
DIAS = 60  # ventas que se miran

CONCEPTO_EXTRA = "Excedente de pago"

_VACIAS = {"de", "del", "la", "las", "los", "y", "san", "sas"}
_MESES = {
    m: i
    for i, m in enumerate(
        ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"], 1
    )
}
_NUESTRA = re.compile(
    r"@?bigotes\s?y\s?paticas|320[\s-]?687[\s-]?6633|852[\s-]*511671[\s-]*80", re.I
)
_NO_VALE = re.compile(r"rechazad|declinad|fallid|programad|pendiente|en proceso|no se lee", re.I)
_COMPROBANTE = re.compile(
    r"comprobante|transferencia|env[ií]o realizado|pago (realizado|exitoso)", re.I
)


# ───────────────────────── Lectura (funciones puras) ─────────────────────────


def _palabras(nombre: str | None) -> list[str]:
    s = unicodedata.normalize("NFKD", nombre or "").encode("ascii", "ignore").decode().lower()
    return [p for p in re.findall(r"[a-z]+", s) if len(p) > 2 and p not in _VACIAS]


@lru_cache(maxsize=50_000)
def parecido(a: str | None, b: str | None) -> int:
    """Cuántas palabras del nombre coinciden (Nathalia = Natalia; MARYLUZ = Mary Luz)."""
    pa, pb = _palabras(a), _palabras(b)
    if not pa or not pb:
        return 0
    if len(pa) + len(pb) > 2 and "".join(pa) == "".join(pb):
        return max(2, len(pa))
    n, libres = 0, list(dict.fromkeys(pb))
    for x in dict.fromkeys(pa):
        y = next((y for y in libres if SequenceMatcher(None, x, y).ratio() >= 0.88), None)
        if y:
            libres.remove(y)
            n += 1
    return n


def mismo_nombre(cliente: str | None, quien: str | None) -> bool:
    """Dos o más palabras iguales Y uno de los dos nombres completo dentro del otro. Sin lo
    segundo, dos personas con los mismos dos nombres de pila se confundían."""
    n = parecido(cliente, quien)
    return n >= 2 and n >= min(len(set(_palabras(cliente))), len(set(_palabras(quien))))


def fecha_de(t: str) -> date | None:
    """La fecha impresa en el comprobante, no la del mensaje: así no sirve uno viejo."""
    t = t.lower()
    d = m = a = None
    if x := re.search(
        r"\b(\d{1,2})[\s/-]*(?:de\s+)?([a-z]{3})[a-z]*\.?[\s,/-]*(?:del?\s+)?(20\d\d)", t
    ):
        d, m, a = int(x[1]), _MESES.get(x[2]), int(x[3])
    elif x := re.search(r"\b([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:del?\s+)?(20\d\d)", t):
        d, m, a = int(x[2]), _MESES.get(x[1]), int(x[3])
    elif x := re.search(r"\b(20\d\d)[/-](\d{1,2})[/-](\d{1,2})\b", t):
        d, m, a = int(x[3]), int(x[2]), int(x[1])
    elif x := re.search(r"\b(\d{1,2})[/-](\d{1,2})[/-](20\d\d)\b", t):
        d, m, a = int(x[1]), int(x[2]), int(x[3])
    try:
        return date(a, m, d) if d and m and a else None
    except ValueError:
        return None


@dataclass
class Recibo:
    id: str
    tel: str
    cuando: datetime  # hora Bogotá, sin zona
    montos: set[int]
    fecha: date | None
    nuestra: bool
    ref: str | None
    pdf: bool = False

    @property
    def huella(self) -> str:
        """El mismo comprobante reenviado (otra foto, otro chat) da la misma huella."""
        return f"{self.ref or self.tel}|{max(self.montos, default=0)}|{self.fecha}"

    @property
    def claves(self) -> list[str]:
        return [f"wa:{self.id}"] + ([] if self.pdf else [self.huella])


def leer_recibo(mid: str, tel: str, cuando: datetime, desc: str) -> Recibo | None:
    """Descripción de una foto → comprobante, o None si no lo es (o no quedó pagado)."""
    # Los pagos por el enlace de Bold (BPX-/BPP-) se aplican desde el cobro, no aquí
    if not _COMPROBANTE.search(desc) or _NO_VALE.search(desc) or re.search(r"\bBP[XP]-", desc):
        return None
    montos = {
        int(v)
        for x in re.findall(r"(?:\$|COP)\s*\$?\s*(\d[\d.,]*)", desc)
        if (v := monto(x.rstrip(".,"))) >= 1000
    }
    if not montos:
        return None
    ref = re.search(
        r"(?:referencia|comprobante no\.?|aprobaci[oó]n|cus)\W{0,12}([A-Z]{0,6}\d[\w-]{4,})",
        desc,
        re.I,
    )
    return Recibo(
        mid,
        tel,
        cuando,
        montos,
        fecha_de(desc),
        bool(_NUESTRA.search(desc) or PROPIO.search(desc)),
        ref[1].upper() if ref else None,
    )


# ───────────────────────── Decisión (pura) ─────────────────────────


@dataclass
class Venta:
    id: uuid.UUID
    numero: str
    cliente: str  # para agrupar ventas de la misma persona
    nombres: list[str]
    tel: str
    saldo: int
    cuando: datetime
    rechazados: set[str] = field(default_factory=set)
    pagadores: set[str] = field(default_factory=set)  # aprendidos: otros que pagan por este cliente
    no_son: set[str] = field(default_factory=set)  # Diego dijo que esta persona no paga por él


@dataclass
class Mov:
    id: int
    fuente: str
    monto: int
    cuando: datetime
    quien: str | None

    @property
    def clave(self) -> str:
        return f"correo:{self.id}"


@dataclass
class Cobrada:
    """Venta ya pagada: su transferencia no puede cobrar otra venta del mismo valor."""

    tel: str
    nombres: list[str]
    monto: int
    cuando: datetime


@dataclass
class Cruce:
    ventas: list[Venta]
    estado: str  # pagada | posible
    fuente: str  # banco | whatsapp | banco+whatsapp
    claves: list[str]
    monto: int
    cuando: datetime
    quien: str | None
    metodo: str
    motivo: str


def _a_tiempo(v: Venta, cuando: datetime) -> bool:
    return v.cuando - ANTES <= cuando <= v.cuando + DESPUES


def _tope_extra(v: Venta) -> float:
    """Hasta cuánto de más se acepta: $15.000 o el 30 % de la venta, lo que sea menor."""
    return min(15000, v.saldo * 0.3)


def _elegir(ventas: list[Venta], valor: int, cuando: datetime) -> list[Venta]:
    """Ventas de UN cliente que ese pago cubre exacto: una sola (la más cercana en el tiempo) o
    una única combinación de varias. Dos combinaciones posibles = no se adivina."""
    una = [v for v in ventas if v.saldo == valor]
    if una:
        return [min(una, key=lambda v: abs(v.cuando - cuando))]
    grupos = [
        list(c)
        for n in range(2, min(len(ventas), 5) + 1)
        for c in combinations(ventas[:8], n)
        if sum(v.saldo for v in c) == valor
    ]
    return grupos[0] if len(grupos) == 1 else []


def _recibo_de(recibos: list[Recibo], tel: str, m: Mov, usadas: set[str]) -> Recibo | None:
    """El comprobante que ese cliente mandó de ESE movimiento (mismo valor y mismo día)."""
    sirven = []
    for r in recibos:
        if r.tel != tel or f"wa:{r.id}" in usadas or not (r.pdf or m.monto in r.montos):
            continue
        dif = r.cuando - m.cuando
        # el correo del banco a veces llega después que el comprobante
        tope = timedelta(days=3) if r.fecha else timedelta(minutes=60)
        if timedelta(minutes=-45) <= dif <= tope and r.fecha in (None, m.cuando.date()):
            sirven.append(r)
    # el que se leyó por dentro vale más que un PDF que nadie abrió
    return min(sirven, key=lambda r: (r.pdf, abs(r.cuando - m.cuando)), default=None)


def aprender(
    cobradas: list[Cobrada], movs: list[Mov], recibos: list[Recibo]
) -> dict[str, set[str]]:
    """Quién paga por cada cliente, sacado de ventas YA cobradas: mismo valor, mismos días y el
    comprobante salió del chat de ese cliente. Así un cliente queda atado a la cuenta del familiar que le paga."""
    sabido: dict[str, set[str]] = {}
    for c in cobradas:
        for m in movs:
            if m.quien and m.monto == c.monto and abs(m.cuando - c.cuando) <= timedelta(days=3):
                r = _recibo_de(recibos, c.tel, m, set())
                if r and not r.pdf:
                    sabido.setdefault(c.tel, set()).add(m.quien)
    return sabido


def decidir(
    ventas: list[Venta],
    movs: list[Mov],
    recibos: list[Recibo],
    cobradas: list[Cobrada],
    usadas: set[str],
) -> list[Cruce]:
    res: list[Cruce] = []
    libres = {v.id: v for v in ventas}
    usadas = set(usadas)

    def nombre(v: Venta | Cobrada, quien: str | None) -> bool:
        return any(mismo_nombre(n, quien) for n in v.nombres) or conocido_de(v, quien)

    def conocido_de(v: Venta | Cobrada, quien: str | None) -> bool:
        return isinstance(v, Venta) and _palabras(quien) in [_palabras(p) for p in v.pagadores]

    def recibo_de(tel: str, m: Mov) -> Recibo | None:
        return _recibo_de(recibos, tel, m, usadas)

    def ya_cobrada(m: Mov) -> bool:
        return any(
            c.monto == m.monto
            and abs(c.cuando - m.cuando) <= timedelta(days=3)
            and (nombre(c, m.quien) or recibo_de(c.tel, m))
            for c in cobradas
        )

    def por_cliente() -> dict[str, list[Venta]]:
        g: dict[str, list[Venta]] = {}
        for v in libres.values():
            g.setdefault(v.cliente, []).append(v)
        return g

    def tomar(c: Cruce) -> None:
        res.append(c)
        usadas.update(c.claves)
        for v in c.ventas:
            libres.pop(v.id, None)

    movs = sorted((m for m in movs if m.clave not in usadas), key=lambda m: m.cuando)
    movs = [m for m in movs if not ya_cobrada(m)]

    # 1. Aviso del banco + (nombre del cliente o su comprobante), valor exacto
    for m in movs:
        opciones = []
        for vs in por_cliente().values():
            vs = [v for v in vs if _a_tiempo(v, m.cuando) and m.clave not in v.rechazados]
            if not vs:
                continue
            r, n = recibo_de(vs[0].tel, m), nombre(vs[0], m.quien)
            if (r or n) and (elegidas := _elegir(vs, m.monto, m.cuando)):
                opciones.append((elegidas, r, n))
        # Si el banco dice el nombre de un cliente, es de ese cliente aunque otro haya mandado
        # un comprobante por el mismo valor ese día
        opciones = [o for o in opciones if o[2]] or opciones
        if len(opciones) != 1:
            continue
        elegidas, r, _ = opciones[0]
        tomar(
            Cruce(
                elegidas,
                "pagada",
                "banco+whatsapp" if r else "banco",
                [m.clave] + (r.claves if r else []),
                m.monto,
                m.cuando,
                m.quien,
                "Nequi" if m.fuente == "Nequi" else "Transferencia",
                "Aviso del banco y comprobante en el chat"
                if r
                else "Aviso del banco de quien ya ha pagado por este cliente"
                if conocido_de(elegidas[0], m.quien)
                else "Aviso del banco a nombre del cliente",
            )
        )

    def confiable(r: Recibo) -> bool:
        """A una cuenta nuestra, con un solo valor y la fecha impresa de esos días."""
        dias = (r.cuando.date() - r.fecha).days if r.fecha else 99
        return r.nuestra and len(r.montos) == 1 and -1 <= dias <= 3

    # 2. Solo el comprobante del chat (Nequi al número no avisa por correo)
    vistos: set[str] = set()
    pendientes_recibo: list[tuple[Recibo, list[Venta]]] = []
    for r in sorted(recibos, key=lambda r: r.cuando):
        if r.pdf or f"wa:{r.id}" in usadas or r.huella in usadas or r.huella in vistos:
            continue
        vistos.add(r.huella)
        if any(
            c.tel == r.tel and c.monto in r.montos and abs(c.cuando - r.cuando) <= timedelta(days=3)
            for c in cobradas
        ):
            continue
        vs = [
            v
            for v in libres.values()
            if v.tel == r.tel and _a_tiempo(v, r.cuando) and not v.rechazados.intersection(r.claves)
        ]
        if not vs:
            continue
        pendientes_recibo.append((r, vs))
        if not confiable(r):
            continue
        valor = next(iter(r.montos))
        if elegidas := _elegir(vs, valor, r.cuando):
            tomar(
                Cruce(
                    elegidas,
                    "pagada",
                    "whatsapp",
                    r.claves,
                    valor,
                    r.cuando,
                    None,
                    "Transferencia",
                    "Comprobante en el chat; el banco no mandó aviso",
                )
            )

    # 3. Pagó de más por poco y en esos mismos días: se paga y lo que sobra es ingreso adicional
    def de_mas(v: Venta, valor: int, cuando: datetime) -> bool:
        return v.saldo < valor <= v.saldo + _tope_extra(v) and cuando - v.cuando <= timedelta(
            days=3
        )

    for m in movs:
        if m.clave in usadas:
            continue
        opciones = []
        for v in libres.values():
            if (
                m.clave in v.rechazados
                or not _a_tiempo(v, m.cuando)
                or not de_mas(v, m.monto, m.cuando)
            ):
                continue
            r, n = recibo_de(v.tel, m), nombre(v, m.quien)
            if n or (r and not r.pdf):
                opciones.append((v, r))
        if len(opciones) == 1:
            v, r = opciones[0]
            tomar(
                Cruce(
                    [v],
                    "pagada",
                    "banco+whatsapp" if r else "banco",
                    [m.clave] + (r.claves if r else []),
                    m.monto,
                    m.cuando,
                    m.quien,
                    "Nequi" if m.fuente == "Nequi" else "Transferencia",
                    "El cliente pagó de más",
                )
            )
    for r, _ in pendientes_recibo:
        if usadas.intersection(r.claves) or not confiable(r):
            continue
        valor = next(iter(r.montos))
        vs = [
            v
            for v in libres.values()
            if v.tel == r.tel
            and _a_tiempo(v, r.cuando)
            and de_mas(v, valor, r.cuando)
            and not v.rechazados.intersection(r.claves)
        ]
        if len(vs) == 1:
            tomar(
                Cruce(
                    vs,
                    "pagada",
                    "whatsapp",
                    r.claves,
                    valor,
                    r.cuando,
                    None,
                    "Transferencia",
                    "El cliente pagó de más; el banco no mandó aviso",
                )
            )

    # 4. Propuestas: se parecen pero no alcanzan para marcarla solas
    def cerca(v: Venta, valor: int) -> bool:
        return v.saldo * 0.9 <= valor <= v.saldo + _tope_extra(v)  # suele ser el domicilio

    prop: dict[uuid.UUID, tuple[tuple, Cruce]] = {}
    for v in libres.values():
        for m in movs:
            if m.clave in usadas or m.clave in v.rechazados or not _a_tiempo(v, m.cuando):
                continue
            dif, n, r = m.cuando - v.cuando, nombre(v, m.quien), recibo_de(v.tel, m)
            exacto = m.monto == v.saldo
            if not r and m.quien and m.quien in v.no_son:
                continue
            conocido = (
                bool(r)
                or n
                or (len(_palabras(v.nombres[0])) == 1 and parecido(v.nombres[0], m.quien) == 1)
            )
            if not (
                (exacto and (conocido or dif <= timedelta(days=5)))
                or (cerca(v, m.monto) and conocido and dif <= timedelta(days=15))
            ):
                continue
            motivo = (
                " y ".join(
                    x
                    for x in (
                        "" if exacto else "el valor no es igual",
                        "" if conocido else "el nombre no es el del cliente",
                    )
                    if x
                )
                or "coincide, pero falta certeza"
            )
            c = Cruce(
                [v],
                "posible",
                "banco+whatsapp" if r else "banco",
                [m.clave] + (r.claves if r else []),
                m.monto,
                m.cuando,
                m.quien,
                "Nequi" if m.fuente == "Nequi" else "Transferencia",
                motivo,
            )
            orden = (not conocido, not exacto, False, abs(dif))
            if v.id not in prop or orden < prop[v.id][0]:
                prop[v.id] = (orden, c)
        for r, vs in pendientes_recibo:
            if (
                v not in vs
                or usadas.intersection(r.claves)
                or r.cuando - v.cuando > timedelta(days=15)
            ):
                continue
            valor = min(r.montos, key=lambda x: abs(x - v.saldo))
            if not cerca(v, valor):
                continue
            c = Cruce(
                [v],
                "posible",
                "whatsapp",
                r.claves,
                valor,
                r.cuando,
                None,
                "Transferencia",
                "el valor no es igual"
                if valor != v.saldo
                else "no se ve que sea a una cuenta de la tienda"
                if not r.nuestra
                else "la fecha del comprobante no cuadra o no se lee",
            )
            orden = (False, valor != v.saldo, True, abs(r.cuando - v.cuando))
            if v.id not in prop or orden < prop[v.id][0]:
                prop[v.id] = (orden, c)
    # Un mismo pago no se le propone a dos ventas: se queda con la que mejor encaja
    for _, c in sorted(prop.values(), key=lambda x: x[0]):
        if not usadas.intersection(c.claves):
            res.append(c)
            usadas.update(c.claves)
    return res


def mal_anotadas(
    efectivo: list[Venta],
    otras: list[Venta],
    movs: list[Mov],
    recibos: list[Recibo],
    usadas: set[str],
) -> list[tuple[Venta, Mov, Recibo | None]]:
    """Ventas anotadas en Efectivo que entraron por transferencia: mismo valor, esos días, y el
    nombre del cliente en el banco o su comprobante en el chat. `otras` son las que ya dicen
    Transferencia: su plata no puede explicar una de Efectivo. Parejas únicas o nada."""

    def prueba(v: Venta, m: Mov) -> tuple[bool, Recibo | None]:
        if (
            m.monto != v.saldo
            or m.clave in v.rechazados
            or not timedelta(hours=-3) <= m.cuando - v.cuando <= timedelta(days=3)
        ):
            return False, None
        r = _recibo_de(recibos, v.tel, m, usadas) if v.tel else None
        suyo = any(mismo_nombre(n, m.quien) for n in v.nombres) or _palabras(m.quien) in [
            _palabras(p) for p in v.pagadores
        ]
        return bool(suyo or r), r

    pares = []
    for m in movs:
        if m.clave in usadas or any(prueba(o, m)[0] for o in otras):
            continue
        suyas = [(v, r) for v in efectivo for ok, r in [prueba(v, m)] if ok]
        if len(suyas) == 1:
            pares.append((suyas[0][0], m, suyas[0][1]))
    veces: dict[uuid.UUID, int] = {}
    for v, _, _ in pares:
        veces[v.id] = veces.get(v.id, 0) + 1
    return [p for p in pares if veces[p[0].id] == 1]


# ───────────────────────── Base de datos ─────────────────────────


def _tel(s: str | None) -> str:
    return re.sub(r"\D", "", s or "")[-10:]


def _local(d: datetime) -> datetime:
    return d.astimezone(BOGOTA).replace(tzinfo=None) if d.tzinfo else d


async def pagadores(db) -> tuple[dict[str, set[str]], dict[str, set[str]]]:
    """Lo aprendido no caduca: cada cruce bueno (o descartado) enseña quién paga por quién."""
    sabido: dict[str, set[str]] = {}
    no_son: dict[str, set[str]] = {}
    veces: dict[tuple, int] = {}
    for f in (
        await db.execute(
            text("""
        SELECT c.phone, o.metadata->'cruce'->>'quien' AS quien, o.metadata->'pagadores_no' AS no_son,
               o.metadata->'cruce'->>'estado' AS estado,
               coalesce(o.metadata->'cruce'->>'por_hora', '') = 'true' AS por_hora
        FROM sales.orders o JOIN crm.customers c ON c.id = o.customer_id
        WHERE o.status <> 'cancelled'
          AND (o.metadata->'cruce'->>'estado' = 'pagada' OR o.metadata ? 'pagadores_no')""")
        )
    ).all():
        if tel := _tel(f.phone):
            if f.estado == "pagada" and f.quien:
                # solo por el valor y la hora no enseña hasta que esa pareja se repite
                veces[tel, f.quien] = veces.get((tel, f.quien), 0) + 1
                if not f.por_hora or veces[tel, f.quien] > 1:
                    sabido.setdefault(tel, set()).add(f.quien)
            no_son.setdefault(tel, set()).update(f.no_son or [])
    return sabido, no_son


async def cargar(
    db, dias: int = DIAS
) -> tuple[list[Venta], list[Mov], list[Recibo], list[Cobrada], set[str]]:
    p = {"d": datetime.now(UTC) - timedelta(days=dias)}
    filas = (
        await db.execute(
            text("""
        SELECT o.id, o.order_number, o.balance_due, o.grand_total, o.occurred_at, o.customer_id,
               o.metadata AS meta, c.full_name, c.phone,
               (SELECT array_agg(round(p.amount)::int) FROM sales.payments p WHERE p.order_id = o.id
                   AND coalesce(p.reference, '') !~ '^(correo|wa|bold):'
                   AND (p.method ~* 'transfer|nequi' OR o.metadata->>'marked_paid_at' IS NOT NULL)) AS cobros,
               (SELECT array_agg(w.nombre_perfil) FROM wa.conversaciones w
                 WHERE w.canal = 'whatsapp' AND w.nombre_perfil IS NOT NULL
                   AND length(regexp_replace(coalesce(c.phone, ''), '\\D', '', 'g')) >= 10
                   AND right(w.telefono, 10) = right(regexp_replace(c.phone, '\\D', '', 'g'), 10)) AS perfiles
        FROM sales.orders o JOIN crm.customers c ON c.id = o.customer_id
        WHERE o.occurred_at >= :d AND o.status NOT IN ('cancelled', 'refunded')"""),
            p,
        )
    ).all()
    ventas, cobradas, usadas = [], [], set()
    sabido, no_son = await pagadores(db)
    for f in filas:
        meta = f.meta or {}
        cruce = meta.get("cruce") or {}
        if cruce.get("estado") == "pagada":
            usadas.update(cruce.get("claves") or [])
        nombres = [f.full_name or "", *(f.perfiles or [])]
        if f.balance_due > 0:
            ventas.append(
                Venta(
                    f.id,
                    f.order_number,
                    _tel(f.phone) or str(f.customer_id),
                    nombres,
                    _tel(f.phone),
                    round(f.balance_due),
                    _local(f.occurred_at),
                    set(meta.get("cruces_descartados") or []),
                )
            )
        # con su pago ya identificado no compite por otro del mismo valor
        for valor in [] if cruce.get("estado") == "pagada" else f.cobros or []:
            cobradas.append(Cobrada(_tel(f.phone), nombres, valor, _local(f.occurred_at)))
    movs = [
        Mov(f.id, f.fuente, int(f.monto), f.fecha, f.contraparte)
        for f in (
            await db.execute(
                text("""
        SELECT id, fuente, monto, fecha, contraparte FROM finance.movimientos_correo
        WHERE direccion = 'entra' AND NOT oculto AND duplicado_de IS NULL AND fuente <> 'Bold'
          AND fecha >= :d"""),
                {"d": _local(p["d"])},
            )
        ).all()
    ]
    recibos = []
    for f in (
        await db.execute(
            text("""
        SELECT m.id, m.tipo, m.texto, m.media->>'descripcion' AS descripcion, m.created_at, w.telefono
        FROM wa.mensajes m JOIN wa.conversaciones w ON w.id = m.conversacion_id
        WHERE m.direccion = 'in' AND w.canal = 'whatsapp' AND m.created_at >= :d
          AND ((m.tipo = 'image' AND m.media->>'descripcion' IS NOT NULL)
               OR (m.tipo = 'document' AND m.texto ILIKE 'comprobante%'))"""),
            p,
        )
    ).all():
        tel, cuando = _tel(f.telefono), _local(f.created_at)
        if f.tipo == "document":
            recibos.append(Recibo(str(f.id), tel, cuando, set(), None, False, None, pdf=True))
        elif r := leer_recibo(str(f.id), tel, cuando, f.descripcion):
            recibos.append(r)
    for tel, nombres in aprender(cobradas, movs, recibos).items():
        sabido.setdefault(tel, set()).update(nombres)
    for v in ventas:
        if v.tel:
            v.no_son = no_son.get(v.tel, set())
            v.pagadores = sabido.get(v.tel, set()) - v.no_son
    return ventas, movs, recibos, cobradas, usadas


def _senal(c: Cruce) -> dict:
    return {
        "estado": c.estado,
        "fuente": c.fuente,
        "claves": c.claves,
        "monto": c.monto,
        "fecha": c.cuando.isoformat(timespec="minutes"),
        "quien": c.quien,
        "metodo": c.metodo,
        "motivo": c.motivo,
        # una sola venta y pagaron más del saldo (si cubre varias, el valor es exacto)
        "sobra": max(0, c.monto - c.ventas[0].saldo) if len(c.ventas) == 1 else 0,
    }


def registrar_pago(db, o: Order, cruce: dict, por: str) -> Decimal:
    """Anota el pago en la venta, con la señal del cruce. `o` debe venir con FOR UPDATE.
    Nunca cobra más del saldo; si pagaron menos, queda en abono parcial."""
    from app.api.v1.sales import _normalizar_estado_pago

    saldo = Decimal(str(o.balance_due or 0))
    valor = min(saldo, Decimal(str(cruce["monto"])))
    if saldo - valor < 1:  # hay ventas con centavos ($25.999,99): no dejar un saldo de un peso
        valor = saldo
    antes = (o.metadata_ or {}).get("cruce") or {}
    previas = antes.get("claves", []) if antes.get("estado") == "pagada" else []
    recibido = datetime.fromisoformat(cruce["fecha"]).replace(tzinfo=BOGOTA)
    db.add(
        Payment(
            order_id=o.id,
            method=cruce["metodo"],
            amount=valor,
            received_at=recibido,
            reference=cruce["claves"][0],
            notes=f"Cruce automático: {cruce['motivo']}",
            created_by=por,
        )
    )
    o.paid_amount = Decimal(str(o.paid_amount or 0)) + valor
    o.balance_due = saldo - valor
    o.payment_status = _normalizar_estado_pago(o.balance_due, Decimal(str(o.grand_total)))
    o.payment_method = cruce["metodo"]
    # Lo que pagó de más: ingreso adicional de ESTA venta (contabilidad.py lo suma a su margen).
    # No se mezcla con paid_amount: el recibo lo mostraría como "cambio entregado".
    sobra = Decimal(str(cruce.get("sobra") or 0))
    o.metadata_ = {
        **(o.metadata_ or {}),
        "cruce": {
            **cruce,
            "claves": [*cruce["claves"], *previas],  # segundo abono: el primero sigue usado
            "estado": "pagada",
            "por": por,
            "cruzado_en": datetime.now(UTC).isoformat(),
        },
        # misma marca que usa "Volver a pendiente" para saber qué pago quitar
        "marked_paid_at": recibido.isoformat(),
        "marked_paid_by": por,
    }
    if sobra >= 1:
        o.metadata_["ingreso_adicional"] = {
            "valor": int(sobra),
            "concepto": CONCEPTO_EXTRA,
            "fecha": cruce["fecha"],
        }
    o.updated_by = por
    return valor


async def _confirmar_con_banco(db, movs: list[Mov], usadas: set[str]) -> int:
    """Se marcó solo con el comprobante y después llegó el aviso del banco: se amarra."""
    n = 0
    for o in (
        await db.execute(
            select(Order)
            .where(
                Order.metadata_["cruce"]["fuente"].astext == "whatsapp",
                Order.metadata_["cruce"]["estado"].astext == "pagada",
            )
            .with_for_update()
        )
    ).scalars():
        c = o.metadata_["cruce"]
        cuando = datetime.fromisoformat(c["fecha"])
        iguales = [
            m
            for m in movs
            if m.clave not in usadas
            and m.monto == c["monto"]
            and abs(cuando - m.cuando) <= timedelta(minutes=60)
        ]
        if len(iguales) == 1:
            m = iguales[0]
            usadas.add(m.clave)
            o.metadata_ = {
                **o.metadata_,
                "cruce": {
                    **c,
                    "fuente": "banco+whatsapp",
                    "claves": [*c["claves"], m.clave],
                    "quien": m.quien,
                    "motivo": "Aviso del banco y comprobante en el chat",
                },
            }
            n += 1
    return n


async def corregir_metodos(db) -> int:
    """Lo que quedó en Efectivo pero el banco dice que fue transferencia, se corrige."""
    from app.services.cruce_bold import DIAS as DIAS_ATRAS

    _, movs, recibos, _, usadas = await cargar(db, DIAS_ATRAS)
    # Un pago ya propuesto para una venta por cobrar espera a que Diego decida
    for claves in (
        await db.execute(
            select(Order.metadata_["cruce"]["claves"]).where(
                Order.metadata_["cruce"]["estado"].astext == "posible"
            )
        )
    ).scalars():
        usadas.update(claves or [])
    efectivo, otras = [], []
    for f in (
        await db.execute(
            text("""
        SELECT o.id, o.order_number, o.grand_total, o.occurred_at, o.customer_id, o.payment_method,
               o.metadata->'cruces_descartados' AS no, c.full_name, c.phone,
               (SELECT count(*) FROM sales.payments p WHERE p.order_id = o.id) AS pagos,
               (SELECT array_agg(w.nombre_perfil) FROM wa.conversaciones w
                 WHERE w.canal = 'whatsapp' AND w.nombre_perfil IS NOT NULL
                   AND length(regexp_replace(coalesce(c.phone, ''), '\\D', '', 'g')) >= 10
                   AND right(w.telefono, 10) = right(regexp_replace(c.phone, '\\D', '', 'g'), 10)) AS perfiles
        FROM sales.orders o JOIN crm.customers c ON c.id = o.customer_id
        WHERE o.occurred_at >= :d AND o.status NOT IN ('cancelled', 'refunded')
          AND o.balance_due <= 0 AND o.grand_total >= 1
          AND coalesce(o.metadata->'cruce'->>'estado', '') <> 'pagada'
          AND coalesce(o.metadata->'bold'->>'estado', '') <> 'cruzado'"""),
            {"d": datetime.now(UTC) - timedelta(days=DIAS_ATRAS)},
        )
    ).all():
        v = Venta(
            f.id,
            f.order_number,
            str(f.customer_id),
            [n for n in (f.full_name, *(f.perfiles or [])) if n],
            _tel(f.phone),
            round(f.grand_total),
            _local(f.occurred_at),
            set(f.no or []),
        )
        if f.payment_method == "Efectivo" and f.pagos == 1:
            efectivo.append(v)
        elif f.payment_method in ("Transferencia", "Nequi"):
            otras.append(v)
    n = 0
    for v, m, r in mal_anotadas(efectivo, otras, movs, recibos, usadas):
        o = (await db.execute(select(Order).where(Order.id == v.id).with_for_update())).scalar_one()
        pagos = list((await db.execute(select(Payment).where(Payment.order_id == v.id))).scalars())
        if (
            o.status in ("cancelled", "refunded")
            or len(pagos) != 1
            or pagos[0].method != "Efectivo"
        ):
            continue  # la cambiaron en este instante
        p = pagos[0]
        metodo = "Nequi" if m.fuente == "Nequi" else "Transferencia"
        o.metadata_ = {
            **(o.metadata_ or {}),
            "cruce": {
                "estado": "pagada",
                "fuente": "banco+whatsapp" if r else "banco",
                "claves": [m.clave] + (r.claves if r else []),
                "monto": m.monto,
                "fecha": m.cuando.isoformat(timespec="minutes"),
                "quien": m.quien,
                "metodo": metodo,
                "motivo": "Decía Efectivo y el banco avisó la transferencia",
                "corrigio": "Efectivo",
                "antes": {"pago": str(p.id), "referencia": p.reference},
                "por": "sistema",
                "cruzado_en": datetime.now(UTC).isoformat(),
            },
        }
        p.method = o.payment_method = metodo
        p.reference = p.reference or m.clave
        p.updated_by = o.updated_by = "sistema"
        n += 1
    return n


async def pasada(db) -> dict:
    """Una vuelta completa. Idempotente; quien llama hace commit."""
    # Una sola a la vez, aunque coincida con el arranque de otro contenedor
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext('cruce_pagos'))"))
    from app.services import cruce_bold

    bold = await cruce_bold.pasada(db)  # primero la tarjeta: esas ventas ya no buscan transferencia
    from app.services.conciliar import amarrar_pagadas

    await db.flush()
    _, movs, _, _, usadas = await cargar(db)
    confirmadas = await _confirmar_con_banco(db, movs, usadas)
    await db.flush()
    amarradas = await amarrar_pagadas(db)  # las que ya estaban pagadas, con su aviso del banco
    await db.flush()
    ventas, movs, recibos, cobradas, usadas = await cargar(db)
    res = {"pagadas": 0, "posibles": 0, "confirmadas": confirmadas, "amarradas": amarradas}
    cruces = {v.id: c for c in decidir(ventas, movs, recibos, cobradas, usadas) for v in c.ventas}
    for v in ventas:
        c = cruces.get(v.id)
        o = (await db.execute(select(Order).where(Order.id == v.id).with_for_update())).scalar_one()
        if o.status in ("cancelled", "refunded") or round(o.balance_due) != v.saldo:
            continue  # la cobraron o anularon a mano en este instante
        if c and c.estado == "pagada":
            registrar_pago(db, o, {**_senal(c), "monto": v.saldo, "pago_total": c.monto}, "sistema")
            res["pagadas"] += 1
            continue
        nueva, antes = (_senal(c) if c else None), (o.metadata_ or {}).get("cruce")
        if antes and antes.get("estado") == "pagada":
            continue  # abono parcial ya cruzado: se conserva su señal
        res["posibles"] += c is not None
        if nueva != antes:
            o.metadata_ = {**(o.metadata_ or {}), "cruce": nueva}
    await db.flush()
    res["corregidas"] = await corregir_metodos(db)
    await db.flush()
    return {**res, "bold": bold}
