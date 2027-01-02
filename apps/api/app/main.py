"""Bigotes y Paticas API — entrypoint FastAPI."""

from __future__ import annotations

import asyncio
import os
from pathlib import Path

import structlog
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import DBAPIError, IntegrityError
from starlette.middleware.base import BaseHTTPMiddleware

from app import __version__
from app.api import api_router
from app.config import get_settings
from app.middleware import RequestIDMiddleware, configure_logging

settings = get_settings()
configure_logging(settings.log_level)
log = structlog.get_logger("startup")


def _revisa(detalle: str) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": detalle})


def create_app() -> FastAPI:
    app = FastAPI(
        title=settings.app_name,
        version=__version__,
        # En producción no se publica el mapa de la API (3-dic-2026): /docs, /redoc y
        # /openapi.json le mostraban a cualquiera la lista completa de rutas del admin.
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None if settings.is_production else "/redoc",
        openapi_url=None if settings.is_production else "/openapi.json",
        # 22-dic-2026: fuera ORJSONResponse. orjson (todas las versiones hasta la 3.13.0)
        # tiene una falla CRÍTICA sin parche (GHSA-x24x-6cph-g679: escribe fuera del búfer
        # al cerrar listas anidadas) y aquí pasaba TODA respuesta por ella. La respuesta
        # JSON por defecto de FastAPI usa la librería estándar.
    )

    app.add_middleware(RequestIDMiddleware)

    # 29-sep-2026: un error no controlado salía como 500 SIN cabeceras CORS (lo genera
    # Starlette por fuera de CORSMiddleware), así que el navegador no podía leerlo y el
    # admin decía "No se pudo conectar con el servidor" (p. ej. al crear un cliente con
    # una cédula repetida). Este middleware, dentro de CORS, lo convierte en un 500 legible.
    class _ErrorLegible(BaseHTTPMiddleware):
        async def dispatch(self, request: Request, call_next):
            try:
                return await call_next(request)
            except Exception:
                return JSONResponse(
                    status_code=500,
                    content={
                        "detail": "Ocurrió un error en el servidor. Intenta de nuevo; si sigue, avísanos."
                    },
                )

    app.add_middleware(_ErrorLegible)

    # Bitácora de colaboradores (14-dic-2026): toda petición del admin que cambia algo queda
    # anotada con quién, qué, resultado e IP. Se anota después de responder, sin demorar.
    class _Actividad(BaseHTTPMiddleware):
        async def dispatch(self, request: Request, call_next):
            response = await call_next(request)
            auth = request.headers.get("authorization", "")
            if (
                request.method in ("POST", "PUT", "PATCH", "DELETE")
                and request.url.path.startswith("/v1/")
                and auth[:7].lower() == "bearer "
            ):
                from app.services.actividad import anotar_peticion, ip_de

                tarea = asyncio.create_task(
                    anotar_peticion(
                        auth[7:],
                        request.method,
                        request.url.path,
                        response.status_code,
                        ip_de(request.headers),
                    )
                )
                _tareas.add(tarea)
                tarea.add_done_callback(_tareas.discard)
            return response

    _tareas: set = set()
    app.add_middleware(_Actividad)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID"],
    )

    @app.exception_handler(IntegrityError)
    async def _dato_repetido(request: Request, exc: IntegrityError) -> JSONResponse:
        log.warning("integrity_error", path=request.url.path, error=str(exc.orig)[:300])
        return JSONResponse(
            status_code=409,
            content={
                "detail": "Ese dato ya está registrado (por ejemplo, la cédula o el código). Revisa si ya existe."
            },
        )

    # 30-dic-2026: un dato que la base no acepta (un peso de 4500, un texto larguísimo) salía
    # como "error en el servidor". Es un dato por corregir, y así se le dice a la persona.
    @app.exception_handler(DBAPIError)
    async def _dato_fuera_de_rango(request: Request, exc: DBAPIError) -> JSONResponse:
        clase = str(getattr(exc.orig, "sqlstate", None) or "")[:2]
        if clase != "22" and "invalid input for query argument" not in str(exc.orig):
            raise exc
        log.warning("dato_invalido", path=request.url.path, error=str(exc.orig)[:300])
        return _revisa(
            "Un dato no es válido: revisa los números, las fechas y los textos muy largos."
        )

    @app.exception_handler(ValueError)
    async def _fecha_o_id_mal_escrito(request: Request, exc: ValueError) -> JSONResponse:
        t = str(exc)
        if "isoformat" not in t and "hexadecimal UUID" not in t:
            raise exc
        log.warning("dato_invalido", path=request.url.path, error=t[:300])
        return _revisa("Una fecha o un código no es válido. Revísalo e intenta de nuevo.")

    # El detalle de FastAPI es una lista en inglés: las apps mostraban "Error de API".
    @app.exception_handler(RequestValidationError)
    async def _formulario(request: Request, exc: RequestValidationError) -> JSONResponse:
        e = exc.errors()[0] if exc.errors() else {}
        msg = str(e.get("msg", ""))
        if msg.startswith("Value error, "):
            detalle = msg.removeprefix("Value error, ")
        else:
            campo = str((e.get("loc") or ["un dato"])[-1]).replace("_", " ")
            detalle = f"Revisa este dato: {campo}."
        log.warning(
            "formulario_invalido",
            path=request.url.path,
            campos=[(".".join(map(str, x["loc"])), x["type"]) for x in exc.errors()][:6],
        )
        return _revisa(detalle)

    app.include_router(api_router)

    # Servir archivos de media (fotos de mascotas, facturas)
    _media_root = Path(os.getenv("PORTAL_UPLOADS_PATH", "/data/portal-uploads"))
    _media_root.mkdir(parents=True, exist_ok=True)
    app.mount("/media", StaticFiles(directory=str(_media_root)), name="media")

    @app.on_event("startup")
    async def _startup() -> None:
        log.info(
            "api_started",
            version=__version__,
            environment=settings.environment,
        )
        # Conciliación de pagos de Bold: rescata los pagos cuyo webhook se perdió.
        # Se guarda la referencia a la tarea porque asyncio solo mantiene una
        # referencia débil a las tareas sueltas y el recolector puede llevársela a
        # media ejecución — la tarea desaparecería sin un solo mensaje de error.
        #
        # Si algún día la API corre con varias réplicas, este bucle correrá en cada
        # una. No rompe nada (todo el camino es idempotente y la base arbitra), pero
        # multiplica las consultas a Bold; entonces convendría moverlo a un cron.
        # Por cumplir de WhatsApp: relee los chats que quedaron sin leer (30-nov-2026).
        from app.services import bold, pendientes
        from app.services.conciliacion_bold import bucle_conciliacion

        app.state.tarea_pendientes = asyncio.create_task(pendientes.bucle())

        # Chat de Don Bigotes (web y app): se borra a los 12 meses (política de privacidad v3).
        from app.services import retencion_chat

        app.state.tarea_retencion = asyncio.create_task(retencion_chat.bucle())

        # Clientes del admin → Google Contactos → celular y WhatsApp (28-dic-2026).
        from app.services import google_contactos

        app.state.tarea_contactos = asyncio.create_task(google_contactos.bucle())

        # Rastreo de las guías nacionales: avisa solo al cliente y a la tienda (1-ene-2027).
        from app.services import envia, envios_rastreo

        if envia.esta_configurado():
            app.state.tarea_envios = asyncio.create_task(envios_rastreo.bucle())

        if bold.esta_configurado():
            app.state.tarea_conciliacion = asyncio.create_task(bucle_conciliacion())
        else:
            log.info("bold_sin_configurar · conciliación no se inicia")

    @app.on_event("shutdown")
    async def _shutdown() -> None:
        for nombre in (
            "tarea_conciliacion",
            "tarea_pendientes",
            "tarea_retencion",
            "tarea_contactos",
            "tarea_envios",
        ):
            tarea = getattr(app.state, nombre, None)
            if tarea is not None:
                tarea.cancel()

    @app.get("/", include_in_schema=False)
    async def root() -> dict:
        return {
            "name": settings.app_name,
            "version": __version__,
            "docs": "/docs",
            "health": "/health",
        }

    return app


app = create_app()
