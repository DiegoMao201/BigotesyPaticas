"""Portal Pets — CRUD de mascotas + carnet de salud + generación PDF."""

from __future__ import annotations

import io
import os
import re
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, File, HTTPException, Response, UploadFile, status
from pydantic import AfterValidator, BaseModel, Field, StringConstraints
from slugify import slugify
from sqlalchemy import and_, select

from app.api.v1.portal_auth import PortalUser
from app.deps import DBSession
from app.models.crm import Customer
from app.models.portal import HealthRecord, Pet

router = APIRouter(prefix="/portal/pets", tags=["portal"])

COLOR_THEMES = {"teal", "coral", "amber", "purple", "pink", "green"}


# ── schemas ───────────────────────────────────────────────────────────


# La foto solo puede ser la que se subió por `/photo`. Una dirección libre haría que el
# servidor abriera la que el cliente quisiera al armar el carné (28-dic-2026).
_FOTO_PROPIA = re.compile(r"/media/pets/[\w-]+\.(jpg|jpeg|png|webp)")


def _solo_foto_propia(v: str | None) -> str | None:
    if v and not _FOTO_PROPIA.fullmatch(v):
        raise ValueError("Sube la foto desde el perfil de tu mascota")
    return v or None


FotoPropia = Annotated[str | None, AfterValidator(_solo_foto_propia)]


def _peso_en_kilos(v: float | None) -> float | None:
    if v is not None and not 0 < v < 150:
        raise ValueError("Escribe el peso en kilos, por ejemplo 4,5")
    return v


Peso = Annotated[float | None, AfterValidator(_peso_en_kilos)]


def _fecha(v: str | None) -> str | None:
    if not v:
        return None
    try:
        date.fromisoformat(v)
    except ValueError as exc:
        raise ValueError("Revisa la fecha") from exc
    return v


def _nacimiento(v: str | None) -> str | None:
    v = _fecha(v)
    # Un día de holgura: el servidor va en UTC y en Bogotá todavía puede ser "ayer".
    if v and date.fromisoformat(v) > date.today() + timedelta(days=1):
        raise ValueError("La fecha de nacimiento no puede ser futura")
    return v


Fecha = Annotated[str | None, AfterValidator(_fecha)]
Nacimiento = Annotated[str | None, AfterValidator(_nacimiento)]
Nombre = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class PetIn(BaseModel):
    name: Nombre
    species: Nombre
    breed: str | None = Field(default=None, max_length=100)
    birth_date: Nacimiento = None  # YYYY-MM-DD
    weight_kg: Peso = None
    food_brand: str | None = Field(default=None, max_length=200)
    food_freq_days: int | None = None
    color_theme: str = "teal"
    photo_url: FotoPropia = None
    notes: str | None = None


class PetUpdate(BaseModel):
    name: Nombre | None = None
    species: Nombre | None = None
    breed: str | None = Field(default=None, max_length=100)
    birth_date: Nacimiento = None
    weight_kg: Peso = None
    food_brand: str | None = Field(default=None, max_length=200)
    food_freq_days: int | None = None
    color_theme: str | None = None
    photo_url: FotoPropia = None
    notes: str | None = None


class HealthRecordIn(BaseModel):
    record_type: Literal["vacuna", "desparasitacion", "consulta", "cirugia", "otro"]
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    applied_at: date
    next_due_at: Fecha = None
    vet_name: str | None = Field(default=None, max_length=200)
    notes: str | None = None


class HealthRecordOut(BaseModel):
    id: str
    record_type: str
    name: str
    applied_at: str
    next_due_at: str | None
    vet_name: str | None
    notes: str | None
    created_at: str
    # helpers calculados
    days_until_due: int | None
    alert_level: str | None  # "ok" | "soon" | "overdue"


class PetOut(BaseModel):
    id: str
    name: str
    species: str
    breed: str | None
    birth_date: str | None
    weight_kg: float | None
    food_brand: str | None
    food_freq_days: int | None
    color_theme: str
    photo_url: str | None
    thumb_url: str | None = None
    notes: str | None
    created_at: str
    age_years: int | None
    age_months: int | None
    health_records: list[HealthRecordOut]


def _hr_out(hr: HealthRecord) -> HealthRecordOut:
    dias = (hr.next_due_at - date.today()).days if hr.next_due_at else None
    alerta = None if dias is None else "overdue" if dias < 0 else "soon" if dias <= 30 else "ok"
    return HealthRecordOut(
        id=str(hr.id),
        record_type=hr.record_type,
        name=hr.name,
        applied_at=str(hr.applied_at),
        next_due_at=str(hr.next_due_at) if hr.next_due_at else None,
        vet_name=hr.vet_name,
        notes=hr.notes,
        created_at=hr.created_at.isoformat(),
        days_until_due=dias,
        alert_level=alerta,
    )


def _con_version(url: str | None, pet: Pet) -> str | None:
    """La foto nueva se guarda con el mismo nombre: sin esto el celular sigue mostrando la vieja."""
    return f"{url}?v={int(pet.updated_at.timestamp())}" if url and pet.updated_at else url


def _pet_out(pet: Pet) -> PetOut:
    today = date.today()
    age_y = age_m = None
    if pet.birth_date:
        bd = pet.birth_date if isinstance(pet.birth_date, date) else pet.birth_date.date()
        delta_days = (today - bd).days
        age_y = delta_days // 365
        age_m = (delta_days % 365) // 30

    records = [_hr_out(hr) for hr in pet.health_records or []]
    records.sort(key=lambda r: r.applied_at, reverse=True)

    return PetOut(
        id=str(pet.id),
        name=pet.name,
        species=pet.species,
        breed=pet.breed,
        birth_date=str(pet.birth_date) if pet.birth_date else None,
        weight_kg=float(pet.weight_kg) if pet.weight_kg else None,
        food_brand=pet.food_brand,
        food_freq_days=pet.food_freq_days,
        color_theme=pet.color_theme,
        photo_url=_con_version(pet.photo_url, pet),
        thumb_url=_con_version(getattr(pet, "thumb_url", None), pet),
        notes=pet.notes,
        created_at=pet.created_at.isoformat(),
        age_years=age_y,
        age_months=age_m,
        health_records=records,
    )


async def _get_own_pet(pet_id: uuid.UUID, customer: Customer, db: DBSession) -> Pet:
    pet = (
        await db.execute(
            select(Pet).where(
                and_(
                    Pet.id == pet_id,
                    Pet.customer_id == customer.id,
                    Pet.deleted_at == None,
                )
            )
        )
    ).scalar_one_or_none()
    if not pet:
        raise HTTPException(status_code=404, detail="Mascota no encontrada")
    return pet


# ── endpoints ─────────────────────────────────────────────────────────


@router.get("", response_model=list[PetOut])
async def list_pets(db: DBSession, customer: Customer = PortalUser) -> list[PetOut]:
    pets = (
        (
            await db.execute(
                select(Pet)
                .where(and_(Pet.customer_id == customer.id, Pet.deleted_at == None))
                .order_by(Pet.created_at)
            )
        )
        .scalars()
        .all()
    )
    return [_pet_out(p) for p in pets]


@router.post("", response_model=PetOut, status_code=status.HTTP_201_CREATED)
async def create_pet(
    payload: PetIn,
    db: DBSession,
    customer: Customer = PortalUser,
) -> PetOut:
    if payload.color_theme not in COLOR_THEMES:
        raise HTTPException(
            status_code=422, detail=f"color_theme inválido. Opciones: {COLOR_THEMES}"
        )
    pet = Pet(
        customer_id=customer.id,
        name=payload.name,
        species=payload.species,
        breed=payload.breed,
        birth_date=date.fromisoformat(payload.birth_date) if payload.birth_date else None,
        weight_kg=payload.weight_kg,
        food_brand=payload.food_brand,
        food_freq_days=payload.food_freq_days,
        color_theme=payload.color_theme,
        photo_url=payload.photo_url,
        notes=payload.notes,
    )
    db.add(pet)
    await db.commit()
    await db.refresh(pet)
    return _pet_out(pet)


@router.get("/{pet_id}", response_model=PetOut)
async def get_pet(
    pet_id: uuid.UUID,
    db: DBSession,
    customer: Customer = PortalUser,
) -> PetOut:
    pet = await _get_own_pet(pet_id, customer, db)
    return _pet_out(pet)


@router.patch("/{pet_id}", response_model=PetOut)
async def update_pet(
    pet_id: uuid.UUID,
    payload: PetUpdate,
    db: DBSession,
    customer: Customer = PortalUser,
) -> PetOut:
    pet = await _get_own_pet(pet_id, customer, db)
    if payload.color_theme is not None and payload.color_theme not in COLOR_THEMES:
        raise HTTPException(
            status_code=422, detail=f"color_theme inválido. Opciones: {COLOR_THEMES}"
        )
    for field, value in payload.model_dump(exclude_unset=True).items():
        if value is None and field in {"name", "species", "color_theme"}:
            continue  # estos no pueden quedar vacíos
        if field == "birth_date" and value:
            value = date.fromisoformat(value)
        if field == "photo_url" and not value:
            pet.thumb_url = None
        setattr(pet, field, None if value == "" else value)
    await db.commit()
    await db.refresh(pet)
    return _pet_out(pet)


@router.delete("/{pet_id}")
async def delete_pet(
    pet_id: uuid.UUID,
    db: DBSession,
    customer: Customer = PortalUser,
) -> dict:
    pet = await _get_own_pet(pet_id, customer, db)
    pet.deleted_at = datetime.utcnow()
    await db.commit()
    return {"ok": True}


# ── foto de mascota (upload nativo) ──────────────────────────────────

_UPLOAD_DIR = Path(os.getenv("PORTAL_UPLOADS_PATH", "/data/portal-uploads"))
_ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp"}
_MAX_BYTES = 5 * 1024 * 1024  # 5 MB


@router.post("/{pet_id}/photo", response_model=PetOut)
async def upload_pet_photo(
    pet_id: uuid.UUID,
    file: UploadFile = File(...),
    db: DBSession = None,
    customer: Customer = PortalUser,
) -> PetOut:
    """Sube una foto para la mascota: valida tipo + tamaño, comprime con Pillow y guarda."""
    pet = await _get_own_pet(pet_id, customer, db)

    if file.content_type not in _ALLOWED_TYPES:
        raise HTTPException(status_code=422, detail="Solo se aceptan imágenes JPEG, PNG o WebP")

    contents = await file.read()
    if len(contents) > _MAX_BYTES:
        raise HTTPException(status_code=413, detail="La imagen no debe superar 5 MB")

    # Se vuelve a codificar siempre: así solo queda guardada una imagen de verdad.
    from PIL import Image as PILImage
    from PIL import ImageOps

    try:
        # El celular guarda la foto acostada y anota el giro aparte (EXIF). Al volver a
        # codificarla esa nota se perdía y la mascota quedaba de lado (29-dic-2026).
        img = ImageOps.exif_transpose(PILImage.open(io.BytesIO(contents))).convert("RGB")
    except Exception as exc:
        raise HTTPException(status_code=422, detail="No pudimos leer esa imagen") from exc

    thumb = img.copy()
    thumb.thumbnail((150, 150), PILImage.LANCZOS)
    tbuf = io.BytesIO()
    thumb.save(tbuf, format="JPEG", quality=80, optimize=True)
    thumb_data = tbuf.getvalue()

    img.thumbnail((800, 800), PILImage.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85, optimize=True)
    data = buf.getvalue()
    ext = "jpg"

    # Guardar en disco
    _UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    dest = _UPLOAD_DIR / f"pets/{pet_id}.{ext}"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)

    (_UPLOAD_DIR / f"pets/{pet_id}_thumb.jpg").write_bytes(thumb_data)

    # Actualizar URL en DB (servida por StaticFiles bajo /media/pets/)
    pet.photo_url = f"/media/pets/{pet_id}.{ext}"
    pet.thumb_url = f"/media/pets/{pet_id}_thumb.jpg"
    pet.updated_at = datetime.now(UTC)  # la dirección no cambia al reemplazar la foto
    await db.commit()
    await db.refresh(pet)
    return _pet_out(pet)


# ── health records ────────────────────────────────────────────────────


@router.post("/{pet_id}/health", response_model=HealthRecordOut, status_code=201)
async def add_health_record(
    pet_id: uuid.UUID,
    payload: HealthRecordIn,
    db: DBSession,
    customer: Customer = PortalUser,
) -> HealthRecordOut:
    pet = await _get_own_pet(pet_id, customer, db)
    hr = HealthRecord(pet_id=pet.id, **_datos_registro(payload))
    db.add(hr)
    await db.commit()
    await db.refresh(hr)
    return _hr_out(hr)


def _datos_registro(p: HealthRecordIn) -> dict:
    return {
        "record_type": p.record_type,
        "name": p.name,
        "applied_at": p.applied_at,
        "next_due_at": date.fromisoformat(p.next_due_at) if p.next_due_at else None,
        "vet_name": p.vet_name or None,
        "notes": p.notes or None,
    }


async def _registro_propio(
    pet_id: uuid.UUID, record_id: uuid.UUID, customer: Customer, db: DBSession
) -> HealthRecord:
    pet = await _get_own_pet(pet_id, customer, db)
    hr = (
        await db.execute(
            select(HealthRecord).where(HealthRecord.id == record_id, HealthRecord.pet_id == pet.id)
        )
    ).scalar_one_or_none()
    if not hr:
        raise HTTPException(status_code=404, detail="Ese registro ya no está")
    return hr


@router.put("/{pet_id}/health/{record_id}", response_model=HealthRecordOut)
async def update_health_record(
    pet_id: uuid.UUID,
    record_id: uuid.UUID,
    payload: HealthRecordIn,
    db: DBSession,
    customer: Customer = PortalUser,
) -> HealthRecordOut:
    hr = await _registro_propio(pet_id, record_id, customer, db)
    for campo, valor in _datos_registro(payload).items():
        setattr(hr, campo, valor)
    await db.commit()
    await db.refresh(hr)
    return _hr_out(hr)


@router.delete("/{pet_id}/health/{record_id}")
async def delete_health_record(
    pet_id: uuid.UUID,
    record_id: uuid.UUID,
    db: DBSession,
    customer: Customer = PortalUser,
) -> dict:
    await db.delete(await _registro_propio(pet_id, record_id, customer, db))
    await db.commit()
    return {"ok": True}


# ── color por tema ────────────────────────────────────────────────────

_THEME_COLORS = {
    "teal": {"accent": "#187f77", "bg_light": "#edfaf9", "text_dark": "#085041"},
    "coral": {"accent": "#D85A30", "bg_light": "#FAECE7", "text_dark": "#712B13"},
    "amber": {"accent": "#BA7517", "bg_light": "#FAEEDA", "text_dark": "#633806"},
    "purple": {"accent": "#534AB7", "bg_light": "#EEEDFE", "text_dark": "#3C3489"},
    "pink": {"accent": "#D4537E", "bg_light": "#FBEAF0", "text_dark": "#72243E"},
    "green": {"accent": "#639922", "bg_light": "#EAF3DE", "text_dark": "#27500A"},
}


# ── PDF carnet ────────────────────────────────────────────────────────

_TEMPLATES_DIR = Path(__file__).parent.parent.parent / "templates"


def _telefono_carnet(phone: str | None) -> tuple[str, str]:
    """(para marcar, para leer). Un celular colombiano de 10 cifras lleva +57."""
    n = re.sub(r"\D", "", phone or "")
    if len(n) == 12 and n.startswith("57"):
        n = n[2:]
    if len(n) == 10:
        return f"+57{n}", f"{n[:3]} {n[3:6]} {n[6:]}"
    return (f"+{n}", f"+{n}") if len(n) > 10 else ("", "")


# Jinja2 env con base_url para que WeasyPrint resuelva fonts/ y assets/
def _make_jinja_env():
    from jinja2 import Environment, FileSystemLoader

    def _fmt_date(d: object) -> str:
        if not d:
            return "—"
        if isinstance(d, str):
            try:
                from datetime import datetime as _dt

                d = _dt.fromisoformat(d).date()
            except Exception:
                return str(d)
        try:
            return d.strftime("%d/%m/%Y")  # type: ignore[attr-defined]
        except Exception:
            return str(d)

    env = Environment(loader=FileSystemLoader(str(_TEMPLATES_DIR)), autoescape=True)
    env.filters["format_date"] = _fmt_date
    return env


@router.get("/{pet_id}/carnet.pdf")
async def carnet_pdf(
    pet_id: uuid.UUID,
    db: DBSession,
    customer: Customer = PortalUser,
) -> Response:
    """Genera carnet de salud en PDF A5 vertical con WeasyPrint + Jinja2."""
    import base64

    from app.services.pdf_seguro import html_a_pdf

    pet = await _get_own_pet(pet_id, customer, db)
    today = date.today()

    # ── Foto mascota ──────────────────────────────────────────────────────
    photo_b64 = ""
    if pet.photo_url:
        # Se revisa otra vez: el dato pudo quedar guardado antes de la validación.
        local_photo = _UPLOAD_DIR / pet.photo_url.removeprefix("/media/")
        if _FOTO_PROPIA.fullmatch(pet.photo_url) and local_photo.is_file():
            photo_b64 = base64.b64encode(local_photo.read_bytes()).decode()

    # ── QR: quien encuentre a la mascota lo escanea y llama a su familia ──
    # Antes llevaba a la ficha del portal, que pide iniciar sesión: a quien la encontraba
    # no le servía. El teléfono ya va escrito al lado (29-dic-2026).
    qr_b64 = ""
    tel, telefono = _telefono_carnet(customer.phone)
    if tel:
        import qrcode

        buf = io.BytesIO()
        qrcode.make(f"tel:{tel}", box_size=8, border=1).save(buf, format="PNG")
        qr_b64 = base64.b64encode(buf.getvalue()).decode()

    # ── Edad humanizada ───────────────────────────────────────────────────
    age_display = ""
    if pet.birth_date:
        try:
            from dateutil.relativedelta import relativedelta

            bd = pet.birth_date if isinstance(pet.birth_date, date) else pet.birth_date.date()
            diff = relativedelta(today, bd)
            parts: list[str] = []
            if diff.years:
                parts.append(f"{diff.years} año{'s' if diff.years != 1 else ''}")
            if diff.months:
                parts.append(f"{diff.months} mes{'es' if diff.months != 1 else ''}")
            age_display = " y ".join(parts) if parts else "< 1 mes"
        except Exception:
            pass

    # ── Contexto mascota (namespace limpio para el template) ──────────────
    class _P:
        pass

    p = _P()
    p.name = pet.name
    p.species = pet.species
    p.breed = pet.breed
    p.birth_date = pet.birth_date
    p.weight_kg = float(pet.weight_kg) if pet.weight_kg else None
    p.food_brand = pet.food_brand
    p.food_freq_days = pet.food_freq_days
    p.age_display = age_display

    # ── Registros de salud ────────────────────────────────────────────────
    class _R:
        pass

    def _rec(hr: object) -> _R:
        r = _R()
        r.name = hr.name  # type: ignore[attr-defined]
        r.applied_at = hr.applied_at  # type: ignore[attr-defined]
        r.record_type = hr.record_type  # type: ignore[attr-defined]
        nd = getattr(hr, "next_due_at", None)
        r.next_due_at = nd
        if nd:
            nd_date = nd.date() if hasattr(nd, "date") else nd
            r.is_due_soon = 0 <= (nd_date - today).days <= 30
            r.is_overdue = nd_date < today
        else:
            r.is_due_soon = r.is_overdue = False
        return r

    all_records = sorted(pet.health_records or [], key=lambda h: str(h.applied_at), reverse=True)
    vaccines = [_rec(h) for h in all_records if h.record_type == "vacuna"]
    dewormings = [_rec(h) for h in all_records if h.record_type == "desparasitacion"]

    # ── Render HTML → PDF ─────────────────────────────────────────────────
    env = _make_jinja_env()
    html_str = env.get_template("carnet_pet.html").render(
        pet=p,
        dueno=(customer.full_name or "").strip().title(),
        telefono=telefono,
        color=_THEME_COLORS.get(pet.color_theme, _THEME_COLORS["teal"]),
        vaccines=vaccines,
        dewormings=dewormings,
        today=today.strftime("%d/%m/%Y"),
        photo_b64=photo_b64,
        qr_b64=qr_b64,
    )

    pdf_bytes = html_a_pdf(html_str)

    safe_name = slugify(pet.name) or "mascota"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="carnet-{safe_name}.pdf"',
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
            "Expires": "0",
        },
    )
