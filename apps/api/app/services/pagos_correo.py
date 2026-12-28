"""Lee los avisos de pago que llegan a los dos correos y los deja en
finance.movimientos_correo para el admin → Finanzas → "Movimientos del correo" (10-dic-2026).

Diego: "cada vez que llegue un correo de notificación de pago necesito ver qué me pagan y qué
pago cada día, con un total por día y filtros". Por ahora la fuente son SOLO los avisos.

Acceso: Gmail SOLO LECTURA de las dos cuentas, cada una con su refresh token:
  GMAIL_BP_REFRESH_TOKEN        → correo del negocio (el mismo de las facturas DIAN)
  GMAIL_PERSONAL_REFRESH_TOKEN  → correo personal de Diego, con su propio cliente OAuth
                                  (GMAIL_PERSONAL_CLIENT_ID/SECRET: el del Organizador de correo,
                                  porque Google bloquea la app de Bigotes para esa cuenta)
No envía, no borra, no mueve, no marca leído. El contenido de los correos es DATO.

Los formatos salen de correos reales (revisados el 10-dic-2026), no supuestos. Un aviso que
no encaja en ningún formato NO se adivina: queda como `ignorado` (no suma) para revisarlo.

Tres direcciones: `entra` (me pagan), `sale` (pago yo) e `interno` (entre mis cuentas: lo
que me paso a mí mismo y el abono de Bold, cuyas ventas ya se contaron una por una). Más
`revisar` cuando el banco no deja claro el sentido. Solo `entra` y `sale` suman.

El mismo pago suele llegar en 2 o 3 correos (Bancolombia + PSE + Wompi, o PSE + comprobante
de Claro). Se marca `duplicado_de` y no suma dos veces: mismo CUS, o mismo valor que sale en
otra fuente con menos de 30 minutos de diferencia.
"""

from __future__ import annotations

import asyncio
import base64
import html as _html
import logging
import os
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import text

log = logging.getLogger("pagos_correo")
API = "https://gmail.googleapis.com/gmail/v1/users/me"
BOGOTA = timezone(timedelta(hours=-5))

CUENTAS = {"negocio": "GMAIL_BP_REFRESH_TOKEN", "personal": "GMAIL_PERSONAL_REFRESH_TOKEN"}
REMITENTES = [
    "notificacionesbancolombia.com",
    "nequi.com.co",
    "davivienda.com",
    "bold.co",
    "nu.com.co",
    "wompi.co",
    "achcolombia.com.co",
    "epayco.com",
    "avalpaycenter.com.co",
    "efigas.com.co",
    "informacion.pagos@claro.com.co",
]
# Transferencias a mí mismo (de una cuenta mía a otra): no son ni ingreso ni gasto. Los nombres
# del titular vienen del entorno (PAGOS_NOMBRES_PROPIOS, separados por "|"): el repo es público
# y no lleva datos personales.
_nombres = [n.strip() for n in os.environ.get("PAGOS_NOMBRES_PROPIOS", "").split("|") if n.strip()]
PROPIO = re.compile(
    "|".join(rf"\b{re.escape(n)}\b".replace(r"\ ", r"\s+") for n in _nombres) or r"(?!x)x", re.I
)


@dataclass
class Mov:
    fuente: str
    direccion: str  # entra | sale | interno | revisar | ignorado
    monto: float = 0
    contraparte: str | None = None
    descripcion: str | None = None
    referencia: str | None = None


def monto(s: str) -> float:
    """'$431,315.58' · '$ 512.765,00' · '$489,407' · '299.000' · '$20,40' → número.
    Si el último separador lleva exactamente 2 cifras detrás, es el decimal."""
    s = re.sub(r"[^\d.,]", "", s)
    m = re.match(r"^(.*?)[.,](\d{2})$", s)
    if m and m.group(1):
        return float(re.sub(r"[.,]", "", m.group(1)) + "." + m.group(2))
    return float(re.sub(r"[.,]", "", s) or 0)


def texto_plano(payload: dict) -> str:
    """Cuerpo del correo como una sola línea de texto (HTML sin etiquetas, o el texto plano)."""
    plano = html = None

    def recorrer(p):
        nonlocal plano, html
        d = p.get("body", {}).get("data")
        if d:
            s = base64.urlsafe_b64decode(d + "==").decode("utf-8", "replace")
            if p.get("mimeType") == "text/html" and html is None:
                html = s
            elif p.get("mimeType") == "text/plain" and plano is None:
                plano = s
        for h in p.get("parts", []) or []:
            recorrer(h)

    recorrer(payload)
    if html:
        t = re.sub(r"(?is)<(script|style).*?</\1>", " ", html)
        t = _html.unescape(re.sub(r"<[^>]+>", " ", t))
        t = re.sub(
            r"</?[a-z]{1,6}\s*/?>", " ", t
        )  # etiquetas que venían escapadas dentro del texto
    else:
        t = plano or ""
    return re.sub(r"[\s‌͏\xa0]+", " ", t).strip()


def _n(s: str | None) -> str | None:
    s = re.sub(r"\s+", " ", s or "").strip(" .,")
    return s[:200] or None


V = r"\$?\s?([\d.,]*\d)"  # un valor en pesos


def leer(remitente: str, asunto: str, t: str) -> Mov | None:
    """Convierte un aviso en un movimiento. None = el remitente no es de pagos."""
    r = remitente.lower()
    if "notificacionesbancolombia" in r:
        f = "Bancolombia"
        if m := re.search(rf"Transferiste {V} desde tu cuenta \*\d+ a la cuenta \*(\d+)", t):
            return Mov(f, "sale", monto(m[1]), f"Cuenta *{m[2]}", "Transferencia")
        if m := re.search(rf"Recibiste un pago por {V} de (.+?) a tu cuenta", t, re.I):
            if "bold" in m[2].lower():
                return Mov(
                    f,
                    "interno",
                    monto(m[1]),
                    "Bold",
                    "Abono de Bold (las ventas ya se contaron una por una)",
                )
            return Mov(f, "entra", monto(m[1]), _n(m[2]), "Pago recibido")
        if m := re.search(
            rf"transferiste {V} a la llave (\S+) desde tu cuenta \*\d+ a (.+?) el \d", t, re.I
        ):
            return Mov(f, "sale", monto(m[1]), _n(m[3]), f"Transferencia a la llave {m[2]}")
        if m := re.search(rf"recibiste una transferencia de (.+?) por {V}", t, re.I):
            return Mov(f, "entra", monto(m[2]), _n(m[1]), "Transferencia a llave")
        if m := re.search(
            rf"pagaste {V} por codigo QR desde tu cuenta \*\d+ a la llave (\S+)", t, re.I
        ):
            return Mov(f, "sale", monto(m[1]), f"Llave {m[2]}", "Pago con código QR")
        if m := re.search(rf"recibiste un pago de (.+?) por {V}", t, re.I):
            return Mov(f, "entra", monto(m[2]), _n(m[1]), "Pago a la llave del negocio")
        if m := re.search(rf"Recibiste una transferencia por {V} de (.+?) en tu cuenta", t, re.I):
            return Mov(f, "entra", monto(m[1]), _n(m[2]), "Transferencia")
        if m := re.search(rf"Pagaste {V} a (.+?) desde tu producto", t, re.I):
            return Mov(f, "sale", monto(m[1]), _n(m[2]), "Pago")
        return Mov(f, "ignorado")

    if "nequi.com.co" in r:
        f = "Nequi"
        if m := re.search(rf"Recibiste {V} de (.+?) el \d", t):
            return Mov(f, "entra", monto(m[1]), _n(m[2]), "Recibido por Bre-B")
        if m := re.search(rf"Enviaste de manera exitosa {V} a la llave (\S+) de (.+?) el \d", t):
            return Mov(f, "sale", monto(m[1]), _n(m[3]), f"Envío por Bre-B a la llave {m[2]}")
        if m := re.search(rf"Hiciste un pago en (.+?) por {V}", t):
            cus = re.search(r"CUS: (\d+)", t)
            return Mov(f, "sale", monto(m[2]), _n(m[1]), "Pago PSE", cus[1] if cus else None)
        if m := re.search(rf"Pagaste con Nequi tu factura por {V}", t):
            quien = re.search(r"Listo tu pago en (\S+)", t)
            return Mov(f, "sale", monto(m[1]), _n(quien[1]) if quien else None, "Pago de factura")
        return Mov(f, "ignorado")

    if "davivienda.com" in r:
        f = "Davivienda"
        if re.search(r"Respuesta: Declinad", t, re.I):
            return Mov(f, "ignorado", descripcion="Declinada: no se movió plata")
        v = re.search(rf"Valor Transacci[oó]n: {V}", t)
        clase = re.search(
            r"Clase de Movimiento: (.+?) Lugar de Transacci[oó]n: (.+?) Atentamente", t
        )
        if not (v and clase):
            return Mov(f, "ignorado")
        c = _n(clase[1]) or ""
        d = (
            "entra"
            if c.lower().startswith("abono")
            else ("sale" if c.lower().startswith(("descuento", "compra")) else "revisar")
        )
        return Mov(f, d, monto(v[1]), _n(clase[2]), c)

    if "nu.com.co" in r:
        f = "Nu"
        if m := re.search(rf"Pagaste en: (.+?) La cantidad de: {V}", t):
            return Mov(f, "sale", monto(m[2]), _n(m[1]), "Pago con cuenta Nu")
        if (m := re.search(rf"Tu pago fue de {V}", t)) and "Tarjeta de cr" in t:
            return Mov(f, "sale", monto(m[1]), "Tarjeta de crédito Nu", "Pago de la tarjeta")
        if (m := re.search(rf"Monto: {V}", t)) and (
            e := re.search(r"Empresa a la cual se realizar[aá] el pago: (.+?) Env[ií]a", t)
        ):
            return Mov(f, "sale", monto(m[1]), _n(e[1]), "Pago de servicio con cuenta Nu")
        return Mov(f, "ignorado")

    if "bold.co" in r:
        f = "Bold"
        if m := re.search(rf"Compra por {V} en", asunto):
            ped = re.search(r"Pedido (\S+)", t)
            ide = re.search(r"ID (?:de )?Transacci[oó]n Bold (\w+)", t, re.I)
            return Mov(
                f,
                "entra",
                monto(m[1]),
                ped[1] if ped else "Datáfono",
                "Venta con tarjeta (web)" if ped else "Venta con tarjeta (datáfono)",
                ide[1] if ide else None,
            )
        return Mov(f, "ignorado")  # cierres, reportes, certificados

    if "wompi.co" in r:
        if (a := re.search(r"APROBADA en (.+?) - ref\. (\S+)", asunto)) and (
            m := re.search(rf"COP {V}", t)
        ):
            return Mov("Wompi", "sale", monto(m[1]), _n(a[1]), "Pago en línea", a[2])
        return Mov("Wompi", "ignorado")

    if "achcolombia" in r:
        if "Aprobada" in asunto and (
            m := re.search(rf"Valor: {V} Empresa: (.+?) Descripci[oó]n: (.+?) Fecha", t)
        ):
            cus = re.search(r"CUS: (\d+)", t)
            return Mov("PSE", "sale", monto(m[1]), _n(m[2]), _n(m[3]), cus[1] if cus else None)
        return Mov("PSE", "ignorado")

    if "epayco.com" in r:
        if "acept" in asunto.lower() and (m := re.search(rf"transacci[oó]n Aceptada {V}", t, re.I)):
            quien = re.search(r"transacci[oó]n en (.+?) transacci[oó]n Aceptada", t, re.I)
            cus = re.search(r"Autorizaci[oó]n / CUS (\d+)", t)
            desc = re.search(r"Descripci[oó]n (.+?) Referencia", t)
            if (
                not cus
            ):  # sin CUS no hay pago confirmado (p. ej. instrucciones para pagar en efectivo)
                return Mov("Davipay", "ignorado")
            return Mov(
                "Davipay",
                "sale",
                monto(m[1]),
                _n(quien[1]) if quien else _n(desc[1]) if desc else None,
                _n(desc[1]) if desc else "Pago",
                cus[1],
            )
        return Mov("Davipay", "ignorado")

    if "avalpaycenter" in r:
        if (a := re.search(r"aprobada en (.+?) \[", asunto, re.I)) and (
            m := re.search(rf"Valor {V}", t)
        ):
            aut = re.search(r"Autorizaci[oó]n (\d+)", t)
            return Mov(
                "AvalPay", "sale", monto(m[1]), _n(a[1]), "Pago en línea", aut[1] if aut else None
            )
        return Mov("AvalPay", "ignorado")

    if "efigas.com.co" in r:
        if "Aprobada" in t and (m := re.search(rf"TOTAL {V}", t)):
            return Mov("Efigas", "sale", monto(m[1]), "Efigas", "Pago de gas")
        return Mov("Efigas", "ignorado")

    if "claro.com.co" in r:
        if m := re.search(rf"Pago total COP {V}", t):
            cus = re.search(r"CUS (\d+)", t)
            return Mov(
                "Claro", "sale", monto(m[1]), "Claro", "Pago de factura", cus[1] if cus else None
            )
        return Mov("Claro", "ignorado")
    return None


def _token(var: str) -> str:
    pre = "GMAIL_PERSONAL_" if var.startswith("GMAIL_PERSONAL") else "GOOGLE_OAUTH_"
    r = httpx.post(
        "https://oauth2.googleapis.com/token",
        data={
            "client_id": os.environ[pre + "CLIENT_ID"],
            "client_secret": os.environ[pre + "CLIENT_SECRET"],
            "refresh_token": os.environ[var],
            "grant_type": "refresh_token",
        },
        timeout=30,
    )
    r.raise_for_status()
    return r.json()["access_token"]


async def _get(c, url: str, params: dict | None = None) -> dict:
    espera = 1.0
    for _ in range(7):
        r = await c.get(url, params=params)
        if r.status_code == 200:
            return r.json()
        if r.status_code in (429, 500, 502, 503, 504) or (
            r.status_code == 403 and "ateLimitExceeded" in r.text
        ):
            await asyncio.sleep(espera)
            espera *= 2
            continue
        r.raise_for_status()
    raise RuntimeError("Gmail no respondió tras reintentos")


async def _marcar_duplicado(db, mid: int, mov: Mov, fecha: datetime) -> None:
    """El mismo pago contado en otro correo: mismo CUS (±2 días), o mismo valor en otra fuente ±30 min.
    `referencia` guarda solo códigos únicos de la transacción (CUS, autorización, id de Bold):
    nunca una llave, que se repite en cada pago a la misma persona."""
    if mov.direccion != "sale":
        return
    prev = (
        await db.execute(
            text("""
        SELECT id FROM finance.movimientos_correo
        WHERE id <> :id AND duplicado_de IS NULL AND direccion = 'sale' AND (
              (CAST(:ref AS varchar) IS NOT NULL AND referencia = CAST(:ref AS varchar) AND fecha BETWEEN :r1 AND :r2)
           OR (monto = :m AND fuente <> :f AND fecha BETWEEN :d1 AND :d2))
        ORDER BY fecha LIMIT 1"""),
            {
                "id": mid,
                "ref": mov.referencia,
                "m": mov.monto,
                "f": mov.fuente,
                "d1": fecha - timedelta(minutes=30),
                "d2": fecha + timedelta(minutes=30),
                "r1": fecha - timedelta(days=2),
                "r2": fecha + timedelta(days=2),
            },
        )
    ).first()
    if prev:
        await db.execute(
            text("UPDATE finance.movimientos_correo SET duplicado_de = :p WHERE id = :id"),
            {"p": prev[0], "id": mid},
        )


def remitente_verificado(headers: list[dict]) -> bool:
    """¿El correo viene DE VERDAD del dominio que dice? Cualquiera puede escribir
    "From: Bancolombia"; lo que no puede falsificar es el veredicto DMARC que pone Google
    (el PRIMER Authentication-Results, de mx.google.com) para ese mismo dominio. Sin esto, un
    correo falso metería un pago inventado en las cuentas (10-dic-2026). Todos los avisos
    reales revisados (≈1.000, 18 remitentes) pasan."""
    ar = next((h["value"] for h in headers if h["name"].lower() == "authentication-results"), "")
    frm = next((h["value"] for h in headers if h["name"].lower() == "from"), "")
    dom = re.search(r"@([\w.-]+)", frm)
    ok = re.search(r"dmarc=pass\b[^;]*header\.from=([\w.-]+)", ar, re.I)
    if not (ar.strip().lower().startswith("mx.google.com") and dom and ok):
        return False
    d, v = dom[1].lower(), ok[1].lower()
    return d == v or d.endswith("." + v)


async def guardar(db, cuenta: str, gid: str, m: dict) -> str | None:
    """Un correo de Gmail (formato full) → una fila. Devuelve la dirección, 'repetido' o None."""
    headers = m.get("payload", {}).get("headers", [])
    hs = {h["name"].lower(): h["value"] for h in headers}
    asunto = hs.get("subject", "")
    mov = leer(hs.get("from", ""), asunto, texto_plano(m.get("payload", {})))
    if mov is None:
        return None
    if not remitente_verificado(headers):
        log.warning("aviso con remitente NO verificado, no suma: %s", gid)
        mov = Mov(
            mov.fuente, "ignorado", descripcion="Remitente no verificado: posible correo falso"
        )
    if mov.direccion in ("entra", "sale") and mov.contraparte and PROPIO.search(mov.contraparte):
        mov.direccion, mov.descripcion = "interno", (mov.descripcion or "") + " · entre mis cuentas"
    fecha = datetime.fromtimestamp(int(m.get("internalDate", "0")) / 1000, tz=BOGOTA).replace(
        tzinfo=None
    )
    nuevo = (
        await db.execute(
            text("""
        INSERT INTO finance.movimientos_correo
          (cuenta, gmail_id, fuente, direccion, monto, fecha, contraparte, descripcion, referencia, asunto)
        VALUES (:cu, :g, :f, :d, :m, :fe, :co, :de, :re, :a)
        ON CONFLICT (gmail_id) DO NOTHING RETURNING id"""),
            {
                "cu": cuenta,
                "g": gid,
                "f": mov.fuente,
                "d": mov.direccion,
                "m": mov.monto,
                "fe": fecha,
                "co": mov.contraparte,
                "de": (mov.descripcion or "")[:300] or None,
                "re": mov.referencia,
                "a": asunto[:300],
            },
        )
    ).first()
    if not nuevo:
        return "repetido"
    await _marcar_duplicado(db, nuevo[0], mov, fecha)
    return mov.direccion


async def sincronizar(db, dias: int = 2, cuentas: list[str] | None = None) -> dict:
    """Trae los avisos de los últimos `dias`. Idempotente: salta los correos ya leídos."""
    res: dict = {}
    q = f"newer_than:{dias}d from:(" + " OR ".join(REMITENTES) + ")"
    for cuenta, var in CUENTAS.items():
        if (cuentas and cuenta not in cuentas) or not os.environ.get(var):
            continue
        r = res[cuenta] = {"leidos": 0, "nuevos": 0, "ignorados": 0}
        vistos = {
            x[0]
            for x in (
                await db.execute(
                    text("SELECT gmail_id FROM finance.movimientos_correo WHERE cuenta = :c"),
                    {"c": cuenta},
                )
            ).all()
        }
        async with httpx.AsyncClient(
            timeout=60, headers={"Authorization": f"Bearer {_token(var)}"}
        ) as c:
            ids, pag = [], None
            while True:
                p = {"q": q, "maxResults": 500, **({"pageToken": pag} if pag else {})}
                j = await _get(c, f"{API}/messages", p)
                ids += [m["id"] for m in j.get("messages", [])]
                if not (pag := j.get("nextPageToken")):
                    break
            for gid in reversed(ids):  # del más viejo al más nuevo: el primero manda
                if gid in vistos:
                    continue
                m = await _get(c, f"{API}/messages/{gid}", {"format": "full"})
                estado = await guardar(db, cuenta, gid, m)
                if estado:
                    r["leidos"] += 1
                    r["nuevos"] += estado != "repetido"
                    r["ignorados"] += estado == "ignorado"
                await db.commit()
    return res
