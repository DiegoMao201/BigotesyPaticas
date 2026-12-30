"""Premios por puntos en el admin: entregar, cancelar, canjear en caja y ajustar la escala."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.api.v1.portal_notifications import notify_customer
from app.deps import CurrentUser, DBSession, require_permission
from app.services import premios

router = APIRouter(prefix="/admin/premios", tags=["premios"])
_CAJA = [Depends(require_permission("sales:write"))]
_JEFE = [Depends(require_permission("catalog:write"))]


class NivelIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=40)
    puntos: int = Field(ge=1, le=1_000_000)
    precio_min: int = Field(ge=0)
    precio_max: int = Field(ge=0, le=1_000_000)
    activo: bool = True

    @model_validator(mode="after")
    def _rango(self):
        if self.precio_max < self.precio_min:
            raise ValueError("El precio máximo debe ser mayor que el mínimo")
        return self


class ExcluirIn(BaseModel):
    product_id: uuid.UUID
    excluido: bool


class CanjeCajaIn(BaseModel):
    product_id: uuid.UUID


@router.get("/reclamos", dependencies=_CAJA)
async def reclamos(db: DBSession) -> dict:
    """Pendientes primero y los últimos 60 cerrados, con el resumen del mes."""
    await premios.vencer(db)
    await db.commit()
    filas = (
        await db.execute(
            text("""SELECT r.*, c.full_name AS cliente, c.phone AS telefono,
                           p.primary_image_url AS imagen
                    FROM portal.redemptions r
                    JOIN crm.customers c ON c.id = r.customer_id
                    JOIN catalog.products p ON p.id = r.product_id
                    WHERE r.estado = 'pendiente' OR r.id IN (
                        SELECT id FROM portal.redemptions WHERE estado <> 'pendiente'
                        ORDER BY cerrado_at DESC LIMIT 60)
                    ORDER BY (r.estado = 'pendiente') DESC, coalesce(r.cerrado_at, r.created_at) DESC""")
        )
    ).all()
    mes = (
        await db.execute(
            text("""SELECT count(*) AS n, coalesce(sum(costo), 0) AS costo FROM portal.redemptions
                    WHERE estado = 'entregado' AND cerrado_at > now() - interval '30 days'""")
        )
    ).one()
    return {
        "items": [
            {**premios.a_dict(f), "cliente": f.cliente, "telefono": f.telefono, "imagen": f.imagen}
            for f in filas
        ],
        "entregados_30d": mes.n,
        "costo_30d": float(mes.costo),
    }


@router.get("/cliente/{customer_id}", dependencies=_CAJA)
async def de_cliente(customer_id: uuid.UUID, db: DBSession) -> dict:
    """Para la caja: saldo, premios por entregar y lo que ya le alcanza."""
    await premios.sincronizar_ventas(db, customer_id)
    await db.commit()
    tiene = await premios.saldo(db, customer_id)
    niveles = await premios.catalogo(db)
    return {
        "saldo": tiene,
        "pendientes": [
            p for p in await premios.de_cliente(db, customer_id) if p["estado"] == "pendiente"
        ],
        "alcanza": [n for n in niveles if n["puntos"] <= tiene and n["premios"]],
        "siguiente": next((n["puntos"] for n in niveles if n["puntos"] > tiene), None),
    }


@router.post("/cliente/{customer_id}/canjear", status_code=201, dependencies=_CAJA)
async def canjear_en_caja(
    customer_id: uuid.UUID, payload: CanjeCajaIn, db: DBSession, user: CurrentUser
) -> dict:
    """El cliente está en la tienda: se descuenta y se entrega de una vez."""
    r = await premios.reclamar(
        db, customer_id, payload.product_id, entrega="tienda", usuario=user.email
    )
    r = await premios.entregar(db, uuid.UUID(r["id"]), usuario=user.email)
    await _avisar(db, customer_id, r, "¡Disfruta tu premio! 🎁", f"Te entregamos {r['producto']}.")
    await db.commit()
    return {**r, "saldo": await premios.saldo(db, customer_id)}


@router.post("/reclamos/{premio_id}/entregar", dependencies=_CAJA)
async def entregar(premio_id: uuid.UUID, db: DBSession, user: CurrentUser) -> dict:
    r = await premios.entregar(db, premio_id, usuario=user.email)
    await _avisar(
        db,
        await _dueno(db, premio_id),
        r,
        "¡Disfruta tu premio! 🎁",
        f"Te entregamos {r['producto']}.",
    )
    await db.commit()
    return r


@router.post("/reclamos/{premio_id}/cancelar", dependencies=_CAJA)
async def cancelar(premio_id: uuid.UUID, db: DBSession, user: CurrentUser) -> dict:
    r = await premios.cancelar(db, premio_id, usuario=user.email)
    await _avisar(
        db,
        await _dueno(db, premio_id),
        r,
        "Te devolvimos tus puntos",
        f"No pudimos entregarte {r['producto']}. Tus {r['puntos']} puntos ya están de vuelta.",
    )
    await db.commit()
    return r


@router.get("/niveles", dependencies=_JEFE)
async def niveles(db: DBSession) -> list[dict]:
    salida: dict = {}
    for f in await premios.filas_catalogo(db):
        n = salida.setdefault(
            f.nivel_id,
            {
                "id": str(f.nivel_id), "nombre": f.nivel, "puntos": f.puntos, "activo": f.activo,
                "precio_min": f.precio_min, "precio_max": f.precio_max, "productos": [],
            },
        )  # fmt: skip
        if f.producto_id:
            n["productos"].append(
                {
                    "id": str(f.producto_id), "nombre": f.producto, "imagen": f.imagen,
                    "precio": float(f.price), "costo": float(f.cost or 0), "stock": f.stock,
                    "excluido": f.excluido,
                }
            )  # fmt: skip
    return list(salida.values())


@router.put("/niveles/{nivel_id}", dependencies=_JEFE)
async def editar_nivel(nivel_id: uuid.UUID, payload: NivelIn, db: DBSession) -> dict:
    try:
        r = await db.execute(
            text("""UPDATE portal.reward_levels SET nombre = :nombre, puntos = :puntos,
                    precio_min = :precio_min, precio_max = :precio_max, activo = :activo
                    WHERE id = :id"""),
            {**payload.model_dump(), "id": nivel_id},
        )
    except IntegrityError as e:
        raise HTTPException(409, "Ya hay otro nivel con esos puntos") from e
    if r.rowcount == 0:
        raise HTTPException(404, "Nivel no encontrado")
    await db.commit()
    return {"ok": True}


@router.post("/niveles/{nivel_id}/excluir", dependencies=_JEFE)
async def excluir(nivel_id: uuid.UUID, payload: ExcluirIn, db: DBSession) -> dict:
    await db.execute(
        text("""UPDATE portal.reward_levels SET excluidos =
                  CASE WHEN :x THEN array_append(array_remove(excluidos, :p), :p)
                       ELSE array_remove(excluidos, :p) END WHERE id = :id"""),
        {"x": payload.excluido, "p": payload.product_id, "id": nivel_id},
    )
    await db.commit()
    return {"ok": True}


async def _dueno(db, premio_id: uuid.UUID) -> uuid.UUID:
    return await db.scalar(
        text("SELECT customer_id FROM portal.redemptions WHERE id = :i"), {"i": premio_id}
    )


async def _avisar(db, customer_id, r: dict, titulo: str, cuerpo: str) -> None:
    await notify_customer(
        db,
        customer_id,
        notif_type="loyalty",
        title=titulo,
        body=cuerpo,
        data={"redemption_id": r["id"]},
    )


publico = APIRouter(prefix="/premios", tags=["premios"])


@publico.get("")
async def catalogo_publico(db: DBSession) -> dict:
    """Para la web: la escala y los snacks disponibles hoy. Sin costos ni datos de nadie."""
    return {"puntos_por_mil": 1, "niveles": await premios.catalogo(db)}
