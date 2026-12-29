"""Clientes del admin ↔ Google Contactos (y de ahí al celular y a WhatsApp), en las dos vías.

Cada 2 minutos se compara cada cliente con su contacto. En `extra.google_contacto` del cliente
queda la última vez que quedaron iguales: {"id", "escrito", "visto", "sis"} (contacto, nombre,
hora de Google y los datos del admin). Con eso se sabe QUIÉN cambió:
  · cambió el admin   → se corrige el contacto
  · cambió el celular → se corrige el cliente (lo anterior queda en "antes")
  · cambiaron ambos el mismo dato → manda el admin
Nunca se borra nada de ningún lado: ni un dato vacío en el celular vacía el del admin, ni borrar
el contacto borra al cliente. Del celular solo nace un cliente si el contacto trae cédula.
"""

from __future__ import annotations

import asyncio
import base64
import collections
import json
import logging
import os
import re
from datetime import datetime

import httpx
from sqlalchemy import text

from app.db import AsyncSessionLocal
from app.models.crm import Customer
from app.services.contactos import completo, leer_nombre, otra_cedula, partes_nombre, telefono

log = logging.getLogger("app.google_contactos")
API = "https://people.googleapis.com/v1/"
DESDE = (
    "2026-12-28 20:00-05"  # de aquí en adelante entra todo cliente nuevo; antes, solo con compras
)
CADA = 120
FRENO = 40  # más clientes que estos cambiados desde el celular en un repaso no es normal: se para
CAMPOS = ("full_name", "document_id", "address")


class PermisoCaido(Exception):
    pass


class Freno(Exception):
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
            params={"pageSize": 1000, "personFields": "names,phoneNumbers,metadata"}
            | ({"pageToken": pag} if pag else {}),
        )
        out += r.get("connections", [])
        if not (pag := r.get("nextPageToken")):
            return out


def _nombre(p: dict) -> str:
    return (p.get("names") or [{}])[0].get("displayName", "")


def _tels(p: dict) -> set[str]:
    return {t for f in p.get("phoneNumbers", []) if (t := telefono(f.get("value", "")))}


def _hora(p: dict) -> str:
    return max(
        (f.get("updateTime", "") for f in p.get("metadata", {}).get("sources", [])), default=""
    )


def _despues(p: dict, visto: str | None) -> bool:
    """Google puede devolver por unos minutos la versión vieja: solo cuenta lo posterior."""
    h = _hora(p)
    return bool(h and visto) and datetime.fromisoformat(h) > datetime.fromisoformat(visto)


def foto(c: dict, tel: str) -> list[str]:
    return [(c[k] or "").strip() for k in CAMPOS] + [tel]


def _cuerpo(c: dict, actual: str = "") -> dict:
    apodo = re.search(r"\(([^()]*)\)$", actual)
    if re.search(r"\d{6,}", actual):
        actual = apodo[1] if apodo else ""
    n, d = partes_nombre(c["full_name"], c["document_id"], c["address"], actual)
    return {"names": [{"givenName": n, "familyName": d}]}


def decidir(c: dict, tel: str, p: dict | None) -> tuple[dict, dict]:
    """(cambios para el cliente, cuerpo para el contacto). Vacíos = nada que hacer."""
    g = (c["extra"] or {}).get("google_contacto") or {}
    if p is None:
        if g.get("id") or not (c["nuevo"] or c["compras"]):
            return {}, {}  # recién creado y sin listar todavía, o Diego borró el contacto
        return {}, _cuerpo(c) | {"phoneNumbers": _numero(tel)}
    act = _nombre(p)
    if g.get("id") != p["resourceName"] or "sis" not in g:  # primera vez que se cruzan
        if otra_cedula(act, c["document_id"]) or completo(act, c["document_id"], c["address"]):
            return {}, {}
        x = _cuerpo(c, act)
        return {}, ({} if texto(x) == act else x)

    del_admin = {
        k for k, a, b in zip((*CAMPOS, "phone"), foto(c, tel), g["sis"], strict=True) if a != b
    }
    cambios: dict = {}
    tocado = _despues(p, g.get("visto"))
    renombrado = tocado and act != g.get("escrito")
    if renombrado and (nuevo := leer_nombre(act)):
        base = leer_nombre(g.get("escrito") or "") or dict.fromkeys(CAMPOS, "")
        for k in CAMPOS:
            hoy = (c[k] or "").strip()
            if k in del_admin or not nuevo[k] or nuevo[k] in (base[k], hoy):
                continue
            if base[k] or not hoy:
                cambios[k] = nuevo[k]
    cuerpo: dict = {}
    if tel not in _tels(p):
        if "phone" in del_admin:
            if len(p.get("phoneNumbers", [])) == 1:
                cuerpo["phoneNumbers"] = _numero(tel)
        elif tocado and len(_tels(p)) == 1:
            t = next(iter(_tels(p)))
            cambios["phone"] = t[2:] if re.fullmatch(r"573\d{9}", t) else f"+{t}"
    c2 = c | cambios
    falta = renombrado and not (
        completo(act, c2["document_id"], c2["address"]) or otra_cedula(act, c2["document_id"])
    )
    if del_admin & set(CAMPOS) or falta:
        x = _cuerpo(c2, act)
        if texto(x) != act:
            cuerpo |= x
    return cambios, cuerpo


def _numero(tel: str) -> list[dict]:
    return [{"value": f"+{tel}", "type": "mobile"}]


def texto(cuerpo: dict) -> str:
    n = cuerpo["names"][0]
    return f"{n['givenName']} {n['familyName']}".strip()


def _emparejar(c: dict, tel: str, por_id: dict, por_tel: dict) -> dict | None:
    g = (c["extra"] or {}).get("google_contacto") or {}
    if p := por_id.get(g.get("id")):
        return p
    mismos = por_tel.get(tel, [])
    doc = c["document_id"] or "-"
    return next((p for p in mismos if doc in _nombre(p)), mismos[0] if mismos else None)


async def sincronizar(aplicar: bool = True) -> dict:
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
        async with httpx.AsyncClient(timeout=40) as cx:
            await _entrar(cx, cred)
            personas = await _contactos(cx)
            # los clientes se leen DESPUÉS de Google: lo del admin siempre es lo más fresco
            filas = [
                dict(f)
                for f in (
                    await db.execute(
                        text("""
                SELECT c.id, c.full_name, c.document_id, c.phone, c.address, c.extra,
                       c.deleted_at IS NOT NULL AS borrado,
                       c.created_at >= CAST(CAST(:d AS text) AS timestamptz) AS nuevo,
                       EXISTS (SELECT 1 FROM sales.orders o WHERE o.customer_id = c.id) AS compras
                FROM crm.customers c"""),
                        {"d": DESDE},
                    )
                ).mappings()
            ]
            por_id = {p["resourceName"]: p for p in personas}
            por_tel: dict[str, list] = collections.defaultdict(list)
            for p in personas:
                for t in _tels(p):
                    por_tel[t].append(p)
            for c in filas:
                c["tel"] = telefono(c["phone"] or "")
            vivos = [
                c
                for c in filas
                if not c["borrado"] and re.search(r"[^\W\d_]", c["full_name"] or "")
            ]
            veces = collections.Counter(c["tel"] for c in vivos)
            conocidos = [
                c for c in vivos if ((c["extra"] or {}).get("google_contacto") or {}).get("id")
            ]
            if len(personas) < len(conocidos) / 2:
                raise Freno(
                    f"Google devolvió {len(personas)} contactos y conocíamos {len(conocidos)}"
                )
            tels = {c["tel"] for c in filas if c["tel"]}
            docs = {c["document_id"] for c in filas if c["document_id"]}

            planes, usados = [], set()
            for c in vivos:
                tel = c["tel"]
                if (
                    not tel
                    or veces[tel] > 1
                    or (tel.startswith("57") and not re.fullmatch(r"573\d{9}", tel))
                ):
                    continue
                p = _emparejar(c, tel, por_id, por_tel)
                if p:
                    usados.add(p["resourceName"])
                cambios, cuerpo = decidir(c, tel, p)
                if cambios.get("document_id") in docs or telefono(cambios.get("phone", "")) in tels:
                    # esa cédula o ese celular ya son de otro cliente: lo decide una persona
                    hecho["choca"] += 1
                    cambios, cuerpo = {}, {}
                planes.append((c, tel, p, cambios, cuerpo))
            nuevos = []
            for p in personas:
                d, t = leer_nombre(_nombre(p)), _tels(p)
                if (
                    d
                    and p["resourceName"] not in usados
                    and len(t) == 1
                    and re.fullmatch(r"573\d{9}", next(iter(t)))
                    and not t & tels
                    and d["document_id"] not in docs
                ):
                    docs.add(d["document_id"])
                    tels |= t
                    nuevos.append((p, d, next(iter(t))))
            if sum(bool(x[3]) for x in planes) + len(nuevos) > FRENO:
                raise Freno(f"{len(nuevos)} clientes nuevos y muchos cambios de golpe")

            for c, tel, p, cambios, cuerpo in planes:
                try:
                    await _uno(cx, c, tel, p, cambios, cuerpo, hecho, aplicar)
                except PermisoCaido:
                    raise
                except Exception:
                    hecho["errores"] += 1
                    log.exception("GOOGLE CONTACTOS · falló el cliente %s", c["id"])
            for p, d, tel in nuevos:
                hecho["cliente_nuevo"] += 1
                if aplicar:
                    await _crear_cliente(p, d, tel)
    if set(hecho) - {"anotar", "choca"}:
        log.info("GOOGLE CONTACTOS · %s", dict(hecho))
    return hecho


async def _uno(cx, c, tel, p, cambios, cuerpo, hecho, aplicar) -> None:
    g = (c["extra"] or {}).get("google_contacto") or {}
    if cambios:
        hecho["cliente"] += 1
    if cuerpo:
        hecho["contacto" if p else "contacto_nuevo"] += 1
    if not aplicar:
        return
    if cuerpo and not p:
        p = await _pedir(
            cx,
            "POST",
            "people:createContact",
            params={"personFields": "names,phoneNumbers,metadata"},
            json=cuerpo,
        )
    elif cuerpo:
        p = await _pedir(
            cx,
            "PATCH",
            f"{p['resourceName']}:updateContact",
            params={
                "updatePersonFields": ",".join(cuerpo),
                "personFields": "names,phoneNumbers,metadata",
            },
            json=cuerpo | {"etag": p["etag"]},
        )
    if not p:
        return
    c2 = c | cambios
    vista = _despues(p, g.get("visto")) or cuerpo or g.get("sis") != foto(c, tel)
    if not vista and g.get("id") == p["resourceName"]:
        return
    nota = {
        "id": p["resourceName"],
        "escrito": _nombre(p),
        "visto": _hora(p),
        "sis": foto(c2, telefono(c2["phone"]) or tel),
    }
    if cambios:
        nota["antes"] = {k: c[k] for k in cambios}
    elif g.get("antes"):
        nota["antes"] = g["antes"]
    if nota != g:
        hecho["anotar"] += 1
        await _anotar(c, cambios, nota)


async def _anotar(c: dict, cambios: dict, nota: dict) -> None:
    """En su propia transacción: si algo falla después, este contacto no se crea dos veces."""
    async with AsyncSessionLocal() as db:
        # `cambios` solo trae claves de CAMPOS y phone; si el admin lo cambió en este instante, gana
        poner = "".join(f"{k} = CAST(:{k} AS text), " for k in cambios)
        poner += "updated_at = now(), " if cambios else ""
        igual = "".join(f" AND {k} IS NOT DISTINCT FROM CAST(:v_{k} AS text)" for k in cambios)
        r = await db.execute(
            text(f"""UPDATE crm.customers SET {poner}extra = coalesce(extra, '{{}}'::jsonb)
              || jsonb_build_object('google_contacto', CAST(:g AS jsonb)) WHERE id = :i{igual}"""),
            {"g": json.dumps(nota), "i": c["id"]} | cambios | {f"v_{k}": c[k] for k in cambios},
        )
        if r.rowcount:
            await _nombre_en_chat(db, nota["sis"][3], nota["escrito"])
        await db.commit()


async def _nombre_en_chat(db, tel: str, nombre: str) -> None:
    await db.execute(
        text("""UPDATE wa.conversaciones SET datos = coalesce(datos, '{}'::jsonb)
          || jsonb_build_object('contacto', CAST(:n AS text))
          WHERE telefono = :t AND canal = 'whatsapp' AND datos->>'contacto' IS DISTINCT FROM :n"""),
        {"n": nombre[:160], "t": tel},
    )


async def _crear_cliente(p: dict, d: dict, tel: str) -> None:
    async with AsyncSessionLocal() as db:
        c = Customer(
            full_name=d["full_name"][:255],
            document_id=d["document_id"],
            phone=tel[2:],
            address=d["address"][:500] or None,
            notes="Creado desde los contactos del celular",
            extra={
                "origen": "celular",
                "google_contacto": {
                    "id": p["resourceName"],
                    "escrito": _nombre(p),
                    "visto": _hora(p),
                    "sis": [d["full_name"][:255], d["document_id"], d["address"][:500], tel],
                },
            },
        )
        db.add(c)
        await db.flush()
        await db.execute(
            text(
                "UPDATE wa.conversaciones SET customer_id = :c WHERE telefono = :t AND customer_id IS NULL"
            ),
            {"c": c.id, "t": tel},
        )
        await _nombre_en_chat(db, tel, _nombre(p))
        await db.commit()


async def bucle() -> None:
    avisado = False
    await asyncio.sleep(45)
    while True:
        espera = CADA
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
                await _avisar(
                    "Google dejó de dar el permiso de contactos. Hay que volver a autorizarlo."
                )
        except Freno as e:
            espera = 3600
            log.error("GOOGLE CONTACTOS · freno: %s", e)
            if not avisado:
                avisado = True
                await _avisar(f"Se pausó por seguridad y no se cambió nada: {e}.")
        except Exception:
            espera = 600
            log.exception("GOOGLE CONTACTOS · falló el repaso")
        await asyncio.sleep(espera)


async def _avisar(motivo: str) -> None:
    from app.api.v1.portal_notifications import notify_admins

    try:
        async with AsyncSessionLocal() as db:
            await notify_admins(
                db,
                notif_type="sistema",
                title="Los contactos del celular y los clientes no se están sincronizando",
                body=motivo,
            )
            await db.commit()
    except Exception:
        log.exception("GOOGLE CONTACTOS · no se pudo avisar")
