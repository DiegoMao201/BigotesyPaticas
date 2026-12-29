"""Lee los contactos exportados del celular (.vcf) o de Google Contactos (.csv) y arma el nombre
con que se guarda a un cliente: «Nombre cédula dirección (apodo)»."""

from __future__ import annotations

import csv
import io
import quopri
import re
import unicodedata


def telefono(crudo: str) -> str | None:
    """Como llega de WhatsApp: solo dígitos y con indicativo (573001234567)."""
    mas = crudo.strip().startswith("+")
    d = re.sub(r"\D", "", crudo)
    if d.startswith("00"):
        d, mas = d[2:], True
    if len(d) == 10 and not mas and d[0] in "36":
        d = "57" + d
    return d if 11 <= len(d) <= 15 else None


def _vcf(t: str) -> dict[str, str]:
    t = re.sub(r"=\r?\n", "", t)  # corte de línea del quoted-printable (Android)
    t = re.sub(r"\r?\n[ \t]", "", t)  # línea partida del estándar
    out: dict[str, str] = {}
    for tarjeta in re.split(r"BEGIN:VCARD", t, flags=re.I)[1:]:
        campos: dict[str, list[str]] = {}
        for linea in tarjeta.splitlines():
            clave, sep, valor = linea.partition(":")
            if not sep:
                continue
            if "QUOTED-PRINTABLE" in clave.upper():
                valor = quopri.decodestring(valor.encode()).decode("utf-8", "replace")
            campo = clave.split(";")[0].split(".")[-1].upper()
            campos.setdefault(campo, []).append(valor.strip())
        n = " ".join(x for x in reversed(campos.get("N", [""])[0].split(";")[:2]) if x)
        nombre = (campos.get("FN") or [""])[0] or n or (campos.get("ORG") or [""])[0].strip(";")
        nombre = re.sub(r"\\([,;\\])", r"\1", nombre).strip()
        for tel in campos.get("TEL", []):
            if nombre and (d := telefono(tel.removeprefix("tel:"))):
                out[d] = nombre[:160]
    return out


def _csv(t: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for fila in csv.DictReader(io.StringIO(t)):
        f = {(k or "").strip(): (v or "").strip() for k, v in fila.items() if isinstance(v, str)}
        partes = [f.get(k, "") for k in ("First Name", "Middle Name", "Last Name")]
        nombre = f.get("Name") or " ".join(p for p in partes if p) or f.get("Organization Name", "")
        for k, v in f.items():
            if re.fullmatch(r"Phone \d+ - Value", k):
                for tel in v.split(":::"):
                    if nombre and (d := telefono(tel)):
                        out[d] = nombre[:160]
    return out


def leer(crudo: bytes) -> dict[str, str]:
    """{teléfono: nombre guardado}"""
    t = crudo.decode("utf-8-sig", "replace")
    return _vcf(t) if "BEGIN:VCARD" in t.upper() else _csv(t)


def cedula(doc: str | None) -> str:
    """La cédula si parece de verdad ('' para 1111, 123456 o un correo)."""
    d = (doc or "").strip()
    return d if re.fullmatch(r"\d{6,10}", d) and d not in "1234567890" and len(set(d)) > 2 else ""


def _plano(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower()).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9 ]", " ", s)


def partes_nombre(
    nombre: str, doc: str | None, direccion: str | None, actual: str = ""
) -> tuple[str, str]:
    """(nombre + cédula, dirección). El apodo útil que ya tenía («Kelly Peluqueria») se conserva."""
    n = " ".join(
        w.capitalize() if len(w) > 1 and w[1:] == w[1:].upper() else w[:1].upper() + w[1:]
        for w in nombre.split()
    )
    d = " ".join((direccion or "").split())[:80].strip(" *-")
    if (
        actual
        and not re.search(r"\d{6,}", actual)
        and not _plano(actual).startswith(_plano(nombre).strip())
        and set(_plano(actual).split()) - set(_plano(n).split())
    ):
        d = f"{d} ({actual})".strip()
    return f"{n} {cedula(doc)}".strip(), d


def otra_cedula(actual: str, doc: str | None) -> bool:
    """El contacto trae una cédula distinta de la del sistema: no se toca, lo revisa Diego."""
    m = re.search(r"(?<!\d)\d{7,10}(?!\d)", actual)
    return bool(m and cedula(doc) and m[0] != cedula(doc))


def completo(actual: str, doc: str | None, direccion: str | None) -> bool:
    """Ya tiene la cédula y algo de dirección, aunque esté escrito a la manera de Angela."""
    _, sep, resto = re.sub(r"\d{6,10}", "\0", actual, count=1).partition("\0")
    return (not cedula(doc) or cedula(doc) in actual) and (
        not (direccion or "").strip() or bool(sep and len(resto.strip()) > 4)
    )


def leer_nombre(actual: str) -> dict | None:
    """Lo contrario de partes_nombre: saca nombre, cédula y dirección de un contacto. None si no
    trae cédula: así un proveedor, un familiar o un apodo nunca se confunden con un cliente."""
    m = re.search(r"(?<!\d)\d{6,10}(?!\d)", actual)
    doc = cedula(m[0]) if m else ""
    # un celular (3…) o un fijo (60…) de 10 cifras y un NIT (8… o 9… de 9 cifras) no son cédulas
    if (
        not doc
        or (len(doc) == 10 and doc[0] in "36")
        or (len(doc) == 9 and doc[0] in "89")
        or not re.search(r"[^\W\d_]{2}", actual[: m.start()])
    ):
        return None
    return {
        "full_name": " ".join(actual[: m.start()].split()),
        "document_id": doc,
        "address": re.sub(r"\s*\([^()]*\)\s*$", "", actual[m.end() :]).strip(),
    }
