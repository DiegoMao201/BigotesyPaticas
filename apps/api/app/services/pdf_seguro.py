"""HTML → PDF sin acceso libre al servidor ni a la red (28-dic-2026).

WeasyPrint abre cualquier dirección que encuentre en el HTML, incluidos archivos del
servidor (`file://`), que además puede adjuntar al PDF. Aquí solo se permiten imágenes
embebidas, los archivos de `app/templates` y las tipografías de Google.
"""

from __future__ import annotations

from pathlib import Path
from urllib.parse import unquote, urlsplit

PLANTILLAS = (Path(__file__).parent.parent / "templates").resolve()
_FUENTES = {"fonts.googleapis.com", "fonts.gstatic.com"}


def permitida(url: str) -> bool:
    u = urlsplit(url)
    if u.scheme == "data":
        return True
    if u.scheme == "https":
        return u.hostname in _FUENTES
    if u.scheme == "file" and not u.netloc:
        return Path(unquote(u.path)).resolve().is_relative_to(PLANTILLAS)
    return False


def html_a_pdf(html: str) -> bytes:
    from weasyprint import HTML
    from weasyprint.urls import URLFetcher

    class _Fetcher(URLFetcher):
        def fetch(self, url, headers=None):
            if not permitida(url):
                raise ValueError("Dirección no permitida en el PDF")
            return super().fetch(url, headers)

    return HTML(
        string=html,
        base_url=PLANTILLAS.as_uri() + "/",
        url_fetcher=_Fetcher(timeout=8, allow_redirects=False),
    ).write_pdf()
