"""WhatsApp: el webhook de Meta y la bandeja del admin (29-nov-2026).

/v1/webhooks/whatsapp            Meta avisa aquí cada mensaje, cada estado (enviado,
                                 leído) y cada mensaje que Diego escribe DESDE EL CELULAR
                                 (coexistencia: llegan como `smb_message_echoes`).
/v1/admin/whatsapp/...           La bandeja: ver chats, contestar, tomar o soltar un
                                 chat, corregir respuestas, enseñar reglas, el simulador
                                 y el interruptor del agente.

Cuando Diego contesta desde el celular, el agente se calla en ese chat (12 h por
defecto): el chat es suyo. Desde el admin puede tomarlo del todo o soltarlo.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import uuid
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select, text, update

from app.db import AsyncSessionLocal
from app.deps import CurrentUser, DBSession, require_permission
from app.models.crm import Customer
from app.models.whatsapp import WaConversacion, WaMensaje, WaRegla
from app.services import agente_whatsapp as agente
from app.services import correcciones, sombra
from app.services import pendientes as pend
from app.services import whatsapp_cloud as wa

log = logging.getLogger(__name__)
TZ = agente.TZ

webhook = APIRouter(prefix="/webhooks/whatsapp", tags=["whatsapp"])
router = APIRouter(
    prefix="/admin/whatsapp",
    tags=["whatsapp"],
    dependencies=[Depends(require_permission("crm:write"))],
)

_tareas: set[asyncio.Task] = set()


def _lanzar(coro) -> None:
    t = asyncio.create_task(coro)
    _tareas.add(t)
    t.add_done_callback(_tareas.discard)


# ─────────────────────────────────────────────────────────────────────────────
# Webhook
# ─────────────────────────────────────────────────────────────────────────────
@webhook.get("")
async def verificar(
    modo: str = Query("", alias="hub.mode"),
    token: str = Query("", alias="hub.verify_token"),
    reto: str = Query("", alias="hub.challenge"),
):
    esperado = os.environ.get("WHATSAPP_VERIFY_TOKEN", "")
    if modo == "subscribe" and esperado and token == esperado:
        return PlainTextResponse(reto)
    raise HTTPException(403, "token inválido")


@webhook.post("")
async def recibir(request: Request):
    cuerpo = await request.body()
    if not wa.firma_valida(cuerpo, request.headers.get("x-hub-signature-256")):
        log.warning("WHATSAPP · webhook con firma inválida")
        raise HTTPException(401, "firma inválida")
    try:
        datos = json.loads(cuerpo)
    except ValueError:
        return {"ok": True}
    mi_numero = os.environ.get("WHATSAPP_PHONE_NUMBER_ID", "")
    async with AsyncSessionLocal() as db:
        for entrada in datos.get("entry", []):
            for cambio in entrada.get("changes", []):
                v = cambio.get("value") or {}
                if (v.get("metadata") or {}).get("phone_number_id") not in (None, mi_numero):
                    continue
                campo = cambio.get("field")
                try:
                    if campo == "messages":
                        await _entrantes(db, v)
                        await _estados(db, v.get("statuses") or [])
                    elif campo in (
                        "account_update",
                        "account_alerts",
                        "phone_number_quality_update",
                        "security",
                    ):
                        await _aviso_meta(db, campo, v)
                    elif campo == "smb_app_state_sync":
                        await _contactos(db, v.get("state_sync") or [])
                    elif campo == "smb_message_echoes":
                        _lanzar(_ecos_despues(v.get("message_echoes") or []))
                    await db.commit()
                except Exception:
                    # Meta reintenta si no contestamos 200; un mensaje mal formado no puede
                    # trabar los demás. Se registra y se sigue.
                    log.exception("WHATSAPP · no se pudo procesar un aviso: %s", str(v)[:800])
                    await db.rollback()
    return {"ok": True}


async def _cliente_de(db, telefono: str):
    """El cliente del sistema con ese celular, si hay UNO solo (como en las citas)."""
    if not telefono or telefono.startswith("sim"):
        return None
    tel10 = telefono[2:] if telefono.startswith("57") and len(telefono) == 12 else telefono
    digitos = func.regexp_replace(Customer.phone, r"\D", "", "g")
    filas = (
        (
            await db.execute(
                select(Customer.id)
                .where(Customer.deleted_at.is_(None), digitos.in_([tel10, telefono]))
                .limit(2)
            )
        )
        .scalars()
        .all()
    )
    return filas[0] if len(filas) == 1 else None


async def _es_proveedor(db, telefono: str) -> bool:
    """El número está en Compras → Proveedores: el agente no le contesta."""
    if not telefono or telefono.startswith(("sim", "web-", "portal-")):
        return False
    tel10 = telefono[2:] if telefono.startswith("57") and len(telefono) == 12 else telefono
    return bool(
        (
            await db.execute(
                text(
                    "SELECT 1 FROM purchasing.suppliers WHERE regexp_replace(coalesce(phone,''), '\\D', '', 'g') IN (:a, :b) LIMIT 1"
                ),
                {"a": tel10, "b": telefono},
            )
        ).first()
    )


async def _conversacion(db, telefono: str, nombre: str | None = None) -> WaConversacion:
    conv = (
        await db.execute(select(WaConversacion).where(WaConversacion.telefono == telefono))
    ).scalar_one_or_none()
    if conv is None:
        conv = WaConversacion(
            telefono=telefono,
            nombre_perfil=nombre,
            datos={},
            customer_id=await _cliente_de(db, telefono),
        )
        if await _es_proveedor(db, telefono):
            conv.datos = {"tipo": "proveedor"}
        db.add(conv)
        await db.flush()
    else:
        if nombre and not conv.nombre_perfil:
            conv.nombre_perfil = nombre
        if conv.customer_id is None:
            conv.customer_id = await _cliente_de(db, telefono)
    return conv


def _contenido(m: dict) -> tuple[str, str | None, dict | None]:
    tipo = m.get("type", "text")
    if tipo == "text":
        return tipo, (m.get("text") or {}).get("body"), None
    if tipo in ("image", "audio", "video", "document", "sticker"):
        d = m.get(tipo) or {}
        return (
            tipo,
            d.get("caption") or d.get("filename"),
            {"id": d.get("id"), "mime": d.get("mime_type")},
        )
    if tipo == "location":
        d = m.get("location") or {}
        txt = " · ".join(x for x in [d.get("name"), d.get("address")] if x)
        return tipo, txt or None, {"lat": d.get("latitude"), "lng": d.get("longitude")}
    if tipo == "interactive":
        d = m.get("interactive") or {}
        r = d.get("button_reply") or d.get("list_reply") or {}
        return "text", r.get("title"), None
    if tipo == "button":
        return "text", (m.get("button") or {}).get("text"), None
    if tipo == "reaction":
        return tipo, (m.get("reaction") or {}).get("emoji"), None
    if tipo in ("edit", "revoke"):
        # Se guarda lo que mandó Meta: sin eso no se sabe cuál mensaje borró Angela (31-dic-2026).
        return tipo, None, {"aviso": m.get(tipo), "context": m.get("context")}
    return tipo, None, None


async def _editado_o_borrado(db, m: dict) -> bool:
    """Editar o borrar un mensaje no es escribir uno nuevo: se aplica sobre el original. Antes
    entraba como mensaje y el agente contestaba dos veces (29-dic-2026)."""
    tipo = m.get("type")
    if tipo not in ("edit", "revoke"):
        return False
    d = m.get(tipo) or {}
    original = d.get("original_message_id") or (m.get("context") or {}).get("id")
    if not original:
        log.info("WHATSAPP · %s sin id del original; llegó con %s", tipo, sorted([*m, *d]))
        return True
    if tipo == "revoke":
        valores = {"estado": "borrado"}
    else:
        nuevo = d.get("message") or {}
        texto = _contenido(nuevo)[1] if nuevo else None
        if not texto:
            return True
        valores = {"texto": texto}
    await db.execute(update(WaMensaje).where(WaMensaje.wa_id == original).values(**valores))
    return True


async def _entrantes(db, v: dict) -> None:
    nombres = {
        c.get("wa_id"): (c.get("profile") or {}).get("name") for c in v.get("contacts") or []
    }
    aj = await agente.ajustes(db)
    for m in v.get("messages") or []:
        tel = agente.normalizar_telefono(m.get("from"))
        if (
            not tel
            or (
                await db.execute(select(WaMensaje.id).where(WaMensaje.wa_id == m.get("id")))
            ).first()
        ):
            continue  # Meta a veces repite el aviso
        if await _editado_o_borrado(db, m):
            continue
        conv = await _conversacion(db, tel, nombres.get(m.get("from")))
        tipo, texto, media = _contenido(m)
        if tipo == "reaction":
            continue
        if tipo == "location" and media and media.get("lat") is not None:
            conv.datos = {**(conv.datos or {}), "ubicacion": media}
        msj = WaMensaje(
            conversacion_id=conv.id,
            wa_id=m.get("id"),
            direccion="in",
            autor="cliente",
            tipo=tipo,
            texto=texto,
            media=media,
            estado="recibido",
        )
        db.add(msj)
        ahora = datetime.now(TZ)
        conv.ultimo_entrante_at = conv.ultimo_mensaje_at = ahora
        conv.no_leidos = (conv.no_leidos or 0) + 1
        await db.flush()
        es_cliente = (conv.datos or {}).get("tipo", "cliente") == "cliente"
        if (
            es_cliente
            and agente.puede_contestar(aj, tel, ahora)
            and not agente.callado(aj, conv, ahora)
        ):
            _lanzar(agente.atender(conv.id, msj.id))
        elif es_cliente:
            sombra.programar(conv.id, msj.id)  # Angela redacta en silencio lo que habría dicho
        elif tipo == "audio":
            _lanzar(
                _transcribir_luego(msj.id)
            )  # aunque el agente no conteste: la bandeja y los pendientes la leen
        pend.revisar_luego(conv.id)


async def _transcribir_luego(msj_id: uuid.UUID) -> None:
    await asyncio.sleep(3)  # que el webhook alcance a guardar el mensaje
    async with AsyncSessionLocal() as db:
        m = await db.get(WaMensaje, msj_id)
        if m is not None:
            await agente.transcribir(db, m)


async def _estados(db, estados: list[dict]) -> None:
    for s in estados:
        nuevo = s.get("status")
        if nuevo not in ("sent", "delivered", "read", "failed"):
            continue
        valores = {
            "estado": {
                "sent": "enviado",
                "delivered": "entregado",
                "read": "leido",
                "failed": "fallido",
            }[nuevo]
        }
        if nuevo == "failed":
            valores["error"] = json.dumps(s.get("errors") or [], ensure_ascii=False)[:500]
        await db.execute(
            update(WaMensaje)
            .where(WaMensaje.wa_id == s.get("id"), WaMensaje.estado != "borrado")
            .values(**valores)
        )


async def _aviso_meta(db, campo: str, v: dict) -> None:
    """Meta avisa algo sobre la cuenta o el número (desconexión, calidad, seguridad).
    Puede ser lo que anticipa perder la coexistencia: Diego tiene que verlo ya."""
    from app.api.v1.portal_notifications import notify_admins

    log.warning("WHATSAPP · aviso de Meta %s: %s", campo, str(v)[:800])
    evento = v.get("event") or v.get("current_limit") or v.get("alert_type") or ""
    info = v.get("disconnection_info") or v.get("alert_description") or v.get("ban_info") or ""
    await notify_admins(
        db,
        notif_type="whatsapp_handoff",
        title=f"⚠️ Aviso de Meta sobre el WhatsApp ({campo})",
        body=f"{evento} {info}".strip()[:400] or str(v)[:400],
        data={"aviso_meta": campo, "valor": v},
    )


async def _contactos(db, cambios: list[dict]) -> None:
    """Los nombres con que Diego guarda a los clientes en el celular (coexistencia)."""
    for x in cambios:
        ct = x.get("contact") or {}
        tel = agente.normalizar_telefono(ct.get("phone_number"))
        if not tel:
            continue
        conv = await _conversacion(db, tel)
        datos = dict(conv.datos or {})
        if x.get("action") == "remove":
            datos.pop("contacto", None)
        elif ct.get("full_name") or ct.get("first_name"):
            datos["contacto"] = (ct.get("full_name") or ct.get("first_name"))[:160]
        conv.datos = datos


async def _ecos_despues(ecos: list[dict]) -> None:
    # Se espera un poco: si el eco fuera de un mensaje que acaba de mandar el agente,
    # su id ya tiene que estar guardado y no se confunde con Diego.
    await asyncio.sleep(15)
    async with AsyncSessionLocal() as db:
        try:
            await _ecos(db, ecos)
            await db.commit()
        except Exception:
            log.exception("WHATSAPP · no se pudo guardar un eco del celular")


async def _ecos(db, ecos: list[dict]) -> None:
    """Lo que Diego escribe desde la app del celular. Se guarda y el agente se calla."""
    aj = await agente.ajustes(db)
    for e in ecos:
        tel = agente.normalizar_telefono(e.get("to"))
        if (
            not tel
            or (
                await db.execute(select(WaMensaje.id).where(WaMensaje.wa_id == e.get("id")))
            ).first()
        ):
            continue  # si el id ya está, lo mandó el agente por la API
        await _editado_o_borrado(db, e)  # se guarda igual: dice que una persona está en el chat
        conv = await _conversacion(db, tel)
        tipo, texto, media = _contenido(e)
        eco = WaMensaje(
            conversacion_id=conv.id,
            wa_id=e.get("id"),
            direccion="out",
            autor="diego",
            tipo=tipo,
            texto=texto,
            media=media,
            estado="enviado",
        )
        db.add(eco)
        ahora = datetime.now(TZ)
        conv.ultimo_mensaje_at = ahora
        conv.pausado_hasta = ahora + timedelta(hours=float(aj.get("horas_pausa") or 12))
        conv.necesita_humano = False
        await db.flush()
        if tipo == "audio":
            _lanzar(_transcribir_luego(eco.id))  # tus notas de voz también se leen
        pend.revisar_luego(conv.id)


# ─────────────────────────────────────────────────────────────────────────────
# Bandeja del admin
# ─────────────────────────────────────────────────────────────────────────────
def _conv_out(
    c: WaConversacion, cliente: str | None = None, ultimo: WaMensaje | None = None
) -> dict:
    ahora = datetime.now(TZ)
    pausado = bool(c.pausado_hasta and c.pausado_hasta > ahora)
    return {
        "id": str(c.id),
        "telefono": c.telefono,
        "nombre": (c.datos or {}).get("contacto") or cliente or c.nombre_perfil,
        "nombre_perfil": c.nombre_perfil,
        "customer_id": str(c.customer_id) if c.customer_id else None,
        "modo": c.modo,
        "pausado_hasta": c.pausado_hasta.isoformat() if pausado else None,
        "atiende": "diego" if (c.modo == "humano" or pausado) else "agente",
        "necesita_humano": c.necesita_humano,
        "motivo_humano": c.motivo_humano,
        "no_leidos": c.no_leidos,
        "ultimo_mensaje_at": c.ultimo_mensaje_at.isoformat() if c.ultimo_mensaje_at else None,
        "ultimo": (
            {"texto": (ultimo.texto or f"[{ultimo.tipo}]")[:140], "autor": ultimo.autor}
            if ultimo
            else None
        ),
        "simulador": c.telefono.startswith("sim"),
        "canal": c.canal,
        "tipo": (c.datos or {}).get("tipo", "cliente"),
        "pendiente": (c.datos or {}).get("pendiente"),
        "ventas_sin_cliente": (c.datos or {}).get("ventas_sin_cliente") or [],
    }


def _msj_out(m: WaMensaje) -> dict:
    return {
        "id": str(m.id),
        "direccion": m.direccion,
        "autor": m.autor,
        "tipo": m.tipo,
        "texto": m.texto,
        "media": m.media,
        "estado": m.estado,
        "error": m.error,
        "correccion": m.correccion,
        "corregido_por": m.corregido_por,
        "uso": m.uso,
        "created_at": m.created_at.isoformat(),
    }


@router.get("/resumen")
async def resumen(db: DBSession) -> dict:
    fila = (
        await db.execute(
            select(
                func.count().filter(WaConversacion.necesita_humano.is_(True)),
                func.coalesce(func.sum(WaConversacion.no_leidos), 0),
                func.max(WaConversacion.updated_at).filter(
                    WaConversacion.necesita_humano.is_(True)
                ),
            ).where(~WaConversacion.telefono.startswith("sim"))
        )
    ).one()
    aj = await agente.ajustes(db)
    ult = (
        (
            await db.execute(
                select(WaConversacion)
                .where(
                    WaConversacion.necesita_humano.is_(True),
                    ~WaConversacion.telefono.startswith("sim"),
                )
                .order_by(WaConversacion.updated_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if fila[0]
        else None
    )
    return {
        "pendientes": fila[0],
        "no_leidos": int(fila[1]),
        "ultimo_pendiente_at": fila[2].isoformat() if fila[2] else None,
        "ultimo_pendiente": (
            {
                "id": str(ult.id),
                "motivo": (ult.motivo_humano or "")[:300],
                "nombre": (ult.datos or {}).get("contacto") or ult.nombre_perfil or ult.telefono,
            }
            if ult
            else None
        ),
        "modo": aj["modo"],
        "conectado": wa.esta_configurado(),
        "mensajes_mes": await mensajes_del_mes(db),
        "gratis_mes": GRATIS_MES,
        "ultimo_evento": await _ultimo_evento(db),
        "por_cumplir": len(await _por_revisar(db)),
    }


async def _ultimo_evento(db) -> dict | None:
    """Lo último que hizo el agente y Diego debe saber: pasó un chat, creó un pedido o
    apartó una cita. El admin suena cuando cambia."""
    from app.models.portal import PortalNotification

    n = (
        await db.execute(
            select(PortalNotification)
            .where(
                PortalNotification.is_admin.is_(True),
                or_(
                    PortalNotification.type == "whatsapp_handoff",
                    PortalNotification.type == "loyalty",  # reclamaron un premio
                    PortalNotification.data["origen"].astext == "whatsapp",
                ),
            )
            .order_by(PortalNotification.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if not n:
        return None
    return {
        "tipo": n.type,
        "titulo": n.title,
        "cuerpo": n.body,
        "at": n.created_at.isoformat(),
        "conversacion_id": (n.data or {}).get("conversacion_id"),
    }


# Desde el 1-oct-2026 Meta cobra cada mensaje de servicio que sale por la API (agente o
# admin) después de 1.000 gratis al mes por número, y SIN método de pago deja de
# entregarlos al pasar ese tope, sin avisar. Lo que Diego escribe desde el celular no
# cuenta. Cada foto es un mensaje.
GRATIS_MES = 1000


async def mensajes_del_mes(db) -> int:
    inicio = datetime.now(TZ).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return (
        await db.execute(
            select(func.count())
            .select_from(WaMensaje)
            .where(
                WaMensaje.direccion == "out",
                WaMensaje.autor.in_(("agente", "admin")),
                WaMensaje.wa_id.is_not(None),
                WaMensaje.created_at >= inicio,
            )
        )
    ).scalar_one()


@router.get("/conversaciones")
async def conversaciones(
    db: DBSession, filtro: str = "todas", q: str = "", limite: int = 60
) -> list[dict]:
    st = select(WaConversacion, Customer.full_name).outerjoin(
        Customer, Customer.id == WaConversacion.customer_id
    )
    if filtro == "pendientes":
        st = st.where(WaConversacion.necesita_humano.is_(True))
    elif filtro == "diego":
        st = st.where(
            or_(WaConversacion.modo == "humano", WaConversacion.pausado_hasta > datetime.now(TZ))
        )
    elif filtro == "simulador":
        st = st.where(WaConversacion.telefono.startswith("sim"))
    elif filtro == "contactos":
        st = st.where(WaConversacion.datos["tipo"].astext.in_(("proveedor", "equipo", "personal")))
    elif filtro == "web":
        st = st.where(WaConversacion.canal.in_(("web", "portal")))
    elif filtro == "whatsapp":
        st = st.where(WaConversacion.canal == "whatsapp")
    if filtro != "simulador":
        st = st.where(~WaConversacion.telefono.startswith("sim"))
    if q.strip():
        like = f"%{q.strip()}%"
        st = st.where(
            or_(
                WaConversacion.telefono.like(like),
                WaConversacion.nombre_perfil.ilike(like),
                WaConversacion.datos["contacto"].astext.ilike(like),
                Customer.full_name.ilike(like),
            )
        )
    filas = (
        await db.execute(
            st.order_by(
                WaConversacion.necesita_humano.desc(),
                WaConversacion.ultimo_mensaje_at.desc().nulls_last(),
            ).limit(min(limite, 200))
        )
    ).all()
    ids = [c.id for c, _ in filas]
    ultimos: dict = {}
    if ids:
        sub = (
            select(
                WaMensaje,
                func.row_number()
                .over(partition_by=WaMensaje.conversacion_id, order_by=WaMensaje.created_at.desc())
                .label("n"),
            )
            .where(WaMensaje.conversacion_id.in_(ids))
            .subquery()
        )
        from sqlalchemy.orm import aliased

        M = aliased(WaMensaje, sub)
        for m in (await db.execute(select(M).where(sub.c.n == 1))).scalars():
            ultimos[m.conversacion_id] = m
    return [_conv_out(c, n, ultimos.get(c.id)) for c, n in filas]


async def _conv_o_404(db, conv_id: uuid.UUID) -> WaConversacion:
    c = await db.get(WaConversacion, conv_id)
    if not c:
        raise HTTPException(404, "Chat no encontrado")
    return c


async def _propuesta(db, c: WaConversacion) -> dict | None:
    """Copiloto: lo que el agente contestaría AHORA en este chat. Solo si es para lo último
    que escribió el cliente y la tienda todavía no ha contestado."""
    if c.canal != "whatsapp":
        return None
    f = (
        (
            await db.execute(
                text("""
        SELECT s.id, s.borrador, s.at_cliente, s.herramientas->>'paso_a_diego' AS duda,
               coalesce(jsonb_array_length(s.herramientas->'fotos'), 0) AS fotos
        FROM wa.sombra s WHERE s.conversacion_id = :c AND s.veredicto IS NULL
          AND NOT (coalesce(s.herramientas, '{}'::jsonb) ? 'copiloto')
          AND NOT EXISTS (SELECT 1 FROM wa.mensajes m WHERE m.conversacion_id = s.conversacion_id
                          AND m.created_at > s.at_cliente AND m.tipo <> 'reaction')
        ORDER BY s.at_cliente DESC LIMIT 1"""),
                {"c": c.id},
            )
        )
        .mappings()
        .first()
    )
    return (
        {
            "id": f["id"],
            "texto": f["borrador"],
            "duda": f["duda"],
            "fotos": f["fotos"],
            "at": f["at_cliente"].isoformat(),
        }
        if f
        else None
    )


@router.get("/conversaciones/{conv_id}")
async def conversacion(conv_id: uuid.UUID, db: DBSession) -> dict:
    c = await _conv_o_404(db, conv_id)
    cliente = await db.get(Customer, c.customer_id) if c.customer_id else None
    msjs = (
        (
            await db.execute(
                select(WaMensaje)
                .where(WaMensaje.conversacion_id == c.id)
                .order_by(WaMensaje.created_at.desc())
                .limit(300)
            )
        )
        .scalars()
        .all()
    )
    if c.no_leidos:
        c.no_leidos = 0
        await db.commit()
    ventana = c.canal != "whatsapp" or bool(
        c.ultimo_entrante_at and datetime.now(TZ) - c.ultimo_entrante_at < timedelta(hours=24)
    )
    return {
        **_conv_out(c, cliente.full_name if cliente else None),
        "cliente": (
            {
                "id": str(cliente.id),
                "nombre": cliente.full_name,
                "cedula": cliente.document_id,
                "correo": cliente.email,
                "direccion": cliente.address,
            }
            if cliente
            else None
        ),
        "ventana_abierta": ventana,
        "propuesta": await _propuesta(db, c),
        "mensajes": [_msj_out(m) for m in reversed(msjs)],
        "sombras": [
            dict(x) | {"at_cliente": x["at_cliente"].isoformat()}
            for x in (
                await db.execute(
                    text("""
                SELECT id, mensaje_id::text AS mensaje_id, at_cliente, borrador, veredicto, mejor, error_angela, leccion,
                       calificacion_diego, catalogo_vs_diego FROM wa.sombra WHERE conversacion_id = :c ORDER BY at_cliente DESC LIMIT 60"""),
                    {"c": c.id},
                )
            )
            .mappings()
            .all()
        ],
    }


class TextoIn(BaseModel):
    texto: str = Field(min_length=1, max_length=4000)
    sombra_id: int | None = None  # copiloto: el borrador del agente del que salió esta respuesta


def _plano(t: str) -> str:
    return " ".join((t or "").split()).lower()


async def _anotar_copiloto(db, c: WaConversacion, payload: TextoIn, por: str) -> None:
    """Cada envío desde un borrador es la calificación de Angela: tal cual o corregido."""
    if payload.sombra_id is None:
        return
    b = (
        await db.execute(
            text("SELECT borrador FROM wa.sombra WHERE id = :i AND conversacion_id = :c"),
            {"i": payload.sombra_id, "c": c.id},
        )
    ).scalar_one_or_none()
    if b is None:
        return
    como = "tal_cual" if _plano(b) == _plano(payload.texto) else "corregido"
    await db.execute(
        text("""UPDATE wa.sombra SET herramientas = coalesce(herramientas, '{}'::jsonb)
        || jsonb_build_object('copiloto', jsonb_build_object('como', CAST(:k AS text), 'por', CAST(:p AS text), 'at', now()))
        WHERE id = :i"""),
        {"k": como, "p": por, "i": payload.sombra_id},
    )


@router.post("/conversaciones/{conv_id}/responder")
async def responder_admin(
    conv_id: uuid.UUID, payload: TextoIn, db: DBSession, user: CurrentUser
) -> dict:
    """Diego contesta desde el admin. Igual que desde el celular: el agente se calla."""
    c = await _conv_o_404(db, conv_id)
    if c.telefono.startswith("sim"):
        raise HTTPException(409, "En el simulador escribe como cliente, no como tienda.")
    if c.canal != "whatsapp":
        # Web y portal: el chat lo lee de la base. No pasa por WhatsApp ni cuenta en los 1.000.
        ahora = datetime.now(TZ)
        db.add(
            WaMensaje(
                conversacion_id=c.id,
                direccion="out",
                autor="admin",
                tipo="text",
                texto=payload.texto,
                estado="enviado",
                corregido_por=user.email,
            )
        )
        c.ultimo_mensaje_at = ahora
        c.necesita_humano = False
        if c.modo != "humano":
            c.pausado_hasta = ahora + timedelta(hours=2)
        await db.commit()
        return {"ok": True}
    if not wa.esta_configurado():
        raise HTTPException(503, "WhatsApp todavía no está conectado a la API.")
    try:
        wa_id = await wa.enviar_texto(c.telefono, payload.texto)
    except wa.WhatsAppError as exc:
        fuera = "131047" in exc.cuerpo or "24" in exc.cuerpo and "hour" in exc.cuerpo
        raise HTTPException(
            409,
            "Pasaron más de 24 horas desde el último mensaje del cliente: escríbele desde el celular."
            if fuera
            else f"WhatsApp no lo aceptó: {exc.cuerpo[:200]}",
        ) from exc
    aj = await agente.ajustes(db)
    ahora = datetime.now(TZ)
    db.add(
        WaMensaje(
            conversacion_id=c.id,
            wa_id=wa_id,
            direccion="out",
            autor="admin",
            tipo="text",
            texto=payload.texto,
            estado="enviado",
            corregido_por=user.email,
        )
    )
    c.ultimo_mensaje_at = ahora
    c.necesita_humano = False
    if c.modo != "humano":
        c.pausado_hasta = ahora + timedelta(hours=float(aj.get("horas_pausa") or 12))
    await _anotar_copiloto(db, c, payload, user.email)
    await db.commit()
    pend.revisar_luego(c.id)
    return {"ok": True}


class ModoIn(BaseModel):
    accion: str = Field(pattern="^(tomar|soltar|resuelto)$")


@router.post("/conversaciones/{conv_id}/modo")
async def cambiar_modo(conv_id: uuid.UUID, payload: ModoIn, db: DBSession) -> dict:
    c = await _conv_o_404(db, conv_id)
    if payload.accion in ("resuelto", "soltar"):
        c.datos = {**(c.datos or {}), "revisado_at": datetime.now(TZ).isoformat()}
    if payload.accion == "tomar":
        c.modo = "humano"
    elif payload.accion == "soltar":
        c.modo, c.pausado_hasta, c.necesita_humano = "agente", None, False
    else:
        c.necesita_humano = False
    await db.commit()
    return _conv_out(c)


class TipoIn(BaseModel):
    tipo: str = Field(pattern="^(cliente|proveedor|equipo|personal)$")


@router.post("/conversaciones/{conv_id}/tipo")
async def cambiar_tipo(conv_id: uuid.UUID, payload: TipoIn, db: DBSession) -> dict:
    """Cliente = lo atiende el agente. Proveedor, equipo o personal = nunca le contesta."""
    c = await _conv_o_404(db, conv_id)
    c.datos = {**(c.datos or {}), "tipo": payload.tipo}
    if payload.tipo != "cliente":
        c.necesita_humano = False
    await db.commit()
    return _conv_out(c)


class CorreccionIn(BaseModel):
    correccion: str = Field(min_length=2, max_length=2000)
    regla: str | None = Field(default=None, max_length=1000)


@router.post("/mensajes/{msj_id}/corregir")
async def corregir(
    msj_id: uuid.UUID, payload: CorreccionIn, db: DBSession, user: CurrentUser
) -> dict:
    """Diego dice cómo debió responder. Si escribe una regla, el agente la aprende ya."""
    m = await db.get(WaMensaje, msj_id)
    if not m or m.autor != "agente":
        raise HTTPException(404, "Solo se corrigen respuestas del agente")
    m.correccion = payload.correccion.strip()
    m.corregido_por = user.email
    m.corregido_at = datetime.now(TZ)
    regla = None
    if payload.regla and payload.regla.strip():
        regla = WaRegla(texto=payload.regla.strip(), origen_mensaje_id=m.id, creada_por=user.email)
        db.add(regla)
    await db.commit()
    if regla is None:  # sin regla escrita, la lección se saca de la corrección misma
        _lanzar(correcciones.revisar_chat(m.conversacion_id, en_admin=m.id))
    return {"ok": True, "regla_id": str(regla.id) if regla else None}


# ── Reglas ──────────────────────────────────────────────────────────────────
class ReglaIn(BaseModel):
    texto: str = Field(min_length=3, max_length=1000)
    activa: bool = True


@router.get("/reglas")
async def reglas(db: DBSession) -> list[dict]:
    filas = (await db.execute(select(WaRegla).order_by(WaRegla.created_at.desc()))).scalars().all()
    return [
        {
            "id": str(r.id),
            "texto": r.texto,
            "activa": r.activa,
            "creada_por": r.creada_por,
            "created_at": r.created_at.isoformat(),
        }
        for r in filas
    ]


@router.post("/reglas")
async def crear_regla(payload: ReglaIn, db: DBSession, user: CurrentUser) -> dict:
    r = WaRegla(texto=payload.texto.strip(), activa=payload.activa, creada_por=user.email)
    db.add(r)
    await db.commit()
    return {"id": str(r.id)}


@router.put("/reglas/{regla_id}")
async def editar_regla(regla_id: uuid.UUID, payload: ReglaIn, db: DBSession) -> dict:
    r = await db.get(WaRegla, regla_id)
    if not r:
        raise HTTPException(404, "Regla no encontrada")
    r.texto, r.activa = payload.texto.strip(), payload.activa
    await db.commit()
    return {"ok": True}


@router.delete("/reglas/{regla_id}")
async def borrar_regla(regla_id: uuid.UUID, db: DBSession) -> dict:
    r = await db.get(WaRegla, regla_id)
    if r:
        await db.delete(r)
        await db.commit()
    return {"ok": True}


# ── La esponja ──────────────────────────────────────────────────────────────
class AprenderIn(BaseModel):
    dias: int = Field(default=7, ge=1, le=60)


@router.post("/aprender")
async def aprender_de_la_bandeja(payload: AprenderIn, db: DBSession, user: CurrentUser) -> dict:
    texto = await agente.texto_de_la_bandeja(db, payload.dias)
    if len(texto) < 200:
        raise HTTPException(
            409, "Todavía no hay suficientes chats donde hayas contestado tú en esos días."
        )
    reglas = await agente.aprender(
        db, texto, f"aprendizaje (bandeja {payload.dias} días) · {user.email}"
    )
    return {"propuestas": reglas}


@router.post("/aprender/archivo")
async def aprender_de_archivo(request: Request, db: DBSession, user: CurrentUser) -> dict:
    """Un chat exportado desde la app (Más → Exportar chat → Sin archivos): .txt."""
    from fastapi import UploadFile

    form = await request.form()
    archivos = [v for v in form.values() if isinstance(v, UploadFile) or hasattr(v, "read")]
    if not archivos:
        raise HTTPException(422, "Sube el .txt que exporta WhatsApp.")
    texto = ""
    for f in archivos[:20]:
        crudo = await f.read()
        if len(crudo) > 5_000_000:
            raise HTTPException(413, "Archivo muy grande: exporta el chat sin archivos multimedia.")
        if (f.filename or "").lower().endswith(".zip"):
            import io
            import zipfile

            with zipfile.ZipFile(io.BytesIO(crudo)) as z:
                for n in z.namelist():
                    if n.lower().endswith(".txt"):
                        texto += "\n--- chat ---\n" + z.read(n).decode("utf-8", "ignore")
        else:
            texto += "\n--- chat ---\n" + crudo.decode("utf-8", "ignore")
    if len(texto) < 200:
        raise HTTPException(422, "El archivo casi no trae conversación.")
    reglas = await agente.aprender(db, texto, f"aprendizaje (chat exportado) · {user.email}")
    return {"propuestas": reglas}


# ── Interruptor ─────────────────────────────────────────────────────────────
class AjustesIn(BaseModel):
    modo: str = Field(pattern="^(apagado|prueba|fuera_horario|activo)$")
    modo_web: str | None = Field(default=None, pattern="^(apagado|activo)$")
    numeros_prueba: list[str] = Field(default_factory=list, max_length=20)
    horas_pausa: float = Field(default=12, ge=0.5, le=168)


@router.get("/ajustes")
async def ver_ajustes(db: DBSession) -> dict:
    return {
        **await agente.ajustes(db),
        "conectado": wa.esta_configurado(),
        "modelo": agente.MODELO,
        "mensajes_mes": await mensajes_del_mes(db),
        "gratis_mes": GRATIS_MES,
        "contactos": (
            await db.execute(
                select(func.count())
                .select_from(WaConversacion)
                .where(WaConversacion.datos.has_key("contacto"))
            )
        ).scalar_one(),
    }


@router.post("/contactos")
async def importar_contactos(request: Request, db: DBSession) -> dict:
    """Los nombres con que están guardados en el celular (28-dic-2026). Meta avisa solo de los
    contactos nuevos o editados desde que se conectó el número; los de antes entran con el
    archivo de contactos del celular (.vcf) o de Google Contactos (.csv)."""
    from app.services.contactos import leer

    form = await request.form()
    nombres: dict[str, str] = {}
    for f in [v for v in form.values() if hasattr(v, "read")][:10]:
        crudo = await f.read()
        if len(crudo) > 40_000_000:
            raise HTTPException(413, "Archivo muy grande (máximo 40 MB).")
        nombres.update(leer(crudo))
    if not nombres:
        raise HTTPException(
            422, "No encontré contactos con teléfono: sube el .vcf del celular o el .csv de Google."
        )
    con_chat = 0
    for tel, nombre in nombres.items():
        conv = await _conversacion(db, tel)
        con_chat += conv.ultimo_mensaje_at is not None
        # directo en la base: no pisa lo que otra tarea esté guardando en `datos`
        await db.execute(
            text(
                "UPDATE wa.conversaciones SET datos = coalesce(datos, '{}'::jsonb) || "
                "jsonb_build_object('contacto', CAST(:n AS text)) WHERE id = :i"
            ),
            {"n": nombre, "i": conv.id},
        )
    await db.commit()
    return {"contactos": len(nombres), "con_chat": con_chat}


@router.put("/ajustes", dependencies=[Depends(require_permission("admin"))])
async def guardar_ajustes(payload: AjustesIn, db: DBSession) -> dict:
    numeros = []
    for n in payload.numeros_prueba:
        d = agente.normalizar_telefono(n)
        if len(d) == 10 and d.startswith("3"):
            d = "57" + d
        if len(d) >= 11:
            numeros.append(d)
    pares = [
        ("modo", payload.modo),
        ("numeros_prueba", numeros),
        ("horas_pausa", payload.horas_pausa),
    ]
    if payload.modo_web:
        pares.append(("modo_web", payload.modo_web))
    for clave, valor in pares:
        await db.execute(
            text(
                "INSERT INTO wa.ajustes (clave, valor, updated_at) VALUES (:c, CAST(:v AS jsonb), now()) "
                "ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, updated_at = now()"
            ),
            {"c": clave, "v": json.dumps(valor)},
        )
    await db.commit()
    return await ver_ajustes(db)


# ── Días cerrados ───────────────────────────────────────────────────────────
class CierreIn(BaseModel):
    fecha: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    motivo: str = Field(default="Cerrado", max_length=120)
    hasta: int | None = Field(default=None, ge=11, le=18)  # sí se abre, pero solo hasta esa hora


async def _cierres(db) -> list[dict]:
    fila = (
        await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = 'dias_cerrados'"))
    ).scalar()
    return [x for x in fila or [] if isinstance(x, dict) and x.get("fecha")]


async def _guardar_cierres(db, lista: list[dict]) -> None:
    await db.execute(
        text(
            "INSERT INTO wa.ajustes (clave, valor, updated_at) VALUES ('dias_cerrados', CAST(:v AS jsonb), now()) "
            "ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, updated_at = now()"
        ),
        {"v": json.dumps(sorted(lista, key=lambda x: x["fecha"]), ensure_ascii=False)},
    )
    await db.commit()


@router.get("/calendario")
async def calendario_ver(db: DBSession) -> dict:
    from app.services import calendario as cal

    hoy = datetime.now(TZ).date()
    fest = {**cal.festivos(hoy.year), **cal.festivos(hoy.year + 1)}
    return {
        "festivos": [
            {"fecha": d.isoformat(), "nombre": n}
            for d, n in sorted(fest.items())
            if hoy <= d <= hoy + timedelta(days=200)
        ],
        "cerrados": [
            {"fecha": x["fecha"], "motivo": x.get("motivo") or "Cerrado", "hasta": x.get("hasta")}
            for x in await _cierres(db)
            if x["fecha"] >= hoy.isoformat()
        ],
        "hoy": hoy.isoformat(),
        "hoy_cerrado": await cal.motivo_cierre(db, hoy),
        "hoy_hasta": await cal.cierra_a(db, hoy),
        "proximo_abierto": (await cal.proximo_abierto(db, hoy)).isoformat(),
    }


@router.post("/calendario")
async def calendario_cerrar(payload: CierreIn, db: DBSession) -> dict:
    from datetime import date as _date

    try:
        f = _date.fromisoformat(payload.fecha)
    except ValueError as exc:
        raise HTTPException(422, "Fecha inválida") from exc
    nuevo = {"fecha": f.isoformat(), "motivo": payload.motivo.strip() or "Cerrado"}
    if payload.hasta:
        nuevo["hasta"] = payload.hasta
    desde = (datetime.now(TZ).date() - timedelta(days=7)).isoformat()
    otros = [x for x in await _cierres(db) if x["fecha"] >= desde and x["fecha"] != nuevo["fecha"]]
    await _guardar_cierres(db, [*otros, nuevo])
    return await calendario_ver(db)


@router.delete("/calendario/{fecha}")
async def calendario_abrir(fecha: str, db: DBSession) -> dict:
    await _guardar_cierres(db, [x for x in await _cierres(db) if x["fecha"] != fecha])
    return await calendario_ver(db)


# ── Simulador: entrenar sin WhatsApp y sin crear pedidos ────────────────────
class SimularIn(BaseModel):
    texto: str = Field(min_length=1, max_length=2000)
    chat: str = Field(default="1", pattern="^[a-z0-9]{1,8}$")


@router.post("/simular")
async def simular(payload: SimularIn, db: DBSession, user: CurrentUser) -> dict:
    """Escribe como si fueras un cliente. El agente responde aquí mismo: no sale nada
    por WhatsApp y `crear_pedido` solo calcula, no guarda."""
    conv = await _conversacion(db, f"sim{payload.chat}", "Simulador")
    db.add(
        WaMensaje(
            conversacion_id=conv.id,
            direccion="in",
            autor="cliente",
            tipo="text",
            texto=payload.texto,
            estado="recibido",
        )
    )
    conv.ultimo_entrante_at = conv.ultimo_mensaje_at = datetime.now(TZ)
    await db.flush()
    m = await agente.responder(db, conv, enviar=False)
    return {"conversacion_id": str(conv.id), "respuesta": _msj_out(m) if m else None}


@router.delete("/simular/{chat}")
async def reiniciar_simulador(chat: str, db: DBSession) -> dict:
    await db.execute(
        text("DELETE FROM wa.conversaciones WHERE telefono = :t"), {"t": f"sim{chat[:8]}"}
    )
    await db.commit()
    return {"ok": True}


# ── Por cumplir: lo que quedó pendiente (30-nov-2026) ───────────────────────
# Solo lee la base: no manda nada por WhatsApp ni gasta de los 1.000 del mes.
def _vencido(p: dict, ahora: datetime) -> bool:
    para = p.get("pospuesto") or p.get("para")
    if para:
        return para < ahora.date().isoformat()
    return (ahora - datetime.fromisoformat(p["desde"])) > timedelta(hours=20)


_QUE_HACER = {
    "disponibilidad": "Revisa si ya hay y confírmale.",
    "encargo": "Pídelo al proveedor y dile cuándo llega.",
    "despacho": "Despáchalo o dile a qué hora sale.",
    "precio": "Dale el precio que quedaste de confirmar.",
    "cita": "Confírmale el día y la hora.",
    "cobro": "Mándale los medios de pago o confirma el comprobante.",
    "otro": "Abre el chat y cierra lo que quedó prometido.",
}


def _prioridad(p: dict, ahora: datetime) -> tuple[int, str, str]:
    """(1 atiende ya · 2 hoy · 3 puede esperar, por qué, qué hacer). Sin IA: son reglas
    fijas sobre lo que ya leyó la IA y lo que dice el sistema, para que el orden no baile."""
    hoy, man = ahora.date().isoformat(), (ahora.date() + timedelta(days=1)).isoformat()
    horas = (ahora - datetime.fromisoformat(p["desde"])).total_seconds() / 3600
    sug = p.get("sugerencia")
    if p.get("quien") == "cliente":
        sug = sug or "Escríbele para rescatar la venta: pregúntale si todavía lo necesita."
        if p.get("pospuesto") and p["pospuesto"] > hoy:
            return 3, "lo dejaste para después", sug
        if p.get("para") and p["para"] <= hoy:
            return (
                1,
                "dijo que confirmaba para hoy"
                if p["para"] == hoy
                else "ya pasó el día en que iba a confirmar",
                sug,
            )
        if 20 <= horas <= 96:
            return 2, "buen momento para rescatar la venta (ya pasó un día)", sug
        return (
            3,
            "acaba de quedar en confirmar: dale tiempo"
            if horas < 20
            else "lleva más de 4 días sin volver",
            sug,
        )
    sug = sug or _QUE_HACER.get(p.get("tipo") or "otro", _QUE_HACER["otro"])
    if p.get("pospuesto") and p["pospuesto"] > hoy:
        return 3, "lo dejaste para mañana", sug
    if p.get("proveedor"):
        return 3, "es un proveedor, no un cliente", sug
    if pend.vigilado(p):
        return (
            3,
            "esperando a que llegue: te aviso apenas entre a la tienda",
            "No hay que hacer nada todavía.",
        )
    if p.get("listo"):
        return (
            1,
            "ya llegó a la tienda lo que espera",
            p.get("sugerencia") or "Ya llegó: escríbele y ofrécele enviárselo.",
        )
    if p.get("urgente"):
        return 1, "el cliente insistió, ya pagó o es urgente", sug
    para = p.get("pospuesto") or p.get("para")
    if para:
        if para < hoy:
            return 1, "se pasó la fecha prometida", sug
        if para == hoy:
            return 1, "es para hoy", sug
        return (2, "es para mañana", sug) if para == man else (3, "es para más adelante", sug)
    if horas > 20:
        return 1, "lleva más de un día esperando tu respuesta", sug
    return 2, "prometido hoy, sin fecha", sug


async def _por_revisar(db) -> list:
    """Lo que Angela tiene que mirar (Diego, 28-dic-2026: "que solo ponga los mensajes que le pasa
    a Angela y lo que contestó fuera de horario"): chats que el agente le pasó, los que él
    contestó, y lo anotado a mano. Sale solo cuando ella contesta o marca Revisado."""
    return (
        await db.execute(
            text("""
        SELECT c.id, coalesce(u.full_name, '') AS cliente, ent.texto AS dijo, ent.tipo AS dijo_tipo, ent.created_at AS dijo_at,
               ag.texto AS contesto, ag.created_at AS contesto_at, ag.fallo,
               c.necesita_humano AND ent.created_at > coalesce(per.at, '-infinity') AS paso
        FROM wa.conversaciones c
        LEFT JOIN crm.customers u ON u.id = c.customer_id
        LEFT JOIN LATERAL (SELECT max(m.created_at) AS at FROM wa.mensajes m WHERE m.conversacion_id = c.id
                             AND m.autor IN ('diego', 'admin')) per ON true
        LEFT JOIN LATERAL (SELECT m.texto, m.tipo, m.created_at FROM wa.mensajes m WHERE m.conversacion_id = c.id
                             AND m.direccion = 'in' AND m.tipo <> 'reaction' ORDER BY m.created_at DESC LIMIT 1) ent ON true
        LEFT JOIN LATERAL (SELECT m.texto, m.created_at, m.estado = 'fallido' AS fallo FROM wa.mensajes m
                           WHERE c.canal = 'whatsapp' AND m.conversacion_id = c.id AND m.autor = 'agente' AND m.tipo = 'text'
                             AND m.estado <> 'retenido' AND m.created_at > now() - interval '4 days'
                             AND m.created_at > coalesce(per.at, '-infinity')
                             AND m.created_at > coalesce((c.datos->>'revisado_at')::timestamptz, '-infinity')
                           ORDER BY m.created_at DESC LIMIT 1) ag ON true
        WHERE c.telefono NOT LIKE 'sim%' AND coalesce(c.datos->>'tipo', 'cliente') = 'cliente'
          AND c.ultimo_mensaje_at > now() - interval '30 days'
          AND (ag.created_at IS NOT NULL
               OR (c.necesita_humano AND ent.created_at > now() - interval '4 days'
                   AND ent.created_at > coalesce(per.at, '-infinity'))
               OR c.datos->'pendiente'->>'manual' = 'true')
        ORDER BY 9 DESC, ent.created_at""")
        )
    ).all()


@router.get("/por-revisar")
async def por_revisar(db: DBSession) -> list[dict]:
    filas = await _por_revisar(db)
    convs = {
        c.id: c
        for c in (
            await db.execute(
                select(WaConversacion).where(WaConversacion.id.in_([f.id for f in filas]))
            )
        ).scalars()
    }
    return [
        {
            **_conv_out(convs[f.id], f.cliente or None),
            "clase": "paso" if f.paso else "contesto" if f.contesto_at else "anotado",
            "dijo": (f.dijo or f"[{f.dijo_tipo}]")[:300] if f.dijo_at else None,
            "dijo_at": f.dijo_at.isoformat() if f.dijo_at else None,
            "contesto": f.contesto[:500] if f.contesto else None,
            "contesto_at": f.contesto_at.isoformat() if f.contesto_at else None,
            "fallo": bool(f.fallo),
        }
        for f in filas
    ]


@router.get("/pendientes")
async def por_cumplir(db: DBSession) -> dict:
    ahora = datetime.now(TZ)
    filas = (
        await db.execute(
            select(WaConversacion, Customer.full_name)
            .outerjoin(Customer, Customer.id == WaConversacion.customer_id)
            .where(WaConversacion.datos.has_key("pendiente"))
        )
    ).all()
    prometidos, seguimiento = [], []
    for c, nombre in filas:
        p = (c.datos or {}).get("pendiente") or {}
        if not p.get("que"):
            continue
        fila = {**_conv_out(c, nombre), "pendiente": p, "vencido": _vencido(p, ahora)}
        (seguimiento if p.get("quien") == "cliente" else prometidos).append(fila)

    def clave(f):
        return (
            not f["vencido"],
            f["pendiente"].get("pospuesto") or f["pendiente"].get("para") or "9999",
            f["pendiente"]["desde"],
        )

    prometidos.sort(key=clave)
    seguimiento.sort(key=lambda f: f["pendiente"]["desde"])

    # Te escribieron y nadie contestó: el último mensaje del chat es del cliente, hace
    # más de 10 min (el agente, si atendiera, ya habría contestado) y no es un "gracias".
    desde = ahora - timedelta(days=7)
    sub = (
        select(
            WaMensaje.conversacion_id,
            WaMensaje.direccion,
            WaMensaje.tipo,
            WaMensaje.texto,
            WaMensaje.created_at,
            func.row_number()
            .over(partition_by=WaMensaje.conversacion_id, order_by=WaMensaje.created_at.desc())
            .label("n"),
        )
        # un ❤️ o un sticker del cliente no pide respuesta; los de la tienda sí cuentan como respuesta
        .where(
            WaMensaje.created_at >= desde,
            ~((WaMensaje.direccion == "in") & WaMensaje.tipo.in_(("reaction", "sticker"))),
        )
        .subquery()
    )
    ult = (
        await db.execute(
            select(WaConversacion, Customer.full_name, sub.c.tipo, sub.c.texto, sub.c.created_at)
            .join(sub, (sub.c.conversacion_id == WaConversacion.id) & (sub.c.n == 1))
            .outerjoin(Customer, Customer.id == WaConversacion.customer_id)
            .where(
                sub.c.direccion == "in",
                sub.c.created_at < ahora - timedelta(minutes=10),
                WaConversacion.canal == "whatsapp",
                ~WaConversacion.telefono.startswith("sim"),
            )
            .order_by(sub.c.created_at)
        )
    ).all()
    sin_responder = []
    for c, nombre, tipo, texto, at in ult:
        if (c.datos or {}).get("tipo", "cliente") != "cliente":
            continue
        if ((c.datos or {}).get("pendiente") or {}).get("quien") == "tienda":
            continue  # ya sale arriba, en "Le prometiste algo"
        if tipo == "text" and pend.es_cortesia(texto or ""):
            continue
        # La IA ya leyó el chat después de ese mensaje: si había algo por contestar quedó
        # arriba como pendiente; si no, era un "ok" o un cierre. Aquí solo sale lo que
        # todavía nadie ha leído, y nunca lo de hace más de dos días (7-dic-2026: 32 de
        # los 39 "sin responder" tenían más de 48 horas).
        rev = (c.datos or {}).get("pendiente_revisado")
        if (rev and datetime.fromisoformat(rev) >= at) or ahora - at > timedelta(hours=48):
            continue
        sin_responder.append(
            {
                **_conv_out(c, nombre),
                "espera_desde": at.isoformat(),
                "texto": (texto or f"[{tipo}]")[:200],
            }
        )
    ventas = [
        {**_conv_out(c, n)}
        for c, n in (
            await db.execute(
                select(WaConversacion, Customer.full_name)
                .outerjoin(Customer, Customer.id == WaConversacion.customer_id)
                .where(WaConversacion.datos.has_key("ventas_sin_cliente"))
            )
        ).all()
        if (c.datos or {}).get("ventas_sin_cliente")
    ]
    # Una sola lista: primero lo que hay que atender ya, y dentro de cada prioridad del más
    # antiguo al más nuevo (Diego, 3-dic: "no que me queden revueltos… por prioridad y sugerencia").
    lista = []
    for f in prometidos + seguimiento:
        pr, motivo, sug = _prioridad(f["pendiente"], ahora)
        lista.append(
            {
                **f,
                "clase": "seguimiento" if f["pendiente"].get("quien") == "cliente" else "prometido",
                "prioridad": pr,
                "motivo": motivo,
                "sugerencia": sug,
                "espera_desde": f["pendiente"]["desde"],
            }
        )
    for f in sin_responder:
        horas = (ahora - datetime.fromisoformat(f["espera_desde"])).total_seconds() / 3600
        # de noche o en domingo nadie contesta: lo de anoche es para hoy, no una emergencia de 14 horas
        lista.append(
            {
                **f,
                "clase": "sin_responder",
                "prioridad": 1,
                "motivo": f"te escribió y nadie le ha contestado ({'más de un día' if horas > 24 else 'hoy' if horas < 12 else 'desde ayer'})",
                "sugerencia": "Contéstale: es una venta que está esperando.",
            }
        )
    lista.sort(key=lambda f: (f["prioridad"], datetime.fromisoformat(f["espera_desde"])))
    return {
        "prometidos": prometidos,
        "seguimiento": seguimiento,
        "sin_responder": sin_responder,
        "ventas_sin_cliente": ventas,
        "lista": lista,
    }


class PendienteIn(BaseModel):
    accion: str = Field(pattern="^(cumplido|manana|anotar|no_era)$")
    que: str | None = Field(default=None, max_length=300)
    motivo: str | None = Field(default=None, max_length=300)


@router.post("/conversaciones/{conv_id}/pendiente")
async def marcar_pendiente(
    conv_id: uuid.UUID, payload: PendienteIn, db: DBSession, user: CurrentUser
) -> dict:
    """Cumplido · Mañana · No era (la IA leyó mal) · Anotar (a la IA se le pasó).
    Todo queda en la bitácora; "no era" y "anotar" se vuelven ejemplos para la IA."""
    from sqlalchemy.orm.attributes import flag_modified

    c = await _conv_o_404(db, conv_id)
    datos = dict(c.datos or {})
    ahora = datetime.now(TZ)
    p = datos.get("pendiente")
    ctx = await pend.contexto_del_chat(db, c.id)
    if payload.accion == "anotar":
        if not (payload.que or "").strip():
            raise HTTPException(422, "Escribe qué quedó pendiente.")
        datos["pendiente"] = {
            "quien": "tienda",
            "que": payload.que.strip(),
            "para": None,
            "tipo": "otro",
            "desde": ahora.isoformat(),
            "pospuesto": None,
            "manual": True,
        }
        await pend.evento(db, c.id, "anotado", payload.que.strip(), contexto=ctx, por=user.email)
    elif not p:
        raise HTTPException(409, "Este chat no tiene nada pendiente.")
    elif payload.accion in ("cumplido", "no_era"):
        datos["pendiente_cerrado"] = {
            "que": p.get("que"),
            "at": ahora.isoformat(),
            "como": payload.accion,
        }
        datos.pop("pendiente", None)
        await pend.evento(
            db,
            c.id,
            payload.accion,
            p.get("que"),
            motivo=payload.motivo,
            contexto=ctx if payload.accion == "no_era" else None,
            por=user.email,
        )
    else:
        datos["pendiente"] = {**p, "pospuesto": (ahora.date() + timedelta(days=1)).isoformat()}
        await pend.evento(db, c.id, "manana", p.get("que"), por=user.email)
    c.datos = datos
    flag_modified(c, "datos")
    await db.commit()
    return {"ok": True, "pendiente": datos.get("pendiente")}


@router.get("/control")
async def control(db: DBSession, dias: int = 30) -> dict:
    """Cuánto gasta la IA (medido con los tokens que devuelve Anthropic) y qué tan bien
    lee los pendientes (con lo que Diego corrige)."""
    dias = max(1, min(dias, 365))
    gasto = (
        (
            await db.execute(
                text("""
        SELECT tarea, count(*) AS llamadas, sum(entrada + cache_lee + cache_escribe) AS entrada, sum(salida) AS salida,
               sum(usd) AS usd,
               sum(usd) FILTER (WHERE at >= date_trunc('day', now() AT TIME ZONE 'America/Bogota') AT TIME ZONE 'America/Bogota') AS usd_hoy,
               count(*) FILTER (WHERE at >= date_trunc('day', now() AT TIME ZONE 'America/Bogota') AT TIME ZONE 'America/Bogota') AS llamadas_hoy
        FROM wa.uso_ia WHERE at >= now() - make_interval(days => :d) GROUP BY tarea ORDER BY usd DESC"""),
                {"d": dias},
            )
        )
        .mappings()
        .all()
    )
    por_dia = (
        (
            await db.execute(
                text("""
        SELECT to_char(at AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD') AS dia, sum(usd) AS usd, count(*) AS llamadas
        FROM wa.uso_ia WHERE at >= now() - make_interval(days => :d) GROUP BY 1 ORDER BY 1"""),
                {"d": dias},
            )
        )
        .mappings()
        .all()
    )
    ev = dict(
        (
            await db.execute(
                text("""
        SELECT evento, count(*) FROM wa.pendientes_eventos WHERE at >= now() - make_interval(days => :d) GROUP BY 1"""),
                {"d": dias},
            )
        ).all()
    )
    leidos = (
        await db.execute(
            text("""
        SELECT count(*) FROM wa.conversaciones WHERE canal = 'whatsapp' AND datos ? 'pendiente_revisado'
          AND ultimo_mensaje_at >= now() - make_interval(days => :d)"""),
            {"d": dias},
        )
    ).scalar_one()
    con_ia = next((g["llamadas"] for g in gasto if g["tarea"] == "pendientes"), 0)
    sin_leer = (
        await db.execute(
            text("""
        SELECT count(*) FROM wa.conversaciones c
        WHERE c.canal = 'whatsapp' AND c.telefono NOT LIKE 'sim%'
          AND coalesce(c.datos->>'tipo', 'cliente') IN ('cliente', 'proveedor')
          AND c.ultimo_mensaje_at < now() - interval '15 minutes'
          AND c.ultimo_mensaje_at > now() - interval '3 days'
          AND (c.datos->>'pendiente_revisado' IS NULL OR c.ultimo_mensaje_at > (c.datos->>'pendiente_revisado')::timestamptz
               + interval '1 second')""")
        )
    ).scalar_one()
    audios = (
        await db.execute(
            text("""
        SELECT count(*) FILTER (WHERE texto IS NOT NULL), count(*) FROM wa.mensajes
        WHERE tipo = 'audio' AND created_at >= now() - make_interval(days => :d)"""),
            {"d": dias},
        )
    ).one()
    detectados = ev.get("detectado", 0) + ev.get("anotado", 0)
    malos = ev.get("no_era", 0) + ev.get("anotado", 0)
    return {
        "dias": dias,
        "gasto": [
            {k: (float(v) if k.startswith("usd") and v is not None else v) for k, v in g.items()}
            for g in gasto
        ],
        "usd_total": float(sum(g["usd"] or 0 for g in gasto)),
        "usd_hoy": float(sum(g["usd_hoy"] or 0 for g in gasto)),
        "por_dia": [
            {"dia": d["dia"], "usd": float(d["usd"]), "llamadas": d["llamadas"]} for d in por_dia
        ],
        "precios": "Haiku 5.5: US$0,10 entrada / US$0,50 salida por millón de tokens (hasta 100.000 de prompt). "
        "Sonnet 5.5 (solo el examen): US$2 / US$10. Tabla oficial de Anthropic, 30-nov-2026.",
        "pendientes": {
            "eventos": ev,
            "detectados": detectados,
            "errores": malos,
            "acierto": round(100 * (1 - malos / detectados), 1) if detectados else None,
            "chats_leidos": leidos,
            "lecturas_con_ia": con_ia,
            "chats_sin_leer": sin_leer,
            "audios_transcritos": audios[0],
            "audios": audios[1],
        },
    }


@router.post("/pendientes/revisar")
async def revisar_pendientes(user: CurrentUser, db: DBSession) -> dict:
    """Relee TODOS los chats de la semana y los que tienen algo abierto, transcribe las
    notas de voz y lo cruza con ventas, pedidos, citas, compras y existencias. Corre por
    detrás; el resumen queda en /pendientes/revision."""
    actual = (
        await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = 'pendientes_revision'"))
    ).scalar()
    if (
        actual
        and actual.get("estado") == "leyendo"
        and datetime.now(TZ) - datetime.fromisoformat(actual["inicio"]) < timedelta(minutes=15)
    ):
        return {"ok": True, "ya_estaba": True}
    _lanzar(pend.revisar_todos(7, forzar=True, por=user.email))
    return {"ok": True}


@router.get("/pendientes/revision")
async def ultima_revision(db: DBSession) -> dict:
    return (
        await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = 'pendientes_revision'"))
    ).scalar() or {}


# ── Jerga: cómo le dicen a los productos ────────────────────────────────────
class JergaIn(BaseModel):
    dice: str = Field(min_length=2, max_length=80)
    es: str = Field(min_length=2, max_length=200)
    conversacion_id: uuid.UUID | None = None


@router.get("/jerga")
async def ver_jerga(db: DBSession) -> list[dict]:
    return (
        await db.execute(text("SELECT valor FROM wa.ajustes WHERE clave = 'jerga'"))
    ).scalar() or []


async def _guardar_jerga(db, lista: list[dict]) -> None:
    await db.execute(
        text("""INSERT INTO wa.ajustes (clave, valor) VALUES ('jerga', CAST(:v AS jsonb))
        ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor"""),
        {"v": json.dumps(lista, ensure_ascii=False)},
    )
    await db.commit()


@router.post("/jerga")
async def ensenar_jerga(payload: JergaIn, db: DBSession, user: CurrentUser) -> list[dict]:
    """ "Las carnitas son comida húmeda Pro Plan". Si es solo para un contacto, se guarda con
    su chat. Lo usan el agente, la lectura de pendientes y la búsqueda del producto."""
    lista = [
        j
        for j in await ver_jerga(db)
        if not (
            j["dice"].lower() == payload.dice.strip().lower()
            and j.get("conversacion_id")
            == (str(payload.conversacion_id) if payload.conversacion_id else None)
        )
    ]
    lista.append(
        {
            "dice": payload.dice.strip(),
            "es": payload.es.strip(),
            "conversacion_id": str(payload.conversacion_id) if payload.conversacion_id else None,
            "por": user.email,
            "at": datetime.now(TZ).isoformat(),
        }
    )
    await _guardar_jerga(db, lista)
    if payload.conversacion_id:
        c = await db.get(WaConversacion, payload.conversacion_id)
        if c:
            await pend.evento(
                db,
                c.id,
                "anotado",
                f"jerga: «{payload.dice}» = {payload.es}",
                por=user.email,
                contexto=await pend.contexto_del_chat(db, c.id),
            )
            await db.commit()
            _lanzar(_releer(c.id))
    return lista


async def _releer(conv_id: uuid.UUID) -> None:
    async with AsyncSessionLocal() as db:
        c = await db.get(WaConversacion, conv_id)
        if c:
            await pend.revisar(db, c, forzar=True)
            await db.commit()


@router.delete("/jerga/{i}")
async def borrar_jerga(i: int, db: DBSession) -> list[dict]:
    lista = await ver_jerga(db)
    if 0 <= i < len(lista):
        lista.pop(i)
        await _guardar_jerga(db, lista)
    return lista


# ── Modo sombra ─────────────────────────────────────────────────────────────
@router.get("/sombra")
async def ver_sombra(db: DBSession, dias: int = 7, filtro: str = "todas") -> dict:
    dias = max(1, min(dias, 90))
    est = dict(
        (
            await db.execute(
                text("""
        SELECT coalesce(veredicto, 'esperando'), count(*) FROM wa.sombra
        WHERE at_cliente > now() - make_interval(days => :d) GROUP BY 1"""),
                {"d": dias},
            )
        ).all()
    )
    mejor = dict(
        (
            await db.execute(
                text("""
        SELECT mejor, count(*) FROM wa.sombra WHERE at_cliente > now() - make_interval(days => :d)
          AND veredicto IN ('igual', 'parecida', 'distinta', 'paso_bien') GROUP BY 1"""),
                {"d": dias},
            )
        ).all()
    )
    errores = (
        await db.execute(
            text("""
        SELECT count(*) FROM wa.sombra WHERE at_cliente > now() - make_interval(days => :d) AND error_angela IS NOT NULL"""),
            {"d": dias},
        )
    ).scalar_one()
    cal = dict(
        (
            await db.execute(
                text("""
        SELECT calificacion_diego, count(*) FROM wa.sombra WHERE at_cliente > now() - make_interval(days => :d)
          AND calificacion_diego IS NOT NULL GROUP BY 1"""),
                {"d": dias},
            )
        ).all()
    )
    catalogo = (
        await db.execute(
            text("""
        SELECT count(*) FROM wa.sombra WHERE at_cliente > now() - make_interval(days => :d) AND catalogo_vs_diego IS NOT NULL"""),
            {"d": dias},
        )
    ).scalar_one()
    cond = {
        "todas": "veredicto IS DISTINCT FROM 'reemplazado'",
        "catalogo": "catalogo_vs_diego IS NOT NULL",
        "distintas": "veredicto = 'distinta'",
        "errores": "error_angela IS NOT NULL",
        "sin_respuesta": "veredicto = 'sin_respuesta'",
        "esperando": "veredicto IS NULL",
    }.get(filtro, "TRUE")
    filas = (
        (
            await db.execute(
                text(f"""
        SELECT s.id, s.conversacion_id::text AS conversacion_id, s.at_cliente, s.borrador, s.herramientas, s.respuesta_real,
               s.veredicto, s.mejor, s.error_angela, s.leccion, s.calificacion_diego, s.catalogo_vs_diego,
               coalesce(c.datos->>'contacto', cu.full_name, c.nombre_perfil, c.telefono) AS nombre,
               (SELECT string_agg(coalesce(m.texto, '[' || m.tipo || ']'), ' / ' ORDER BY m.created_at)
                  FROM (SELECT * FROM wa.mensajes m2 WHERE m2.conversacion_id = s.conversacion_id AND m2.direccion = 'in'
                          AND m2.created_at <= s.at_cliente ORDER BY m2.created_at DESC LIMIT 3) m) AS cliente_dijo
        FROM wa.sombra s JOIN wa.conversaciones c ON c.id = s.conversacion_id
        LEFT JOIN crm.customers cu ON cu.id = c.customer_id
        WHERE s.at_cliente > now() - make_interval(days => :d) AND {cond}
        ORDER BY s.at_cliente DESC LIMIT 120"""),
                {"d": dias},
            )
        )
        .mappings()
        .all()
    )
    comparadas = sum(est.get(k, 0) for k in sombra.MEDIBLES)
    corridas = await sombra._ajuste(db, "examen_corridas")
    por_dia = [
        {
            "dia": d,
            "comparadas": n,
            "parecido": round(100 * p / n, 1) if n else None,
            "bien": round(100 * b / n, 1) if n else None,
        }
        for d, n, p, b in (
            await db.execute(
                text("""
        SELECT to_char(at_cliente AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD'),
               count(*) FILTER (WHERE veredicto IN ('igual', 'parecida', 'distinta', 'paso_bien')),
               count(*) FILTER (WHERE veredicto IN ('igual', 'parecida')),
               count(*) FILTER (WHERE veredicto IN ('igual', 'parecida', 'paso_bien'))
        FROM wa.sombra WHERE at_cliente > now() - make_interval(days => :d) GROUP BY 1 ORDER BY 1"""),
                {"d": max(dias, 14)},
            )
        ).all()
    ]
    return {
        "activa": await sombra.activa(db),
        "dias": dias,
        "estados": est,
        "mejor": mejor,
        "errores": errores,
        "calificaciones": cal,
        "comparadas": comparadas,
        "catalogo": catalogo,
        "por_dia": por_dia,
        "reglas_solas": (
            await db.execute(
                text(
                    "SELECT count(*) FROM wa.reglas WHERE activa AND creada_por LIKE '%aprendida sola%'"
                )
            )
        ).scalar_one(),
        "parecido": round(100 * (est.get("igual", 0) + est.get("parecida", 0)) / comparadas, 1)
        if comparadas
        else None,
        # El examen fijo: siempre los mismos momentos reales, contestados con lo que el agente sabe ese día.
        "examen": [
            {
                k: c.get(k)
                for k in (
                    "fecha",
                    "medibles",
                    "copia",
                    "acierto",
                    "errores",
                    "largo_agente",
                    "largo_ella",
                    "emojis_agente",
                    "emojis_ella",
                    "corridas",
                    "copia_min",
                    "copia_max",
                )
            }
            for c in (corridas if isinstance(corridas, list) else [])
            if c.get("etiqueta") == "diario"
        ][-30:],
        # Lo que sabe la tienda: hechos que la Angela real dijo en sus chats (sin el chat de origen).
        # Copiloto: lo que Angela envió desde un borrador, por tema. Con eso un tema se gana el
        # permiso de salir solo (todavía no sale nada solo).
        "copiloto": [
            dict(x)
            for x in (
                await db.execute(
                    text("""
            SELECT coalesce(herramientas->>'tema', 'sin clasificar') AS tema,
                   count(*) FILTER (WHERE herramientas->'copiloto'->>'como' = 'tal_cual') AS tal_cual,
                   count(*) FILTER (WHERE herramientas->'copiloto'->>'como' = 'corregido') AS corregido
            FROM wa.sombra WHERE herramientas ? 'copiloto' AND at_cliente > now() - interval '30 days'
            GROUP BY 1 ORDER BY 2 DESC, 3 DESC""")
                )
            )
            .mappings()
            .all()
        ],
        "saber": [
            {k: h.get(k) for k in ("t", "h", "f")}
            for h in (await sombra._ajuste(db, "saber") or [])
        ],
        "filas": [dict(f) | {"at_cliente": f["at_cliente"].isoformat()} for f in filas],
    }


class SaberBorrarIn(BaseModel):
    h: str


@router.post("/saber/borrar")
async def borrar_saber(payload: SaberBorrarIn, db: DBSession) -> dict:
    """Diego quita un hecho que el agente aprendió mal."""
    from app.services import sombra

    sabido = await sombra._ajuste(db, "saber") or []
    await sombra._guardar_ajuste(db, "saber", [h for h in sabido if h.get("h") != payload.h])
    await db.commit()
    return {"ok": True}


class SombraOnIn(BaseModel):
    activa: bool


@router.put("/sombra")
async def prender_sombra(payload: SombraOnIn, db: DBSession) -> dict:
    await db.execute(
        text("""INSERT INTO wa.ajustes (clave, valor) VALUES ('sombra', CAST(:v AS jsonb))
        ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor"""),
        {"v": json.dumps(payload.activa)},
    )
    await db.commit()
    return {"activa": payload.activa}


class CalificarIn(BaseModel):
    calificacion: str = Field(pattern="^(bien|mal)$")
    nota: str | None = Field(default=None, max_length=500)


@router.post("/sombra/{sid}/calificar")
async def calificar_sombra(
    sid: int, payload: CalificarIn, db: DBSession, user: CurrentUser
) -> dict:
    """Diego dice si lo que Angela habría contestado estaba bien o mal. Si estaba mal y
    escribe cómo debía ser, queda como regla propuesta (pausada) para aprobar."""
    fila = (
        await db.execute(text("SELECT borrador FROM wa.sombra WHERE id = :i"), {"i": sid})
    ).first()
    if not fila:
        raise HTTPException(404, "No existe")
    await db.execute(
        text("UPDATE wa.sombra SET calificacion_diego = :c WHERE id = :i"),
        {"c": payload.calificacion, "i": sid},
    )
    if payload.calificacion == "mal" and (payload.nota or "").strip():
        texto = await agente.nota_a_regla(db, payload.nota, fila[0])
        db.add(
            WaRegla(
                texto=texto[:1000],
                activa=True,
                creada_por=f"modo sombra (lo escribió Diego) · {user.email}"[:160],
            )
        )
    await db.commit()
    return {"ok": True}


class AsignarVentaIn(BaseModel):
    order_id: uuid.UUID


@router.post("/conversaciones/{conv_id}/asignar-venta")
async def asignar_venta(
    conv_id: uuid.UUID, payload: AsignarVentaIn, db: DBSession, user: CurrentUser
) -> dict:
    """Un clic: la venta cuyo recibo se mandó por este chat queda a nombre de este cliente."""
    from sqlalchemy.orm.attributes import flag_modified

    from app.api.v1.sales import ClienteVentaIn, asignar_cliente

    c = await _conv_o_404(db, conv_id)
    if not c.customer_id:
        raise HTTPException(409, "Este chat no está unido a un cliente del sistema.")
    r = await asignar_cliente(
        payload.order_id,
        ClienteVentaIn(
            customer_id=c.customer_id,
            motivo="Asignada desde el chat de WhatsApp (el recibo se mandó por ahí)",
        ),
        db,
        user,
    )
    c = await _conv_o_404(db, conv_id)
    datos = dict(c.datos or {})
    quedan = [v for v in datos.get("ventas_sin_cliente") or [] if v["id"] != str(payload.order_id)]
    if quedan:
        datos["ventas_sin_cliente"] = quedan
    else:
        datos.pop("ventas_sin_cliente", None)
    c.datos = datos
    flag_modified(c, "datos")
    await db.commit()
    return r
