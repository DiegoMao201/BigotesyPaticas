#!/usr/bin/env python3
"""Después de cada despliegue: purga Cloudflare y comprueba que ninguna página pida archivos borrados.

El problema (26 y 27-dic-2026): Cloudflare guarda el HTML de las páginas estáticas del store
hasta un año (s-maxage=31536000). Tras desplegar, ese HTML viejo pide /_next/static/chunks/…
que la imagen nueva ya no tiene → 404 → "Application error" en la web y en la app.

Qué hace:
  1. Si existe ~/.config/bp/cloudflare_purge.token (token con SOLO el permiso "Cache Purge"),
     purga todo el caché de bigotesypaticas.com. Sin ese token se salta el paso y lo dice.
  2. Abre el inicio, las páginas legales, la comunidad, 5 productos del sitemap y el portal,
     y pide cada archivo /_next/static que esas páginas cargan.
  3. Si algo falla, avisa por Telegram con la lista. Si todo responde 200, también lo dice.

Uso:  python3 scripts/despues_de_desplegar.py            (purga + verifica + Telegram)
      python3 scripts/despues_de_desplegar.py --sin-purga --sin-telegram
Solo librería estándar.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

BP = Path.home() / ".config" / "bp"
ZONA = "7bd816c2227707e029312a467622bcf1"  # bigotesypaticas.com (no es secreto)
WEB = "https://bigotesypaticas.com"
PORTAL = "https://mi.bigotesypaticas.com"
PAGINAS = [
    f"{WEB}/",
    f"{WEB}/terminos",
    f"{WEB}/politica-privacidad",
    f"{WEB}/devoluciones",
    f"{WEB}/eliminar-cuenta",
    f"{WEB}/adopcion",
    f"{WEB}/mascotas-perdidas",
    f"{WEB}/mascotas-encontradas",
    f"{PORTAL}/login",
]
UA = "Mozilla/5.0 (verificacion-despliegue bigotesypaticas)"
_CHUNK = re.compile(r'(?:src|href)="(/_next/static/[^"?#]+)')


def _get(url: str, timeout: int = 20) -> tuple[int, str]:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, ""
    except Exception as e:  # red caída, timeout
        return 0, str(e)


def purgar() -> str:
    token_f = BP / "cloudflare_purge.token"
    if not token_f.exists():
        return (
            "⚠️ Sin purga: falta ~/.config/bp/cloudflare_purge.token (token solo con «Cache Purge»)"
        )
    req = urllib.request.Request(
        f"https://api.cloudflare.com/client/v4/zones/{ZONA}/purge_cache",
        data=json.dumps({"purge_everything": True}).encode(),
        headers={
            "Authorization": f"Bearer {token_f.read_text().strip()}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            ok = json.load(r).get("success")
    except urllib.error.HTTPError as e:
        return f"❌ Purga rechazada por Cloudflare ({e.code}): revisa el permiso del token"
    if not ok:
        return "❌ Cloudflare no confirmó la purga"
    time.sleep(5)  # que la purga llegue a los nodos antes de verificar
    return "✅ Caché de Cloudflare purgado"


def productos(n: int = 5) -> list[str]:
    _, xml = _get(f"{WEB}/sitemap.xml")
    return re.findall(r"<loc>([^<]*/producto/[^<]*)</loc>", xml)[:n]


def verificar() -> tuple[list[str], int, int]:
    paginas = PAGINAS + productos()
    fallas: list[str] = []
    chunks: dict[str, str] = {}
    with ThreadPoolExecutor(8) as ex:
        for url, (code, html) in zip(paginas, ex.map(_get, paginas), strict=False):
            if code != 200:
                fallas.append(f"{code or 'sin respuesta'} · {url}")
                continue
            base = PORTAL if url.startswith(PORTAL) else WEB
            for ruta in _CHUNK.findall(html):
                chunks.setdefault(base + ruta, url)
        malos = [
            (c, code)
            for c, (code, _) in zip(chunks, ex.map(_get, chunks), strict=False)
            if code != 200
        ]
    for c, code in malos:
        fallas.append(f"{code or 'sin respuesta'} · {c.split('/_next/')[1]} (lo pide {chunks[c]})")
    return fallas, len(paginas), len(chunks)


def telegram(texto: str) -> None:
    cred = json.loads((BP / "telegram.json").read_text())
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{cred['token']}/sendMessage",
        data=json.dumps(
            {"chat_id": cred["chat_id"], "text": texto, "disable_web_page_preview": True}
        ).encode(),
        headers={"Content-Type": "application/json"},
    )
    urllib.request.urlopen(req, timeout=20).read()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sin-purga", action="store_true")
    ap.add_argument("--sin-telegram", action="store_true")
    a = ap.parse_args()

    lineas = ["🚀 Después del despliegue"]
    if not a.sin_purga:
        lineas.append(purgar())
    fallas, n_pag, n_chunks = verificar()
    if fallas:
        lineas.append(f"❌ {len(fallas)} problema(s) en {n_pag} páginas y {n_chunks} archivos:")
        lineas += [f"• {f}" for f in fallas[:15]]
        lineas.append(
            "Arreglo: copiar /app/.next/static de la imagen anterior al contenedor y reiniciarlo."
        )
    else:
        lineas.append(f"✅ {n_pag} páginas y {n_chunks} archivos /_next/static responden 200")
    texto = "\n".join(lineas)
    print(texto)
    if not a.sin_telegram:
        try:
            telegram(texto)
        except Exception as e:
            print(f"(no se pudo avisar por Telegram: {e})", file=sys.stderr)
    return 1 if fallas else 0


if __name__ == "__main__":
    sys.exit(main())
