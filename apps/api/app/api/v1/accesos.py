"""Acceso al admin de cada colaborador, desde su ficha de nómina (14-dic-2026).

Diego crea el acceso con un botón; la clave la genera el servidor, se muestra UNA vez para
mandarla por WhatsApp y en la base solo queda su hash. "Nueva clave" la cambia (la anterior deja
de servir), "Quitar acceso" lo bloquea al instante (cada petición revisa `is_active`). Al marcar
al empleado como inactivo o retirado en nómina, su acceso se quita solo (ver nomina.py).
Solo el superadmin usa esto.
"""

from __future__ import annotations

import secrets
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select, text

from app.deps import CurrentUser, DBSession, require_superadmin
from app.models.auth import Role, User
from app.models.finance import Employee
from app.security import hash_password
from app.services.actividad import anotar

router = APIRouter(
    prefix="/nomina/empleados", tags=["nomina"], dependencies=[Depends(require_superadmin)]
)

ADMIN_URL = "https://admin.bigotesypaticas.com"
ROL = "colaborador"
# sin 0/O, 1/l/I: se dicta y se escribe en el celular sin confundirse
_LETRAS = "abcdefghjkmnpqrstuvwxyz23456789"


def _clave() -> str:
    return "-".join("".join(secrets.choice(_LETRAS) for _ in range(4)) for _ in range(3))


async def _empleado(db, employee_id: uuid.UUID) -> Employee:
    emp = await db.get(Employee, employee_id)
    if emp is None:
        raise HTTPException(404, "Empleado no encontrado")
    return emp


async def _usuario(db, emp: Employee) -> User | None:
    return (
        await db.execute(select(User).where(User.employee_id == emp.id, User.deleted_at.is_(None)))
    ).scalar_one_or_none()


def _out(u: User | None) -> dict | None:
    if u is None:
        return None
    return {
        "usuario": u.email,
        "activo": u.is_active,
        "rol": ", ".join(r.name for r in u.roles) or None,
        "ultimo_ingreso": u.last_login_at.isoformat() if u.last_login_at else None,
    }


def _mensaje(emp: Employee, usuario: str, clave: str) -> str:
    nombre = emp.nombre.split()[0]
    return (
        f"Hola {nombre} 👋 Este es tu acceso al sistema de Bigotes y Paticas:\n\n"
        f"🔗 {ADMIN_URL}\n"
        f"👤 Usuario: {usuario}\n"
        f"🔑 Contraseña: {clave}\n\n"
        "Es personal: no la compartas. Todo lo que hagas queda registrado a tu nombre."
    )


@router.get("/{employee_id}/acceso")
async def ver_acceso(employee_id: uuid.UUID, db: DBSession):
    return _out(await _usuario(db, await _empleado(db, employee_id)))


@router.post("/{employee_id}/acceso")
async def dar_acceso(employee_id: uuid.UUID, db: DBSession, user: CurrentUser):
    """Crea el acceso o, si ya existe, le pone una clave nueva y lo reactiva."""
    emp = await _empleado(db, employee_id)
    if not emp.activo or emp.fecha_retiro:
        raise HTTPException(409, f"{emp.nombre} está retirado o inactivo en nómina")
    if not emp.email:
        raise HTTPException(409, "Ponle un correo en la ficha: es su usuario para entrar")
    u = await _usuario(db, emp)
    if u is None:
        u = (await db.execute(select(User).where(User.email == emp.email))).scalar_one_or_none()
        if u is not None and (u.is_superadmin or (u.employee_id and u.employee_id != emp.id)):
            raise HTTPException(409, "Ese correo ya es de otro usuario del admin")
    clave = _clave()
    rol = (await db.execute(select(Role).where(Role.name == ROL))).scalar_one()
    if u is None:
        u = User(
            email=emp.email,
            full_name=emp.nombre,
            password_hash=hash_password(clave),
            is_active=True,
            is_superadmin=False,
            employee_id=emp.id,
        )
        u.roles.append(rol)
        db.add(u)
        que = "Creó el acceso"
    else:
        u.password_hash = hash_password(clave)
        u.is_active = True
        u.employee_id = emp.id
        u.full_name = emp.nombre
        if not u.roles:
            u.roles.append(rol)
        que = "Cambió la clave"
    await db.commit()
    await db.refresh(u)
    await anotar(u.id, f"{que} (lo hizo {user.full_name})", estado=200)
    return {
        **_out(u),
        "clave": clave,
        "mensaje": _mensaje(emp, u.email, clave),
        "telefono": emp.telefono,
    }


@router.delete("/{employee_id}/acceso")
async def quitar_acceso(employee_id: uuid.UUID, db: DBSession, user: CurrentUser):
    emp = await _empleado(db, employee_id)
    u = await _usuario(db, emp)
    if u is None:
        raise HTTPException(404, "No tiene acceso")
    u.is_active = False
    await db.commit()
    await anotar(u.id, f"Le quitaron el acceso (lo hizo {user.full_name})", estado=200)
    return _out(u)


@router.get("/{employee_id}/actividad")
async def actividad(employee_id: uuid.UUID, db: DBSession, limite: int = Query(100, ge=1, le=500)):
    emp = await _empleado(db, employee_id)
    u = await _usuario(db, emp)
    if u is None:
        return []
    rows = (
        await db.execute(
            text(
                "SELECT accion, estado, ip, creado FROM auth.actividad "
                "WHERE user_id = :u ORDER BY creado DESC LIMIT :n"
            ),
            {"u": u.id, "n": limite},
        )
    ).all()
    return [
        {"accion": r.accion, "estado": r.estado, "ip": r.ip, "creado": r.creado.isoformat()}
        for r in rows
    ]
