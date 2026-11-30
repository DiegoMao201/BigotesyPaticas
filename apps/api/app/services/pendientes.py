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
import logging
import re
import uuid
from datetime import date, datetime, timedelta

from sqlalchemy import select, text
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
    """"Gracias", "dale no hay problema", "más tarde le hablo": no piden respuesta. Una pregunta sí."""
    t = texto.strip()
    return "?" not in t and len(t.split()) <= 7 and bool(_CORTES.search(t))

PROMPT = """Lees un chat de WhatsApp de *Bigotes y Paticas* (tienda de mascotas en Dosquebradas). "TIENDA" es Diego o su equipo (o Angela, la asistente); "OTRO" es el cliente o, si así se indica, un proveedor. Hoy es {hoy}.

Tu trabajo: decir si quedó algo PENDIENTE que se pueda olvidar.

1. "tienda": la tienda prometió algo y en el chat NO aparece que ya lo cumplió. Ejemplos: "ya te confirmo", "apenas me llegue te escribo", "mañana te lo envío", "ya reviso y te digo el precio", "te confirmo la hora", un domicilio acordado para otro día, un encargo que hay que pedir, una cita acordada que hay que recordar.
2. "cliente": la tienda ya respondió o cotizó y el cliente quedó en decidir ("ok ya te confirmo", "lo pienso", "más tarde te digo") y no volvió. Es una venta por rescatar.
3. Nada pendiente: se cumplió (ya dio el precio, ya confirmó, ya llegó, el pedido se entregó), el cliente desistió ("no gracias, lo pedí en otra parte"), o es solo saludo/cortesía.

Un mensaje de la tienda que empieza "¡Gracias por visitarnos…" y dice "compra registrada" es el RECIBO de una venta ya hecha y pagada: lo de esa venta ya se cumplió (el pedido se entregó o se cobró).
Si hay varias cosas, júntalas en una sola frase. Lo que pasó DESPUÉS manda: si la tienda prometió y luego cumplió, no hay pendiente.
{cerrado}
Responde SOLO con JSON:
{{"pendiente": true|false, "quien": "tienda"|"cliente", "que": "frase corta y concreta de qué hay que hacer (producto, cantidad, para qué)", "para": "AAAA-MM-DD si se dijo un día (mañana, el miércoles), si no null", "tipo": "disponibilidad"|"precio"|"despacho"|"encargo"|"cita"|"cobro"|"otro"}}"""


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
        ultimo = (await db.execute(select(WaMensaje.created_at).where(WaMensaje.conversacion_id == conv_id)
                                   .order_by(WaMensaje.created_at.desc()).limit(1))).scalar_one_or_none()
        if ultimo and (datetime.now(ultimo.tzinfo) - ultimo).total_seconds() < ESPERA - 5:
            return  # llegó otro mensaje: lo lee la tarea de ese mensaje
        conv = await db.get(WaConversacion, conv_id)
        if conv is None:
            return
        try:
            await revisar(db, conv)
            await db.commit()
        except Exception:  # noqa: BLE001
            log.exception("PENDIENTES · no se pudo leer el chat %s", conv.telefono)
            await db.rollback()


def _linea(m: WaMensaje) -> str:
    quien = "OTRO" if m.direccion == "in" else "TIENDA"
    return f"[{m.created_at.astimezone(_tz()):%d/%m %H:%M}] {quien}: {(m.texto or '[' + m.tipo + ']')[:600]}"


def _tz():
    from app.services.agente_whatsapp import TZ
    return TZ


async def evento(db, conv_id, evento: str, que: str | None = None, motivo: str | None = None,
                 contexto: str | None = None, por: str | None = None) -> None:
    """Bitácora de cada pendiente: de aquí sale el acierto y los ejemplos para corregirse."""
    await db.execute(text(
        "INSERT INTO wa.pendientes_eventos (conversacion_id, evento, que, motivo, contexto, por) "
        "VALUES (:c, :e, :q, :m, :x, :p)"),
        {"c": conv_id, "e": evento, "q": (que or "")[:500] or None, "m": (motivo or "")[:500] or None,
         "x": (contexto or "")[:4000] or None, "p": por})


async def contexto_del_chat(db, conv_id, n: int = 12) -> str:
    msjs = list(reversed((await db.execute(select(WaMensaje).where(
        WaMensaje.conversacion_id == conv_id, WaMensaje.tipo != "reaction")
        .order_by(WaMensaje.created_at.desc()).limit(n))).scalars().all()))
    return "\n".join(_linea(m) for m in msjs)


async def _correcciones(db) -> str:
    """Lo que Diego le corrigió a esta lectura (no era / se te pasó): la IA aprende de eso."""
    filas = (await db.execute(text(
        "SELECT evento, que, motivo, contexto FROM wa.pendientes_eventos "
        "WHERE evento IN ('no_era', 'anotado') AND contexto IS NOT NULL ORDER BY at DESC LIMIT 12"))).all()
    if not filas:
        return ""
    partes = ["\n# Correcciones de Diego (aprende de ellas: no repitas el error)"]
    for ev, que, motivo, ctx in filas:
        cola = "\n".join(ctx.splitlines()[-6:])
        if ev == "no_era":
            partes.append(f"--- Leíste «{que}» como pendiente y NO lo era" + (f" ({motivo})" if motivo else "")
                          + f". Final del chat:\n{cola}")
        else:
            partes.append(f"--- Se te PASÓ este pendiente: «{que}». Final del chat:\n{cola}")
    return "\n".join(partes) + "\n"


async def revisar(db, conv: WaConversacion, forzar: bool = False) -> dict | None:
    """Lee el chat y deja en conv.datos["pendiente"] lo que quedó por hacer (o lo quita)."""
    datos = dict(conv.datos or {})
    tipo = datos.get("tipo", "cliente")
    if conv.canal != "whatsapp" or tipo not in ("cliente", "proveedor") or conv.telefono.startswith("sim"):
        return None
    if (datos.get("pendiente") or {}).get("manual"):
        return datos["pendiente"]  # lo anotó Diego a mano: solo él lo cierra
    # Un chat a la vez aunque la API corra con varios workers.
    if not (await db.execute(text("SELECT pg_try_advisory_xact_lock(hashtext(:k))"), {"k": f"pend:{conv.id}"})).scalar():
        return datos.get("pendiente")
    msjs = list(reversed((await db.execute(select(WaMensaje).where(WaMensaje.conversacion_id == conv.id)
                                           .order_by(WaMensaje.created_at.desc()).limit(30))).scalars().all()))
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
    nota = (f"\nOJO: Diego ya cerró esto: «{cerrado['que']}» ({cerrado['at'][:10]}). "
            "No lo vuelvas a abrir salvo que después haya una promesa NUEVA.\n") if cerrado else ""
    nota += await _correcciones(db)
    hoy = datetime.now(_tz())
    texto = "\n".join(_linea(m) for m in msjs)
    if tipo == "proveedor":
        texto = "(Este chat es con un PROVEEDOR: 'OTRO' es el proveedor; un pendiente es lo que la tienda o el proveedor quedaron en hacer.)\n" + texto
    r = await _cliente_claude().messages.create(
        model=MODELO, max_tokens=3000, thinking={"type": "adaptive"}, output_config={"effort": "low"},
        system=PROMPT.format(hoy=f"{hoy:%A %d/%m/%Y %H:%M}", cerrado=nota),
        messages=[{"role": "user", "content": texto}],
    )
    await uso_ia.anotar("pendientes", MODELO, r.usage, conv.id)
    crudo = "".join(b.text for b in r.content if b.type == "text")
    try:
        j = a_json(crudo)
    except Exception:  # noqa: BLE001
        log.error("PENDIENTES · respuesta no es JSON: %s", crudo[:300])
        return datos.get("pendiente")  # no se marca como revisado: el barrido lo reintenta
    datos["pendiente_revisado"] = hasta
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
            "que": j["que"].strip()[:300], "para": para, "tipo": j.get("tipo") or "otro",
            "desde": previo.get("desde") or ult_tienda.created_at.isoformat(),
            "pospuesto": previo.get("pospuesto"),
        }
        if not previo:
            await evento(db, conv.id, "detectado", datos["pendiente"]["que"], por="ia")
        elif previo.get("que") != datos["pendiente"]["que"]:
            await evento(db, conv.id, "cambio", datos["pendiente"]["que"], motivo=f"antes: {previo.get('que')}", por="ia")
    else:
        datos.pop("pendiente", None)
        if previo:
            await evento(db, conv.id, "cerrado_solo", previo.get("que"), por="ia",
                         contexto="\n".join(_linea(m) for m in msjs[-6:]))
    conv.datos = datos
    flag_modified(conv, "datos")
    log.info("PENDIENTES · %s → %s", conv.telefono, datos.get("pendiente"))
    return datos.get("pendiente")


async def bucle() -> None:
    """Red de seguridad: cada 10 min relee los chats con mensajes nuevos sin leer (por si
    la API se reinició y se perdió la tarea de 2 min). Un solo worker a la vez."""
    await asyncio.sleep(90)
    while True:
        try:
            async with AsyncSessionLocal() as db:
                # candado de SESIÓN (no de transacción): dura todo el barrido
                if (await db.execute(text("SELECT pg_try_advisory_lock(hashtext('pend:barrido'))"))).scalar():
                    ids = (await db.execute(text("""
                        SELECT c.id FROM wa.conversaciones c
                        WHERE c.canal = 'whatsapp' AND c.telefono NOT LIKE 'sim%'
                          AND coalesce(c.datos->>'tipo', 'cliente') IN ('cliente', 'proveedor')
                          AND c.ultimo_mensaje_at > now() - interval '3 days'
                          AND c.ultimo_mensaje_at < now() - interval '3 minutes'
                          AND (c.datos->>'pendiente_revisado' IS NULL
                               OR (SELECT max(m.created_at) FROM wa.mensajes m
                                   WHERE m.conversacion_id = c.id AND m.tipo <> 'reaction')
                                  > (c.datos->>'pendiente_revisado')::timestamptz)
                        LIMIT 40"""))).scalars().all()
                    await db.commit()
                    for cid in ids:
                        async with AsyncSessionLocal() as db2:
                            conv = await db2.get(WaConversacion, cid)
                            try:
                                await revisar(db2, conv)
                                await db2.commit()
                            except Exception:  # noqa: BLE001
                                log.exception("PENDIENTES · barrido falló en %s", cid)
                                await db2.rollback()
                    await db.execute(text("SELECT pg_advisory_unlock(hashtext('pend:barrido'))"))
                    await db.commit()
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("PENDIENTES · barrido")
        await asyncio.sleep(600)


async def revisar_todos(dias: int = 7, forzar: bool = False) -> dict:
    """Lee de una vez todos los chats con movimiento en los últimos días (botón del admin)."""
    desde = datetime.now(_tz()) - timedelta(days=dias)
    async with AsyncSessionLocal() as db:
        ids = (await db.execute(select(WaConversacion.id).where(
            WaConversacion.canal == "whatsapp", WaConversacion.ultimo_mensaje_at >= desde,
            ~WaConversacion.telefono.startswith("sim")))).scalars().all()
    hechos = abiertos = 0
    for cid in ids:
        async with AsyncSessionLocal() as db:
            conv = await db.get(WaConversacion, cid)
            try:
                p = await revisar(db, conv, forzar)
                await db.commit()
                hechos += 1
                abiertos += bool(p)
            except Exception:  # noqa: BLE001
                log.exception("PENDIENTES · falló %s", conv.telefono)
                await db.rollback()
    return {"revisados": hechos, "pendientes": abiertos}
