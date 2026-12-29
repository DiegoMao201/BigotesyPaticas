"""Reglas y moderación de lo que publica la comunidad (perdidos, encontrados, adopción,
comentarios y avistamientos).

Google Play pide, para contenido publicado por usuarios: reglas que se aceptan antes de
publicar, reportar desde la app, bloquear a otro usuario y moderación de la tienda. Aquí vive
todo eso para que sos.py, rescues.py, adoption.py y community_public.py lo usen igual.
"""

from __future__ import annotations

import re
import unicodedata
import uuid
from datetime import UTC, datetime

from fastapi import HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.orm.attributes import flag_modified

from app.models.community import (
    AdoptionListing,
    CommunityBlock,
    CommunityComment,
    CommunityReport,
    RescueEvent,
    SOSEvent,
    SOSSighting,
)
from app.models.crm import Customer

# Cambia la versión cuando cambien las reglas: a todos se les vuelven a pedir.
REGLAS_VERSION = "2026-12-27"

REGLAS: list[dict] = [
    {
        "titulo": "Animales y fotos reales",
        "texto": "Publica solo mascotas perdidas, animales encontrados o en adopción, con fotos tuyas "
        "o tomadas con permiso. Nada de fotos sacadas de internet.",
    },
    {
        "titulo": "Adopción no es venta",
        "texto": 'No se vende ni se cobra por un animal, tampoco como "donación" o "gastos". '
        "Tampoco se ofrecen animales para cría.",
    },
    {
        "titulo": "Cero maltrato",
        "texto": "Nada que muestre o promueva crueldad, peleas o abandono. El maltrato animal es delito "
        "en Colombia (Ley 1774 de 2016); si ves un caso, denúncialo ante la Policía o la "
        "alcaldía y repórtalo aquí.",
    },
    {
        "titulo": "Respeto",
        "texto": "Sin insultos, amenazas, acoso, discriminación ni contenido sexual.",
    },
    {
        "titulo": "Tus datos, no los de otros",
        "texto": "Publica solo tu propio teléfono. No publiques nombres, fotos, direcciones ni "
        "documentos de otras personas.",
    },
    {
        "titulo": "Ojo con las estafas",
        "texto": "Nadie debe pedirte dinero por adelantado para devolverte tu mascota o para "
        "entregarte un animal. Si te lo piden, no pagues y repórtalo.",
    },
    {
        "titulo": "Sin publicidad",
        "texto": "Nada de anuncios, enlaces ni ventas de productos o servicios.",
    },
    {
        "titulo": "Qué hace la tienda",
        "texto": "Revisamos lo que se reporta y podemos ocultar o borrar publicaciones y suspender "
        "cuentas que incumplan. Si 3 personas distintas reportan una publicación, se oculta "
        "sola hasta que la revisemos. Puedes reportar cualquier publicación y bloquear a "
        "quien no quieras ver.",
    },
]

MOTIVOS: dict[str, str] = {
    "venta_animales": "Están vendiendo o cobrando por un animal",
    "maltrato": "Maltrato o crueldad animal",
    "fraude": "Parece una estafa (piden dinero)",
    "ofensivo": "Ofensivo, acoso o contenido sexual",
    "datos_personales": "Publica datos de otra persona",
    "spam": "Publicidad o spam",
    "no_es_mascota": "No es una mascota real o no corresponde",
    "otro": "Otro motivo",
}

UMBRAL_OCULTAR = 3
TIPOS = {"lost", "found", "adoption", "comment", "sighting"}


def ip_cliente(request: Request) -> str | None:
    """IP real: la API está detrás de Cloudflare (sin esto todos salen como el proxy)."""
    h = request.headers
    ip = h.get("cf-connecting-ip") or (h.get("x-forwarded-for") or "").split(",")[0].strip()
    return ip or (request.client.host if request.client else None)


# ── Reglas y suspensión ─────────────────────────────────────────────────────


# Insultos y contenido sexual que no se publican. Se comparan palabras completas y sin tildes.
# A propósito NO están "perra", "zorra", "cola", "gata" ni "gonorrea": en una comunidad de
# mascotas son palabras normales o enfermedades reales. Lo demás lo cubren los reportes.
_VETADAS = re.compile(
    r"\b(?:"
    r"hij(?:o|a)s? ?de ?(?:la )?(?:gran )?put[ao]s?|hijue?put\w*|jueput\w*|hpt?as?|hp|"
    r"put(?:a|o|as|os|ita|itas)|malparid\w*|mal parid[ao]s?|pirob[ao]s?|caremond\w*|carechimb\w*|"
    r"maric(?:a|as|on|ones|adas?)|mierdas?|verga|culiad\w*|mamague\w*|"
    r"porno\w*|xxx|nudes|sexo oral"
    r")\b"
)


def exigir_texto_limpio(*textos: str | None) -> None:
    """Frena lo ofensivo ANTES de publicarlo; el cliente puede corregir y volver a enviar."""
    for t in textos:
        plano = "".join(
            c
            for c in unicodedata.normalize("NFD", (t or "").lower())
            if not unicodedata.combining(c)
        )
        if _VETADAS.search(plano):
            raise HTTPException(
                422, "Tu texto tiene palabras ofensivas. Cámbialas para poder publicarlo."
            )


def acepto_reglas(cliente: Customer) -> bool:
    return ((cliente.extra or {}).get("reglas_comunidad") or {}).get("version") == REGLAS_VERSION


def suspendido(cliente: Customer) -> dict | None:
    return (cliente.extra or {}).get("comunidad_suspendida")


def exigir_puede_publicar(cliente: Customer, acepta_reglas: bool | None) -> None:
    """Antes de publicar: no suspendido y con las reglas vigentes aceptadas (si las acepta
    ahora, se guarda la fecha y la versión)."""
    if suspendido(cliente):
        raise HTTPException(
            403,
            "Tu cuenta no puede publicar en la comunidad. Si crees que es un "
            "error, escríbenos por WhatsApp al 320 687 6633.",
        )
    if acepto_reglas(cliente):
        return
    if not acepta_reglas:
        raise HTTPException(428, "Para publicar, lee y acepta las reglas de la comunidad.")
    extra = dict(cliente.extra or {})
    extra["reglas_comunidad"] = {
        "version": REGLAS_VERSION,
        "aceptadas_at": datetime.now(UTC).isoformat(),
    }
    cliente.extra = extra
    flag_modified(cliente, "extra")


# ── Bloqueos ────────────────────────────────────────────────────────────────


async def bloqueados_por(db, cliente_id: uuid.UUID | None) -> set[uuid.UUID]:
    if not cliente_id:
        return set()
    rows = await db.execute(
        select(CommunityBlock.blocked_customer_id).where(
            CommunityBlock.blocker_customer_id == cliente_id
        )
    )
    return set(rows.scalars().all())


async def me_bloqueo(db, dueno_id: uuid.UUID | None, otro_id: uuid.UUID) -> bool:
    if not dueno_id:
        return False
    return (await db.get(CommunityBlock, (dueno_id, otro_id))) is not None


# ── Publicaciones ───────────────────────────────────────────────────────────


async def publicacion(db, tipo: str, entidad_id: uuid.UUID):
    """(objeto, id del autor con cuenta o None, visible)."""
    if tipo == "lost":
        o = await db.get(SOSEvent, entidad_id)
        return o, (o.reporter_customer_id if o else None), bool(o and o.hidden_at is None)
    if tipo == "found":
        o = await db.get(RescueEvent, entidad_id)
        return o, (o.reporter_customer_id if o else None), bool(o and o.hidden_at is None)
    if tipo == "adoption":
        o = await db.get(AdoptionListing, entidad_id)
        return o, (o.reporter_customer_id if o else None), bool(o and o.hidden_at is None)
    if tipo == "comment":
        o = await db.get(CommunityComment, entidad_id)
        return o, (o.customer_id if o else None), bool(o and o.status == "visible")
    if tipo == "sighting":
        o = await db.get(SOSSighting, entidad_id)
        return o, (o.spotter_customer_id if o else None), o is not None
    return None, None, False


def ocultar(obj, motivo: str) -> None:
    if isinstance(obj, CommunityComment):
        obj.status = "hidden"
    elif hasattr(obj, "hidden_at"):
        obj.hidden_at = datetime.now(UTC)
        obj.hidden_reason = motivo[:300]


def mostrar(obj) -> None:
    if isinstance(obj, CommunityComment):
        obj.status = "visible"
    elif hasattr(obj, "hidden_at"):
        obj.hidden_at = None
        obj.hidden_reason = None


async def reportes_abiertos(db, tipo: str, entidad_id: uuid.UUID) -> int:
    return (
        await db.execute(
            select(func.count())
            .select_from(CommunityReport)
            .where(
                CommunityReport.entity_type == tipo,
                CommunityReport.entity_id == entidad_id,
                CommunityReport.status == "open",
            )
        )
    ).scalar_one()
