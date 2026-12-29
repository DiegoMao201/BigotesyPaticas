"""Los clientes del admin llegan solos a Google Contactos (y de ahí al celular y a WhatsApp).

Cada minuto se miran los clientes creados o cambiados; si no hay, no se llama a Google. Nunca se
borra un contacto ni se toca el que Diego escribió a mano y ya está completo. En `extra` del
cliente queda {"google_contacto": {"id", "escrito"}}: con eso se sabe si el nombre lo pusimos
nosotros y se puede corregir cuando cambien la dirección, la cédula o el teléfono en el admin.
"""

from __future__ import annotations

import asyncio
import base64
import collections
import json
import logging
import os
import re

import httpx
from sqlalchemy import text

from app.db import AsyncSessionLocal
from app.services.contactos import completo, otra_cedula, partes_nombre, telefono

log = logging.getLogger("app.google_contactos")
API = "https://people.googleapis.com/v1/"
DESDE = "2026-12-28 20:00-05"  # de aquí en adelante entra todo cliente nuevo; antes, solo con compras


class PermisoCaido(Exception):
    pass


def _credencial() -> dict | None:
    crudo = os.environ.get("GOOGLE_CONTACTOS", "").strip()  # base64 de {client_id, ...}
    return json.loads(base64.b64decode(crudo)) if crudo else None


async def _pedir(cx: httpx.AsyncClient, metodo: str, ruta: str, **kw) -> dict:
    r = await cx.request(metodo, API + ruta, **kw)
    if r.status_code in (401, 403):
        raise PermisoCaido(f"{r.status_code}")
    r.raise_for_status()
    return r.json()


async def _entrar(cx: httpx.AsyncClient, cred: dict) -> None:
    r = await cx.post(
        "https://oauth2.googleapis.com/token", data={**cred, "grant_type": "refresh_token"}
    )
    if r.status_code in (400, 401):
        raise PermisoCaido(r.json().get("error", "sin permiso"))
    r.raise_for_status()
    cx.headers["Authorization"] = f"Bearer {r.json()['access_token']}"


async def _contactos(cx: httpx.AsyncClient) -> list[dict]:
    out, pag = [], None
    while True:
        r = await _pedir(
            cx,
            "GET",
            "people/me/connections",
            params={"pageSize": 1000, "personFields": "names,phoneNumbers"}
            | ({"pageToken": pag} if pag else {}),
        )
        out += r.get("connections", [])
        if not (pag := r.get("nextPageToken")):
            return out


def _nombre(p: dict) -> str:
    return (p.get("names") or [{}])[0].get("displayName", "")


def _tels(p: dict) -> set[str]:
    return {t for f in p.get("phoneNumbers", []) if (t := telefono(f.get("value", "")))}


def decidir(c: dict, tel: str, personas: list[dict]) -> list[tuple[str, dict | None, dict]]:
    """Qué hacer con un cliente: [(accion, contacto, cuerpo)]. Acciones: crear, cambiar, anotar."""
    mio = (c["extra"] or {}).get("google_contacto") or {}

    def cuerpo(actual: str = "") -> dict:
        n, d = partes_nombre(c["full_name"], c["document_id"], c["address"], actual)
        return {"names": [{"givenName": n, "familyName": d}]}

    con_tel = [p for p in personas if tel in _tels(p)]
    if con_tel:
        out = []
        for p in con_tel:
            act, nuestro = _nombre(p), p["resourceName"] == mio.get("id")
            nuestro = nuestro and _nombre(p) == mio.get("escrito")
            # el apodo entre paréntesis que ya se conservó no se pierde al corregir
            apodo = re.search(r"\(([^()]*)\)$", act)
            nuevo = cuerpo(apodo[1] if nuestro and apodo else "" if nuestro else act)
            if act == texto(nuevo):
                if not nuestro:
                    out.append(("anotar", p, nuevo))
            elif nuestro or not (
                otra_cedula(act, c["document_id"])
                or completo(act, c["document_id"], c["address"])
            ):
                out.append(("cambiar", p, nuevo))
        return out
    if mio.get("id"):  # le cambiaron el celular en el admin, o Diego borró el contacto
        p = next((p for p in personas if p["resourceName"] == mio["id"]), None)
        if p and _nombre(p) == mio.get("escrito") and len(p.get("phoneNumbers", [])) == 1:
            return [("cambiar", p, cuerpo() | {"phoneNumbers": _numero(tel)})]
        return []
    if c["nuevo"] or c["compras"]:
        return [("crear", None, cuerpo() | {"phoneNumbers": _numero(tel)})]
    return []


def _numero(tel: str) -> list[dict]:
    return [{"value": f"+{tel}", "type": "mobile"}]


def texto(cuerpo: dict) -> str:
    n = cuerpo["names"][0]
    return f"{n['givenName']} {n['familyName']}".strip()


async def sincronizar(aplicar: bool = True) -> dict:
    """Un repaso: solo los clientes que cambiaron desde el anterior."""
    cred = _credencial()
    hecho: collections.Counter = collections.Counter()
    if not cred:
        return hecho
    async with AsyncSessionLocal() as db:
        # candado de transacción: un solo worker a la vez y se suelta solo si algo falla
        if not (
            await db.execute(text("SELECT pg_try_advisory_xact_lock(hashtext('google:contactos'))"))
        ).scalar():
            return hecho
        ahora = (await db.execute(text("SELECT now()"))).scalar()
        filas = (
            (
                await db.execute(
                    text("""
            WITH m AS (SELECT coalesce((SELECT (valor #>> '{}')::timestamptz FROM wa.ajustes
                                        WHERE clave = 'contactos_google'), 'epoch')
                              - interval '30 seconds' AS t)
            SELECT c.id, c.full_name, c.document_id, c.phone, c.address, c.extra,
                   c.created_at >= CAST(CAST(:d AS text) AS timestamptz) AS nuevo,
                   EXISTS (SELECT 1 FROM sales.orders o WHERE o.customer_id = c.id) AS compras,
                   (SELECT count(*) FROM crm.customers x WHERE x.deleted_at IS NULL
                     AND trim(x.full_name) <> '' AND length(coalesce(c.phone, '')) >= 10
                     AND right(regexp_replace(coalesce(x.phone, ''), '\\D', '', 'g'), 10)
                       = right(regexp_replace(c.phone, '\\D', '', 'g'), 10)) AS con_ese_tel
            FROM crm.customers c, m
            WHERE c.deleted_at IS NULL AND (c.updated_at > m.t OR c.created_at > m.t
              OR EXISTS (SELECT 1 FROM sales.orders o
                         WHERE o.customer_id = c.id AND o.created_at > m.t))"""),
                    {"d": DESDE},
                )
            )
            .mappings()
            .all()
        )
        pend = []
        for c in filas:
            tel = telefono(c["phone"] or "")
            movil = tel and (not tel.startswith("57") or re.fullmatch(r"573\d{9}", tel))
            if movil and c["con_ese_tel"] == 1 and re.search(r"[^\W\d_]", c["full_name"] or ""):
                pend.append((c, tel))
        if pend:
            async with httpx.AsyncClient(timeout=40) as cx:
                await _entrar(cx, cred)
                personas = await _contactos(cx)
                for c, tel in pend:
                    for accion, p, cuerpo in decidir(c, tel, personas):
                        hecho[accion] += 1
                        if not aplicar:
                            continue
                        if accion == "crear":
                            p = await _pedir(cx, "POST", "people:createContact", json=cuerpo)
                        elif accion == "cambiar":
                            p = await _pedir(
                                cx,
                                "PATCH",
                                f"{p['resourceName']}:updateContact",
                                params={"updatePersonFields": ",".join(cuerpo)},
                                json=cuerpo | {"etag": p["etag"]},
                            )
                        await _anotar(c["id"], tel, p["resourceName"], _nombre(p) or texto(cuerpo))
        if aplicar:
            await db.execute(
                text("""INSERT INTO wa.ajustes (clave, valor)
                VALUES ('contactos_google', to_jsonb(CAST(:v AS text)))
                ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, updated_at = now()"""),
                {"v": ahora.isoformat()},
            )
            await db.commit()
    if hecho["crear"] or hecho["cambiar"]:
        log.info("GOOGLE CONTACTOS · %s", dict(hecho))
    return hecho


async def _anotar(cid, tel: str, rn: str, nombre: str) -> None:
    """En su propia transacción: si algo falla después, este contacto no se crea dos veces.
    Sin tocar updated_at, para no volver a entrar en el repaso."""
    async with AsyncSessionLocal() as db:
        await db.execute(
            text("""UPDATE crm.customers SET extra = coalesce(extra, '{}'::jsonb)
              || jsonb_build_object('google_contacto', jsonb_build_object(
                   'id', CAST(:r AS text), 'escrito', CAST(:n AS text))) WHERE id = :i"""),
            {"r": rn, "n": nombre, "i": cid},
        )
        await db.execute(
            text("""UPDATE wa.conversaciones SET datos = coalesce(datos, '{}'::jsonb)
              || jsonb_build_object('contacto', CAST(:n AS text))
              WHERE telefono = :t AND canal = 'whatsapp'"""),
            {"n": nombre[:160], "t": tel},
        )
        await db.commit()


async def bucle() -> None:
    avisado = False
    await asyncio.sleep(45)
    while True:
        espera = 60
        try:
            await sincronizar()
            avisado = False
        except asyncio.CancelledError:
            raise
        except PermisoCaido as e:
            espera = 3600
            log.error("GOOGLE CONTACTOS · Google no dio acceso: %s", e)
            if not avisado:
                avisado = True
                await _avisar()
        except Exception:
            espera = 600
            log.exception("GOOGLE CONTACTOS · falló el repaso")
        await asyncio.sleep(espera)


async def _avisar() -> None:
    from app.api.v1.portal_notifications import notify_admins

    try:
        async with AsyncSessionLocal() as db:
            await notify_admins(
                db,
                notif_type="sistema",
                title="Los clientes nuevos no están llegando a Google Contactos",
                body="Google dejó de dar el permiso de contactos. Hay que volver a autorizarlo.",
            )
            await db.commit()
    except Exception:
        log.exception("GOOGLE CONTACTOS · no se pudo avisar")
