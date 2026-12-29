"""Lee los contactos exportados del celular (.vcf) o de Google Contactos (.csv)."""

from __future__ import annotations

import csv
import io
import quopri
import re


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
