"""Modo sombra (30-nov-2026).

Diego: *"podríamos ver lo que el agente contestaría y compararlo con lo que vamos
respondiendo realmente, y así el agente aprendería de forma única… lo verá todo y
aprenderá todo como debe ser, cliente por cliente, y hasta los que no son clientes"*.

1. Un cliente escribe y Angela NO contesta (modo prueba, o el chat es de Diego):
   espera 25 s a que el cliente termine de escribir y redacta en silencio lo que habría
   respondido, viendo el chat tal como estaba en ese momento. No se guarda en el chat,
   no se envía, no avisa a nadie: queda en wa.sombra.
2. Cuando Diego contesta de verdad (celular o admin), Haiku compara las dos respuestas:
   igual, parecida o distinta; quién lo hizo mejor; si Angela se habría equivocado; y la
   lección. Si Diego nunca contestó, queda "sin respuesta": Angela sí habría contestado.
3. Las diferencias entran a la esponja de cada hora como ejemplos para proponer reglas.

Nada sale por WhatsApp: no gasta de los 1.000 mensajes. Cada borrador y cada comparación
quedan anotados en wa.uso_ia (tareas "sombra" y "sombra_comparar").
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from datetime import datetime, timedelta

from sqlalchemy import select, text

from app.db import AsyncSessionLocal
from app.models.whatsapp import WaConversacion, WaMensaje

log = logging.getLogger(__name__)

ESPERA = 25           # s: que el cliente termine de escribir
MAX_POR_DIA = 500     # tope de borradores al día (costo medido ≈ US$0,0005 cada uno)
MODELO = "claude-haiku-5-5"
_tareas: set[asyncio.Task] = set()


def _tz():
    from app.services.agente_whatsapp import TZ
    return TZ


async def activa(db) -> bool:
    v = (await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = 'sombra'"))).scalar()
    return v is not False


def programar(conv_id: uuid.UUID, msj_id: uuid.UUID) -> None:
    t = asyncio.create_task(_borrador_luego(conv_id, msj_id))
    _tareas.add(t)
    t.add_done_callback(_tareas.discard)


async def _borrador_luego(conv_id: uuid.UUID, msj_id: uuid.UUID) -> None:
    from app.services import agente_whatsapp as ag

    await asyncio.sleep(ESPERA)
    async with AsyncSessionLocal() as db:
        try:
            ultimo = (await db.execute(select(WaMensaje).where(
                WaMensaje.conversacion_id == conv_id, WaMensaje.direccion == "in")
                .order_by(WaMensaje.created_at.desc()).limit(1))).scalar_one_or_none()
            if ultimo is None or ultimo.id != msj_id:
                return  # el cliente siguió escribiendo: lo redacta la tarea del último mensaje
            if not (await db.execute(text("SELECT pg_try_advisory_xact_lock(hashtext(:k))"),
                                     {"k": f"sombra:{conv_id}"})).scalar():
                return
            if not await activa(db):
                return
            hoy = (await db.execute(text(
                "SELECT count(*) FROM wa.sombra WHERE created_at > now() - interval '24 hours'"))).scalar_one()
            if hoy >= MAX_POR_DIA:
                log.warning("SOMBRA · tope diario alcanzado")
                return
            conv = await db.get(WaConversacion, conv_id)
            if conv is None or conv.canal != "whatsapp" or (conv.datos or {}).get("tipo", "cliente") != "cliente":
                return
            # Notas de voz recientes: que Angela las "oiga" igual que lo haría de verdad.
            for a in (await db.execute(select(WaMensaje).where(
                    WaMensaje.conversacion_id == conv_id, WaMensaje.tipo == "audio", WaMensaje.texto.is_(None),
                    WaMensaje.direccion == "in").order_by(WaMensaje.created_at.desc()).limit(3))).scalars().all():
                await ag.transcribir(db, a)
            at_cliente = ultimo.created_at
            m = await ag.responder(db, conv, enviar=False, sombra=True, hasta=at_cliente)
            if m is None or not (m.texto or "").strip():
                return
            u = m.uso or {}
            herramientas = {"usadas": u.get("herramientas", []), "fotos": u.get("fotos", []),
                            "paso_a_diego": u.get("paso_a_diego"), "catalogo": _catalogo_visto(u.get("trazas", [])),
                            "guardias": [x for x in u.get("trazas", []) if str(x.get("h", "")).startswith("guardia")]}
        except Exception:  # noqa: BLE001
            log.exception("SOMBRA · no se pudo redactar el borrador de %s", conv_id)
            await db.rollback()
            return
    async with AsyncSessionLocal() as db:
        await db.execute(text("""
            INSERT INTO wa.sombra (conversacion_id, mensaje_id, at_cliente, borrador, herramientas)
            VALUES (:c, :m, :a, :b, CAST(:h AS jsonb))"""),
            {"c": conv_id, "m": msj_id, "a": at_cliente, "b": m.texto[:4000],
             "h": json.dumps(herramientas, ensure_ascii=False, default=str)})
        await db.commit()
    log.info("SOMBRA · borrador para %s", conv_id)


def _catalogo_visto(trazas: list[dict]) -> list[str]:
    """Lo que Angela consultó en el catálogo: datos reales de la tienda, no inventos."""
    vistos: list[str] = []
    for x in trazas:
        try:
            j = json.loads(x.get("out") or "")
        except (ValueError, TypeError):
            continue
        if not isinstance(j, dict):
            continue
        items = [j["original"]] if isinstance(j.get("original"), dict) else []
        for k in ("productos", "alternativas"):
            items += [i for i in (j.get(k) or []) if isinstance(i, dict)]
        for i in items:
            linea = f"{i.get('nombre')} · {i.get('precio')} · {i.get('existencia', '')}".strip(" ·")
            if i.get("nombre") and linea not in vistos:
                vistos.append(linea)
    return vistos[:25]


PROMPT_COMPARAR = """Comparas dos respuestas a un mismo cliente de *Bigotes y Paticas* (tienda de mascotas en Dosquebradas). La REAL la escribió Angela, la persona que atiende el celular de la tienda (a veces la escribe Diego, el dueño): conoce la tienda y a sus clientes. La otra es la que habría enviado el AGENTE (que también se llama Angela y debe llegar a ser una copia exacta de la Angela real); esa NO se envió.
Hoy es {hoy}.

Decide:
- "veredicto": "igual" (dicen lo mismo en lo importante: mismo producto, precio, decisión), "parecida" (mismo rumbo con diferencias menores) o "distinta" (otra decisión, otro producto, otro precio, o una dice algo que la otra no).
- "mejor": "diego" (= la respuesta REAL), "angela" (= el agente) o "empate", pensando en vender y atender bien SIN inventar.
- "error_angela": si el agente se habría equivocado (precio o producto distinto al real, prometer algo que la tienda no prometió, decir algo falso, sonar a robot, no responder lo que preguntaron), dilo concreto. Si no, "".
- "leccion": una regla corta y reutilizable para que el agente conteste EXACTAMENTE como la Angela real la próxima vez (sus palabras, su largo, su tono, qué ofrece, qué pregunta). Sin precios ni existencias (cambian). Si no hay nada que aprender, "".
La persona real a veces responde con acciones fuera del chat (manda el domicilio, llama): júzgalo por lo que se ve.

MUY IMPORTANTE:
- Lo que aparece en "LO QUE EL AGENTE VIO EN EL CATÁLOGO" es real (productos, precios y existencias del sistema de la tienda). Usar esos datos NO es inventar.
- Si la respuesta real dio un precio o un producto distinto al del catálogo, eso NO es error del agente: anótalo en "catalogo_vs_diego" (ej.: "En el chat se dijo $75.000 y el catálogo tiene la Arena Calabaza 25 kg a $72.500") para que revisen el catálogo.
- La lección no puede contradecir las REGLAS DE DIEGO de abajo (por ejemplo, nunca decir "agotado" ni mencionar "el equipo"; primera persona: "déjame lo reviso y ya te confirmo"). Si lo que hizo la persona real choca con una de esas reglas, no lo conviertas en lección.
- Sin precios ni existencias en la lección (cambian).

REGLAS DE DIEGO VIGENTES:
{reglas}

Responde SOLO con JSON: {{"veredicto": "...", "mejor": "...", "error_angela": "...", "leccion": "...", "catalogo_vs_diego": "..."}}"""


def _txt(m: WaMensaje) -> str:
    desc = (m.media or {}).get("descripcion")
    if m.tipo in ("image", "sticker"):
        return f"[{'foto' if m.tipo == 'image' else 'sticker'}: {desc or 'sin leer'}]" + (f" {m.texto}" if m.texto else "")
    if m.tipo == "audio":
        return f"[nota de voz] {m.texto or ''}"
    return m.texto or f"[{m.tipo}]"


async def comparar_pendientes(limite: int = 30) -> dict:
    """Compara los borradores cuyo momento ya pasó. Lo llama el barrido cada 10 min."""
    from app.services import uso_ia
    from app.services.agente_whatsapp import _cliente_claude
    from app.services.claude import a_json

    r = {"comparados": 0, "sin_respuesta": 0, "reemplazados": 0}
    ahora = datetime.now(_tz())
    async with AsyncSessionLocal() as db:
        filas = (await db.execute(text("""
            SELECT id, conversacion_id, at_cliente, borrador, herramientas FROM wa.sombra
            WHERE veredicto IS NULL ORDER BY at_cliente LIMIT :l"""), {"l": limite})).mappings().all()
    for f in filas:
        async with AsyncSessionLocal() as db:
            try:
                despues = (await db.execute(select(WaMensaje).where(
                    WaMensaje.conversacion_id == f["conversacion_id"], WaMensaje.created_at > f["at_cliente"],
                    WaMensaje.tipo != "reaction").order_by(WaMensaje.created_at).limit(40))).scalars().all()
                reales, cerrado = [], False
                for m in despues:
                    if m.direccion == "in":
                        if reales:
                            cerrado = True
                            break
                        continue  # el cliente siguió escribiendo antes de que Diego contestara
                    if m.autor in ("diego", "admin"):
                        reales.append(m)
                # ¿hay un borrador más nuevo para el mismo momento (el cliente escribió más antes de Diego)?
                primero_real = reales[0].created_at if reales else ahora
                mas_nuevo = (await db.execute(text("""
                    SELECT 1 FROM wa.sombra WHERE conversacion_id = :c AND at_cliente > :a AND at_cliente < :p LIMIT 1"""),
                    {"c": f["conversacion_id"], "a": f["at_cliente"], "p": primero_real})).first()
                if mas_nuevo:
                    await db.execute(text("UPDATE wa.sombra SET veredicto = 'reemplazado', comparado_at = now() WHERE id = :i"),
                                     {"i": f["id"]})
                    await db.commit()
                    r["reemplazados"] += 1
                    continue
                if not reales:
                    if ahora - f["at_cliente"] > timedelta(hours=24):
                        await db.execute(text("""UPDATE wa.sombra SET veredicto = 'sin_respuesta', mejor = 'angela',
                            comparado_at = now() WHERE id = :i"""), {"i": f["id"]})
                        await db.commit()
                        r["sin_respuesta"] += 1
                    continue
                if not cerrado and ahora - reales[-1].created_at < timedelta(minutes=15):
                    continue  # Diego sigue contestando: se espera a que termine
                antes = list(reversed((await db.execute(select(WaMensaje).where(
                    WaMensaje.conversacion_id == f["conversacion_id"], WaMensaje.created_at <= f["at_cliente"],
                    WaMensaje.tipo != "reaction").order_by(WaMensaje.created_at.desc()).limit(12))).scalars().all()))
                contexto = "\n".join(("CLIENTE: " if m.direccion == "in" else "TIENDA: ") + _txt(m) for m in antes)
                h = f["herramientas"] or {}
                extra = []
                if h.get("fotos"):
                    extra.append(f"(Angela también habría mandado {len(h['fotos'])} foto(s) de productos)")
                if h.get("paso_a_diego"):
                    extra.append(f"(El agente habría pasado el chat a la persona real: {h['paso_a_diego']})")
                if h.get("catalogo"):
                    extra.append("LO QUE EL AGENTE VIO EN EL CATÁLOGO (real):\n" + "\n".join(f"- {c}" for c in h["catalogo"]))
                real = "\n".join(_txt(m) for m in reales)
                entrada = (f"CHAT HASTA ESE MOMENTO:\n{contexto}\n\nRESPUESTA REAL (Angela, la persona):\n{real}\n\n"
                           f"RESPUESTA QUE HABRÍA DADO EL AGENTE:\n{f['borrador']}\n" + "\n".join(extra))
                resp = await _cliente_claude().messages.create(
                    model=MODELO, max_tokens=3000, thinking={"type": "adaptive"}, output_config={"effort": "low"},
                    system=PROMPT_COMPARAR.format(hoy=f"{ahora:%A %d/%m/%Y}", reglas=await _reglas_clave(db)),
                    messages=[{"role": "user", "content": entrada}])
                await uso_ia.anotar("sombra_comparar", MODELO, resp.usage, f["conversacion_id"])
                j = a_json("".join(b.text for b in resp.content if b.type == "text"))
                await db.execute(text("""
                    UPDATE wa.sombra SET respuesta_real = :r, at_real = :ar, veredicto = :v, mejor = :m,
                        error_angela = :e, leccion = :l, catalogo_vs_diego = :cd, comparado_at = now() WHERE id = :i"""),
                    {"r": real[:4000], "ar": reales[0].created_at,
                     "v": j.get("veredicto") if j.get("veredicto") in ("igual", "parecida", "distinta") else "distinta",
                     "m": j.get("mejor") if j.get("mejor") in ("angela", "diego", "empate") else "diego",
                     "e": (j.get("error_angela") or "")[:600] or None, "l": (j.get("leccion") or "")[:600] or None,
                     "cd": (j.get("catalogo_vs_diego") or "")[:600] or None,
                     "i": f["id"]})
                await db.commit()
                r["comparados"] += 1
            except Exception:  # noqa: BLE001
                log.exception("SOMBRA · no se pudo comparar %s", f["id"])
                await db.rollback()
    return r


async def _reglas_clave(db) -> str:
    from app.services.agente_whatsapp import _reglas

    return ("- Nunca decir \"agotado\": se ofrece por encargo.\n- Nunca mencionar \"el equipo\", \"tu caso\" ni a Diego: "
            "primera persona (\"déjame lo reviso y ya te confirmo\").\n- Vacunación: no decir sí ni no, se pasa a Diego.\n"
            + await _reglas(db))


async def para_la_esponja(db, desde: datetime) -> str:
    """Las diferencias de la última hora, como ejemplos para que la esponja proponga reglas."""
    filas = (await db.execute(text("""
        SELECT borrador, respuesta_real, error_angela, leccion FROM wa.sombra
        WHERE comparado_at > :d AND veredicto IN ('parecida', 'distinta') AND respuesta_real IS NOT NULL
        ORDER BY comparado_at LIMIT 25"""), {"d": desde})).all()
    if not filas:
        return ""
    partes = ["\n\n--- COMPARACIONES DEL MODO SOMBRA (lo que el agente habría dicho vs. lo que contestó la Angela real) ---"]
    for b, real, err, lec in filas:
        partes.append(f"EL AGENTE HABRÍA DICHO: {b[:600]}\nLA ANGELA REAL CONTESTÓ: {real[:600]}"
                      + (f"\nERROR DEL AGENTE: {err}" if err else "") + (f"\nLECCIÓN: {lec}" if lec else ""))
    return "\n\n".join(partes)


async def entrenar_con_historial(dias: int = 7, limite: int = 150) -> dict:
    """Entrenamiento hacia atrás: en los chats que ya pasaron, cada momento en que un
    cliente escribió y Diego contestó se vuelve una práctica para Angela (borrador en
    silencio + comparación). Así aprende de todo lo que ya está, sin esperar chats nuevos."""
    from app.services import agente_whatsapp as ag

    async with AsyncSessionLocal() as db:
        momentos = (await db.execute(text("""
            SELECT m.id, m.conversacion_id, m.created_at FROM wa.mensajes m
            JOIN wa.conversaciones c ON c.id = m.conversacion_id
            WHERE m.direccion = 'in' AND m.created_at > now() - make_interval(days => :d)
              AND c.canal = 'whatsapp' AND coalesce(c.datos->>'tipo', 'cliente') = 'cliente'
              AND c.telefono NOT LIKE 'sim%' AND m.tipo <> 'reaction'
              -- el siguiente mensaje del chat es de Diego: este es el momento de contestar
              AND (SELECT n.autor FROM wa.mensajes n WHERE n.conversacion_id = m.conversacion_id
                     AND n.created_at > m.created_at AND n.tipo <> 'reaction'
                   ORDER BY n.created_at LIMIT 1) IN ('diego', 'admin')
              AND NOT EXISTS (SELECT 1 FROM wa.sombra s WHERE s.mensaje_id = m.id)
            ORDER BY m.created_at LIMIT :l"""), {"d": dias, "l": limite})).all()
    hechos = 0
    for mid, cid, at in momentos:
        async with AsyncSessionLocal() as db:
            try:
                conv = await db.get(WaConversacion, cid)
                r = await ag.responder(db, conv, enviar=False, sombra=True, hasta=at)
                if r is None or not (r.texto or "").strip():
                    continue
                u = r.uso or {}
                h = {"usadas": u.get("herramientas", []), "fotos": u.get("fotos", []), "paso_a_diego": u.get("paso_a_diego"),
                     "catalogo": _catalogo_visto(u.get("trazas", [])), "historial": True}
            except Exception:  # noqa: BLE001
                log.exception("SOMBRA · práctica falló en %s", mid)
                await db.rollback()
                continue
        async with AsyncSessionLocal() as db:
            await db.execute(text("""INSERT INTO wa.sombra (conversacion_id, mensaje_id, at_cliente, borrador, herramientas)
                VALUES (:c, :m, :a, :b, CAST(:h AS jsonb))"""),
                {"c": cid, "m": mid, "a": at, "b": r.texto[:4000], "h": json.dumps(h, ensure_ascii=False, default=str)})
            await db.commit()
            hechos += 1
    comparado = await comparar_pendientes(limite=hechos + 30)
    return {"momentos": len(momentos), "practicas": hechos, **comparado}
