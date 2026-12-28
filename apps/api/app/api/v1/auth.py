"""Endpoints de autenticación."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, Request, status
from sqlalchemy import select

from app.config import get_settings
from app.deps import CurrentUser, DBSession
from app.models.auth import User
from app.schemas.auth import LoginRequest, RefreshRequest, TokenResponse, UserOut
from app.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    verify_password,
)
from app.services.actividad import anotar, ip_de

router = APIRouter(prefix="/auth", tags=["auth"])
settings = get_settings()


@router.post("/login", response_model=TokenResponse)
async def login(payload: LoginRequest, db: DBSession, request: Request) -> TokenResponse:
    result = await db.execute(select(User).where(User.email == payload.email))
    user = result.scalar_one_or_none()
    ip = ip_de(request.headers)
    if (
        user is None
        or user.deleted_at is not None
        or not user.is_active
        or not verify_password(payload.password, user.password_hash)
    ):
        if user is not None:  # bitácora: alguien intentó entrar con esa cuenta
            motivo = "acceso desactivado" if not user.is_active else "clave errada"
            await anotar(
                user.id, f"Intentó entrar ({motivo})", ruta="/v1/auth/login", estado=401, ip=ip
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Credenciales inválidas"
        )
    await anotar(user.id, "Entró al admin", ruta="/v1/auth/login", estado=200, ip=ip)

    user.last_login_at = datetime.now(UTC)
    await db.commit()

    access = create_access_token(
        user.id,
        extra_claims={
            "email": user.email,
            "is_superadmin": user.is_superadmin,
        },
    )
    refresh = create_refresh_token(user.id)

    return TokenResponse(
        access_token=access,
        refresh_token=refresh,
        expires_in=settings.jwt_access_token_expire_minutes * 60,
        user=UserOut(
            id=user.id,
            email=user.email,
            full_name=user.full_name or user.email,
            is_active=user.is_active,
            is_superadmin=user.is_superadmin,
            last_login_at=user.last_login_at,
            # el admin esconde lo que el usuario no puede usar: necesita los permisos ya
            roles=[r.name for r in user.roles],
            permissions=sorted({p for r in user.roles for p in (r.permissions or [])}),
        ),
    )


@router.post("/refresh", response_model=TokenResponse)
async def refresh(payload: RefreshRequest, db: DBSession) -> TokenResponse:
    try:
        claims = decode_token(payload.refresh_token)
        if claims.get("type") != "refresh":
            raise ValueError("Tipo de token inválido")
        user_id = claims["sub"]
    except (ValueError, KeyError) as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc

    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Usuario inválido")

    return TokenResponse(
        access_token=create_access_token(user.id),
        refresh_token=create_refresh_token(user.id),
        expires_in=settings.jwt_access_token_expire_minutes * 60,
    )


@router.get("/me", response_model=UserOut)
async def me(user: CurrentUser) -> UserOut:
    perms: set[str] = set()
    role_names: list[str] = []
    for r in user.roles:
        role_names.append(r.name)
        perms.update(r.permissions or [])
    return UserOut.model_validate(
        {
            "id": user.id,
            "email": user.email,
            "full_name": user.full_name,
            "is_active": user.is_active,
            "is_superadmin": user.is_superadmin,
            "last_login_at": user.last_login_at,
            "roles": role_names,
            "permissions": sorted(perms),
        }
    )
