"""Una imagen de feed va al feed de las dos redes y nunca a historias."""

import asyncio
from unittest.mock import MagicMock

from scripts import publish_stories as ps


def _correr(monkeypatch, post_type, falla=None):
    vistos = []

    async def falso(post, red, dry_run=True):
        vistos.append((red, post.get("cta_url")))
        if red == falla:
            raise RuntimeError("caída")
        return {f"{red}_post_id": f"{red}-1"}

    monkeypatch.setattr("app.services.meta_publisher.publish_to_meta", falso)
    monkeypatch.setattr(ps, "publish_ig_story", lambda *a, **k: vistos.append("historia") or "h1")
    monkeypatch.setattr(ps, "publish_fb_story_image", lambda *a: vistos.append("historia") or "h2")
    monkeypatch.setattr(ps, "publicar_landing", lambda *a: None)
    fila = {
        "id": "x" * 36,
        "post_type": post_type,
        "media_type": "image",
        "base_image_url": "https://x/y.jpg",
        "caption": "hola",
        "swipe_up_url": "https://bigotesypaticas.com/app",
    }
    return asyncio.run(ps.publish_story(fila, False, MagicMock(), MagicMock())), vistos


def test_feed_va_a_las_dos_redes_sin_historia(monkeypatch):
    ok, vistos = _correr(monkeypatch, "feed_post")
    assert ok
    assert vistos == [("instagram", None), ("facebook", "https://bigotesypaticas.com/app")]


def test_si_una_red_falla_la_otra_sale(monkeypatch):
    ok, vistos = _correr(monkeypatch, "feed_post", falla="instagram")
    assert ok and len(vistos) == 2


def test_la_historia_sigue_igual(monkeypatch):
    ok, vistos = _correr(monkeypatch, "story_only")
    assert ok and vistos == ["historia", "historia"]
