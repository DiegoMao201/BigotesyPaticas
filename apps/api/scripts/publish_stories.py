#!/usr/bin/env python3
"""Worker de publicación de Stories — Bigotes y Paticas.

Cron integrado en Dockerfile CMD cada 5 minutos.
Publica stories aprobadas en Instagram + Facebook via Graph API.

Para contenido de VIDEO, además de la Story (24h) también publica:
  - Reel de Instagram con share_to_feed=true -- en Instagram un Reel con ese
    flag queda en la pestaña Reels Y en el feed principal con una sola
    llamada, no hace falta nada aparte.
  - Reel de Facebook (/video_reels) -- a diferencia de Instagram, un Reel de
    Facebook NO garantiza aparecer en el feed de la página.
  - Post de video normal en el feed de Facebook (/videos) -- aparte del Reel,
    porque en Facebook feed y Reel son dos publicaciones independientes.
Cada destino se intenta de forma independiente (un fallo no bloquea a los
demás); el contenido de imagen sigue publicándose solo como Story, igual
que antes (Instagram no admite Reels de imagen).

post_type='story_only' (28-sep-2026): solo la Story de IG y FB, sin Reel ni feed.
Sirve para repetir una pieza varios días en historias sin duplicar el Reel
(Diego: "en reel y en feed una sola vez, en historias toda la semana").

post_type='feed_post' (1-ene-2027): imagen que queda en el feed de IG y FB, sin
Story. En Facebook se agrega el enlace de swipe_up_url, que allí sí se puede tocar.
"""

from __future__ import annotations

import asyncio
import logging
import os
import sys
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

sys.path.insert(0, "/app")

try:
    import psycopg2
except ModuleNotFoundError:
    import psycopg as psycopg2

import contextlib

import requests

log = logging.getLogger(__name__)
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

_BOGOTA = ZoneInfo("America/Bogota")
META_BASE = "https://graph.facebook.com/v18.0"
DB_URL = (
    os.environ.get("DATABASE_URL_SYNC", "")
    .replace("postgresql+asyncpg://", "postgresql://")
    .replace("postgresql+psycopg://", "postgresql://")
)


def _token() -> str:
    t = os.environ.get("META_ACCESS_TOKEN", "")
    if not t:
        raise RuntimeError("META_ACCESS_TOKEN no configurado")
    return t


def get_config(cur) -> dict:
    cur.execute("SELECT key, value FROM content.engine_config WHERE key LIKE 'stories%'")
    return {r[0]: r[1] for r in cur.fetchall()}


def cerrar_promociones(cur, conn) -> None:
    """Candados de las promociones de producto (17-oct-2026).

    Diego pidió promocionar dos productos con historias diarias y reels "hasta
    vender". Dos cosas no pueden quedar en manos de la memoria de nadie:

    1. **Oferta vencida → precio normal.** Si `attributes.oferta_hasta` ya pasó,
       el precio vuelve a `compare_at_price` y se borra el tachado. Google no
       puede seguir viendo un "antes/ahora" que ya no es verdad.
    2. **Producto agotado u oferta terminada → no se publica más.** Las piezas
       aprobadas con `product_id` de un producto sin stock o sin oferta se pasan
       a `rejected` con el motivo, para no anunciar algo que no se puede vender.

    Nunca lanza: un fallo aquí no puede frenar el resto de la cola.
    """
    try:
        hoy = datetime.now(_BOGOTA).date().isoformat()
        cur.execute(
            """
            UPDATE catalog.products
               SET price = compare_at_price, compare_at_price = NULL,
                   attributes = attributes - 'oferta_hasta' || jsonb_build_object('oferta_cerrada', %s::text),
                   updated_at = now()
             WHERE attributes ? 'oferta_hasta' AND attributes->>'oferta_hasta' < %s
               AND compare_at_price IS NOT NULL
            RETURNING name
            """,
            (hoy, hoy),
        )
        for (nombre,) in cur.fetchall():
            log.info("PROMO · oferta vencida, precio normal de nuevo: %s", nombre)
        cur.execute(
            """
            UPDATE content.story_posts sp
               SET status = 'rejected', updated_at = now(),
                   error_message = CASE
                       WHEN p.compare_at_price IS NULL THEN 'Retirada: la oferta del producto terminó'
                       ELSE 'Retirada: producto agotado' END
              FROM catalog.products p
             WHERE sp.product_id = p.id AND sp.status = 'approved' AND sp.published_at IS NULL
               AND (p.compare_at_price IS NULL
                    OR COALESCE((SELECT SUM(quantity) FROM inventory.stock s WHERE s.product_id = p.id), 0) <= 0)
            RETURNING sp.id, p.name
            """
        )
        for sid, nombre in cur.fetchall():
            log.info("PROMO · pieza %s retirada (%s)", sid, nombre)
        conn.commit()
    except Exception:
        conn.rollback()
        log.exception("PROMO · falló el cierre de promociones; la cola sigue")


def get_pending_stories(cur) -> list[dict]:
    """Stories aprobadas cuya hora ya llegó. Antes esto exigía scheduled_at
    dentro de la última hora -- si el dueño del negocio tardaba más de 1h en
    aprobar (normal con un calendario de varias piezas por día), la pieza
    quedaba fuera de la ventana para siempre y nunca se publicaba, sin
    avisar nada (pasó con la primera pieza del manifiesto de septiembre).
    Ahora solo exige que ya haya llegado la hora -- se aprobó, se publica,
    sin importar cuánto tiempo pasó -- con un tope de seguridad de 30 días
    para no disparar por accidente algo aprobado hace meses.
    """
    now = datetime.now(_BOGOTA).replace(tzinfo=None)
    safety_floor = now - timedelta(days=30)
    cur.execute(
        """
        SELECT * FROM content.story_posts
        WHERE status = 'approved'
          AND scheduled_at <= %s
          AND scheduled_at >= %s
        ORDER BY scheduled_at ASC
        LIMIT 10
    """,
        (now, safety_floor),
    )
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, row, strict=False)) for row in cur.fetchall()]


def publish_ig_story(media_url: str, caption: str, is_video: bool = True) -> str:
    """Publica story (video o imagen) en Instagram. Retorna ig_story_id."""
    ig_id = os.environ.get("META_INSTAGRAM_BUSINESS_ID", "")
    token = _token()
    if not ig_id:
        raise RuntimeError("META_INSTAGRAM_BUSINESS_ID no configurado")

    # Step 1: crear container de story (video o imagen)
    media_params = {"video_url": media_url} if is_video else {"image_url": media_url}
    r = requests.post(
        f"{META_BASE}/{ig_id}/media",
        params={
            "media_type": "STORIES",
            **media_params,
            "caption": caption[:2200],
            "access_token": token,
        },
        timeout=60,
    )
    r.raise_for_status()
    container_id = r.json()["id"]
    log.info("IG story container: %s", container_id)

    # Step 2: esperar que el video se procese (polling)
    for attempt in range(20):
        time.sleep(8)
        s = requests.get(
            f"{META_BASE}/{container_id}",
            params={"fields": "status_code,status", "access_token": token},
            timeout=30,
        )
        s.raise_for_status()
        status_code = s.json().get("status_code", "")
        log.info("IG story status: %s (intento %d)", status_code, attempt + 1)
        if status_code == "FINISHED":
            break
        if status_code == "ERROR":
            raise RuntimeError(f"IG story processing error: {s.json()}")

    # Step 3: publicar
    r2 = requests.post(
        f"{META_BASE}/{ig_id}/media_publish",
        params={"creation_id": container_id, "access_token": token},
        timeout=30,
    )
    r2.raise_for_status()
    story_id = r2.json()["id"]
    log.info("IG story publicada: %s", story_id)
    return story_id


def publish_fb_story(video_url: str) -> str:
    """Publica video story en Facebook Page via resumable upload. Retorna fb_story_id."""
    page_id = os.environ.get("META_PAGE_ID", "")
    page_token = os.environ.get("META_MESSENGER_TOKEN") or _token()
    if not page_id:
        raise RuntimeError("META_PAGE_ID no configurado")

    # Descargar video desde CDN
    video_bytes = requests.get(video_url, timeout=120).content
    file_size = len(video_bytes)

    # Fase 1: iniciar sesión de upload
    start_r = requests.post(
        f"{META_BASE}/{page_id}/video_stories",
        data={"upload_phase": "start", "file_size": file_size, "access_token": page_token},
        timeout=30,
    )
    start_r.raise_for_status()
    start_data = start_r.json()
    video_id = start_data["video_id"]
    upload_url = start_data["upload_url"]
    log.info("FB story upload session: %s", video_id)

    # Fase 2: transferir bytes
    transfer_r = requests.post(
        upload_url,
        headers={
            "Authorization": f"OAuth {page_token}",
            "offset": "0",
            "file_size": str(file_size),
            "Content-Type": "video/mp4",
        },
        data=video_bytes,
        timeout=180,
    )
    transfer_r.raise_for_status()
    log.info("FB story transferida: %s", transfer_r.json().get("message", "")[:80])

    # Fase 3: finalizar
    finish_r = requests.post(
        f"{META_BASE}/{page_id}/video_stories",
        data={"upload_phase": "finish", "video_id": video_id, "access_token": page_token},
        timeout=30,
    )
    finish_r.raise_for_status()
    story_id = finish_r.json().get("post_id") or finish_r.json().get("id", "")
    log.info("FB story publicada: %s", story_id)
    return story_id


def publish_fb_story_image(image_url: str) -> str:
    """Publica story de imagen en Facebook Page (flujo photo_stories, distinto
    al de video: primero se sube la foto sin publicarla al feed, luego se
    convierte en story). Retorna fb_story_id."""
    page_id = os.environ.get("META_PAGE_ID", "")
    page_token = os.environ.get("META_MESSENGER_TOKEN") or _token()
    if not page_id:
        raise RuntimeError("META_PAGE_ID no configurado")

    # Fase 1: subir la foto sin publicarla en el feed
    photo_r = requests.post(
        f"{META_BASE}/{page_id}/photos",
        params={"url": image_url, "published": "false", "access_token": page_token},
        timeout=60,
    )
    photo_r.raise_for_status()
    photo_id = photo_r.json()["id"]
    log.info("FB story foto subida (sin publicar): %s", photo_id)

    # Fase 2: convertir la foto en story
    story_r = requests.post(
        f"{META_BASE}/{page_id}/photo_stories",
        params={"photo_id": photo_id, "access_token": page_token},
        timeout=30,
    )
    story_r.raise_for_status()
    story_id = story_r.json().get("post_id") or story_r.json().get("id", "")
    log.info("FB story (imagen) publicada: %s", story_id)
    return story_id


def publish_ig_reel(video_url: str, caption: str, cover_url: str | None = None) -> str:
    """Publica Reel en Instagram con share_to_feed=true (queda en Reels Y en
    el feed principal con esta única llamada). Si se pasa cover_url, ese es
    el fotograma de portada; si no, Instagram elige uno automático del
    video. Retorna ig_reel_id."""
    ig_id = os.environ.get("META_INSTAGRAM_BUSINESS_ID", "")
    token = _token()
    if not ig_id:
        raise RuntimeError("META_INSTAGRAM_BUSINESS_ID no configurado")

    params = {
        "media_type": "REELS",
        "video_url": video_url,
        "caption": caption[:2200],
        "share_to_feed": "true",
        "access_token": token,
    }
    if cover_url:
        params["cover_url"] = cover_url

    r = requests.post(
        f"{META_BASE}/{ig_id}/media",
        params=params,
        timeout=60,
    )
    r.raise_for_status()
    container_id = r.json()["id"]
    log.info("IG reel container: %s", container_id)

    for attempt in range(20):
        time.sleep(8)
        s = requests.get(
            f"{META_BASE}/{container_id}",
            params={"fields": "status_code,status", "access_token": token},
            timeout=30,
        )
        s.raise_for_status()
        status_code = s.json().get("status_code", "")
        log.info("IG reel status: %s (intento %d)", status_code, attempt + 1)
        if status_code == "FINISHED":
            break
        if status_code == "ERROR":
            raise RuntimeError(f"IG reel processing error: {s.json()}")

    r2 = requests.post(
        f"{META_BASE}/{ig_id}/media_publish",
        params={"creation_id": container_id, "access_token": token},
        timeout=30,
    )
    r2.raise_for_status()
    reel_id = r2.json()["id"]
    log.info("IG reel publicado: %s", reel_id)
    return reel_id


def publish_fb_reel(video_url: str, caption: str) -> str:
    """Publica Reel en Facebook Page via resumable upload (mismo patrón de
    3 fases que publish_fb_story, apuntando a /video_reels). Retorna
    fb_reel_id. No garantiza feed -- para eso, publish_fb_feed_video."""
    page_id = os.environ.get("META_PAGE_ID", "")
    page_token = os.environ.get("META_MESSENGER_TOKEN") or _token()
    if not page_id:
        raise RuntimeError("META_PAGE_ID no configurado")

    video_bytes = requests.get(video_url, timeout=120).content
    file_size = len(video_bytes)

    start_r = requests.post(
        f"{META_BASE}/{page_id}/video_reels",
        data={"upload_phase": "start", "file_size": file_size, "access_token": page_token},
        timeout=30,
    )
    start_r.raise_for_status()
    start_data = start_r.json()
    video_id = start_data["video_id"]
    upload_url = start_data["upload_url"]
    log.info("FB reel upload session: %s", video_id)

    transfer_r = requests.post(
        upload_url,
        headers={
            "Authorization": f"OAuth {page_token}",
            "offset": "0",
            "file_size": str(file_size),
            "Content-Type": "video/mp4",
        },
        data=video_bytes,
        timeout=180,
    )
    transfer_r.raise_for_status()
    log.info("FB reel transferido: %s", transfer_r.json().get("message", "")[:80])

    finish_r = requests.post(
        f"{META_BASE}/{page_id}/video_reels",
        data={
            "upload_phase": "finish",
            "video_id": video_id,
            "video_state": "PUBLISHED",
            "description": caption[:2200],
            "access_token": page_token,
        },
        timeout=30,
    )
    finish_r.raise_for_status()
    reel_id = finish_r.json().get("post_id") or finish_r.json().get("id", "")
    log.info("FB reel publicado: %s", reel_id)
    return reel_id


def publish_fb_feed_video(video_url: str, caption: str) -> str:
    """Publica un video normal en el feed de la Page -- independiente del
    Reel, porque en Facebook (a diferencia de Instagram) un Reel no
    garantiza aparecer en el feed. Retorna el id del post."""
    page_id = os.environ.get("META_PAGE_ID", "")
    page_token = os.environ.get("META_MESSENGER_TOKEN") or _token()
    if not page_id:
        raise RuntimeError("META_PAGE_ID no configurado")

    r = requests.post(
        f"{META_BASE}/{page_id}/videos",
        params={
            "file_url": video_url,
            "description": caption[:2200],
            "access_token": page_token,
        },
        timeout=180,
    )
    r.raise_for_status()
    video_id = r.json().get("id", "")
    log.info("FB feed video publicado: %s", video_id)
    return video_id


async def publish_feed_image(
    image_url: str, caption: str, link: str | None
) -> tuple[str | None, str | None, list[str]]:
    """Imagen en el feed de Instagram y de Facebook. Cada red falla por separado."""
    from app.services.meta_publisher import publish_to_meta

    post = {"image_url": image_url, "caption": caption}
    ig_id = fb_id = None
    errors: list[str] = []
    try:
        ig_id = (await publish_to_meta(post, "instagram", dry_run=False))["instagram_post_id"]
    except Exception as e:
        log.warning("IG feed falló: %s", e)
        errors.append(f"IG feed: {e}"[:300])
    try:
        r = await publish_to_meta({**post, "cta_url": link}, "facebook", dry_run=False)
        fb_id = r["facebook_post_id"]
    except Exception as e:
        log.warning("FB feed falló: %s", e)
        errors.append(f"FB feed: {e}"[:300])
    return ig_id, fb_id, errors


async def publish_story(story: dict, dry_run: bool, cur, conn) -> bool:
    story_id = str(story["id"])

    cur.execute(
        "UPDATE content.story_posts SET status='publishing', updated_at=NOW() WHERE id=%s",
        (story_id,),
    )
    conn.commit()

    ig_id = fb_id = None
    ig_reel_id = fb_reel_id = fb_feed_id = None
    errors: list[str] = []

    if dry_run:
        log.info("[dry-run] Story %s — NO se publica en Meta", story_id[:8])
    else:
        is_image = story.get("media_type") == "image"
        media_url = story.get("base_image_url", "") if is_image else story.get("video_url", "")
        caption = story.get("caption", "") or ""
        if not media_url:
            errors.append("Sin video_url" if not is_image else "Sin base_image_url")
        elif is_image and story.get("post_type") == "feed_post":
            ig_id, fb_feed_id, errors = await publish_feed_image(
                media_url, caption, story.get("swipe_up_url")
            )
        else:
            try:
                ig_id = publish_ig_story(media_url, caption, is_video=not is_image)
            except Exception as e:
                log.warning("IG story falló: %s", e)
                errors.append(f"IG story: {e}"[:300])

            try:
                fb_id = (
                    publish_fb_story_image(media_url) if is_image else publish_fb_story(media_url)
                )
            except Exception as e:
                log.warning("FB story falló: %s", e)
                errors.append(f"FB story: {e}"[:300])

            # Reel (IG+FB) y feed de video (FB) -- solo video, Instagram no
            # admite Reels de imagen. base_image_url, para contenido de
            # video, se reutiliza como portada 9:16 (no es la imagen
            # principal como en un post de imagen) -- ver cover_url del Reel.
            if not is_image and story.get("post_type") != "story_only":
                cover_url = story.get("base_image_url") or None
                try:
                    ig_reel_id = publish_ig_reel(media_url, caption, cover_url=cover_url)
                except Exception as e:
                    log.warning("IG reel falló: %s", e)
                    errors.append(f"IG reel: {e}"[:300])

                try:
                    fb_reel_id = publish_fb_reel(media_url, caption)
                except Exception as e:
                    log.warning("FB reel falló: %s", e)
                    errors.append(f"FB reel: {e}"[:300])

                try:
                    fb_feed_id = publish_fb_feed_video(media_url, caption)
                except Exception as e:
                    log.warning("FB feed falló: %s", e)
                    errors.append(f"FB feed: {e}"[:300])

    now = datetime.now(_BOGOTA).replace(tzinfo=None)
    any_success = any([ig_id, fb_id, ig_reel_id, fb_reel_id, fb_feed_id])
    error_message = " | ".join(errors)[:2000] if errors else None

    if not any_success and error_message:
        cur.execute(
            """
            UPDATE content.story_posts
            SET status='failed', error_message=%s, updated_at=%s
            WHERE id=%s
        """,
            (error_message, now, story_id),
        )
        conn.commit()
        return False

    cur.execute(
        """
        UPDATE content.story_posts
        SET status='published', published_at=%s, expires_at=%s,
            instagram_story_id=%s, facebook_story_id=%s,
            instagram_reel_id=%s, facebook_reel_id=%s, facebook_feed_id=%s,
            dry_run=%s, error_message=%s, updated_at=%s
        WHERE id=%s
    """,
        (
            now,
            now + timedelta(hours=24),
            ig_id,
            fb_id,
            ig_reel_id,
            fb_reel_id,
            fb_feed_id,
            dry_run,
            error_message,
            now,
            story_id,
        ),
    )
    conn.commit()
    log.info(
        "Story %s publicada IG_story=%s FB_story=%s IG_reel=%s FB_reel=%s FB_feed=%s dry=%s",
        story_id[:8],
        ig_id,
        fb_id,
        ig_reel_id,
        fb_reel_id,
        fb_feed_id,
        dry_run,
    )
    publicar_landing(conn, cur, story_id)
    return True


def publicar_landing(conn, cur, story_id: str) -> None:
    """Saca del borrador la página de /noticias asociada a esta pieza.

    La landing se crea cuando se arma el video, pero apagada: se enciende aquí,
    cuando la pieza YA salió a las redes. Así la web nunca publica algo que Diego
    no aprobó, y Google ve la nota el mismo día que la gente la ve en el celular.

    Si algo falla aquí NO se toca el resultado de la publicación: la pieza ya salió
    y no tiene sentido marcarla como fallida por una página web.
    """
    try:
        cur.execute(
            "SELECT slug FROM content.blog_posts WHERE story_id = %s AND published_at IS NULL",
            (story_id,),
        )
        fila = cur.fetchone()
        if not fila:
            return
        slug = fila[0]
        # el endpoint pone la fecha y avisa a IndexNow de una vez; hacerlo aquí a
        # mano dejaría la página publicada pero sin avisarle a los buscadores
        r = requests.post(f"http://localhost:8000/v1/blog/posts/{slug}/publicar", timeout=20)
        if r.status_code != 200:
            log.warning("landing %s: la API respondió %s %s", slug, r.status_code, r.text[:120])
            return
        try:
            requests.post(
                "https://bigotesypaticas.com/api/revalidate",
                json={"paths": ["/noticias", f"/noticias/{slug}"]},
                headers={"Authorization": f"Bearer {os.environ.get('REVALIDATE_TOKEN', '')}"},
                timeout=15,
            )
        except requests.RequestException as e:
            log.warning("landing %s publicada, pero la tienda no se refrescó: %s", slug, e)
        log.info("Landing publicada: https://bigotesypaticas.com/noticias/%s", slug)
    except Exception as e:
        log.warning("no se pudo publicar la landing de %s: %s", story_id[:8], e)
        with contextlib.suppress(Exception):
            conn.rollback()


async def run():
    if not DB_URL:
        log.error("DATABASE_URL_SYNC no configurada")
        sys.exit(1)

    conn = psycopg2.connect(DB_URL, connect_timeout=10)
    cur = conn.cursor()

    cfg = get_config(cur)
    if cfg.get("stories_active") != "true":
        log.info("Stories engine inactivo — exit")
        conn.close()
        return

    dry_run = cfg.get("stories_dry_run_mode") == "true"
    if not dry_run:
        cerrar_promociones(cur, conn)
    stories = get_pending_stories(cur)

    if not stories:
        log.info("Sin stories aprobadas pendientes")
        conn.close()
        return

    log.info("Publicando %d stories (dry_run=%s)...", len(stories), dry_run)
    ok = failed = 0
    for story in stories:
        success = await publish_story(story, dry_run, cur, conn)
        if success:
            ok += 1
        else:
            failed += 1

    conn.close()
    log.info("Stories — publicadas: %d, fallidas: %d", ok, failed)


if __name__ == "__main__":
    asyncio.run(run())
