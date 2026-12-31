"""Dependencias FastAPI."""

from __future__ import annotations

from contextvars import ContextVar
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import AsyncSessionLocal, get_db
from app.models.auth import User
from app.security import decode_token

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/v1/auth/login", auto_error=False)


async def get_current_user(
    token: Annotated[str | None, Depends(oauth2_scheme)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> User:
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token requerido",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = decode_token(token)
        if payload.get("type") != "access":
            raise ValueError("Token type inválido")
        user_id = payload["sub"]
    except (ValueError, KeyError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user is None or not user.is_active or user.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Usuario inválido")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]
DBSession = Annotated[AsyncSession, Depends(get_db)]


def require_permission(*permissions: str):
    """Factory de dependencia para RBAC. Con varios permisos basta con tener UNO."""

    async def _check(user: CurrentUser) -> User:
        if not any(user.has_permission(p) for p in permissions):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permiso requerido: {' o '.join(permissions)}",
            )
        return user

    return _check


def interno_o_permiso(*permissions: str):
    """Para lo que escriben los scripts del propio contenedor (`http://localhost:8000`).

    Todo lo que llega de afuera pasa por el proxy: trae otra IP y `X-Forwarded-For`. Eso
    exige sesión con permiso. Hasta el 28-dic-2026 publicar en el blog estaba abierto.
    """
    con_permiso = require_permission(*permissions)

    async def _check(
        request: Request,
        token: Annotated[str | None, Depends(oauth2_scheme)],
        db: Annotated[AsyncSession, Depends(get_db)],
    ) -> None:
        h = request.headers
        if (
            request.client
            and request.client.host in ("127.0.0.1", "::1")
            and not any(x in h for x in ("x-forwarded-for", "x-real-ip", "forwarded", "cf-ray"))
        ):
            return
        await con_permiso(await get_current_user(token, db))

    return _check


# Costos y márgenes: solo los ve quien puede ponerle precio a un producto
# (catalog:write). El público de la tienda y el colaborador de caja no.
# 14-dic-2026: /v1/products, sin sesión, le mostraba a cualquiera el costo de cada producto.
ver_costos: ContextVar[bool] = ContextVar("ver_costos", default=False)
# Productos sin publicar y proveedor: solo con sesión del equipo (30-dic-2026 los veía cualquiera).
es_equipo: ContextVar[bool] = ContextVar("es_equipo", default=False)


async def marcar_costos(token: Annotated[str | None, Depends(oauth2_scheme)]) -> None:
    """Dependencia de router: deja dicho en `ver_costos` si quien pregunta puede ver costos.

    Es async a propósito: así corre en la misma tarea que serializa la respuesta.
    """
    ver_costos.set(False)
    es_equipo.set(False)
    if not token:
        return
    try:
        payload = decode_token(token)
        if payload.get("type") != "access" or payload.get("scope"):
            return
        user_id = payload["sub"]
    except (ValueError, KeyError):
        return
    async with AsyncSessionLocal() as db:
        user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
        if user is not None and user.is_active and user.deleted_at is None:
            es_equipo.set(True)
            ver_costos.set(user.has_permission("catalog:write"))


def sin_costo(valor):
    """Para field_serializer: el valor si quien pregunta puede ver costos, si no None."""
    return valor if ver_costos.get() else None


def solo_equipo(valor):
    """Para field_serializer: el valor si quien pregunta es del equipo, si no None."""
    return valor if es_equipo.get() else None


async def require_superadmin(user: CurrentUser) -> User:
    """Solo permite acceso a usuarios con is_superadmin=True."""
    if not user.is_superadmin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Se requiere rol superadmin",
        )
    return user
