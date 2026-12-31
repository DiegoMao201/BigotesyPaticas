"""Portal Auth — login por cédula + teléfono, sin contraseña."""

from __future__ import annotations

import re
import secrets
import unicodedata
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy import and_, delete, select, text

from app.deps import DBSession
from app.models.crm import Customer
from app.models.portal import PortalSession

router = APIRouter(prefix="/portal/auth", tags=["portal"])

SESSION_TTL_DAYS = 30
_COOKIE = "bp_portal_token"
_REFERRAL_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


# ── helpers ──────────────────────────────────────────────────────────


def _generate_referral_code(full_name: str) -> str:
    """Genera un código de referido único tipo BP-NOM-XXX."""
    clean = unicodedata.normalize("NFKD", full_name or "USR").encode("ASCII", "ignore").decode()
    parts = clean.split()
    prefix_raw = parts[0][:3] if parts else "USR"
    initials = "".join(c for c in prefix_raw if c.isalpha())
    initials = (initials[:3] or "USR").upper().ljust(3, "X")
    suffix = "".join(secrets.choice(_REFERRAL_ALPHABET) for _ in range(3))
    return f"BP-{initials}-{suffix}"


def _normalize_phone(phone: str) -> str:
    return re.sub(r"\D", "", phone).lstrip("0")


def _phones_match(stored: str | None, entered: str) -> bool:
    if not stored:
        return False
    return _normalize_phone(stored) == _normalize_phone(entered)


async def _get_session(token: str, db: DBSession) -> PortalSession | None:
    now = datetime.now(UTC)
    row = (
        await db.execute(
            select(PortalSession).where(
                and_(PortalSession.token == token, PortalSession.expires_at > now)
            )
        )
    ).scalar_one_or_none()
    return row


async def get_portal_customer(
    db: DBSession,
    bp_portal_token: str | None = Cookie(default=None),
) -> Customer:
    if not bp_portal_token:
        raise HTTPException(status_code=401, detail="No autenticado")
    session = await _get_session(bp_portal_token, db)
    if not session:
        raise HTTPException(status_code=401, detail="Sesión expirada — vuelve a entrar")
    customer = (
        await db.execute(
            select(Customer).where(
                and_(Customer.id == session.customer_id, Customer.deleted_at == None)
            )
        )
    ).scalar_one_or_none()
    if not customer or (customer.extra or {}).get("eliminacion"):
        raise HTTPException(status_code=401, detail="Cliente no encontrado")
    return customer


PortalUser = Depends(get_portal_customer)


# ── schemas ───────────────────────────────────────────────────────────


class LoginRequest(BaseModel):
    document_id: str
    phone: str


class LoginResponse(BaseModel):
    status: str  # "existing" | "new"
    customer_id: str
    full_name: str | None
    has_pets: bool
    pet_name: str | None  # primer nombre desde extra si ya existe
    rfm_segment: str | None


class MeResponse(BaseModel):
    customer_id: str
    full_name: str
    document_id: str | None
    phone: str | None
    email: str | None
    address: str | None
    city: str | None
    rfm_segment: str | None
    rfm_monetary: float | None
    legacy_pet_name: str | None
    legacy_pet_type: str | None
    terms_accepted_at: str | None = None
    data_consent_at: str | None = None
    referral_code: str | None = None
    notification_prefs: dict = {}
    sos_radius_km: int = 5


class AcceptTermsRequest(BaseModel):
    terms: bool = True
    data_consent: bool = True
    version: str = "1.0"


# ── endpoints ─────────────────────────────────────────────────────────


class SignupRequest(BaseModel):
    full_name: str
    document_id: str
    phone: str
    email: str | None = None
    pet_name: str | None = None
    pet_species: str | None = None
    accept_terms: bool = True


@router.post("/signup", response_model=LoginResponse)
async def signup(
    payload: SignupRequest, request: Request, response: Response, db: DBSession
) -> LoginResponse:
    """Auto-registro de cliente nuevo desde la tienda o el portal."""
    doc = payload.document_id.strip()
    phone = _normalize_phone(payload.phone.strip())

    existing = (
        await db.execute(
            select(Customer).where(and_(Customer.document_id == doc, Customer.deleted_at == None))
        )
    ).scalar_one_or_none()

    if existing:
        raise HTTPException(
            status_code=409,
            detail="Ya tienes una cuenta. Ingresa con tu cédula y teléfono.",
        )

    now = datetime.now(UTC)
    customer = Customer(
        full_name=payload.full_name.strip(),
        document_id=doc,
        phone=phone,
        email=payload.email,
        extra={},
        terms_accepted_at=now if payload.accept_terms else None,
        data_consent_at=now if payload.accept_terms else None,
        consent_version="1.0",
    )
    db.add(customer)
    await db.flush()

    customer.referral_code = _generate_referral_code(customer.full_name)

    has_pets = False
    pet_name_out: str | None = None
    if payload.pet_name and payload.pet_name.strip():
        from app.models.portal import Pet

        pet = Pet(
            customer_id=customer.id,
            name=payload.pet_name.strip(),
            species=(payload.pet_species or "perro").lower(),
            color_theme="teal",
        )
        db.add(pet)
        has_pets = True
        pet_name_out = payload.pet_name.strip()

    # El correo de bienvenida y la página /cuenta prometen "50 Puntos Bigotes al
    # registrarte"; hasta el 30-oct-2026 solo los daba el código de referido.
    from app.api.v1.portal_loyalty import award_points

    await award_points(
        customer_id=customer.id,
        points=50,
        reason="welcome_bonus",
        reference_type="customer",
        reference_id=customer.id,
        description="Bienvenida al portal: 50 puntos de regalo por registrarte",
        db=db,
    )
    await db.refresh(customer)

    token = secrets.token_urlsafe(48)
    expires = datetime.now(UTC) + timedelta(days=SESSION_TTL_DAYS)
    db.add(PortalSession(customer_id=customer.id, token=token, expires_at=expires))
    await db.commit()

    response.set_cookie(
        key=_COOKIE,
        value=token,
        httponly=True,
        samesite="lax",
        max_age=SESSION_TTL_DAYS * 86400,
        secure=True,
    )

    from app.api.v1.portal_acceso import marcar_equipo

    marcar_equipo(response, customer)

    # Meta Conversion API — CompleteRegistration
    from app.services import meta_conversion_api as capi

    if not capi.desde_app_iphone(request):
        capi.send_event(
            "CompleteRegistration",
            user_data={
                "email": customer.email,
                "phone": customer.phone,
                "external_id": str(customer.id),
                "first_name": customer.full_name.split()[0] if customer.full_name else "",
            },
            custom_data={"content_name": "portal_signup", "status": True},
            event_id=f"signup_{customer.id}",
            event_source_url="https://mi.bigotesypaticas.com/registro",
        )

    return LoginResponse(
        status="new",
        customer_id=str(customer.id),
        full_name=customer.full_name,
        has_pets=has_pets,
        pet_name=pet_name_out,
        rfm_segment=None,
    )


@router.post("/login", response_model=None)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: DBSession,
    bp_equipo: str | None = Cookie(default=None),
) -> dict | LoginResponse:
    """Cédula + teléfono. Desde el 8-nov-2026, en un celular nuevo se pide además un
    código al correo (ver portal_codigo.py); en uno de confianza entra directo."""
    from app.api.v1.portal_codigo import (
        bloqueo_cedula,
        frenar_ip,
        paso_seguro,
        reabrir_revisor,
        sumar_fallo,
        telefono_no_coincide,
    )

    frenar_ip(request)
    doc = payload.document_id.strip()
    phone = payload.phone.strip()

    # Buscar por cédula
    customer = (
        await db.execute(
            select(Customer).where(and_(Customer.document_id == doc, Customer.deleted_at == None))
        )
    ).scalar_one_or_none()

    is_new = False

    if customer:
        reabrir_revisor(customer)
    if customer and (customer.extra or {}).get("eliminacion"):
        raise HTTPException(
            status_code=403,
            detail="Esta cuenta se cerró porque pediste eliminarla. Si quieres volver, escríbenos por WhatsApp al 320 687 6633.",
        )

    if customer:
        bloqueo_cedula(customer)
        if not _phones_match(customer.phone, phone):
            sumar_fallo(customer)
            await db.commit()
            raise HTTPException(
                status_code=401,
                detail=telefono_no_coincide(customer),
            )
        return await paso_seguro(db, request, response, customer, bp_equipo)
    else:
        # Cliente nuevo — crear registro base
        is_new = True
        customer = Customer(
            full_name="",
            document_id=doc,
            phone=phone,
            extra={},
        )
        db.add(customer)
        await db.commit()
        await db.refresh(customer)

    # Crear sesión
    token = secrets.token_urlsafe(48)
    expires = datetime.now(UTC) + timedelta(days=SESSION_TTL_DAYS)
    session = PortalSession(
        customer_id=customer.id,
        token=token,
        expires_at=expires,
    )
    db.add(session)
    await db.commit()

    # Limpiar sesiones viejas del mismo cliente (máx 5 activas)
    old_sessions = (
        (
            await db.execute(
                select(PortalSession)
                .where(PortalSession.customer_id == customer.id)
                .order_by(PortalSession.created_at.desc())
                .offset(5)
            )
        )
        .scalars()
        .all()
    )
    for s in old_sessions:
        await db.delete(s)
    if old_sessions:
        await db.commit()

    response.set_cookie(
        key=_COOKIE,
        value=token,
        httponly=True,
        samesite="lax",
        max_age=SESSION_TTL_DAYS * 86400,
        secure=True,
    )
    from app.api.v1.portal_acceso import marcar_equipo

    marcar_equipo(response, customer)

    extra = customer.extra or {}
    return LoginResponse(
        status="new" if is_new else "existing",
        customer_id=str(customer.id),
        full_name=customer.full_name or None,
        has_pets=bool(extra.get("pet_name")),
        pet_name=extra.get("pet_name"),
        rfm_segment=customer.rfm_segment,
    )


@router.post("/logout")
async def logout(
    response: Response,
    db: DBSession,
    bp_portal_token: str | None = Cookie(default=None),
) -> dict:
    if bp_portal_token:
        await db.execute(delete(PortalSession).where(PortalSession.token == bp_portal_token))
        await db.commit()
    response.delete_cookie(_COOKIE)
    return {"ok": True}


def _me_response(customer: Customer) -> MeResponse:
    extra = customer.extra or {}
    return MeResponse(
        customer_id=str(customer.id),
        full_name=customer.full_name,
        document_id=customer.document_id,
        phone=customer.phone,
        email=customer.email,
        address=customer.address,
        city=customer.city,
        rfm_segment=customer.rfm_segment,
        rfm_monetary=float(customer.rfm_monetary) if customer.rfm_monetary else None,
        legacy_pet_name=extra.get("pet_name"),
        legacy_pet_type=extra.get("pet_type"),
        terms_accepted_at=customer.terms_accepted_at.isoformat()
        if customer.terms_accepted_at
        else None,
        data_consent_at=customer.data_consent_at.isoformat() if customer.data_consent_at else None,
        referral_code=customer.referral_code,
        notification_prefs=customer.notification_prefs or {},
        sos_radius_km=customer.sos_radius_km,
    )


@router.get("/me", response_model=MeResponse)
async def me(db: DBSession, customer: Customer = PortalUser) -> MeResponse:
    # Auto-generar código de referido si no existe
    if not customer.referral_code:
        customer.referral_code = _generate_referral_code(customer.full_name or "")
        await db.commit()
        await db.refresh(customer)
    return _me_response(customer)


@router.get("/referral-code")
async def get_referral_code(db: DBSession, customer: Customer = PortalUser) -> dict:
    """Retorna el código de referido del cliente, generándolo si no existe."""
    if not customer.referral_code:
        customer.referral_code = _generate_referral_code(customer.full_name or "")
        await db.commit()
        await db.refresh(customer)
    return {"referral_code": customer.referral_code}


@router.patch("/me", response_model=MeResponse)
async def update_me(
    payload: dict,
    db: DBSession,
    customer: Customer = PortalUser,
) -> MeResponse:
    # 8-nov-2026: el correo ya no se cambia aquí: recibe el código de acceso, así que
    # pasa por /me/correo (con código). El teléfono tampoco: es la otra mitad del acceso.
    allowed = {"full_name", "address", "city"}
    for k, v in payload.items():
        if k in allowed and v is not None:
            setattr(customer, k, v)
    await db.commit()
    await db.refresh(customer)
    return _me_response(customer)


@router.post("/me/apply-referral")
async def apply_referral(
    payload: dict,
    db: DBSession,
    customer: Customer = PortalUser,
) -> dict:
    """Aplica un código de referido al cliente actual (solo si no tiene uno ya)."""
    if customer.referred_by_code:
        return {"ok": True, "already_applied": True}

    code = (payload.get("referral_code") or "").strip().upper()
    if not code:
        from fastapi import HTTPException

        raise HTTPException(status_code=422, detail="Código requerido")

    # Buscar al referidor
    referrer = (
        await db.execute(select(Customer).where(Customer.referral_code == code))
    ).scalar_one_or_none()

    if not referrer or referrer.id == customer.id:
        from fastapi import HTTPException

        raise HTTPException(status_code=404, detail="Código no válido")

    from app.models.portal import PortalReferral

    customer.referred_by_code = code
    customer.referred_by_customer_id = referrer.id

    # Registrar en tabla de referidos
    referral = PortalReferral(
        referrer_customer_id=referrer.id,
        referred_customer_id=customer.id,
        referral_code=code,
    )
    db.add(referral)
    await db.flush()

    # Dar 50 puntos al nuevo cliente por usar el código
    signup_pts = 50
    from datetime import timedelta

    from app.models.portal import LoyaltyPoint

    now = datetime.now(UTC)
    lp = LoyaltyPoint(
        customer_id=customer.id,
        points=signup_pts,
        reason="referral_signup",
        reference_type="referral",
        reference_id=referral.id,
        description=f"Bienvenida por usar código de referido {code}",
        expires_at=now + timedelta(days=365),
    )
    db.add(lp)

    from app.api.v1.portal_notifications import notify_customer

    await notify_customer(
        db,
        customer.id,
        notif_type="referral_signup",
        title=f"¡Bienvenida! Tienes {signup_pts} puntos de regalo",
        body=f"Usaste el código de {referrer.full_name or 'un amigo'} y ganaste {signup_pts} puntos 🎉",
        data={"points": signup_pts, "referral_code": code},
    )

    await db.commit()
    return {"ok": True, "points_awarded": signup_pts, "referrer_name": referrer.full_name}


@router.get("/me/referrals")
async def my_referrals(
    db: DBSession,
    customer: Customer = PortalUser,
) -> dict:
    """Lista de personas que el cliente ha referido + estado de recompensas."""
    from app.models.portal import PortalReferral

    rows = (
        await db.execute(
            select(PortalReferral, Customer.full_name.label("referred_name"))
            .join(Customer, PortalReferral.referred_customer_id == Customer.id)
            .where(PortalReferral.referrer_customer_id == customer.id)
            .order_by(PortalReferral.signed_up_at.desc())
        )
    ).all()

    referrals = []
    for ref, referred_name in rows:
        referrals.append(
            {
                "id": str(ref.id),
                "referred_name": referred_name,
                "signed_up_at": ref.signed_up_at.isoformat(),
                "first_purchase_at": ref.first_purchase_at.isoformat()
                if ref.first_purchase_at
                else None,
                "reward_paid_at": ref.reward_paid_at.isoformat() if ref.reward_paid_at else None,
            }
        )

    return {
        "referral_code": customer.referral_code,
        "total_referrals": len(referrals),
        "referrals": referrals,
    }


@router.post("/me/accept-terms", response_model=MeResponse)
async def accept_terms(
    payload: AcceptTermsRequest,
    db: DBSession,
    customer: Customer = PortalUser,
) -> MeResponse:
    if not payload.terms or not payload.data_consent:
        from fastapi import HTTPException

        raise HTTPException(
            status_code=400, detail="Debes aceptar los términos y el tratamiento de datos"
        )
    now = datetime.now(UTC)
    customer.terms_accepted_at = now
    customer.data_consent_at = now
    customer.consent_version = payload.version
    await db.commit()
    await db.refresh(customer)
    return _me_response(customer)


# ── Eliminación de cuenta (8-nov-2026) ─────────────────────────────────
# Google Play y la App Store EXIGEN que el cliente pueda borrar su cuenta desde la app
# (Apple 5.1.1(v)) y desde una página web (Play, "Data deletion"). La Ley 1581 de 2012
# le da además el derecho de supresión, con 15 días hábiles para atenderlo.
#
# Qué pasa al pedirlo, de inmediato:
#   · se cierran TODAS las sesiones y la cuenta ya no puede entrar
#   · se borra la ubicación guardada y se apagan las notificaciones
#   · llega un correo a la tienda para terminar el borrado
# Qué NO se borra: las facturas y ventas (la DIAN obliga a conservarlas). Eso se le dice
# al cliente antes de confirmar, sin letra pequeña.
#
# Para la web (sin sesión) se pide cédula + teléfono, y la respuesta es SIEMPRE la misma
# exista o no la cuenta: así nadie puede usar el formulario para averiguar quién es cliente.


class DeleteAccountRequest(BaseModel):
    confirm: str


class PublicDeleteRequest(BaseModel):
    document_id: str
    phone: str


_MSG_ELIMINACION = (
    "Recibimos tu solicitud. Tu cuenta quedó cerrada y en máximo 15 días hábiles "
    "eliminamos tus datos personales y los de tus mascotas. Las facturas de tus compras "
    "se conservan porque la ley nos obliga."
)


async def _cerrar_cuenta(db, customer: Customer, origen: str) -> None:
    extra = dict(customer.extra or {})
    from app.services import apple_id

    # Apple exige retirar el permiso cuando se elimina la cuenta.
    await apple_id.revocar(extra.pop("apple_revocar", None))
    extra["eliminacion"] = {"solicitada_en": datetime.now(UTC).isoformat(), "origen": origen}
    customer.extra = extra
    customer.last_lat = None
    customer.last_lng = None
    customer.last_location_at = None
    customer.notification_prefs = {"push": False, "email": False, "whatsapp": False}
    await db.execute(delete(PortalSession).where(PortalSession.customer_id == customer.id))
    await db.execute(text("DELETE FROM portal.visitas WHERE customer_id = :c"), {"c": customer.id})
    await db.execute(
        text("DELETE FROM portal.favoritos WHERE customer_id = :c"), {"c": customer.id}
    )
    from app.services.retencion_chat import borrar_chat_de_cliente

    await borrar_chat_de_cliente(db, customer.id)
    await db.commit()
    try:
        from app.services.email import send_email

        send_email(
            "bigotesypaticasdosquebradas@gmail.com",
            f"Solicitud de eliminación de cuenta — {customer.full_name or customer.document_id}",
            (
                f"<p>El cliente <b>{customer.full_name or '(sin nombre)'}</b> (cédula {customer.document_id}, "
                f"tel. {customer.phone}) pidió eliminar su cuenta desde <b>{origen}</b>.</p>"
                "<p>Ya no puede entrar; su ubicación y su chat con Don Bigotes quedaron borrados. Falta borrar sus datos "
                "personales y mascotas conservando las facturas. Plazo legal: 15 días hábiles "
                "(Ley 1581 de 2012).</p>"
            ),
        )
    except Exception:
        pass


@router.post("/me/delete")
async def delete_my_account(
    payload: DeleteAccountRequest,
    response: Response,
    db: DBSession,
    customer: Customer = PortalUser,
) -> dict:
    if payload.confirm.strip().upper() != "ELIMINAR":
        raise HTTPException(status_code=400, detail="Escribe ELIMINAR para confirmar")
    await _cerrar_cuenta(db, customer, "la app")
    response.delete_cookie(_COOKIE)
    return {"ok": True, "message": _MSG_ELIMINACION}


@router.post("/delete-request")
async def public_delete_request(payload: PublicDeleteRequest, db: DBSession) -> dict:
    doc = payload.document_id.strip()
    customer = (
        await db.execute(
            select(Customer).where(and_(Customer.document_id == doc, Customer.deleted_at == None))
        )
    ).scalar_one_or_none()
    if (
        customer
        and _phones_match(customer.phone, payload.phone.strip())
        and not (customer.extra or {}).get("eliminacion")
    ):
        await _cerrar_cuenta(db, customer, "la página web")
    return {"ok": True, "message": _MSG_ELIMINACION}
