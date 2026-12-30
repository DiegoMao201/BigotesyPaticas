"""Ninguna ruta queda sin candado por descuido (28-dic-2026).

Si esta prueba falla, la ruta nueva responde a cualquiera en internet: ponle
`require_permission(...)` o `PortalUser`. Solo si DEBE ser pública va en la lista.
"""

import asyncio
from types import SimpleNamespace

import pytest
from app.deps import interno_o_permiso
from app.main import app
from fastapi import HTTPException
from fastapi.routing import iter_route_contexts

CANDADOS = {
    "get_current_user",
    "require_permission.<locals>._check",
    "interno_o_permiso.<locals>._check",
    "require_superadmin",
}
PUBLICAS = {
    "GET /", "GET /health", "GET /health/ready", "GET /version",
    "GET /v1/blog/posts", "GET /v1/blog/posts/{slug}", "GET /v1/landings", "GET /v1/landings/{slug}",
    "GET /v1/search", "GET /v1/search/redirect", "GET /v1/seo/sitemap-data", "GET /v1/catalog/products.xml",
    # Catálogo: sin sesión no llevan costos (`marcar_costos`).
    "GET /v1/products", "GET /v1/products/catalog", "GET /v1/products/catalog/brands",
    "GET /v1/products/catalog/categories",
    "GET /v1/products/mas-vendidos", "GET /v1/products/{product_id}",
    "GET /v1/products/by-barcode/{code:path}", "GET /v1/products/by-slug/{slug}",
    "GET /v1/products/by-slug/{slug}/redirect-target",
    "GET /v1/products/{product_id}/presentaciones", "GET /v1/products/{product_id}/related",
    "GET /v1/premios",
    "GET /v1/brands", "GET /v1/categories", "GET /v1/products/{product_id}/reviews", "GET /v1/reviews/feed",
    "POST /v1/products/{product_id}/reviews/{review_id}/helpful", "GET /v1/public/gbp-reviews",
    "POST /v1/contact/send", "POST /v1/contact/review", "POST /v1/contact/newsletter",
    "GET /v1/community/reglas", "POST /v1/community/reports",
    "POST /v1/auth/login", "POST /v1/auth/refresh",
    "POST /v1/portal/auth/signup", "POST /v1/portal/auth/login", "POST /v1/portal/auth/logout",
    "POST /v1/portal/auth/delete-request", "GET /v1/portal/auth/google/config",
    "POST /v1/portal/auth/passkey/login/options", "POST /v1/portal/auth/passkey/login/verify",
    "POST /v1/portal/auth/google", "POST /v1/portal/auth/apple", "POST /v1/portal/auth/google/link", "POST /v1/portal/auth/login/correo",
    "POST /v1/portal/auth/login/reenviar", "POST /v1/portal/auth/login/verificar",
    "GET /v1/public/grooming/availability", "POST /v1/public/grooming/book", "POST /v1/public/orders",
    "GET /v1/public/shipping/departamentos", "POST /v1/public/shipping/quote", "POST /v1/public/pago-libre",
    "GET /v1/payments/{referencia}/cobro", "GET /v1/payments/{referencia}/estado",
    "GET /api/v1/payments/{referencia}/cobro", "GET /api/v1/payments/{referencia}/estado",
    "GET /v1/public/chat/estado", "POST /v1/public/chat", "GET /v1/public/chat/{sesion}",
    "GET /v1/portal/notifications/push/config", "GET /v1/portal/service-status",
    "GET /v1/public/community/lost", "GET /v1/public/community/lost/{event_id}",
    "GET /v1/public/community/found", "GET /v1/public/community/found/{event_id}",
    "GET /v1/public/community/adoption", "GET /v1/public/community/adoption/{listing_id}",
    "POST /v1/public/community/adoption/quick-post", "GET /v1/public/community/success",
    "GET /v1/public/community/comments/{entity_type}/{entity_id}",
    "POST /v1/public/community/comments/{entity_type}/{entity_id}",
    "GET /v1/partners", "GET /v1/partners/{slug}", "GET /v1/partners/{slug}/services",
    "GET /v1/partners/{slug}/availability",
    "POST /v1/partner/auth/register", "POST /v1/partner/auth/login", "POST /v1/partner/auth/refresh",
}  # fmt: skip
# Se protegen por dentro: firma del que envía, enlace firmado, cookie o secreto.
FIRMADAS = {
    "POST /v1/webhooks/bold", "POST /api/v1/webhooks/bold", "GET /v1/webhooks/whatsapp",
    "POST /v1/webhooks/whatsapp", "GET /v1/webhooks/messenger", "POST /v1/webhooks/messenger",
    "GET /v1/tiktok/oauth/callback", "GET /v1/portal/notifications/events",
    "GET /v1/public/calificar/{order_id}/{product_id}/{rating}",
    "POST /v1/public/calificar/{order_id}/{product_id}/comentario",
}  # fmt: skip


def _dependencias(d):
    for x in d.dependencies:
        yield getattr(x.call, "__qualname__", "")
        yield from _dependencias(x)


def test_ninguna_ruta_abierta_por_descuido():
    abiertas = set()
    total = 0
    for r in iter_route_contexts(app.routes):
        if getattr(r, "dependant", None) is None:
            continue
        total += 1
        con = set(_dependencias(r.dependant))
        if not con & CANDADOS and not any("portal_customer" in c or "partner" in c for c in con):
            abiertas |= {f"{m} {r.path}" for m in r.methods if m != "HEAD"}
    assert total > 300
    assert abiertas - PUBLICAS - FIRMADAS == set()


@pytest.mark.parametrize(
    ("ip", "cabeceras", "pasa"),
    [
        ("127.0.0.1", {}, True),
        ("10.0.1.1", {}, False),
        ("127.0.0.1", {"x-forwarded-for": "127.0.0.1"}, False),
    ],
)
def test_publicar_solo_desde_el_servidor(ip, cabeceras, pasa):
    pedido = SimpleNamespace(client=SimpleNamespace(host=ip), headers=cabeceras)
    candado = interno_o_permiso("catalog:write")
    if pasa:
        asyncio.run(candado(pedido, None, None))
    else:
        with pytest.raises(HTTPException) as e:
            asyncio.run(candado(pedido, None, None))
        assert e.value.status_code == 401
