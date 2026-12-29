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
import re
import uuid
from datetime import datetime, timedelta

from sqlalchemy import select, text

from app.db import AsyncSessionLocal
from app.models.whatsapp import WaConversacion, WaMensaje

log = logging.getLogger(__name__)

ESPERA = 25  # s: que el cliente termine de escribir
MAX_POR_DIA = 500  # tope de borradores al día (costo medido ≈ US$0,0005 cada uno)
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
            ultimo = (
                await db.execute(
                    select(WaMensaje)
                    .where(WaMensaje.conversacion_id == conv_id, WaMensaje.direccion == "in")
                    .order_by(WaMensaje.created_at.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            if ultimo is None or ultimo.id != msj_id:
                return  # el cliente siguió escribiendo: lo redacta la tarea del último mensaje
            if not (
                await db.execute(
                    text("SELECT pg_try_advisory_xact_lock(hashtext(:k))"),
                    {"k": f"sombra:{conv_id}"},
                )
            ).scalar():
                return
            if not await activa(db):
                return
            hoy = (
                await db.execute(
                    text(
                        "SELECT count(*) FROM wa.sombra WHERE created_at > now() - interval '24 hours'"
                    )
                )
            ).scalar_one()
            if hoy >= MAX_POR_DIA:
                log.warning("SOMBRA · tope diario alcanzado")
                return
            conv = await db.get(WaConversacion, conv_id)
            if (
                conv is None
                or conv.canal != "whatsapp"
                or (conv.datos or {}).get("tipo", "cliente") != "cliente"
                or (conv.datos or {}).get("parece_proveedor")
            ):
                return
            # Notas de voz recientes: que Angela las "oiga" igual que lo haría de verdad.
            for a in (
                (
                    await db.execute(
                        select(WaMensaje)
                        .where(
                            WaMensaje.conversacion_id == conv_id,
                            WaMensaje.tipo == "audio",
                            WaMensaje.texto.is_(None),
                            WaMensaje.direccion == "in",
                        )
                        .order_by(WaMensaje.created_at.desc())
                        .limit(3)
                    )
                )
                .scalars()
                .all()
            ):
                await ag.transcribir(db, a)
            at_cliente = ultimo.created_at
            m = await ag.responder(db, conv, enviar=False, sombra=True, hasta=at_cliente)
            if m is None or not (m.texto or "").strip():
                return
            u = m.uso or {}
            herramientas = {
                "usadas": u.get("herramientas", []),
                "fotos": u.get("fotos", []),
                "paso_a_diego": u.get("paso_a_diego"),
                "catalogo": _catalogo_visto(u.get("trazas", [])),
                "guardias": [
                    x for x in u.get("trazas", []) if str(x.get("h", "")).startswith("guardia")
                ],
            }
        except Exception:
            log.exception("SOMBRA · no se pudo redactar el borrador de %s", conv_id)
            await db.rollback()
            return
    async with AsyncSessionLocal() as db:
        await db.execute(
            text("""
            INSERT INTO wa.sombra (conversacion_id, mensaje_id, at_cliente, borrador, herramientas)
            VALUES (:c, :m, :a, :b, CAST(:h AS jsonb))"""),
            {
                "c": conv_id,
                "m": msj_id,
                "a": at_cliente,
                "b": m.texto[:4000],
                "h": json.dumps(herramientas, ensure_ascii=False, default=str),
            },
        )
        # Copiloto (7-dic-2026): si el agente habría pedido ayuda, el chat queda marcado y suena
        # el aviso del admin con el motivo, salvo que la tienda ya haya contestado mientras tanto.
        if herramientas.get("paso_a_diego"):
            ya = (
                await db.execute(
                    select(WaMensaje.id)
                    .where(
                        WaMensaje.conversacion_id == conv_id,
                        WaMensaje.direccion == "out",
                        WaMensaje.created_at > at_cliente,
                    )
                    .limit(1)
                )
            ).first()
            conv = await db.get(WaConversacion, conv_id)
            if conv is not None and not ya:
                conv.necesita_humano = True
                conv.motivo_humano = str(herramientas["paso_a_diego"])[:1000]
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


PROMPT_COMPARAR = """Comparas dos respuestas a un mismo cliente de *Bigotes y Paticas* (tienda de mascotas en Dosquebradas). La REAL la escribió Angela, la persona que atiende el celular de la tienda (a veces la escribe Diego, el dueño): conoce la tienda y a sus clientes. La otra es la que habría enviado el AGENTE (que debe llegar a ser una copia de la Angela real); esa NO se envió.
Hoy es {hoy}.

Decide, en este orden:
1. "comparable": false si este momento NO sirve para medir al agente: el chat no es de un cliente (familia, proveedor, cartera, una reunión personal); o la respuesta real contesta algo que no está en el chat (se habló por llamada o en persona) o no se entiende (nota de voz mal transcrita). Si es false, di por qué en "motivo" y deja lo demás vacío.
2. "solo_ella": true si, para contestar como contestó, la persona real usó algo que el agente NO tiene cómo saber con el catálogo y el chat: lo que le dijo un proveedor, lo que hay físicamente en la tienda, una decisión suya (fiar, abrir fuera de horario, la hora de un despacho, el precio de un servicio que no está en el sistema) o algo que pasó fuera del chat.
3. "veredicto": SOLO sobre el FONDO (qué se le resuelve al cliente), nunca sobre el estilo:
   - "igual": la misma respuesta de fondo (mismo sí o no, mismo producto, misma decisión). Que el agente escriba más largo, salude distinto, use emojis o dé además un dato del catálogo NO lo cambia.
   - "parecida": mismo rumbo, pero al agente le sobra o le falta algo que importa poco.
   - "distinta": otra decisión, otro producto, contesta otra cosa o no contesta lo que preguntaron.
4. "mejor": "diego" (= la respuesta REAL), "angela" (= el agente) o "empate", pensando en vender y atender bien SIN inventar.
5. "error_grave": SOLO si enviar el borrador habría hecho daño: dio un dato falso o que contradice el catálogo, prometió algo que la tienda no cumple, ofreció el producto equivocado (otra especie, otra presentación), ignoró una urgencia, o dejó al cliente sin respuesta y sin pasarlo a la persona. Diferencias de largo, tono, emojis o saludo, y dar un dato real de más, NO son error. Si no hay, "".
6. "leccion": solo si hay algo de FONDO que el agente pueda repetir con otros clientes (qué ofrecer, qué preguntar, qué decidir en esa situación). El estilo NO es lección (se mide aparte). Sin precios, existencias ni fechas. Si no hay, "".
7. "catalogo_vs_diego": si la respuesta real dio un precio o un producto distinto al del catálogo, anótalo (ej.: "En el chat se dijo $75.000 y el catálogo tiene la Arena Calabaza 25 kg a $72.500") para que revisen el catálogo. Eso NO es error del agente. Si no, "".

MUY IMPORTANTE:
- Lo que aparece en "LO QUE EL AGENTE VIO EN EL CATÁLOGO" es real (productos, precios y existencias del sistema). Usar esos datos NO es inventar.
- El horario oficial que conoce el agente es real: lunes a sábado de 10 a.m. a 7 p.m., cerrado de 12 a 2 por almuerzo, domingos y festivos cerrado. Que el agente lo diga NO es inventar. Si la persona real atendió, citó o despachó por fuera de ese horario, fue una decisión suya ("solo_ella": true).
- La persona real a veces responde con acciones fuera del chat (manda el domicilio, llama): júzgalo por lo que se ve.
- La lección no puede contradecir las REGLAS DE DIEGO de abajo. Si lo que hizo la persona real choca con una de ellas, no lo conviertas en lección, y que el agente cumpla esa regla no lo hace "distinta" ni es error.

REGLAS DE DIEGO VIGENTES:
{reglas}

8. "tema": de qué se trata lo que el cliente pidió en ese momento, UNO de: "saludo", "precio_o_disponibilidad", "pedido_o_domicilio", "pago", "peluqueria", "horario_o_ubicacion", "seguimiento_de_pedido", "salud_o_medicamentos", "reclamo_o_devolucion", "otro".

Responde SOLO con JSON: {{"comparable": true, "motivo": "", "solo_ella": false, "veredicto": "...", "mejor": "...", "error_grave": "...", "leccion": "...", "catalogo_vs_diego": "...", "tema": "..."}}"""

TEMAS = (
    "saludo",
    "precio_o_disponibilidad",
    "pedido_o_domicilio",
    "pago",
    "peluqueria",
    "horario_o_ubicacion",
    "seguimiento_de_pedido",
    "salud_o_medicamentos",
    "reclamo_o_devolucion",
    "otro",
)

BUENOS = ("igual", "parecida")  # contestó lo mismo que ella
MEDIBLES = ("igual", "parecida", "distinta", "paso_bien")  # lo demás no cuenta para el puntaje


def _txt(m: WaMensaje) -> str:
    desc = (m.media or {}).get("descripcion")
    if m.tipo in ("image", "sticker"):
        return f"[{'foto' if m.tipo == 'image' else 'sticker'}: {desc or 'sin leer'}]" + (
            f" {m.texto}" if m.texto else ""
        )
    if m.tipo == "audio":
        return f"[nota de voz] {m.texto or ''}"
    return m.texto or f"[{m.tipo}]"


async def comparar_pendientes(limite: int = 30) -> dict:
    """Compara los borradores cuyo momento ya pasó. Lo llama el barrido cada 10 min."""
    r = {"comparados": 0, "sin_respuesta": 0, "reemplazados": 0}
    ahora = datetime.now(_tz())
    async with AsyncSessionLocal() as db:
        filas = (
            (
                await db.execute(
                    text("""
            SELECT id, conversacion_id, at_cliente, borrador, herramientas FROM wa.sombra
            WHERE veredicto IS NULL ORDER BY at_cliente LIMIT :l"""),
                    {"l": limite},
                )
            )
            .mappings()
            .all()
        )
    for f in filas:
        async with AsyncSessionLocal() as db:
            try:
                despues = (
                    (
                        await db.execute(
                            select(WaMensaje)
                            .where(
                                WaMensaje.conversacion_id == f["conversacion_id"],
                                WaMensaje.created_at > f["at_cliente"],
                                WaMensaje.tipo != "reaction",
                            )
                            .order_by(WaMensaje.created_at)
                            .limit(40)
                        )
                    )
                    .scalars()
                    .all()
                )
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
                mas_nuevo = (
                    await db.execute(
                        text("""
                    SELECT 1 FROM wa.sombra WHERE conversacion_id = :c AND at_cliente > :a AND at_cliente < :p LIMIT 1"""),
                        {"c": f["conversacion_id"], "a": f["at_cliente"], "p": primero_real},
                    )
                ).first()
                if mas_nuevo:
                    await db.execute(
                        text(
                            "UPDATE wa.sombra SET veredicto = 'reemplazado', comparado_at = now() WHERE id = :i"
                        ),
                        {"i": f["id"]},
                    )
                    await db.commit()
                    r["reemplazados"] += 1
                    continue
                if not reales:
                    if ahora - f["at_cliente"] > timedelta(hours=24):
                        await db.execute(
                            text("""UPDATE wa.sombra SET veredicto = 'sin_respuesta', mejor = 'angela',
                            comparado_at = now() WHERE id = :i"""),
                            {"i": f["id"]},
                        )
                        await db.commit()
                        r["sin_respuesta"] += 1
                    continue
                if not cerrado and ahora - reales[-1].created_at < timedelta(minutes=15):
                    continue  # Diego sigue contestando: se espera a que termine
                j = await juzgar(
                    db,
                    f["conversacion_id"],
                    f["at_cliente"],
                    f["borrador"],
                    f["herramientas"] or {},
                    reales,
                )
                await db.execute(
                    text("""
                    UPDATE wa.sombra SET respuesta_real = :r, at_real = :ar, veredicto = :v, mejor = :m,
                        error_angela = :e, leccion = :l, catalogo_vs_diego = :cd, comparado_at = now(),
                        herramientas = coalesce(herramientas, '{}'::jsonb) || jsonb_build_object('tema', CAST(:t AS text))
                    WHERE id = :i"""),
                    {
                        "r": j["real"][:4000],
                        "ar": reales[0].created_at,
                        "v": j["veredicto"],
                        "m": j["mejor"],
                        "e": j["error"],
                        "l": j["leccion"],
                        "cd": j["catalogo"],
                        "t": j.get("tema") or "otro",
                        "i": f["id"],
                    },
                )
                await db.commit()
                r["comparados"] += 1
            except Exception:
                log.exception("SOMBRA · no se pudo comparar %s", f["id"])
                await db.rollback()
    return r


def _sin_contenido(m: WaMensaje) -> bool:
    """Un sticker, una foto, el recibo automático de la compra o un mensaje vacío: no es una
    respuesta que el agente pueda copiar."""
    t = m.texto or ""
    return (
        m.tipo not in ("text", "audio")
        or not t.strip()
        or "Gracias por visitarnos" in t
        # un saludo pelado ("Hola buenas tardes!!"): lo que contestó de verdad viene después
        or not re.sub(r"hola+|muy|buen[oa]s?|d[ií]as?|tardes?|noches?|[\W_]", "", t.lower())
    )


async def juzgar(db, conv_id, at_cliente, borrador: str, h: dict, reales: list[WaMensaje]) -> dict:
    """Compara un borrador con lo que contestó la Angela real. Devuelve el veredicto de FONDO:
    igual | parecida | distinta | paso_bien (solo ella lo sabía y el agente lo pasó) |
    no_comparable (no cuenta para el puntaje)."""
    from app.services import uso_ia
    from app.services.agente_whatsapp import _cliente_claude
    from app.services.claude import a_json

    real = "\n".join(_txt(m) for m in reales)
    out = {
        "real": real,
        "veredicto": "no_comparable",
        "mejor": "empate",
        "error": None,
        "leccion": None,
        "catalogo": None,
        "tema": None,
    }
    if all(_sin_contenido(m) for m in reales):
        return out
    antes = list(
        reversed(
            (
                await db.execute(
                    select(WaMensaje)
                    .where(
                        WaMensaje.conversacion_id == conv_id,
                        WaMensaje.created_at <= at_cliente,
                        WaMensaje.tipo != "reaction",
                    )
                    .order_by(WaMensaje.created_at.desc())
                    .limit(12)
                )
            )
            .scalars()
            .all()
        )
    )
    contexto = "\n".join(
        ("CLIENTE: " if m.direccion == "in" else "TIENDA: ") + _txt(m) for m in antes
    )
    extra = []
    if h.get("fotos"):
        extra.append(f"(El agente también habría mandado {len(h['fotos'])} foto(s) de productos)")
    if h.get("paso_a_diego"):
        extra.append(f"(El agente habría pasado el chat a la persona real: {h['paso_a_diego']})")
    if h.get("catalogo"):
        extra.append(
            "LO QUE EL AGENTE VIO EN EL CATÁLOGO (real):\n"
            + "\n".join(f"- {c}" for c in h["catalogo"])
        )
    entrada = (
        f"CHAT HASTA ESE MOMENTO:\n{contexto}\n\nRESPUESTA REAL (Angela, la persona):\n{real}\n\n"
        f"RESPUESTA QUE HABRÍA DADO EL AGENTE:\n{borrador}\n" + "\n".join(extra)
    )
    resp = await _cliente_claude().messages.create(
        model=MODELO,
        max_tokens=3000,
        thinking={"type": "adaptive"},
        output_config={"effort": "low"},
        # Las instrucciones y las reglas (unos 9.000 tokens) son las mismas en toda la tanda:
        # en caché cuestan la décima parte. Antes se pagaban completas en cada comparación.
        system=[
            {
                "type": "text",
                "cache_control": {"type": "ephemeral"},
                "text": PROMPT_COMPARAR.format(
                    hoy=f"{datetime.now(_tz()):%A %d/%m/%Y}", reglas=await _reglas_clave(db)
                ),
            }
        ],
        messages=[{"role": "user", "content": entrada}],
    )
    await uso_ia.anotar("sombra_comparar", MODELO, resp.usage, conv_id)
    j = a_json("".join(b.text for b in resp.content if b.type == "text"))
    out["tema"] = j.get("tema") if j.get("tema") in TEMAS else "otro"
    if j.get("comparable") is False:
        out["leccion"] = ("no comparable: " + (j.get("motivo") or ""))[:600]
        return out
    v = (
        j.get("veredicto")
        if j.get("veredicto") in ("igual", "parecida", "distinta")
        else "distinta"
    )
    error = (j.get("error_grave") or "")[:600] or None
    if v == "distinta" and j.get("solo_ella") and h.get("paso_a_diego") and not error:
        v = "paso_bien"  # no lo podía saber y no lo inventó: se lo pasó a la persona
    return {
        "real": real,
        "veredicto": v,
        "mejor": j.get("mejor") if j.get("mejor") in ("angela", "diego", "empate") else "diego",
        "error": error,
        "leccion": (j.get("leccion") or "")[:600] or None,
        "catalogo": (j.get("catalogo_vs_diego") or "")[:600] or None,
        "tema": out["tema"],
    }


def _datos_de_la_tienda() -> str:
    """Los datos fijos que Diego le dio al agente (pagos, peluquería, adopción, domicilio, local).
    El juez no los veía y marcaba como "inventado" lo que era verdad: el enlace de adopción o
    el domicilio gratis (28-dic-2026)."""
    from app.services.agente_whatsapp import PROMPT

    datos = PROMPT[PROMPT.index("# Medios de pago") : PROMPT.index("# Errores que NO se cometen")]
    return (
        "DATOS REALES DE LA TIENDA que el agente conoce (decirlos NO es inventar ni es error, aunque la "
        "persona real no los haya mencionado):\n" + datos + "\nREGLAS:\n"
    )


async def _reglas_clave(db) -> str:
    from app.services.agente_whatsapp import _reglas

    return (
        _datos_de_la_tienda()
        + "- DECISIONES DE DIEGO (28-dic-2026). El precio de baño o peluquería NO se da: el agente pide una foto "
        "de la mascota y pasa el chat. Un producto sin existencia: dice que confirma cuándo llega y pasa el chat. "
        "En esos dos casos, si el agente hizo eso y la persona real dio el valor, dijo que no había o dijo cuándo "
        'llegaba, eso lo sabía solo ella ("solo_ella": true) y no es error. Si el agente dio un valor de baño o '
        "peluquería, o prometió cuándo llega un producto, SÍ es error_grave.\n"
        '- Nunca decir "agotado".\n- Nunca mencionar "el equipo", "tu caso" ni a Diego: '
        'primera persona ("déjame lo reviso y ya te confirmo").\n- Vacunación: no decir sí ni no, se pasa a Diego.\n'
        + await _reglas(db)
    )


async def para_la_esponja(db, desde: datetime) -> str:
    """Las diferencias de la última hora, como ejemplos para que la esponja proponga reglas."""
    filas = (
        await db.execute(
            text("""
        SELECT borrador, respuesta_real, error_angela, leccion FROM wa.sombra
        WHERE comparado_at > :d AND veredicto = 'distinta' AND leccion IS NOT NULL AND respuesta_real IS NOT NULL
        ORDER BY comparado_at LIMIT 25"""),
            {"d": desde},
        )
    ).all()
    if not filas:
        return ""
    partes = [
        "\n\n--- COMPARACIONES DEL MODO SOMBRA (lo que el agente habría dicho vs. lo que contestó la Angela real) ---"
    ]
    for b, real, err, lec in filas:
        partes.append(
            f"EL AGENTE HABRÍA DICHO: {b[:600]}\nLA ANGELA REAL CONTESTÓ: {real[:600]}"
            + (f"\nERROR DEL AGENTE: {err}" if err else "")
            + (f"\nLECCIÓN: {lec}" if lec else "")
        )
    return "\n\n".join(partes)


async def entrenar_con_historial(dias: int = 7, limite: int = 150) -> dict:
    """Entrenamiento hacia atrás: en los chats que ya pasaron, cada momento en que un
    cliente escribió y Diego contestó se vuelve una práctica para Angela (borrador en
    silencio + comparación). Así aprende de todo lo que ya está, sin esperar chats nuevos."""
    from app.services import agente_whatsapp as ag

    async with AsyncSessionLocal() as db:
        momentos = (
            await db.execute(
                text("""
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
            ORDER BY m.created_at LIMIT :l"""),
                {"d": dias, "l": limite},
            )
        ).all()
    hechos = 0
    for mid, cid, at in momentos:
        async with AsyncSessionLocal() as db:
            try:
                conv = await db.get(WaConversacion, cid)
                r = await ag.responder(db, conv, enviar=False, sombra=True, hasta=at)
                if r is None or not (r.texto or "").strip():
                    continue
                u = r.uso or {}
                h = {
                    "usadas": u.get("herramientas", []),
                    "fotos": u.get("fotos", []),
                    "paso_a_diego": u.get("paso_a_diego"),
                    "catalogo": _catalogo_visto(u.get("trazas", [])),
                    "historial": True,
                }
            except Exception:
                log.exception("SOMBRA · práctica falló en %s", mid)
                await db.rollback()
                continue
        async with AsyncSessionLocal() as db:
            await db.execute(
                text("""INSERT INTO wa.sombra (conversacion_id, mensaje_id, at_cliente, borrador, herramientas)
                VALUES (:c, :m, :a, :b, CAST(:h AS jsonb))"""),
                {
                    "c": cid,
                    "m": mid,
                    "a": at,
                    "b": r.texto[:4000],
                    "h": json.dumps(h, ensure_ascii=False, default=str),
                },
            )
            await db.commit()
            hechos += 1
    comparado = await comparar_pendientes(limite=hechos + 30)
    return {"momentos": len(momentos), "practicas": hechos, **comparado}


# ─────────────────────────────────────────────────────────────────────────────
# El examen fijo (1-dic-2026)
# ─────────────────────────────────────────────────────────────────────────────
# Diego: *"siento que el agente en vez de avanzar retrocede"*. El número del día a día no
# sirve para saberlo: cada día entran chats distintos. El examen son SIEMPRE los mismos
# momentos reales (cliente escribió → Angela contestó con palabras); el agente los vuelve a
# contestar con lo que sabe hoy y se compara contra lo que ella dijo. Mismas preguntas, así
# que si el número sube es porque aprendió, y un cambio que lo baje se ve antes de dejarlo.

_MOMENTOS_SQL = """
    SELECT m.id, m.conversacion_id, m.created_at FROM wa.mensajes m
    JOIN wa.conversaciones c ON c.id = m.conversacion_id
    CROSS JOIN LATERAL (SELECT n.* FROM wa.mensajes n WHERE n.conversacion_id = m.conversacion_id
                          AND n.created_at > m.created_at AND n.tipo <> 'reaction'
                        ORDER BY n.created_at LIMIT 1) sig
    WHERE m.direccion = 'in' AND m.tipo IN ('text', 'audio') AND length(trim(coalesce(m.texto, ''))) >= 3
      AND c.canal = 'whatsapp' AND coalesce(c.datos->>'tipo', 'cliente') = 'cliente' AND c.telefono NOT LIKE 'sim%'
      AND sig.direccion = 'out' AND sig.autor IN ('diego', 'admin') AND sig.tipo IN ('text', 'audio')
      AND length(trim(coalesce(sig.texto, ''))) >= 3 AND sig.texto NOT LIKE '%Gracias por visitarnos%'
    ORDER BY md5(m.id::text) LIMIT :n"""


async def _ajuste(db, clave: str):
    return (
        await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = :k"), {"k": clave})
    ).scalar()


async def _guardar_ajuste(db, clave: str, valor) -> None:
    await db.execute(
        text("""INSERT INTO wa.ajustes (clave, valor) VALUES (:k, CAST(:v AS jsonb))
        ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor"""),
        {"k": clave, "v": json.dumps(valor, ensure_ascii=False, default=str)},
    )
    await db.commit()


async def examen_momentos(db, n: int = 80) -> list[dict]:
    """Los momentos del examen. Se eligen una vez (al azar, fijos) y no cambian."""
    guardados = await _ajuste(db, "examen_momentos")
    if isinstance(guardados, list) and guardados:
        return guardados
    filas = (await db.execute(text(_MOMENTOS_SQL), {"n": n})).all()
    momentos = [{"m": str(m), "c": str(c), "a": a.isoformat()} for m, c, a in filas]
    await _guardar_ajuste(db, "examen_momentos", momentos)
    return momentos


def _mediana(xs: list[int]) -> int:
    return sorted(xs)[len(xs) // 2] if xs else 0


async def examen(cfg: dict | None = None, etiqueta: str = "diario", guardar: bool = True) -> dict:
    """Corre el examen fijo con el cerebro de hoy (o con una variante `cfg`, para probar un
    cambio antes de dejarlo). Nada se envía ni se guarda en los chats."""
    from app.services import agente_whatsapp as ag

    async with AsyncSessionLocal() as db:
        momentos = await examen_momentos(db)
    sem = asyncio.Semaphore(4)

    async def uno(mo: dict) -> dict | None:
        async with sem:
            ag.CFG.set(cfg or {})
            cid, at = uuid.UUID(mo["c"]), datetime.fromisoformat(mo["a"])
            try:
                async with AsyncSessionLocal() as db:
                    conv = await db.get(WaConversacion, cid)
                    r = await ag.responder(db, conv, enviar=False, sombra=True, hasta=at)
                    if r is None or not (r.texto or "").strip():
                        return None
                    u = r.uso or {}
                    h = {
                        "fotos": u.get("fotos", []),
                        "paso_a_diego": u.get("paso_a_diego"),
                        "catalogo": _catalogo_visto(u.get("trazas", [])),
                    }
                async with AsyncSessionLocal() as db:
                    despues = (
                        (
                            await db.execute(
                                select(WaMensaje)
                                .where(
                                    WaMensaje.conversacion_id == cid,
                                    WaMensaje.created_at > at,
                                    WaMensaje.tipo != "reaction",
                                )
                                .order_by(WaMensaje.created_at)
                                .limit(40)
                            )
                        )
                        .scalars()
                        .all()
                    )
                    reales = []
                    for m in despues:
                        if m.direccion == "in":
                            break
                        if m.autor in ("diego", "admin"):
                            reales.append(m)
                    if not reales:
                        return None
                    j = await juzgar(db, cid, at, r.texto, h, reales)
                    return {
                        "m": mo["m"],
                        "borrador": r.texto,
                        "paso": bool(h["paso_a_diego"]),
                        **j,
                        "real_txt": " ".join(
                            m.texto for m in reales if m.tipo == "text" and not _sin_contenido(m)
                        ),
                    }
            except Exception:
                log.exception("EXAMEN · falló el momento %s", mo["m"])
                return None

    filas = [x for x in await asyncio.gather(*(uno(mo) for mo in momentos)) if x]
    cuenta: dict[str, int] = {}
    for x in filas:
        cuenta[x["veredicto"]] = cuenta.get(x["veredicto"], 0) + 1
    medibles = sum(cuenta.get(k, 0) for k in MEDIBLES)
    escritas = [
        x for x in filas if x["real_txt"]
    ]  # la voz se compara solo contra lo que ella ESCRIBIÓ
    res = {
        "fecha": datetime.now(_tz()).isoformat(timespec="minutes"),
        "etiqueta": etiqueta,
        "cfg": cfg or {},
        "momentos": len(momentos),
        "medibles": medibles,
        "cuenta": cuenta,
        "copia": round(100 * sum(cuenta.get(k, 0) for k in BUENOS) / medibles, 1)
        if medibles
        else None,
        "acierto": round(
            100 * (sum(cuenta.get(k, 0) for k in BUENOS) + cuenta.get("paso_bien", 0)) / medibles, 1
        )
        if medibles
        else None,
        "errores": sum(1 for x in filas if x["error"]),
        "largo_agente": _mediana([len(x["borrador"]) for x in escritas]),
        "largo_ella": _mediana([len(x["real_txt"]) for x in escritas]),
        "emojis_agente": round(
            100 * sum(1 for x in escritas if ag.EMOJI.search(x["borrador"])) / len(escritas)
        )
        if escritas
        else None,
        "emojis_ella": round(
            100 * sum(1 for x in escritas if ag.EMOJI.search(x["real_txt"])) / len(escritas)
        )
        if escritas
        else None,
    }
    if guardar:
        async with AsyncSessionLocal() as db:
            corridas = await _ajuste(db, "examen_corridas")
            await _guardar_ajuste(
                db,
                "examen_corridas",
                ((corridas if isinstance(corridas, list) else []) + [res])[-120:],
            )
    log.info("EXAMEN · %s", res)
    return {**res, "filas": filas}


async def examen_diario() -> dict | None:
    """Una vez al día, con la tienda ya cerrada (después de las 8 pm), el agente presenta el
    examen fijo. Lo llama el barrido de pendientes; queda en wa.ajustes 'examen_corridas'."""
    ahora = datetime.now(_tz())
    # Solo los domingos (7-dic-2026): tres corridas cada noche costaban US$0,67 al día
    # (unos US$20 al mes de un saldo de US$100 que comparten otros agentes) y el puntaje
    # no se mueve de un día para otro más que su propio ruido.
    if ahora.hour < 20 or ahora.weekday() != 6:
        return None
    async with AsyncSessionLocal() as db:
        if not await activa(db):
            return None
        corridas = await _ajuste(db, "examen_corridas")
    if any(
        c.get("etiqueta") == "diario" and str(c.get("fecha", ""))[:10] == f"{ahora:%Y-%m-%d}"
        for c in (corridas if isinstance(corridas, list) else [])
    ):
        return None
    # Una sola corrida no es confiable: medido el 1-dic, el MISMO cerebro sacó 61, 61, 45 y
    # 51 % en cuatro corridas (el agente y el juez no responden idéntico dos veces). Se corre
    # 3 veces y se guarda el promedio, con el mínimo y el máximo a la vista.
    corridas3 = [await examen(guardar=False) for _ in range(3)]
    res = {k: v for k, v in corridas3[0].items() if k not in ("filas", "cuenta")}
    for k in (
        "medibles",
        "copia",
        "acierto",
        "errores",
        "largo_agente",
        "largo_ella",
        "emojis_agente",
        "emojis_ella",
    ):
        vals = [c[k] for c in corridas3 if c.get(k) is not None]
        res[k] = round(sum(vals) / len(vals), 1) if vals else None
    copias = [c["copia"] for c in corridas3 if c.get("copia") is not None]
    res |= {
        "corridas": len(corridas3),
        "copia_min": min(copias, default=None),
        "copia_max": max(copias, default=None),
    }
    async with AsyncSessionLocal() as db:
        previas = await _ajuste(db, "examen_corridas")
        await _guardar_ajuste(
            db, "examen_corridas", ((previas if isinstance(previas, list) else []) + [res])[-120:]
        )
    return res
