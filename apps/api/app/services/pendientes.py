"""Lo que quedó pendiente en WhatsApp (30-nov-2026).

Diego: *"hay muchas conversaciones que terminan en 'dale, mañana te confirmo' o 'apenas
me llegue te confirmo'… ayúdame a clasificarlas como pendientes y mostrármelas en una
pestaña para no tener que buscar locamente qué quedó pendiente"*.

Solo LEE los chats que ya están en la base (lo que entra, lo que escribe Diego desde el
celular, lo que manda el agente). No envía nada por WhatsApp: no gasta de los 1.000
mensajes del mes. Lo único que cuesta es Claude (Haiku) leyendo el chat: medido el
30-nov en US$0,00025 por lectura, cada una anotada en wa.uso_ia.

Tres listas en el admin:
- La tienda prometió algo ("ya te confirmo", "apenas me llegue te escribo") → Haiku.
- El cliente quedó en confirmar ("ok ya te confirmo") → seguimiento de venta → Haiku.
- Te escribieron y nadie contestó → SQL puro, sin IA.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import re
import uuid
from datetime import date, datetime, timedelta

from sqlalchemy import or_, select, text
from sqlalchemy.orm.attributes import flag_modified

from app.db import AsyncSessionLocal
from app.models.whatsapp import WaConversacion, WaMensaje

log = logging.getLogger(__name__)

MODELO = "claude-haiku-5-5"
# Apagado el 30-nov: medido en producción, leer un chat con Haiku cuesta en promedio
# US$0,00025 (34 chats = US$0,0085). Ahorrar eso no vale arriesgar un pendiente perdido
# porque la promesa venía con palabras que el filtro no conocía.
FILTRO_GRATIS = False
ESPERA = 120  # s: Diego suele mandar varios mensajes seguidos; se lee cuando termina
_tareas: set[asyncio.Task] = set()

# Filtro gratis: sin una de estas frases en los últimos mensajes no se gasta IA.
PISTAS = re.compile(
    r"confirm|te aviso|le aviso|avisa|te escrib|le escrib|apenas|cuando (me )?lleg|me lleg|llegar[ií]a|"
    r"ma[ñn]ana|en un rat|m[aá]s tarde|esta tarde|ahorita|ya (te |le )?(reviso|miro|averiguo|pregunto|digo|mando|env[ií]o|cuento)|"
    r"te (mando|env[ií]o|digo|cuento)|reviso|averig|pendiente|encarg|pedir|lo pido|separ|"
    r"lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|semana",
    re.I,
)
_CORTES = re.compile(
    r"\b(ok[iy]?|okey|vale|listo|dale+|de una|bueno|perfecto|genial|gracias|bendiciones|igualmente|tranquil[ao]|"
    r"con gusto|no hay problema|m[aá]s tarde|luego|despu[eé]s|ahorita)\b|^[\W_]*$",
    re.I,
)


def es_cortesia(texto: str) -> bool:
    """ "Gracias", "dale no hay problema", "más tarde le hablo": no piden respuesta. Una pregunta sí."""
    t = texto.strip()
    return "?" not in t and len(t.split()) <= 7 and bool(_CORTES.search(t))


PROMPT = """Lees un chat de WhatsApp de *Bigotes y Paticas* (tienda de mascotas en Dosquebradas). "TIENDA" es Diego o su equipo (o Angela, la asistente); "OTRO" es el cliente o, si así se indica, un proveedor. Hoy es {hoy}.

Tu trabajo: decir si quedó algo PENDIENTE que se pueda olvidar.

1. "tienda": la tienda prometió algo y en el chat NO aparece que ya lo cumplió. Ejemplos: "ya te confirmo", "apenas me llegue te escribo", "mañana te lo envío", "ya reviso y te digo el precio", "te confirmo la hora", un domicilio acordado para otro día, un encargo que hay que pedir, una cita acordada que hay que recordar.
   También es "tienda" si lo último del chat es del cliente y espera respuesta: una pregunta, un pedido o un reclamo concreto que la tienda no contestó. Un "gracias", "ok", "listo", "dale", un comprobante que ya se agradeció o una despedida NO esperan respuesta.
2. "cliente": la tienda ya respondió o cotizó y el cliente quedó en decidir ("ok ya te confirmo", "lo pienso", "más tarde te digo") y no volvió. Es una venta por rescatar.
3. Nada pendiente: se cumplió (ya dio el precio, ya confirmó, ya llegó, el pedido se entregó), el cliente desistió ("no gracias, lo pedí en otra parte"), o es solo saludo/cortesía.

Si la tienda cierra con "con mucho gusto", un sticker de agradecimiento o un ❤️ después de que el cliente dio las gracias o confirmó, la conversación terminó: no hay pendiente salvo que quede algo prometido sin cumplir.
Un mensaje de la tienda que empieza "¡Gracias por visitarnos…" y dice "compra registrada" es el RECIBO de una venta ya hecha y pagada: lo de esa venta ya se cumplió (el pedido se entregó o se cobró).
Debajo del chat viene "LO QUE DICE EL SISTEMA" (ventas en tienda, pedidos, citas, compras al proveedor, existencias). Crúzalo con el chat, el sistema manda:
- Si después de la promesa hay una venta o un pedido ENTREGADO con eso → ya se cumplió.
- Si la cita quedó cancelada → no hay pendiente de esa cita (salvo que se haya prometido reagendar: entonces el pendiente es reagendar).
- Si la cita está confirmada para una fecha → el pendiente es atenderla ese día ("para" = esa fecha), no confirmarla otra vez.
- Si un pedido está creado pero no entregado → el pendiente es entregarlo.
- Si se vendió MENOS de lo que el cliente pidió (faltó una unidad o un producto) y el cliente dijo que después pide, el pendiente es de quien "cliente": "ofrecerle lo que faltó (producto y cantidad) cuando vuelva a pedir", sin fecha.
- No inventes nada que no esté en el chat o en el sistema.
Si hay varias cosas, júntalas en una sola frase. Lo que pasó DESPUÉS manda: si la tienda prometió y luego cumplió, no hay pendiente.
{cerrado}
Responde SOLO con JSON:
{{"pendiente": true|false, "quien": "tienda"|"cliente", "que": "frase corta y concreta de qué hay que hacer (producto, cantidad, para qué)", "para": "AAAA-MM-DD si se dijo un día (mañana, el miércoles), si no null", "tipo": "disponibilidad"|"precio"|"despacho"|"encargo"|"cita"|"cobro"|"otro", "productos": ["nombre de cada producto que está esperando el cliente, como se diría en la tienda (marca, tipo, peso)"], "sugerencia": "lo SIGUIENTE que hay que hacer, en una frase corta que empieza con un verbo y nombra el producto o la cita (ej: 'Escríbele que ya llegó la arena de maíz y pregúntale si se la envías', 'Pide el Hills 16 lb al proveedor y dile cuándo llega', 'Despáchale el Agility 8 kg entre 5:30 y 6'). Solo con lo que está en el chat o en el sistema", "otro_es": "cliente"|"proveedor" ("proveedor" si OTRO le VENDE a la tienda: un proveedor, un distribuidor, un vendedor de una marca o el bot de pedidos de una marca), "urgente": true|false (true SOLO si el cliente ya insistió o reclamó, ya pagó y no ha recibido, se le está acabando la comida o hay una mascota enferma), "por_que": "en pocas palabras, qué te hizo decidir (o por qué se cerró)"}}"""


def _lanzar(coro) -> None:
    t = asyncio.create_task(coro)
    _tareas.add(t)
    t.add_done_callback(_tareas.discard)


def revisar_luego(conv_id: uuid.UUID) -> None:
    """Agenda la lectura del chat cuando la conversación se calme (2 min sin mensajes)."""
    _lanzar(_revisar_luego(conv_id))


async def _revisar_luego(conv_id: uuid.UUID) -> None:
    await asyncio.sleep(ESPERA)
    async with AsyncSessionLocal() as db:
        ultimo = (
            await db.execute(
                select(WaMensaje.created_at)
                .where(WaMensaje.conversacion_id == conv_id)
                .order_by(WaMensaje.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if ultimo and (datetime.now(ultimo.tzinfo) - ultimo).total_seconds() < ESPERA - 5:
            return  # llegó otro mensaje: lo lee la tarea de ese mensaje
        conv = await db.get(WaConversacion, conv_id)
        if conv is None:
            return
        try:
            await revisar(db, conv)
            await db.commit()
        except Exception:
            log.exception("PENDIENTES · no se pudo leer el chat %s", conv.telefono)
            await db.rollback()


def _linea(m: WaMensaje) -> str:
    quien = "OTRO" if m.direccion == "in" else "TIENDA"
    txt = m.texto or ""
    desc = (m.media or {}).get("descripcion")
    if m.tipo in ("image", "sticker"):
        txt = f"[{'foto' if m.tipo == 'image' else 'sticker'}: {desc or 'sin leer'}]" + (
            f" {txt}" if txt else ""
        )
    elif m.tipo == "audio":
        txt = f"[nota de voz] {txt}" if txt else "[nota de voz sin transcribir]"
    return f"[{m.created_at.astimezone(_tz()):%d/%m %H:%M}] {quien}: {(txt or '[' + m.tipo + ']')[:600]}"


PROMPT_FOTO = """Describe esta imagen que llegó por WhatsApp a una tienda de mascotas, para alguien que no la ve.
Reglas: escribe SOLO lo que se ve. Si hay texto legible (marca, producto, peso, precio, referencia, valor y fecha de una transferencia, el texto de un sticker), cópialo tal cual. Lo que no se lee bien: "no se lee". No adivines marcas, pesos ni montos. Si es una foto personal sin relación con la tienda, di solo "foto personal".
Máximo dos frases, en español."""


async def describir_imagen(db, m: WaMensaje) -> None:
    """Fotos y stickers → texto, una sola vez (medido 30-nov: US$0,00024 por foto).
    Así se lee el comprobante de pago, la foto del bulto o el sticker de "con mucho gusto"."""
    import base64

    from app.services import uso_ia
    from app.services import whatsapp_cloud as wa
    from app.services.agente_whatsapp import _cliente_claude

    media = dict(m.media or {})
    if m.tipo not in ("image", "sticker") or media.get("descripcion") or not media.get("id"):
        return
    try:
        data, mime = await wa.descargar_media(media["id"])
        if mime not in ("image/jpeg", "image/png", "image/webp", "image/gif"):
            raise ValueError(f"formato {mime}")
        r = await _cliente_claude().messages.create(
            model=MODELO,
            max_tokens=1500,
            thinking={"type": "adaptive"},
            output_config={"effort": "low"},
            system=PROMPT_FOTO,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": mime,
                                "data": base64.standard_b64encode(data).decode(),
                            },
                        }
                    ],
                }
            ],
        )
        await uso_ia.anotar("fotos", MODELO, r.usage, m.conversacion_id)
        media["descripcion"] = (
            "".join(b.text for b in r.content if b.type == "text").strip()[:600]
            or "no se pudo leer"
        )
    except Exception as exc:
        log.warning("PENDIENTES · no se pudo leer la imagen %s: %s", m.id, exc)
        media["descripcion"] = "no se pudo leer"
    m.media = media
    flag_modified(m, "media")
    await db.flush()


def _tz():
    from app.services.agente_whatsapp import TZ

    return TZ


async def evento(
    db,
    conv_id,
    evento: str,
    que: str | None = None,
    motivo: str | None = None,
    contexto: str | None = None,
    por: str | None = None,
) -> None:
    """Bitácora de cada pendiente: de aquí sale el acierto y los ejemplos para corregirse."""
    await db.execute(
        text(
            "INSERT INTO wa.pendientes_eventos (conversacion_id, evento, que, motivo, contexto, por) "
            "VALUES (:c, :e, :q, :m, :x, :p)"
        ),
        {
            "c": conv_id,
            "e": evento,
            "q": (que or "")[:500] or None,
            "m": (motivo or "")[:500] or None,
            "x": (contexto or "")[:4000] or None,
            "p": por,
        },
    )


async def contexto_del_chat(db, conv_id, n: int = 12) -> str:
    msjs = list(
        reversed(
            (
                await db.execute(
                    select(WaMensaje)
                    .where(WaMensaje.conversacion_id == conv_id, WaMensaje.tipo != "reaction")
                    .order_by(WaMensaje.created_at.desc())
                    .limit(n)
                )
            )
            .scalars()
            .all()
        )
    )
    return "\n".join(_linea(m) for m in msjs)


async def _correcciones(db) -> str:
    """Lo que Diego le corrigió a esta lectura (no era / se te pasó): la IA aprende de eso."""
    filas = (
        await db.execute(
            text(
                "SELECT evento, que, motivo, contexto FROM wa.pendientes_eventos "
                "WHERE evento IN ('no_era', 'anotado') AND contexto IS NOT NULL ORDER BY at DESC LIMIT 12"
            )
        )
    ).all()
    if not filas:
        return ""
    partes = ["\n# Correcciones de Diego (aprende de ellas: no repitas el error)"]
    for ev, que, motivo, ctx in filas:
        cola = "\n".join(ctx.splitlines()[-6:])
        if ev == "no_era":
            partes.append(
                f"--- Leíste «{que}» como pendiente y NO lo era"
                + (f" ({motivo})" if motivo else "")
                + f". Final del chat:\n{cola}"
            )
        else:
            partes.append(f"--- Se te PASÓ este pendiente: «{que}». Final del chat:\n{cola}")
    return "\n".join(partes) + "\n"


def _f(d) -> str:
    return d.astimezone(_tz()).strftime("%d/%m %H:%M") if d else "?"


async def lo_que_dice_el_sistema(db, conv: WaConversacion) -> str:
    """Lo que el admin ya sabe de este contacto: ventas, pedidos, citas, compras. Así la
    lectura del chat se cruza con la realidad y no se queda en lo que se habló."""
    lineas: list[str] = []
    cid = conv.customer_id
    tipo = (conv.datos or {}).get("tipo", "cliente")
    if tipo == "cliente" and cid:
        for f in (
            await db.execute(
                text("""
            SELECT o.occurred_at, o.grand_total, o.status,
                   string_agg(coalesce(p.name, '?') || ' x' || oi.quantity::int, ', ') AS items
            FROM sales.orders o LEFT JOIN sales.order_items oi ON oi.order_id = o.id
            LEFT JOIN catalog.products p ON p.id = oi.product_id
            WHERE o.customer_id = :c AND o.occurred_at > now() - interval '15 days'
            GROUP BY o.id ORDER BY o.occurred_at DESC LIMIT 6"""),
                {"c": cid},
            )
        ).all():
            lineas.append(
                f"- Venta en tienda {_f(f.occurred_at)} · ${int(f.grand_total or 0):,} · {f.status} · {f.items}".replace(
                    ",", "."
                )
            )
        for f in (
            await db.execute(
                text("""
            SELECT created_at, product_name, workflow_status, status, total_amount, delivered_at, payment_status, origen
            FROM portal.portal_orders WHERE customer_id = :c AND created_at > now() - interval '20 days'
            ORDER BY created_at DESC LIMIT 6"""),
                {"c": cid},
            )
        ).all():
            lineas.append(
                f"- Pedido ({f.origen or 'web'}) {_f(f.created_at)} · {f.product_name} · estado {f.workflow_status or f.status}"
                + (f" · entregado {_f(f.delivered_at)}" if f.delivered_at else " · NO entregado")
                + (f" · pago {f.payment_status}" if f.payment_status else "")
            )
        for f in (
            await db.execute(
                text("""
            SELECT a.scheduled_at, a.service_type, a.status, a.workflow_status, a.cancel_reason, pt.name AS mascota
            FROM portal.appointments a LEFT JOIN portal.pets pt ON pt.id = a.pet_id
            WHERE a.customer_id = :c AND a.scheduled_at > now() - interval '5 days'
            ORDER BY a.scheduled_at LIMIT 6"""),
                {"c": cid},
            )
        ).all():
            lineas.append(
                f"- Cita {f.service_type} para {f.mascota or 'la mascota'} el {_f(f.scheduled_at)} · estado {f.status}"
                + (f" ({f.cancel_reason})" if f.cancel_reason else "")
            )
    elif tipo == "cliente":
        lineas.append(
            "- Este número no está unido a un cliente del sistema: no hay ventas ni citas para cruzar."
        )
    if tipo == "proveedor":
        tel10 = conv.telefono[2:] if conv.telefono.startswith("57") else conv.telefono
        for f in (
            await db.execute(
                text("""
            SELECT pu.purchased_at, pu.status, pu.total, string_agg(pi.product_name || ' x' || pi.quantity::int, ', ') AS items
            FROM purchasing.purchases pu
            JOIN purchasing.suppliers s ON s.id = pu.supplier_id
            LEFT JOIN purchasing.purchase_items pi ON pi.purchase_id = pu.id
            WHERE regexp_replace(coalesce(s.phone, ''), '\\D', '', 'g') IN (:a, :b)
              AND pu.purchased_at > now() - interval '10 days'
            GROUP BY pu.id ORDER BY pu.purchased_at DESC LIMIT 5"""),
                {"a": tel10, "b": conv.telefono},
            )
        ).all():
            lineas.append(
                f"- Compra a este proveedor {_f(f.purchased_at)} · {f.status} · {f.items}"
            )
        if not lineas:
            lineas.append(
                "- No hay compras recibidas de este proveedor en los últimos 10 días (o su número no está en Proveedores)."
            )
    # Recibos que se mandaron por este chat ("Orden: BP-…"): se cruzan aunque la venta no
    # tenga el cliente puesto (pasa cuando en el POS no se escogió el cliente).
    for f in await ventas_del_chat(db, conv):
        lineas.append(
            f"- Venta {f['numero']} ({f['fecha']}) cuyo recibo se mandó por este chat · ${f['total']:,} · "
            f"{f['items']}".replace(",", ".")
            + ("" if f["customer_id"] else " · OJO: la venta quedó SIN cliente en el sistema")
        )
    p = (conv.datos or {}).get("pendiente") or {}
    for prod in p.get("productos_ids") or []:
        lineas.append(f"- Existencia hoy de {prod['nombre']}: {prod.get('existencia', '?')}")
    return "\n".join(lineas) or "- Nada registrado para este contacto en los últimos días."


async def huella_sistema(db, conv: WaConversacion) -> str:
    """Lo que el sistema sabía de este contacto la última vez que se leyó su chat (ventas,
    pedidos, citas, compras). Si cambia —Angela facturó, entregó o atendió la cita sin
    escribir nada por WhatsApp— el pendiente se vuelve a leer y se cierra solo (3-dic-2026).
    La existencia no entra: de esa se encarga `vigilar_llegadas`, sin IA."""
    import hashlib

    txt = "\n".join(
        ln
        for ln in (await lo_que_dice_el_sistema(db, conv)).split("\n")
        if "Existencia hoy" not in ln
    )
    return hashlib.md5(txt.encode()).hexdigest()[:12]


async def releer_si_cambio_el_sistema(db) -> int:
    """Chats con algo pendiente cuyo cruce con el sistema cambió: se leen otra vez."""
    n = 0
    convs = (
        (await db.execute(select(WaConversacion).where(WaConversacion.datos.has_key("pendiente"))))
        .scalars()
        .all()
    )
    for c in convs:
        d = c.datos or {}
        if (d.get("pendiente") or {}).get("manual"):
            continue
        try:
            if not d.get(
                "pendiente_sistema"
            ):  # primera vez: solo se toma la foto de cómo está el sistema
                c.datos = {**d, "pendiente_sistema": await huella_sistema(db, c)}
                flag_modified(c, "datos")
                await db.commit()
                continue
            # también una vez al día cuando ya pasó la fecha prometida: "mañana" ya no significa lo mismo
            hoy = datetime.now(_tz()).date().isoformat()
            para = d["pendiente"].get("pospuesto") or d["pendiente"].get("para")
            vencio = bool(para and para < hoy and d.get("pendiente_releido") != hoy)
            if vencio or await huella_sistema(db, c) != d["pendiente_sistema"]:
                await revisar(db, c, forzar=True)
                c.datos = {**(c.datos or {}), "pendiente_releido": hoy}
                flag_modified(c, "datos")
                await db.commit()
                n += 1
        except Exception:
            log.exception("PENDIENTES · releer por cambio del sistema falló en %s", c.telefono)
            await db.rollback()
    if n:
        log.info(
            "PENDIENTES · %s chats releídos porque cambió el sistema (venta, entrega o cita)", n
        )
    return n


# ── Caducidad: lo que nadie reclamó se da por cumplido (7-dic-2026) ─────────
# Diego: "sigo viendo más de 40 pendientes cuando eso no es así… la mayoría ya están
# solucionados y ejecutados". Medido ese día: 29 pendientes vivos, y los viejos eran casi
# todos domicilios y pagos que se cumplieron en la calle, sin dejar rastro en el chat ni
# en el sistema. Un domicilio de hace dos días por el que el cliente no reclamó, se
# entregó. Sin IA: horas de silencio (desde el último mensaje del chat, la fecha
# prometida o el "mañana") después de las cuales el pendiente se cierra solo.
VIDA_HORAS = {
    ("tienda", "despacho"): 36,
    ("tienda", "cobro"): 36,
    ("tienda", "cita"): 12,
    ("tienda", "precio"): 72,
    ("tienda", "disponibilidad"): 72,
    ("tienda", "otro"): 72,
    ("tienda", "encargo"): 168,
    ("cliente", "cobro"): 240,
}
VIDA_CLIENTE = 96  # venta por rescatar: después de 4 días ya no se rescata
VIDA_VIGILADO = 21 * 24  # espera un producto que el sistema vigila: avisa solo cuando entra


def vida_de(p: dict) -> int:
    quien, tipo = p.get("quien") or "tienda", p.get("tipo") or "otro"
    if vigilado(p):
        return VIDA_VIGILADO
    if quien == "cliente":
        return VIDA_HORAS.get(("cliente", tipo), VIDA_CLIENTE)
    return VIDA_HORAS.get((quien, tipo), 72)


def vigilado(p: dict) -> bool:
    """Espera un producto que está en el catálogo y todavía no llega: lo cuida `vigilar_llegadas`."""
    return (
        p.get("quien") != "cliente"
        and not p.get("listo")
        and any(x.get("id") for x in p.get("productos_ids") or [])
    )


def caduca_el(p: dict, ultimo_mensaje: datetime | None) -> datetime:
    """Cuándo se da por cumplido si nadie dice nada más."""
    tz = _tz()
    refs = [datetime.fromisoformat(p["desde"])]
    if ultimo_mensaje:
        refs.append(ultimo_mensaje)
    for k in ("para", "pospuesto"):  # una fecha prometida cuenta desde que ese día se acaba
        if p.get(k):
            with contextlib.suppress(ValueError):
                refs.append(
                    datetime.combine(
                        date.fromisoformat(p[k]) + timedelta(days=1), datetime.min.time(), tz
                    )
                )
    if p.get("listo_desde"):
        refs.append(datetime.fromisoformat(p["listo_desde"]))
    return max(r if r.tzinfo else r.replace(tzinfo=tz) for r in refs) + timedelta(hours=vida_de(p))


async def caducar(db) -> int:
    """Cierra solos los pendientes que ya pasaron su tiempo sin novedad. Lo que Diego anotó
    a mano no caduca: solo él lo cierra. Queda en la bitácora como "cerrado_solo"."""
    ahora, n = datetime.now(_tz()), 0
    convs = (
        (await db.execute(select(WaConversacion).where(WaConversacion.datos.has_key("pendiente"))))
        .scalars()
        .all()
    )
    for c in convs:
        p = (c.datos or {}).get("pendiente") or {}
        if not p.get("que") or p.get("manual") or ahora < caduca_el(p, c.ultimo_mensaje_at):
            continue
        datos = dict(c.datos)
        datos["pendiente_cerrado"] = {"que": p["que"], "at": ahora.isoformat(), "como": "caduco"}
        datos.pop("pendiente", None)
        c.datos = datos
        flag_modified(c, "datos")
        await evento(
            db,
            c.id,
            "cerrado_solo",
            p["que"],
            por="sistema",
            motivo=f"pasaron más de {vida_de(p)} h sin novedad en el chat ni reclamo del cliente: se da por cumplido",
        )
        n += 1
    await db.commit()
    if n:
        log.info("PENDIENTES · %s se dieron por cumplidos por tiempo", n)
    return n


# ── Jerga: cómo le dicen a los productos (30-nov-2026) ─────────────────────
# Diego: "es Pro Plan esterilizado, no Agility, y las carnitas son comida húmeda Pro Plan…
# el agente debe ir reconociendo los productos: la jerga y lo que cada cliente maneja".
async def jerga(db, conv_id=None) -> list[dict]:
    lista = (
        await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = 'jerga'"))
    ).scalar() or []
    return [
        j
        for j in lista
        if not j.get("conversacion_id") or (conv_id and j["conversacion_id"] == str(conv_id))
    ]


def jerga_txt(lista: list[dict]) -> str:
    if not lista:
        return ""
    g = [j for j in lista if not j.get("conversacion_id")]
    c = [j for j in lista if j.get("conversacion_id")]
    partes = ["CÓMO LE DICEN A LOS PRODUCTOS (enseñado por Diego, úsalo):"]
    partes += [f"- «{j['dice']}» = {j['es']}" for j in g]
    if c:
        partes.append("Con ESTE contacto en particular:")
        partes += [f"- «{j['dice']}» = {j['es']}" for j in c]
    return "\n".join(partes)


def aplicar_jerga(q: str, lista: list[dict]) -> str:
    # primero lo de este contacto (más específico), luego lo general
    for j in sorted(lista, key=lambda j: not j.get("conversacion_id")):
        q2 = re.sub(rf"\b{re.escape(j['dice'])}\b", j["es"], q, flags=re.I)
        if q2 != q:
            return q2
    return q


_GATO = re.compile(r"\b(gat[oa]s?|gatitos?|kitten|felin[oa]s?|cat)\b")
_PERRO = re.compile(r"\b(perr[oa]s?|cachorr[oa]s?|puppy|canin[oa]s?|dog)\b")
_VACIAS = {
    "para",
    "con",
    "del",
    "los",
    "las",
    "una",
    "uno",
    "que",
    "bulto",
    "bultos",
    "bolsa",
    "paquete",
    "alimento",
    "concentrado",
}


def _norma(t: str) -> str:
    import unicodedata

    t = unicodedata.normalize("NFD", (t or "").lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return re.sub(r"(\d)\s+(kg|k|g|gr|lb)\b", r"\1\2", t)


_ORDEN = re.compile(r"\bBP-\d{8}-\d{3,5}\b")


async def ventas_del_chat(db, conv: WaConversacion) -> list[dict]:
    """Las ventas cuyo recibo (con su número de orden) se mandó por este chat en 15 días."""
    textos = (
        (
            await db.execute(
                text("""
        SELECT texto FROM wa.mensajes WHERE conversacion_id = :c AND direccion = 'out'
          AND texto LIKE '%BP-%' AND created_at > now() - interval '15 days'"""),
                {"c": conv.id},
            )
        )
        .scalars()
        .all()
    )
    numeros = sorted({n for t in textos for n in _ORDEN.findall(t or "")})
    if not numeros:
        return []
    filas = (
        await db.execute(
            text("""
        SELECT o.id, o.order_number, o.occurred_at, o.grand_total, o.status, o.customer_id,
               string_agg(coalesce(p.name, '?') || ' x' || oi.quantity::int, ', ') AS items
        FROM sales.orders o LEFT JOIN sales.order_items oi ON oi.order_id = o.id
        LEFT JOIN catalog.products p ON p.id = oi.product_id
        WHERE o.order_number = ANY(:n) GROUP BY o.id ORDER BY o.occurred_at"""),
            {"n": numeros},
        )
    ).all()
    return [
        {
            "id": str(f.id),
            "numero": f.order_number,
            "fecha": _f(f.occurred_at),
            "total": int(f.grand_total or 0),
            "estado": f.status,
            "customer_id": str(f.customer_id) if f.customer_id else None,
            "items": f.items,
        }
        for f in filas
    ]


async def buscar_productos(db, nombres: list[str], jer: list[dict] | None = None) -> list[dict]:
    """Lo que el cliente espera, ubicado en el catálogo, con existencia de hoy. Solo se
    acepta un producto si coincide la mayoría de las palabras Y el peso pedido: si no
    hay coincidencia clara, no se adivina."""
    from app.models.catalog import Product
    from app.services.agente_whatsapp import _existencias, _gramos, _mismo_peso
    from app.services.busqueda import filtro_busqueda

    out: list[dict] = []
    for q0 in [n for n in nombres if isinstance(n, str) and n.strip()][:4]:
        q = aplicar_jerga(q0, jer or [])
        base = [Product.deleted_at.is_(None), Product.is_active.is_(True)]
        cond, puntaje, _ = await filtro_busqueda(db, q, base)
        if cond is None:
            continue
        palabras = [
            w
            for w in re.findall(r"[a-z0-9]+", _norma(q))
            if len(w) >= 3 and w not in _VACIAS and not re.fullmatch(r"\d+(kg|k|g|gr|lb)?", w)
        ]
        peso_q = _gramos(q)
        elegido = None
        pasan = []
        for p in (
            await db.execute(select(Product).where(*base, cond).order_by(puntaje.desc()).limit(8))
        ).scalars():
            nombre = _norma(p.name)
            raices = [w.rstrip("s") for w in palabras]
            tiene = sum(1 for w in raices if w in nombre)
            if palabras and tiene / len(palabras) < 0.6:
                continue
            if peso_q and not _mismo_peso(peso_q, _gramos(p.name)):
                continue
            # misma especie: "para gato" nunca puede ser un producto de perro (ni al revés)
            if _GATO.search(_norma(q)) and _PERRO.search(nombre) and not _GATO.search(nombre):
                continue
            if _PERRO.search(_norma(q)) and _GATO.search(nombre) and not _PERRO.search(nombre):
                continue
            pasan.append(p)
        # Si pasan productos de marcas distintas y lo pedido no dice la marca, NO se adivina
        # ("esterilizado 3 kg" puede ser Pro Plan o Agility): se pide que Diego lo enseñe.
        marcas = {
            _norma((p.brand_normalized or p.name.split()[0]) or "").split()[0]
            for p in pasan
            if (p.brand_normalized or p.name)
        }
        ambiguo = len(marcas) > 1 and not any(m and m in _norma(q) for m in marcas)
        elegido = pasan[0] if pasan and not ambiguo else None
        if ambiguo:
            out.append(
                {
                    "id": None,
                    "nombre": q0.strip()[:120],
                    "pedido": q0.strip()[:120],
                    "hay": False,
                    "existencia": "no está claro de qué marca ("
                    + ", ".join(sorted(pasan[i].name for i in range(min(3, len(pasan)))))
                    + "): enséñamelo",
                }
            )
            continue
        if not elegido:
            out.append(
                {
                    "id": None,
                    "nombre": q0.strip()[:120],
                    "pedido": q0.strip()[:120],
                    "hay": False,
                    "existencia": "no está en el catálogo con ese nombre o presentación",
                }
            )
        elif all(x["id"] != str(elegido.id) for x in out):
            stock = (await _existencias(db, [elegido.id])).get(elegido.id, 0)
            out.append(
                {
                    "id": str(elegido.id),
                    "nombre": elegido.name,
                    "pedido": q0.strip()[:120],
                    "hay": float(stock) > 0,
                    "existencia": f"{int(stock)} en tienda" if stock > 0 else "agotado en tienda",
                }
            )
    return out


async def revisar(db, conv: WaConversacion, forzar: bool = False) -> dict | None:
    """Lee el chat y deja en conv.datos["pendiente"] lo que quedó por hacer (o lo quita)."""
    datos = dict(conv.datos or {})
    tipo = datos.get("tipo", "cliente")
    if (
        conv.canal != "whatsapp"
        or tipo not in ("cliente", "proveedor")
        or conv.telefono.startswith("sim")
    ):
        return None
    if (datos.get("pendiente") or {}).get("manual"):
        return datos["pendiente"]  # lo anotó Diego a mano: solo él lo cierra
    # Un chat a la vez aunque la API corra con varios workers.
    if not (
        await db.execute(
            text("SELECT pg_try_advisory_xact_lock(hashtext(:k))"), {"k": f"pend:{conv.id}"}
        )
    ).scalar():
        return datos.get("pendiente")
    msjs = list(
        reversed(
            (
                await db.execute(
                    select(WaMensaje)
                    .where(WaMensaje.conversacion_id == conv.id)
                    .order_by(WaMensaje.created_at.desc())
                    .limit(30)
                )
            )
            .scalars()
            .all()
        )
    )
    msjs = [m for m in msjs if m.tipo != "reaction"]
    if not msjs:
        return None
    hasta = msjs[-1].created_at.isoformat()
    if not forzar and datos.get("pendiente_revisado") == hasta:
        return datos.get("pendiente")

    # Sin huecos: las notas de voz (del cliente y las tuyas desde el celular) se pasan a
    # texto antes de leer. Whisper corre en el servidor, no cuesta.
    from app.services.agente_whatsapp import transcribir

    for m in msjs:
        if m.tipo == "audio" and not m.texto:
            await transcribir(db, m)
        elif m.tipo in ("image", "sticker"):
            await describir_imagen(db, m)

    recientes = " ".join(m.texto or "" for m in msjs[-8:])
    if FILTRO_GRATIS and not datos.get("pendiente") and not PISTAS.search(recientes):
        datos["pendiente_revisado"] = hasta
        conv.datos = datos
        flag_modified(conv, "datos")
        return None  # nada que suene a promesa: no se gasta IA

    from app.services import uso_ia
    from app.services.agente_whatsapp import _cliente_claude
    from app.services.claude import a_json

    cerrado = datos.get("pendiente_cerrado")
    nota = ""
    if cerrado:
        como = (
            "Esto ya se dio por cumplido porque pasó el tiempo sin que el cliente reclamara"
            if cerrado.get("como") == "caduco"
            else "Diego ya cerró esto"
        )
        nota = (
            f"\nOJO: {como}: «{cerrado['que']}» ({cerrado['at'][:10]}). No lo vuelvas a abrir salvo que "
            "DESPUÉS de esa fecha haya una promesa NUEVA o el cliente reclame que no le cumplieron.\n"
        )
    nota += await _correcciones(db)
    jer = await jerga(db, conv.id)
    if jer:
        nota += (
            "\n"
            + jerga_txt(jer)
            + '\nEn "productos" escribe cada producto con la marca según esa jerga. Si no se sabe la marca, NO la supongas: escribe solo lo que se dijo.\n'
        )
    hoy = datetime.now(_tz())
    texto = (
        "\n".join(_linea(m) for m in msjs)
        + "\n\nLO QUE DICE EL SISTEMA:\n"
        + await lo_que_dice_el_sistema(db, conv)
    )
    if tipo == "proveedor":
        texto = (
            "(Este chat es con un PROVEEDOR: 'OTRO' es el proveedor; un pendiente es lo que la tienda o el proveedor quedaron en hacer.)\n"
            + texto
        )
    r = await _cliente_claude().messages.create(
        model=MODELO,
        max_tokens=3000,
        thinking={"type": "adaptive"},
        output_config={"effort": "low"},
        system=PROMPT.format(hoy=f"{hoy:%A %d/%m/%Y %H:%M}", cerrado=nota),
        messages=[{"role": "user", "content": texto}],
    )
    await uso_ia.anotar("pendientes", MODELO, r.usage, conv.id)
    crudo = "".join(b.text for b in r.content if b.type == "text")
    try:
        j = a_json(crudo)
    except Exception:
        log.error("PENDIENTES · respuesta no es JSON: %s", crudo[:300])
        return datos.get("pendiente")  # no se marca como revisado: el barrido lo reintenta
    datos["pendiente_revisado"] = hasta
    datos["pendiente_sistema"] = await huella_sistema(db, conv)
    # Quien le VENDE a la tienda no es un cliente: el agente no le redacta ni le contesta
    # (12-dic-2026: le ofrecía camas a un proveedor que avisaba que el pedido estaba listo).
    if tipo == "cliente":
        if j.get("otro_es") == "proveedor":
            datos["parece_proveedor"] = True
        elif j.get("otro_es") == "cliente":
            datos.pop("parece_proveedor", None)
    previo = datos.get("pendiente") or {}
    if j.get("pendiente") and (j.get("que") or "").strip():
        para = j.get("para")
        try:
            para = date.fromisoformat(para).isoformat() if para else None
        except (TypeError, ValueError):
            para = None
        # "desde" = el último mensaje de la TIENDA: cuánto lleva esperando el cliente.
        ult_tienda = next((m for m in reversed(msjs) if m.direccion == "out"), msjs[-1])
        datos["pendiente"] = {
            "quien": "cliente" if j.get("quien") == "cliente" else "tienda",
            "que": j["que"].strip()[:300],
            "para": para,
            "tipo": j.get("tipo") or "otro",
            "desde": previo.get("desde") or ult_tienda.created_at.isoformat(),
            "pospuesto": previo.get("pospuesto"),
            "por_que": (j.get("por_que") or "")[:300],
            "sugerencia": (j.get("sugerencia") or "").strip()[:300] or None,
            "urgente": j.get("urgente") is True,
            "proveedor": tipo == "proveedor" or j.get("otro_es") == "proveedor",
        }
        if datos["pendiente"]["quien"] == "tienda" and datos["pendiente"]["tipo"] in (
            "disponibilidad",
            "encargo",
        ):
            prods = await buscar_productos(db, j.get("productos") or [], jer)
            datos["pendiente"]["productos_ids"] = prods
            datos["pendiente"]["listo"] = any(x["hay"] for x in prods)
        if not previo:
            await evento(db, conv.id, "detectado", datos["pendiente"]["que"], por="ia")
        elif previo.get("que") != datos["pendiente"]["que"]:
            await evento(
                db,
                conv.id,
                "cambio",
                datos["pendiente"]["que"],
                motivo=f"antes: {previo.get('que')}",
                por="ia",
            )
    else:
        datos.pop("pendiente", None)
        if previo:
            await evento(
                db,
                conv.id,
                "cerrado_solo",
                previo.get("que"),
                por="ia",
                motivo=(j.get("por_que") or "")[:300],
                contexto="\n".join(_linea(m) for m in msjs[-6:]),
            )
    # Venta del chat que quedó sin cliente: se propone asignarla (un clic en el admin).
    sin = [
        v
        for v in await ventas_del_chat(db, conv)
        if not v["customer_id"] and v["estado"] != "cancelled"
    ]
    if sin and conv.customer_id:
        datos["ventas_sin_cliente"] = [
            {"id": v["id"], "numero": v["numero"], "fecha": v["fecha"], "total": v["total"]}
            for v in sin
        ]
    else:
        datos.pop("ventas_sin_cliente", None)
    conv.datos = datos
    flag_modified(conv, "datos")
    log.info("PENDIENTES · %s → %s", conv.telefono, datos.get("pendiente"))
    return datos.get("pendiente")


async def revisar_todos(dias: int = 7, forzar: bool = False, por: str | None = None) -> dict:
    """ "Revisar chats ahora": relee TODO (aunque no haya mensajes nuevos), lo cruza con el
    admin (ventas, pedidos, citas, compras, existencias) y deja un resumen de qué cambió."""
    from app.services import agente_whatsapp as ag

    inicio = datetime.now(_tz())
    desde = inicio - timedelta(days=dias)
    async with AsyncSessionLocal() as db:
        await db.execute(
            text("""INSERT INTO wa.ajustes (clave, valor) VALUES ('pendientes_revision', CAST(:v AS jsonb))
            ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor"""),
            {"v": json.dumps({"estado": "leyendo", "inicio": inicio.isoformat(), "por": por})},
        )
        await db.commit()
        ids = (
            (
                await db.execute(
                    select(WaConversacion.id).where(
                        WaConversacion.canal == "whatsapp",
                        or_(
                            WaConversacion.ultimo_mensaje_at >= desde,
                            WaConversacion.datos.has_key("pendiente"),
                        ),
                        ~WaConversacion.telefono.startswith("sim"),
                    )
                )
            )
            .scalars()
            .all()
        )
    r = {
        "revisados": 0,
        "nuevos": [],
        "resueltos": [],
        "cambiaron": [],
        "listos": [],
        "abiertos": 0,
        "errores": 0,
    }
    for cid in ids:
        async with AsyncSessionLocal() as db:
            conv = await db.get(WaConversacion, cid)
            nombre = (conv.datos or {}).get("contacto") or conv.nombre_perfil or conv.telefono
            antes = dict((conv.datos or {}).get("pendiente") or {})
            try:
                # notas de voz de todo el chat, no solo las recientes
                for m in (
                    (
                        await db.execute(
                            select(WaMensaje).where(
                                WaMensaje.conversacion_id == cid,
                                WaMensaje.tipo == "audio",
                                WaMensaje.texto.is_(None),
                            )
                        )
                    )
                    .scalars()
                    .all()
                ):
                    await ag.transcribir(db, m)
                p = await revisar(db, conv, forzar)
                await db.commit()
            except Exception:
                log.exception("PENDIENTES · falló %s", conv.telefono)
                await db.rollback()
                r["errores"] += 1
                continue
            r["revisados"] += 1
            if p:
                r["abiertos"] += 1
                if not antes:
                    r["nuevos"].append({"nombre": nombre, "que": p["que"]})
                elif antes.get("que") != p.get("que"):
                    r["cambiaron"].append({"nombre": nombre, "que": p["que"]})
                if p.get("listo"):
                    r["listos"].append({"nombre": nombre, "que": p["que"]})
            elif antes:
                r["resueltos"].append({"nombre": nombre, "que": antes.get("que"), "por_que": None})
    r.update(
        {
            "estado": "listo",
            "inicio": inicio.isoformat(),
            "fin": datetime.now(_tz()).isoformat(),
            "por": por,
        }
    )
    async with AsyncSessionLocal() as db:
        await db.execute(
            text(
                "UPDATE wa.ajustes SET valor = CAST(:v AS jsonb) WHERE clave = 'pendientes_revision'"
            ),
            {"v": json.dumps(r, ensure_ascii=False)},
        )
        await db.commit()
    return r


async def vigilar_llegadas(db) -> int:
    """Sin IA: los pendientes que esperan un producto se cotejan con la existencia de hoy.
    Si ya llegó, se marca "listo" y suena el admin: "¡llegó lo de Edwin, avísale!"."""
    from app.api.v1.portal_notifications import notify_admins
    from app.services.agente_whatsapp import _existencias

    avisos = 0
    convs = (
        (
            await db.execute(
                select(WaConversacion).where(
                    WaConversacion.datos["pendiente"].has_key("productos_ids")
                )
            )
        )
        .scalars()
        .all()
    )
    for c in convs:
        p = dict(c.datos["pendiente"])
        prods = p.get("productos_ids") or []
        if not prods:
            continue
        con_id = [x for x in prods if x.get("id")]
        if not con_id:
            continue
        stock = await _existencias(db, [uuid.UUID(x["id"]) for x in con_id])
        cambio = False
        for x in con_id:
            n = stock.get(uuid.UUID(x["id"]), 0)
            hay = float(n) > 0
            if hay != x.get("hay"):
                cambio = True
                x["hay"], x["existencia"] = (
                    hay,
                    (f"{int(n)} en tienda" if hay else "agotado en tienda"),
                )
        listo = any(x["hay"] for x in prods)
        if listo and not p.get("listo"):
            nombre = c.datos.get("contacto") or c.nombre_perfil or c.telefono
            await notify_admins(
                db,
                notif_type="whatsapp_handoff",
                title=f"📦 Ya llegó lo que espera {nombre}",
                body=f"{p['que']} — avísale por WhatsApp.",
                data={"conversacion_id": str(c.id)},
            )
            await evento(db, c.id, "cambio", p["que"], motivo="llegó a la tienda", por="sistema")
            avisos += 1
        if cambio or listo != bool(p.get("listo")):
            if listo and not p.get("listo"):
                p["listo_desde"] = datetime.now(_tz()).isoformat()
            p["productos_ids"], p["listo"] = prods, listo
            c.datos = {**c.datos, "pendiente": p}
            flag_modified(c, "datos")
    await db.commit()
    return avisos


async def esponja_horaria() -> int:
    """Cada hora, SOLO si contestaste chats de clientes desde la última vez, el agente lee
    esas conversaciones y propone reglas nuevas. Quedan PAUSADAS: tú las apruebas en
    "Lo que aprendió". Si no hubo nada nuevo, no se gasta nada."""
    from app.services import agente_whatsapp as ag

    ahora = datetime.now(_tz())
    async with AsyncSessionLocal() as db:
        ultima = (
            await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = 'esponja_ultima'"))
        ).scalar()
        desde = (
            datetime.fromisoformat(ultima)
            if isinstance(ultima, str)
            else ahora - timedelta(hours=1)
        )
        if ahora - desde < timedelta(minutes=55):
            return 0
        ids = (
            (
                await db.execute(
                    text("""
            SELECT DISTINCT m.conversacion_id FROM wa.mensajes m JOIN wa.conversaciones c ON c.id = m.conversacion_id
            WHERE m.autor IN ('diego', 'admin') AND m.created_at > :d AND c.canal = 'whatsapp'
              AND coalesce(c.datos->>'tipo', 'cliente') = 'cliente'"""),
                    {"d": desde},
                )
            )
            .scalars()
            .all()
        )
        partes = []
        for cid in ids:
            msjs = list(
                reversed(
                    (
                        await db.execute(
                            select(WaMensaje)
                            .where(
                                WaMensaje.conversacion_id == cid,
                                WaMensaje.created_at > desde - timedelta(hours=6),
                            )
                            .order_by(WaMensaje.created_at.desc())
                            .limit(60)
                        )
                    )
                    .scalars()
                    .all()
                )
            )
            partes.append(
                "--- chat ---\n"
                + "\n".join(
                    f"{'CLIENTE' if m.direccion == 'in' else ('ANGELA REAL' if m.autor in ('diego', 'admin') else 'AGENTE')}: "
                    + _linea(m).split(": ", 1)[-1]
                    for m in msjs
                )
            )
        texto = "\n\n".join(partes)
        try:  # lo que ella SABE (precios de servicios, qué maneja, cómo opera), aparte de las reglas
            for i in range(0, len(ids), 8):
                await ag.aprender_saber(
                    db,
                    [
                        (c, t.replace("--- chat ---\n", ""))
                        for c, t in zip(ids[i : i + 8], partes[i : i + 8], strict=False)
                    ],
                )
        except Exception:
            log.exception("ESPONJA · no se pudo aprender lo que ella sabe")
        from app.services import sombra

        texto += await sombra.para_la_esponja(db, desde)
        n = 0
        if len(texto) >= 200:
            n = len(await ag.aprender(db, texto, f"esponja automática · {ahora:%d/%m %H:%M}"))
        await db.execute(
            text("""INSERT INTO wa.ajustes (clave, valor) VALUES ('esponja_ultima', to_jsonb(CAST(:v AS text)))
            ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor"""),
            {"v": ahora.isoformat()},
        )
        await db.commit()
        log.info("ESPONJA · %s chats nuevos · %s reglas aprendidas", len(ids), n)
        fusion = (
            await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = 'reglas_fusion'"))
        ).scalar()
        if not isinstance(fusion, str) or ahora - datetime.fromisoformat(fusion) > timedelta(
            hours=24
        ):
            try:
                fusionadas = await ag.consolidar_reglas(db)
            except Exception:
                log.exception("ESPONJA · falló la fusión de reglas")
                fusionadas = 0
            if fusionadas:
                await db.execute(
                    text("""INSERT INTO wa.ajustes (clave, valor) VALUES ('reglas_fusion', to_jsonb(CAST(:v AS text)))
                    ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor"""),
                    {"v": ahora.isoformat()},
                )
                await db.commit()
        return n


async def bucle() -> None:
    """Red de seguridad: cada 10 min relee los chats con mensajes nuevos sin leer (por si
    la API se reinició y se perdió la tarea de 2 min). Un solo worker a la vez."""
    await asyncio.sleep(90)
    while True:
        try:
            async with AsyncSessionLocal() as db:
                # candado de SESIÓN (no de transacción): dura todo el barrido
                if (
                    await db.execute(text("SELECT pg_try_advisory_lock(hashtext('pend:barrido'))"))
                ).scalar():
                    ids = (
                        (
                            await db.execute(
                                text("""
                        SELECT c.id FROM wa.conversaciones c
                        WHERE c.canal = 'whatsapp' AND c.telefono NOT LIKE 'sim%'
                          AND coalesce(c.datos->>'tipo', 'cliente') IN ('cliente', 'proveedor')
                          AND c.ultimo_mensaje_at > now() - interval '3 days'
                          AND c.ultimo_mensaje_at < now() - interval '3 minutes'
                          AND (c.datos->>'pendiente_revisado' IS NULL
                               OR (SELECT max(m.created_at) FROM wa.mensajes m
                                   WHERE m.conversacion_id = c.id AND m.tipo <> 'reaction')
                                  > (c.datos->>'pendiente_revisado')::timestamptz)
                        LIMIT 40""")
                            )
                        )
                        .scalars()
                        .all()
                    )
                    await db.commit()
                    for cid in ids:
                        async with AsyncSessionLocal() as db2:
                            conv = await db2.get(WaConversacion, cid)
                            try:
                                await revisar(db2, conv)
                                await db2.commit()
                            except Exception:
                                log.exception("PENDIENTES · barrido falló en %s", cid)
                                await db2.rollback()
                    try:
                        from app.services.agente_whatsapp import rezagados

                        await rezagados()
                    except Exception:
                        log.exception("WHATSAPP · rezagados")
                    try:  # Angela facturó, entregó o atendió la cita sin escribir: se cierra solo
                        async with AsyncSessionLocal() as db4:
                            await releer_si_cambio_el_sistema(db4)
                    except Exception:
                        log.exception("PENDIENTES · releer por sistema")
                    try:  # lo que nadie reclamó en su tiempo se da por cumplido (sin IA)
                        async with AsyncSessionLocal() as db5:
                            await caducar(db5)
                    except Exception:
                        log.exception("PENDIENTES · caducar")
                    try:  # dentro del candado: un solo aviso "ya llegó" aunque haya 4 workers
                        async with AsyncSessionLocal() as db3:
                            await vigilar_llegadas(db3)
                    except Exception:
                        log.exception("PENDIENTES · vigilar llegadas")
                    try:
                        from app.services import sombra

                        await sombra.comparar_pendientes()
                    except Exception:
                        log.exception("SOMBRA · comparar")
                    try:  # lo que Angela le corrigió al agente: se aprende sí o sí
                        from app.services.correcciones import (
                            aprender_correcciones,
                            revision_diaria,
                        )

                        await aprender_correcciones()
                        await revision_diaria()  # una vez al día: relee sus propias respuestas
                    except Exception:
                        log.exception("CORRECCIONES · falló")
                    try:
                        await esponja_horaria()
                    except Exception:
                        log.exception("ESPONJA · falló")
                    try:
                        await sombra.examen_diario()
                    except Exception:
                        log.exception("EXAMEN · falló")
                    await db.execute(text("SELECT pg_advisory_unlock(hashtext('pend:barrido'))"))
                    await db.commit()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("PENDIENTES · barrido")
        await asyncio.sleep(600)
