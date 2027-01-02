"""Endpoints de catálogo: productos, marcas, categorías."""

from __future__ import annotations

import asyncio
import io
import math
import re
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from slugify import slugify
from sqlalchemy import and_, case, func, or_, select, update

from app.deps import DBSession, es_equipo, marcar_costos, require_permission
from app.models.catalog import Brand, Category, Product, ProductBarcode, ProductReview
from app.models.crm import Customer
from app.models.inventory import Stock
from app.models.purchasing import Supplier, SupplierSkuMap
from app.models.sales import Order, OrderItem
from app.schemas.catalog import (
    BrandOut,
    CategoryOut,
    ProductCreate,
    ProductListResponse,
    ProductOut,
    ProductUpdate,
    RecentReviewOut,
)
from app.services.busqueda import filtro_busqueda
from app.services.claude import a_json, completar_async, hay_claude
from app.services.codigos_barras import es_gtin_unidad
from app.services.seo_notifications import notify_indexnow

router = APIRouter(prefix="/products", tags=["catalog"], dependencies=[Depends(marcar_costos)])
brands_router = APIRouter(prefix="/brands", tags=["catalog"])
categories_router = APIRouter(prefix="/categories", tags=["catalog"])
admin_products_router = APIRouter(
    prefix="/admin/products",
    tags=["admin-catalog"],
    dependencies=[Depends(require_permission("admin"))],
)


_background_tasks: set[asyncio.Task] = set()


def _avisar_buscadores(p: Product) -> None:
    """IndexNow (Bing, ChatGPT, Copilot, DuckDuckGo): que se enteren al instante de un
    producto publicado, cambiado o retirado, sin esperar a que vuelvan a rastrear."""
    task = asyncio.create_task(notify_indexnow([f"https://bigotesypaticas.com/producto/{p.slug}"]))
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


async def _supplier_map(db: DBSession, product_ids: list) -> dict:
    """Devuelve {product_id: (supplier_id_str, supplier_name)} usando el ultimo
    proveedor asociado en purchasing.supplier_sku_map (por last_seen_at)."""
    if not product_ids:
        return {}
    rows = (
        await db.execute(
            select(
                SupplierSkuMap.product_id,
                SupplierSkuMap.supplier_id,
                Supplier.name,
                SupplierSkuMap.last_seen_at,
                SupplierSkuMap.created_at,
            )
            .join(Supplier, Supplier.id == SupplierSkuMap.supplier_id)
            .where(SupplierSkuMap.product_id.in_(product_ids))
            .where(Supplier.is_active == True)
        )
    ).all()
    from datetime import datetime

    _MIN = datetime.min.replace(tzinfo=UTC)

    def _norm(dt):
        if dt is None:
            return _MIN
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)

    best: dict = {}
    for pid, sid, sname, last_seen, created in rows:
        key = _norm(last_seen or created)
        cur = best.get(pid)
        if cur is None or key >= cur[0]:
            best[pid] = (key, sid, sname)
    return {pid: (str(v[1]), v[2]) for pid, v in best.items()}


def _check_publicable(p: Product) -> None:
    """La base despublica sola un producto sin precio o sin foto (trigger 0053);
    aquí se avisa en vez de guardarlo en silencio como borrador."""
    if not p.is_published:
        return
    falta = [
        n
        for n, ok in (("precio", (p.price or 0) > 0), ("foto", bool(p.primary_image_url)))
        if not ok
    ]
    if falta:
        raise HTTPException(
            status_code=400,
            detail=f"No se puede publicar sin {' ni '.join(falta)}: Google y Merchant lo rechazan.",
        )


async def _upsert_product_supplier(db: DBSession, product: Product, supplier_id) -> None:
    """Asocia (o reasocia) un producto a un proveedor manualmente.

    Crea/actualiza una fila en supplier_sku_map usando el SKU interno como
    sku_proveedor por defecto, para que la derivacion de proveedor lo detecte.
    """
    from datetime import UTC, datetime

    if supplier_id is None:
        return
    sup = (
        await db.execute(select(Supplier).where(Supplier.id == supplier_id))
    ).scalar_one_or_none()
    if sup is None:
        raise HTTPException(status_code=404, detail="Proveedor no encontrado")
    existing = (
        (
            await db.execute(
                select(SupplierSkuMap)
                .where(SupplierSkuMap.supplier_id == supplier_id)
                .where(SupplierSkuMap.product_id == product.id)
                .limit(1)
            )
        )
        .scalars()
        .first()
    )
    now = datetime.now(UTC)
    if existing is not None:
        existing.last_seen_at = now
    else:
        db.add(
            SupplierSkuMap(
                supplier_id=supplier_id,
                sku_proveedor=product.sku,
                product_id=product.id,
                factor_pack=1,
                last_unit_cost=product.cost,
                last_seen_at=now,
            )
        )


# ----------------------------- Products -------------------------------------
def _para_especie(pet_type: str):
    """Lo de esa especie más lo que sirve para las dos."""
    return or_(Product.pet_type == pet_type, Product.pet_type == "both")


DIETA = "alimento-medicado"
#: En el nombre, lo que delata una lata o un sobre: la palabra, las onzas o menos de 400 gramos.
HUMEDO = (
    r"(^|[^a-z])(latas?|sobres?|pouch|pat[eé]|mousse|disugual|oz)([^a-z]|$)"
    r"|(^|[^0-9.,])[1-3]?[0-9]{1,2} ?gr?([^a-z]|$)"
)


def _dieta_tambien_en():
    """La otra categoría de una dieta veterinaria: concentrado, comida húmeda o snacks.

    1-ene-2027 (Diego): "cuando alguien pique en concentrado debemos mostrar todos los
    concentrados, no esconderlos bajo dieta veterinaria: eso reduce el portafolio muchísimo".
    """
    return case(
        (Product.name.op("~*")("churu"), "snacks"),
        (Product.name.op("~*")(HUMEDO), "alimento-humedo"),
        else_="alimento-seco",
    )


def _en_categoria(slug: str):
    """Lo de esa categoría más las dietas veterinarias que también son de ahí."""
    slug = slug.lower()

    def de(s: str):
        return Product.category_id.in_(
            select(Category.id).where(func.lower(Category.slug) == s, Category.deleted_at.is_(None))
        )

    if slug not in ("alimento-seco", "alimento-humedo", "snacks"):
        return de(slug)
    return or_(de(slug), and_(de(DIETA), _dieta_tambien_en() == slug))


@router.get("", response_model=ProductListResponse)
async def list_products(
    db: DBSession,
    q: str | None = Query(None, description="Búsqueda por nombre/sku"),
    brand_id: uuid.UUID | None = None,
    category_id: uuid.UUID | None = None,
    category_slug: str | None = Query(
        None, description="Filtrar por slug de categoría (resuelve UUID internamente)"
    ),
    species: str | None = Query(
        None, description="Filtrar por especie: perro, gato (incluye mixto automáticamente)"
    ),
    supplier_id: uuid.UUID | None = Query(None, description="Filtrar por proveedor asociado"),
    without_supplier: bool = Query(False, description="Solo productos sin proveedor"),
    without_barcode: bool = Query(False, description="Solo productos sin código de barras"),
    is_published: bool | None = None,
    is_featured: bool | None = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(24, ge=1, le=100),
):
    conds = [Product.deleted_at.is_(None)]
    if not es_equipo.get():  # el público solo ve lo publicado, y no filtra por proveedor
        is_published, supplier_id, without_supplier, without_barcode = True, None, False, False
    if brand_id:
        conds.append(Product.brand_id == brand_id)
    if category_id:
        conds.append(Product.category_id == category_id)
    if category_slug:
        conds.append(_en_categoria(category_slug))
    if species:
        # 1-ene-2027: por pet_type, como el resto del catálogo. attributes.species faltaba en
        # 121 productos publicados, que no salían ni en Perros ni en Gatos.
        conds.append(_para_especie({"perro": "dog", "gato": "cat"}.get(species, species)))
    if is_published is not None:
        conds.append(Product.is_published == is_published)
    if is_featured is not None:
        conds.append(Product.is_featured == is_featured)

    # Filtros por proveedor (vía supplier_sku_map)
    if supplier_id is not None:
        conds.append(
            Product.id.in_(
                select(SupplierSkuMap.product_id).where(SupplierSkuMap.supplier_id == supplier_id)
            )
        )
    if without_supplier:
        conds.append(Product.id.notin_(select(SupplierSkuMap.product_id).distinct()))
    if without_barcode:
        conds.append(Product.id.notin_(select(ProductBarcode.product_id)))

    # Búsqueda tolerante (orden, espacios, tildes, errores de letras): app/services/busqueda.py
    puntaje, aproximado = None, False
    if q:
        cond_q, puntaje, aproximado = await filtro_busqueda(db, q, conds)
        if cond_q is not None:
            conds.append(cond_q)

    stmt = select(Product).where(*conds)
    count_stmt = select(func.count(Product.id)).where(*conds)

    total = (await db.execute(count_stmt)).scalar_one()
    orden = (
        [Product.created_at.desc()]
        if puntaje is None
        else [puntaje.desc(), Product.created_at.desc()]
    )
    stmt = stmt.order_by(*orden).offset((page - 1) * per_page).limit(per_page)
    rows = (await db.execute(stmt)).scalars().all()

    # Fetch stock totals for all products in one query
    product_ids = [r.id for r in rows]
    stock_map: dict = {}
    if product_ids:
        stock_rows = (
            await db.execute(
                select(Stock.product_id, func.sum(Stock.quantity).label("qty"))
                .where(Stock.product_id.in_(product_ids))
                .group_by(Stock.product_id)
            )
        ).all()
        stock_map = {r.product_id: int(r.qty or 0) for r in stock_rows}

    supplier_map = await _supplier_map(db, product_ids)

    items = []
    for r in rows:
        p_out = ProductOut.model_validate(r)
        p_out.stock_qty = stock_map.get(r.id, 0)
        p_out.in_stock = p_out.stock_qty > 0
        sup = supplier_map.get(r.id)
        if sup:
            p_out.supplier_id = sup[0]
            p_out.supplier_name = sup[1]
        items.append(p_out)

    return ProductListResponse(
        items=items,
        total=total,
        page=page,
        per_page=per_page,
        pages=max(1, math.ceil(total / per_page)),
        aproximado=aproximado,
    )


# ----------------------------- Advanced catalog with facets -----------------
# Productos con al menos una unidad, sumando todas las ubicaciones.
_CON_EXISTENCIAS = (
    select(Stock.product_id).group_by(Stock.product_id).having(func.sum(Stock.quantity) > 0)
)


def _por_ventas(stmt):
    """Ordena por pedidos de los últimos 90 días (29-dic-2026). Diego: "los productos que
    muestra primero… que sean los más vendidos". Cuenta pedidos y no unidades: una compra de
    20 sobres no le gana a 15 familias. El baño es un servicio con cita y va al final.
    """
    ventas = (
        select(OrderItem.product_id, func.count(OrderItem.order_id.distinct()).label("n"))
        .join(Order, Order.id == OrderItem.order_id)
        .where(
            Order.status != "cancelled",
            Order.occurred_at > datetime.now(UTC) - timedelta(days=90),
        )
        .group_by(OrderItem.product_id)
        .subquery()
    )
    return stmt.outerjoin(ventas, ventas.c.product_id == Product.id).order_by(
        Product.slug == "bano-y-peluqueria",
        Product.id.notin_(_CON_EXISTENCIAS),  # lo agotado, al final
        func.coalesce(ventas.c.n, 0).desc(),
        Product.created_at.desc(),
        Product.id,
    )


@router.get("/catalog/categories")
async def catalog_categories(db: DBSession, pet_type: str | None = None):
    """Categorías con existencias, cuántos productos tienen y la foto del más vendido."""
    stmt = (
        select(Category.slug, _dieta_tambien_en(), Product.primary_image_url)
        .select_from(Product)
        .join(Category, Category.id == Product.category_id)
        .where(
            Product.is_published == True,
            Product.deleted_at.is_(None),
            Product.id.in_(_CON_EXISTENCIAS),
        )
    )
    if pet_type:
        stmt = stmt.where(_para_especie(pet_type))
    salida: dict[str, dict] = {}
    for propia, dieta, foto in (await db.execute(_por_ventas(stmt))).all():
        for slug in (propia, dieta) if propia == DIETA else (propia,):
            c = salida.setdefault(slug, {"slug": slug, "count": 0, "image_url": None})
            c["count"] += 1
            c["image_url"] = c["image_url"] or foto
    return list(salida.values())


#: Lo que no tiene marca registrada también se puede encontrar: si no, quedaba sin puerta.
SIN_MARCA = ("otras", "Otras marcas")
#: El baño se ofrece con cita: está en su categoría, pero no es una marca.
SERVICIO = "bano-y-peluqueria"


def _de_marcas(slugs: list[str], conocidas: set[str]):
    """Filtro por marca real. El texto viejo `brand_normalized` solo responde por enlaces
    antiguos: si el slug existe como marca, mezclarlo metía productos de otra."""
    reales = [x for x in slugs if x in conocidas]
    conds = [Product.brand_id.in_(select(Brand.id).where(Brand.slug.in_(reales)))]
    if viejos := [x for x in slugs if x not in conocidas and x != SIN_MARCA[0]]:
        conds.append(Product.brand_normalized.in_(viejos))
    if SIN_MARCA[0] in slugs:
        varios = select(Brand.id).where(Brand.slug == "varios")
        sin_marca = or_(Product.brand_id.is_(None), Product.brand_id.in_(varios))
        conds.append(and_(sin_marca, Product.slug != SERVICIO))
    return or_(*conds)


@router.get("/catalog/brands")
async def catalog_brands(
    db: DBSession,
    pet_type: str | None = None,
    category_slug: str | None = None,
    in_stock: bool | None = None,
):
    """Marcas que de verdad tienen productos con los filtros puestos, con su conteo.

    28-dic-2026 (Angela, probando la app): "no tiene las marcas para uno buscar fácilmente
    qué productos hay de cada marca". Las facetas de /catalog cuentan todo lo publicado,
    agotados incluidos: una marca de ahí podía abrir una lista vacía.
    """
    stmt = (
        select(Brand.slug, Brand.name, Product.primary_image_url)
        .select_from(Product)
        .outerjoin(Brand, Product.brand_id == Brand.id)
        .where(
            Product.is_published == True,
            Product.deleted_at.is_(None),
            Product.slug != SERVICIO,
        )
    )
    if pet_type:
        stmt = stmt.where(_para_especie(pet_type))
    if category_slug:
        stmt = stmt.where(_en_categoria(category_slug))
    if in_stock:
        stmt = stmt.where(Product.id.in_(_CON_EXISTENCIAS))
    marcas: dict[str, dict] = {}
    for slug, nombre, foto in (await db.execute(_por_ventas(stmt))).all():
        if not slug or slug == "varios":
            slug, nombre = SIN_MARCA
        m = marcas.setdefault(slug, {"slug": slug, "name": nombre, "count": 0, "image_url": None})
        m["count"] += 1
        # La foto es la de su producto más vendido DENTRO del filtro: en Gatos, Royal Canin
        # muestra un empaque de gato.
        m["image_url"] = m["image_url"] or foto
    return sorted(
        marcas.values(), key=lambda m: (m["slug"] == SIN_MARCA[0], -m["count"], m["name"])
    )


def _lista(valor: str | None) -> list[str]:
    return [x.strip() for x in (valor or "").split(",") if x.strip()]


def contar_facetas(filas, elegidos: dict[str, list[str]]) -> dict:
    """Cuántos productos deja cada opción, respetando los OTROS filtros puestos.

    1-ene-2027 (Diego): "solo mostrar las marcas que cumplen con esos filtros". Antes se
    contaba todo el catálogo: en Medicamentos salían marcas de concentrado, y elegirlas
    dejaba la página vacía. Toda opción que sale aquí lleva al menos a un producto.
    """
    salida: dict[str, dict] = {k: {} for k in elegidos}
    nombres: dict[str, str] = {}
    for categoria, dieta, etapa, talla, especie, slug, nombre in filas:
        if not slug or slug == "varios":
            slug, nombre = SIN_MARCA
        nombres[slug] = nombre
        valores = {
            "categories": {categoria, dieta if categoria == DIETA else None} - {None},
            "life_stages": {etapa} - {None, "all"},
            "size_ranges": {talla} - {None, "all"},
            "brands": {slug} - {SERVICIO},
            "pet_types": {"dog", "cat"} if especie == "both" else {especie} - {None},
        }
        cumple = {k: not elegidos[k] or bool(valores[k] & set(elegidos[k])) for k in elegidos}
        for k in elegidos:
            if all(cumple[o] for o in elegidos if o != k):
                for v in valores[k]:
                    salida[k][v] = salida[k].get(v, 0) + 1
    marcas = sorted(salida["brands"].items(), key=lambda x: (x[0] == SIN_MARCA[0], -x[1], x[0]))
    salida["brands"] = dict(marcas)
    salida["brand_names"] = {k: nombres[k] for k in salida["brands"]}
    return salida


@router.get("/catalog")
async def catalog_products(
    db: DBSession,
    category_slug: str | None = None,
    life_stage: str | None = None,
    size_range: str | None = None,
    health_concerns: str | None = None,
    brand: str | None = None,
    pet_type: str | None = None,
    price_min: float | None = None,
    price_max: float | None = None,
    in_stock: bool | None = None,
    sort: str = Query(
        "relevance", pattern="^(relevance|popular|price_asc|price_desc|name|newest)$"
    ),
    page: int = Query(1, ge=1),
    page_size: int = Query(40, ge=1, le=100),
    ids: list[uuid.UUID] | None = Query(None, max_length=100),
    facets: bool = True,
):
    """Advanced catalog endpoint with facet filtering and counts."""
    from sqlalchemy import text as sql_text

    stmt = select(Product).where(
        Product.is_published == True,
        Product.deleted_at.is_(None),
    )

    if ids:  # los favoritos de la web: precio y existencias de hoy
        stmt = stmt.where(Product.id.in_(ids))

    elegidos = {
        "categories": [category_slug.lower()] if category_slug else [],
        "life_stages": _lista(life_stage),
        "size_ranges": _lista(size_range),
        "brands": _lista(brand),
        "pet_types": [pet_type] if pet_type else [],
    }

    if price_min is not None:
        stmt = stmt.where(Product.price >= price_min)
    if price_max is not None:
        stmt = stmt.where(Product.price <= price_max)

    if in_stock:
        # 28-dic-2026: el filtro de existencias va en la consulta. Antes se descartaban los
        # agotados DESPUÉS de paginar: la página llegaba con menos de lo pedido (a veces
        # vacía) y el total contaba también los agotados.
        stmt = stmt.where(Product.id.in_(_CON_EXISTENCIAS))

    if health_concerns:
        concerns = [c.strip() for c in health_concerns.split(",")]
        stmt = stmt.where(
            sql_text("health_concerns && ARRAY[:concerns]::text[]").bindparams(concerns=concerns)
        )

    # Hasta aquí, lo común a todas las facetas; cada una se cuenta con los filtros de las demás.
    base = stmt
    if category_slug:
        # Una categoría que no existe no muestra nada: antes mostraba TODO el catálogo.
        stmt = stmt.where(_en_categoria(category_slug))
    if elegidos["life_stages"]:
        stmt = stmt.where(Product.life_stage.in_(elegidos["life_stages"]))
    if elegidos["size_ranges"]:
        stmt = stmt.where(Product.size_range.in_(elegidos["size_ranges"]))
    if elegidos["brands"]:
        conocidas = set(
            (await db.execute(select(Brand.slug).where(Brand.slug.in_(elegidos["brands"]))))
            .scalars()
            .all()
        )
        stmt = stmt.where(_de_marcas(elegidos["brands"], conocidas))
    if pet_type:
        stmt = stmt.where(_para_especie(pet_type))

    if sort == "price_asc":
        stmt = stmt.order_by(Product.price.asc(), Product.id)
    elif sort == "price_desc":
        stmt = stmt.order_by(Product.price.desc(), Product.id)
    elif sort == "name":
        stmt = stmt.order_by(Product.name.asc())
    elif sort == "popular":
        stmt = _por_ventas(stmt)
    else:
        stmt = stmt.order_by(Product.created_at.desc())

    count_stmt = select(func.count()).select_from(stmt.subquery())
    total = (await db.execute(count_stmt)).scalar_one()

    stmt = stmt.offset((page - 1) * page_size).limit(page_size)
    rows = (await db.execute(stmt)).scalars().all()

    product_ids = [r.id for r in rows]
    stock_map: dict = {}
    if product_ids:
        stock_rows = (
            await db.execute(
                select(Stock.product_id, func.sum(Stock.quantity).label("qty"))
                .where(Stock.product_id.in_(product_ids))
                .group_by(Stock.product_id)
            )
        ).all()
        stock_map = {r.product_id: int(r.qty or 0) for r in stock_rows}

    items = []
    for r in rows:
        stock_qty = stock_map.get(r.id, 0)
        if in_stock and stock_qty == 0:
            continue
        p_out = ProductOut.model_validate(r)
        p_out.stock_qty = stock_qty
        p_out.in_stock = stock_qty > 0
        # Las tarjetas del catálogo no usan la descripción larga ni el contenido
        # enriquecido; eso viaja solo en la ficha del producto (157 KB → ~40 KB).
        p_out.enriched_content = None
        p_out.description = None
        items.append(p_out)

    filas = []
    if facets:
        filas = (
            await db.execute(
                base.with_only_columns(
                    func.lower(Category.slug),
                    _dieta_tambien_en(),
                    Product.life_stage,
                    Product.size_range,
                    Product.pet_type,
                    case((Product.slug == SERVICIO, SERVICIO), else_=Brand.slug),
                    Brand.name,
                )
                .outerjoin(Brand, Brand.id == Product.brand_id)
                .outerjoin(Category, Category.id == Product.category_id)
            )
        ).all()

    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "facets": contar_facetas(filas, elegidos) if facets else {},
    }


# ── Lo más vendido de verdad (26-dic-2026) ──────────────────────────────────────
# Diego: "lo que más vendemos está en las ventas… innova". Un ranking que solo esta tienda
# puede publicar: cuántas compras tuvo cada línea en los últimos 12 meses, por tipo y
# especie. Sin datos de clientes: solo productos y conteos. Se calcula una vez por hora.
GRUPOS_RANKING = {
    ("ALIMENTO SECO", "dog"): ("concentrados-perro", "Concentrados para perro"),
    ("ALIMENTO SECO", "cat"): ("concentrados-gato", "Concentrados para gato"),
    ("ALIMENTO MEDICADO", "dog"): ("dietas-veterinarias-perro", "Dietas veterinarias para perro"),
    ("ALIMENTO MEDICADO", "cat"): ("dietas-veterinarias-gato", "Dietas veterinarias para gato"),
    ("SNACKS", "dog"): ("snacks-perro", "Snacks y comida húmeda para perro"),
    ("SNACKS", "cat"): ("snacks-gato", "Snacks y comida húmeda para gato"),
    ("ALIMENTO HUMEDO", "dog"): ("snacks-perro", "Snacks y comida húmeda para perro"),
    ("ALIMENTO HUMEDO", "cat"): ("snacks-gato", "Snacks y comida húmeda para gato"),
    ("HIGIENE Y CUIDADO", "cat"): ("arena-higiene-gato", "Arena e higiene para gato"),
    ("HIGIENE Y CUIDADO", "dog"): ("higiene-perro", "Higiene y cuidado para perro"),
}
_ranking_cache: dict = {"t": 0.0, "datos": None}


async def _ranking(db) -> dict:
    import time

    from sqlalchemy import text as sql_text

    from app.services.presentacion import linea

    if _ranking_cache["datos"] is not None and time.time() - _ranking_cache["t"] < 3600:
        return _ranking_cache["datos"]
    filas = (
        await db.execute(
            sql_text(
                "SELECT p.id, p.name, p.slug, p.price, p.primary_image_url, c.name AS cat, p.pet_type, "
                "count(DISTINCT o.id) AS n, "
                "(SELECT coalesce(sum(quantity), 0) FROM inventory.stock s WHERE s.product_id = p.id) AS st "
                "FROM sales.order_items i JOIN sales.orders o ON o.id = i.order_id "
                "JOIN catalog.products p ON p.id = i.product_id "
                "JOIN catalog.categories c ON c.id = p.category_id "
                "WHERE o.status <> 'cancelled' AND o.occurred_at > now() - interval '365 days' "
                "AND p.is_published AND p.deleted_at IS NULL "
                "GROUP BY p.id, c.name"
            )
        )
    ).all()
    lineas: dict = {}
    for f in filas:
        g = GRUPOS_RANKING.get((f.cat, f.pet_type))
        if not g:
            continue
        clave = (g[0], linea(f.name))
        x = lineas.setdefault(clave, {"n": 0, "ids": [], "rep": None})
        x["n"] += int(f.n)
        x["ids"].append(f.id)
        # La presentación que se muestra: la más comprada que haya en stock
        if f.st > 0 and (x["rep"] is None or f.n > x["rep"].n):
            x["rep"] = f
    grupos: dict = {}
    for (gid, _l), x in lineas.items():
        if x["rep"] is not None and x["n"] >= 5:
            grupos.setdefault(gid, []).append(x)
    salida, puesto_de = [], {}
    for _k, (gid, titulo) in GRUPOS_RANKING.items():
        lista = sorted(grupos.get(gid, []), key=lambda x: -x["n"])[:10]
        if len(lista) < 3:
            continue
        for i, x in enumerate(lista, 1):
            for pid in x["ids"]:
                puesto_de[pid] = (i, titulo)
        salida.append(
            {
                "id": gid,
                "titulo": titulo,
                "items": [
                    {
                        "puesto": i,
                        "name": x["rep"].name,
                        "slug": x["rep"].slug,
                        "price": float(x["rep"].price) if x["rep"].price else None,
                        "image": x["rep"].primary_image_url,
                        "compras_12m": x["n"],
                    }
                    for i, x in enumerate(lista, 1)
                ],
            }
        )
    datos = {"grupos": salida, "puesto_de": puesto_de}
    _ranking_cache.update(t=time.time(), datos=datos)
    return datos


@router.get("/mas-vendidos")
async def mas_vendidos(db: DBSession):
    d = await _ranking(db)
    return {"grupos": d["grupos"]}


def _no_visible(p: Product | None) -> bool:
    return p is None or p.deleted_at is not None or not (p.is_published or es_equipo.get())


@router.get("/{product_id}", response_model=ProductOut)
async def get_product(product_id: uuid.UUID, db: DBSession):
    p = (await db.execute(select(Product).where(Product.id == product_id))).scalar_one_or_none()
    if _no_visible(p):
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    p_out = ProductOut.model_validate(p)
    stock_rows = (
        await db.execute(select(func.sum(Stock.quantity)).where(Stock.product_id == p.id))
    ).scalar_one()
    p_out.stock_qty = int(stock_rows or 0)
    p_out.in_stock = p_out.stock_qty > 0
    supplier_map = await _supplier_map(db, [p.id])
    sup = supplier_map.get(p.id)
    if sup:
        p_out.supplier_id = sup[0]
        p_out.supplier_name = sup[1]
    return p_out


class SugerenciaIn(BaseModel):
    descripcion: str = Field("", max_length=500)
    sku_proveedor: str | None = None


@router.post(
    "/sugerencia-desde-factura",
    dependencies=[Depends(require_permission("catalog:write"))],
)
async def sugerencia_desde_factura(payload: SugerenciaIn, db: DBSession):
    """Lo que se propone al crear un producto desde la línea de una factura (26-nov-2026).

    Diego: "no quiero salirme de la entrada a crear los productos por aparte". Se le
    propone todo y él solo corrige: el siguiente SKU de la serie numérica, el código de
    barras si el proveedor mandó el GTIN de la unidad, el margen típico de sus últimos
    productos, y un nombre de catálogo con marca, categoría y especie (Claude; si no
    responde, la misma descripción de la factura).
    """
    nums = (
        (
            # la serie propia es 0000273, 0000272… (7 dígitos); los numéricos largos (2027061, 2010102027382)
            # son códigos de barras usados como SKU y no cuentan
            await db.execute(select(Product.sku).where(Product.sku.op("~")(r"^0\d{6}$")))
        )
        .scalars()
        .all()
    )
    ultimo = max((int(x) for x in nums), default=0)
    sku = str(ultimo + 1).zfill(7)
    while (await db.execute(select(Product.id).where(Product.sku == sku))).first():
        ultimo += 1
        sku = str(ultimo + 1).zfill(7)

    codigo = (payload.sku_proveedor or "").strip()
    barcode = None
    if es_gtin_unidad(codigo):
        ya = (
            await db.execute(select(ProductBarcode.product_id).where(ProductBarcode.code == codigo))
        ).scalar_one_or_none()
        if ya is None:
            barcode = codigo

    # margen real: mediana precio/costo de los últimos 60 productos con ambos datos
    filas = (
        await db.execute(
            select(Product.price, Product.cost)
            .where(Product.cost > 0, Product.price > 0, Product.deleted_at.is_(None))
            .order_by(Product.created_at.desc())
            .limit(60)
        )
    ).all()
    ratios = sorted(float(p) / float(c) for p, c in filas)
    factor = ratios[len(ratios) // 2] if ratios else 1.25

    marcas = (await db.execute(select(Brand.id, Brand.name).order_by(Brand.name))).all()
    cats = (
        await db.execute(select(Category.id, Category.name).where(Category.is_active.is_(True)))
    ).all()
    desc = " ".join(payload.descripcion.split())
    out = {
        "sku": sku,
        "barcode": barcode,
        "name": desc[:255],
        "brand_id": None,
        "category_id": None,
        "pet_type": None,
        "factor_precio": round(factor, 4),
        "ia": False,
    }
    if hay_claude() and desc:
        prompt = (
            "Eres el catalogador de una tienda de mascotas en Colombia. Convierte la "
            "descripción de una línea de factura de proveedor en el nombre del producto "
            "para el catálogo: marca primero, línea/variedad, especie si aplica y "
            "presentación (ej. 'Royal Canin Mini Puppy 4 kg', 'Pro Plan Gato Adulto 3 kg', "
            "'Wow Can Lata Carne 600 g'). Sin códigos internos, sin MAYÚSCULAS sostenidas, "
            "unidades en minúscula (kg, g, ml, und). No inventes nada que no esté en la "
            "descripción.\n\n"
            f"Descripción: {desc}\n\n"
            f"Marcas existentes: {', '.join(n for _, n in marcas)}\n"
            f"Categorías existentes: {', '.join(n for _, n in cats)}\n\n"
            'Responde SOLO JSON: {"name": "...", "brand": "<marca existente exacta o null>", '
            '"category": "<categoría existente exacta o null>", '
            '"pet_type": "dog|cat|both|small_pet|null"}'
        )
        try:
            r = a_json(await completar_async(prompt, max_tokens=300, timeout=25))
            if n := str(r.get("name") or "").strip():
                out["name"] = n[:255]
                out["ia"] = True
            bm = {n.lower(): i for i, n in marcas}
            cm = {n.lower(): i for i, n in cats}
            out["brand_id"] = bm.get(str(r.get("brand") or "").lower())
            out["category_id"] = cm.get(str(r.get("category") or "").lower())
            if r.get("pet_type") in ("dog", "cat", "both", "small_pet"):
                out["pet_type"] = r["pet_type"]
        except Exception:
            pass
    return out


@router.get("/by-barcode/{code:path}", response_model=ProductOut)
async def get_product_by_barcode(code: str, db: DBSession):
    """El producto de un código de barras (la pistola del POS)."""
    product_id = (
        await db.execute(
            select(ProductBarcode.product_id).where(ProductBarcode.code == code.strip())
        )
    ).scalar_one_or_none()
    if product_id is None:
        raise HTTPException(status_code=404, detail="Código de barras sin producto")
    return await get_product(product_id, db)


def _validar_codigo(code: str) -> str:
    """Un código de barras son letras y números. Lo demás es otra cosa que leyó el lector:
    26-dic-2026 la cámara tomó el QR de las bolsas BR For Cat (http://www.gestoagro.net/),
    que es el mismo en todas, y bloqueó a los demás productos de la marca."""
    code = code.strip()
    if "/" in code or ":" in code or code.lower().startswith("www."):
        raise HTTPException(
            status_code=422,
            detail="Eso es un código QR (una página web), no el código de barras. Lee las rayas del empaque.",
        )
    if not re.fullmatch(r"[0-9A-Za-z.\-]{3,32}", code):
        raise HTTPException(status_code=422, detail="Código de barras inválido")
    return code


@router.get(
    "/barcodes/revisar",
    dependencies=[Depends(require_permission("catalog:write"))],
)
async def review_barcodes(db: DBSession, q: str = Query("", max_length=80)):
    """Códigos con su producto, para corregirlos. Sin `q`: solo los sospechosos
    (los que no son un EAN/UPC válido: QR, lecturas a medias, códigos internos)."""
    stmt = (
        select(ProductBarcode, Product.name, Product.sku)
        .join(Product, Product.id == ProductBarcode.product_id)
        .order_by(ProductBarcode.created_at.desc())
    )
    q = q.strip()
    if q:
        patron = f"%{q}%"
        stmt = stmt.where(
            or_(
                ProductBarcode.code.ilike(patron),
                Product.name.ilike(patron),
                Product.sku.ilike(patron),
            )
        ).limit(60)
    out = []
    for b, name, sku in (await db.execute(stmt)).all():
        sospechoso = not es_gtin_unidad(b.code)
        if q or sospechoso:
            out.append(
                {
                    "code": b.code,
                    "source": b.source,
                    "created_at": b.created_at,
                    "product_id": b.product_id,
                    "name": name,
                    "sku": sku,
                    "sospechoso": sospechoso,
                }
            )
    return out


@router.get(
    "/{product_id}/barcodes",
    dependencies=[Depends(require_permission("catalog:write", "catalog:barcode"))],
)
async def list_barcodes(product_id: uuid.UUID, db: DBSession):
    rows = (
        await db.execute(
            select(ProductBarcode)
            .where(ProductBarcode.product_id == product_id)
            .order_by(ProductBarcode.created_at)
        )
    ).scalars()
    return [{"code": b.code, "source": b.source, "created_at": b.created_at} for b in rows]


@router.post(
    "/{product_id}/barcodes",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_permission("catalog:write", "catalog:barcode"))],
)
async def add_barcode(product_id: uuid.UUID, db: DBSession, code: str = Body(..., embed=True)):
    """Guarda el código que leyó la pistola. Un código es de un solo producto."""
    code = _validar_codigo(code)
    p = (await db.execute(select(Product).where(Product.id == product_id))).scalar_one_or_none()
    if p is None or p.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    actual = (
        await db.execute(select(ProductBarcode).where(ProductBarcode.code == code))
    ).scalar_one_or_none()
    if actual is not None:
        if actual.product_id == product_id:
            return {"code": code, "source": actual.source, "created_at": actual.created_at}
        otro = (
            await db.execute(
                select(Product.name, Product.sku).where(Product.id == actual.product_id)
            )
        ).one_or_none()
        nombre = f"{otro.name} ({otro.sku})" if otro else "otro producto"
        raise HTTPException(status_code=409, detail=f"Ese código ya es de {nombre}")
    b = ProductBarcode(code=code, product_id=product_id, source="lector")
    db.add(b)
    await db.commit()
    return {"code": b.code, "source": b.source, "created_at": b.created_at}


@router.post(
    "/{product_id}/barcodes/mover",
    dependencies=[Depends(require_permission("catalog:write"))],
)
async def move_barcode(product_id: uuid.UUID, db: DBSession, code: str = Body(..., embed=True)):
    """Corrige un código que quedó en el producto equivocado: pasa a este."""
    code = _validar_codigo(code)
    p = (await db.execute(select(Product).where(Product.id == product_id))).scalar_one_or_none()
    if p is None or p.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    b = (
        await db.execute(select(ProductBarcode).where(ProductBarcode.code == code))
    ).scalar_one_or_none()
    if b is None:
        b = ProductBarcode(code=code, product_id=product_id, source="lector")
        db.add(b)
    else:
        b.product_id = product_id
        b.source = "lector"
    await db.commit()
    return {"code": b.code, "source": b.source, "created_at": b.created_at}


@router.delete(
    "/{product_id}/barcodes/{code:path}",
    dependencies=[Depends(require_permission("catalog:write"))],
)
async def delete_barcode(product_id: uuid.UUID, code: str, db: DBSession):
    b = (
        await db.execute(
            select(ProductBarcode).where(
                ProductBarcode.code == code, ProductBarcode.product_id == product_id
            )
        )
    ).scalar_one_or_none()
    if b is None:
        raise HTTPException(status_code=404, detail="Código no encontrado")
    await db.delete(b)
    await db.commit()
    return {"ok": True}


@router.get("/by-slug/{slug}/redirect-target")
async def get_product_redirect_target(slug: str, db: DBSession):
    """Devuelve el slug de categoría de un producto aunque esté eliminado u oculto.
    Usado por el store para redirigir 301 en lugar de mostrar 404."""
    row = (
        await db.execute(
            select(Category.slug)
            .join(Product, Product.category_id == Category.id)
            .where(Product.slug == slug)
        )
    ).scalar_one_or_none()
    return {"category_slug": row or "todos"}


@router.get("/by-slug/{slug}", response_model=ProductOut)
async def get_product_by_slug(slug: str, db: DBSession):
    p = (await db.execute(select(Product).where(Product.slug == slug))).scalar_one_or_none()
    if _no_visible(p):
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    p_out = ProductOut.model_validate(p)
    stock_total = (
        await db.execute(select(func.sum(Stock.quantity)).where(Stock.product_id == p.id))
    ).scalar_one()
    p_out.stock_qty = int(stock_total or 0)
    p_out.in_stock = p_out.stock_qty > 0
    codigos = (
        (await db.execute(select(ProductBarcode.code).where(ProductBarcode.product_id == p.id)))
        .scalars()
        .all()
    )
    p_out.gtin = next((c for c in codigos if c and c.isdigit() and len(c) in (8, 12, 13, 14)), None)

    # Reseñas recientes aprobadas para JSON-LD (max 5)
    review_rows = (
        await db.execute(
            select(ProductReview, Customer.full_name)
            .join(Customer, Customer.id == ProductReview.customer_id, isouter=True)
            .where(ProductReview.product_id == p.id)
            .where(ProductReview.status == "approved")
            .order_by(ProductReview.created_at.desc())
            .limit(5)
        )
    ).all()
    p_out.recent_reviews = [
        RecentReviewOut(
            id=rev.id,
            rating=rev.rating,
            title=rev.title,
            comment=rev.comment,
            reviewer_name=(full_name.split()[0] if full_name else "Cliente"),
            photo_urls=rev.photo_urls or [],
            helpful_count=rev.helpful_count,
            created_at=rev.created_at,
        )
        for rev, full_name in review_rows
    ]
    return p_out


@router.get("/{product_id}/presentaciones")
async def presentaciones(product_id: uuid.UUID, db: DBSession):
    """Lo que la ficha cuenta con datos de la tienda (19-dic-2026).

    Desde el core update del 12-nov las fichas de producto bajaron de la posición 13 a
    la 26: el texto era el mismo que tiene cualquier tienda. Esto es lo que solo esta
    tienda sabe: precio por kilo, las otras presentaciones de la misma línea con su
    precio por kilo, y cuántas unidades se vendieron en el último año.
    """
    from sqlalchemy import text as sql_text

    from app.services.presentacion import contenido, etiqueta, linea

    product = (
        await db.execute(
            select(Product).where(Product.id == product_id, Product.deleted_at.is_(None))
        )
    ).scalar_one_or_none()
    if _no_visible(product):
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    categoria = (
        (
            await db.execute(select(Category.name).where(Category.id == product.category_id))
        ).scalar_one_or_none()
        if product.category_id
        else None
    )
    medicamento = (categoria or "").upper() == "MEDICAMENTOS"

    def por_base(nombre: str, precio) -> tuple[str | None, int | None, str | None]:
        c = None if medicamento else contenido(nombre)
        if not c or not precio:
            return (etiqueta(nombre) if not medicamento else None), None, None
        return etiqueta(nombre), round(float(precio) / c[0]), c[1]

    mia = linea(product.name)
    hermanos = []
    if not medicamento and contenido(product.name):
        primera = " ".join(mia.split()[:2])
        candidatos = (
            (
                await db.execute(
                    select(Product)
                    .where(Product.deleted_at.is_(None), Product.is_published == True)
                    .where(Product.category_id == product.category_id)
                    .where(func.lower(Product.name).like(f"{primera}%"))
                    .limit(60)
                )
            )
            .scalars()
            .all()
        )
        hermanos = [p for p in candidatos if linea(p.name) == mia and contenido(p.name)]

    stock_map: dict = {}
    if hermanos:
        stock_map = {
            r.product_id: int(r.qty or 0)
            for r in (
                await db.execute(
                    select(Stock.product_id, func.sum(Stock.quantity).label("qty"))
                    .where(Stock.product_id.in_([p.id for p in hermanos]))
                    .group_by(Stock.product_id)
                )
            ).all()
        }

    vendidos = (
        await db.execute(
            sql_text(
                "SELECT coalesce(sum(i.quantity), 0) FROM sales.order_items i "
                "JOIN sales.orders o ON o.id = i.order_id "
                "WHERE i.product_id = :p AND o.status <> 'cancelled' "
                "AND o.occurred_at > now() - interval '365 days'"
            ),
            {"p": product_id},
        )
    ).scalar_one()

    # 26-dic-2026: lo que solo esta tienda sabe, sacado de sus ventas reales, para que
    # ninguna ficha sea igual a otra ni a la de otra tienda. Nada se escribe a mano: si
    # no hay datos suficientes, la sección no sale.
    recompra = (
        await db.execute(
            sql_text(
                "WITH c AS (SELECT o.occurred_at - lag(o.occurred_at) OVER "
                "(PARTITION BY o.customer_id ORDER BY o.occurred_at) AS d "
                "FROM sales.order_items i JOIN sales.orders o ON o.id = i.order_id "
                "WHERE i.product_id = :p AND o.status <> 'cancelled' AND o.customer_id IS NOT NULL "
                "AND o.occurred_at > now() - interval '400 days' "
                # Fuera los clientes comodín (la cuenta de la tienda pasa de 100 compras)
                "AND o.customer_id NOT IN (SELECT customer_id FROM sales.orders "
                "WHERE customer_id IS NOT NULL GROUP BY 1 HAVING count(*) > 100)) "
                "SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(day FROM d)), count(*) "
                "FROM c WHERE d > interval '5 days'"
            ),
            {"p": product_id},
        )
    ).one()
    recompra_dias = int(recompra[0]) if recompra[1] and recompra[1] >= 8 else None

    junto = (
        await db.execute(
            sql_text(
                "SELECT p.name, p.slug, p.price, count(DISTINCT i2.order_id) AS n "
                "FROM sales.order_items i1 JOIN sales.order_items i2 ON i2.order_id = i1.order_id "
                "AND i2.product_id <> i1.product_id "
                "JOIN sales.orders o ON o.id = i1.order_id AND o.status <> 'cancelled' "
                "JOIN catalog.products p ON p.id = i2.product_id "
                "WHERE i1.product_id = :p AND p.is_published AND p.deleted_at IS NULL "
                "AND o.occurred_at > now() - interval '365 days' "
                "AND lower(p.name) NOT LIKE '%%baño%%' AND lower(p.name) NOT LIKE '%%domicilio%%' "
                "GROUP BY 1, 2, 3 HAVING count(DISTINCT i2.order_id) >= 3 ORDER BY 4 DESC LIMIT 3"
            ),
            {"p": product_id},
        )
    ).all()

    comparables = []
    if not medicamento and contenido(product.name) and product.pet_type:
        filas = (
            await db.execute(
                sql_text(
                    "SELECT p.name, p.slug, p.price, coalesce(sum(i.quantity) FILTER (WHERE o.id IS NOT NULL), 0) AS v "
                    "FROM catalog.products p "
                    "LEFT JOIN sales.order_items i ON i.product_id = p.id "
                    "LEFT JOIN sales.orders o ON o.id = i.order_id AND o.status <> 'cancelled' "
                    "AND o.occurred_at > now() - interval '365 days' "
                    "WHERE p.is_published AND p.deleted_at IS NULL AND p.id <> :p "
                    "AND p.category_id = :cat AND p.pet_type IN (:pet, 'both') "
                    + (
                        "AND (p.life_stage IS NULL OR p.life_stage IN (:etapa, 'all')) "
                        if product.life_stage and product.life_stage != "all"
                        else ""
                    )
                    + "AND (SELECT coalesce(sum(quantity), 0) FROM inventory.stock s "
                    "WHERE s.product_id = p.id) > 0 "
                    "GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 80"
                ),
                {
                    "p": product_id,
                    "cat": product.category_id,
                    "pet": product.pet_type,
                    **(
                        {"etapa": product.life_stage}
                        if product.life_stage and product.life_stage != "all"
                        else {}
                    ),
                },
            )
        ).all()
        # Las más parecidas a ESTA: tamaño de bolsa y precio por kilo cercanos, una por línea.
        # Ordenar solo por ventas ponía las mismas 4 en cientos de fichas.
        import math

        mio_c = contenido(product.name)
        _, mio_pb, _ = por_base(product.name, product.price)
        candidatos_c = []
        for f in filas:
            c = contenido(f.name)
            m, pb, b = por_base(f.name, f.price)
            if c and pb and b and mio_pb and linea(f.name) != mia:
                d = abs(math.log(pb / mio_pb)) + 0.5 * abs(math.log(c[0] / mio_c[0]))
                candidatos_c.append((d, f, m, pb, b))
        vistas = {mia}
        for _d, f, m, pb, b in sorted(candidatos_c, key=lambda x: x[0]):
            if linea(f.name) in vistas:
                continue
            vistas.add(linea(f.name))
            comparables.append(
                {
                    "name": f.name,
                    "slug": f.slug,
                    "price": float(f.price),
                    "contenido": m,
                    "precio_base": pb,
                    "base": b,
                }
            )
            if len(comparables) == 4:
                break

    medida, precio_base, base = por_base(product.name, product.price)
    lista = []
    for p in sorted(hermanos, key=lambda p: contenido(p.name)[0]):
        m, pb, _ = por_base(p.name, p.price)
        lista.append(
            {
                "name": p.name,
                "slug": p.slug,
                "price": float(p.price) if p.price else None,
                "contenido": m,
                "precio_base": pb,
                "in_stock": stock_map.get(p.id, 0) > 0,
                "actual": p.id == product.id,
            }
        )
    return {
        "contenido": medida,
        "precio_base": precio_base,
        "base": base,
        "vendidos_12m": int(vendidos or 0),
        "presentaciones": lista if len(lista) > 1 else [],
        "recompra_dias": recompra_dias,
        "ranking": (
            {"puesto": r[0], "grupo": r[1]}
            if (r := (await _ranking(db))["puesto_de"].get(product.id))
            else None
        ),
        "comprado_con": [
            {
                "name": j.name,
                "slug": j.slug,
                "price": float(j.price) if j.price else None,
                "veces": int(j.n),
            }
            for j in junto
        ],
        "comparables": sorted(comparables, key=lambda c: c["precio_base"]),
    }


@router.get("/{product_id}/related", response_model=list[ProductOut])
async def related_products(
    product_id: uuid.UUID,
    db: DBSession,
    limit: int = Query(4, ge=1, le=12),
):
    """Productos relacionados: misma categoría y misma especie, primero los que hay en stock.

    21-nov-2026: 277 de 678 publicados están agotados y la ficha agotada de un
    concentrado urinario para gato sugería comida de Yorkshire. Quien llega desde
    Google a un agotado tiene que ver acá el reemplazo que sí puede comprar hoy.
    """
    product = (
        await db.execute(
            select(Product).where(Product.id == product_id).where(Product.deleted_at.is_(None))
        )
    ).scalar_one_or_none()
    if not product:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    existencias = (
        select(Stock.product_id, func.sum(Stock.quantity).label("qty"))
        .group_by(Stock.product_id)
        .subquery()
    )
    hay = func.coalesce(existencias.c.qty, 0) > 0
    stmt = (
        select(Product)
        .outerjoin(existencias, existencias.c.product_id == Product.id)
        .where(Product.deleted_at.is_(None))
        .where(Product.is_published == True)
        .where(Product.id != product_id)
    )
    if product.category_id:
        stmt = stmt.where(Product.category_id == product.category_id)
    if product.pet_type in ("cat", "dog"):
        stmt = stmt.where(
            or_(Product.pet_type.in_([product.pet_type, "both"]), Product.pet_type.is_(None))
        )
    # coalesce: en Postgres un NULL va PRIMERO con DESC; sin marca no debe ganar.
    misma_marca = func.coalesce(
        Product.brand_id == product.brand_id if product.brand_id else Product.is_featured, False
    )
    stmt = stmt.order_by(
        hay.desc(), misma_marca.desc(), Product.is_featured.desc(), Product.created_at.desc()
    ).limit(limit)
    rows = (await db.execute(stmt)).scalars().all()

    product_ids = [r.id for r in rows]
    stock_map: dict = {}
    if product_ids:
        stock_rows = (
            await db.execute(
                select(Stock.product_id, func.sum(Stock.quantity).label("qty"))
                .where(Stock.product_id.in_(product_ids))
                .group_by(Stock.product_id)
            )
        ).all()
        stock_map = {r.product_id: int(r.qty or 0) for r in stock_rows}

    items = []
    for r in rows:
        p_out = ProductOut.model_validate(r)
        p_out.stock_qty = stock_map.get(r.id, 0)
        p_out.in_stock = p_out.stock_qty > 0
        items.append(p_out)
    return items


@router.post(
    "",
    response_model=ProductOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_permission("catalog:write"))],
)
async def create_product(payload: ProductCreate, db: DBSession):
    data = payload.model_dump()
    supplier_id = data.pop("supplier_id", None)
    data["sku"] = data["sku"].strip()
    # SKU o slug repetidos rompían con un 500 sin CORS ("no se pudo conectar"): ahora se
    # avisa el SKU y el slug se desambigua con el SKU (dos productos con el mismo nombre).
    if (await db.execute(select(Product.id).where(Product.sku == data["sku"]))).first():
        raise HTTPException(status_code=409, detail=f"El SKU {data['sku']} ya existe: usa otro")
    slug = slugify(payload.name)
    if (await db.execute(select(Product.id).where(Product.slug == slug))).first():
        slug = slugify(f"{payload.name} {data['sku']}")
    p = Product(slug=slug, **data)
    _check_publicable(p)
    db.add(p)
    await db.flush()
    if supplier_id is not None:
        await _upsert_product_supplier(db, p, supplier_id)
    await db.commit()
    await db.refresh(p)
    if p.is_published:
        _avisar_buscadores(p)
    out = ProductOut.model_validate(p)
    if supplier_id is not None:
        sup = (await _supplier_map(db, [p.id])).get(p.id)
        if sup:
            out.supplier_id = sup[0]
            out.supplier_name = sup[1]
    return out


@router.delete(
    "/{product_id}",
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(require_permission("catalog:write"))],
)
async def delete_product(product_id: uuid.UUID, db: DBSession):
    """Soft-delete de producto. No elimina físicamente para preservar historial de ventas."""
    p = (await db.execute(select(Product).where(Product.id == product_id))).scalar_one_or_none()
    if p is None:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    if p.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Producto ya eliminado")
    p.deleted_at = datetime.now(UTC)
    p.is_published = False
    p.is_active = False
    await db.commit()
    return {"ok": True, "id": str(product_id)}


@router.patch(
    "/{product_id}",
    response_model=ProductOut,
    dependencies=[Depends(require_permission("catalog:write"))],
)
async def update_product(product_id: uuid.UUID, payload: ProductUpdate, db: DBSession):
    p = (await db.execute(select(Product).where(Product.id == product_id))).scalar_one_or_none()
    if p is None:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    data = payload.model_dump(exclude_unset=True)
    supplier_id = data.pop("supplier_id", None)
    estaba_publicado = p.is_published
    for k, v in data.items():
        setattr(p, k, v)
    if data.get("is_published"):
        _check_publicable(p)
    # Auto-sync brand_normalized cuando cambia la marca
    if "brand_id" in data:
        if data["brand_id"]:
            brand_obj = (
                await db.execute(select(Brand).where(Brand.id == data["brand_id"]))
            ).scalar_one_or_none()
            if brand_obj and not data.get("brand_normalized"):
                p.brand_normalized = brand_obj.slug.replace("-", "_")
        elif "brand_normalized" not in data:
            p.brand_normalized = None
    if supplier_id is not None:
        await _upsert_product_supplier(db, p, supplier_id)
    await db.commit()
    await db.refresh(p)
    if p.is_published or estaba_publicado:  # publicado, cambiado o recién retirado
        _avisar_buscadores(p)
    out = ProductOut.model_validate(p)
    sup = (await _supplier_map(db, [p.id])).get(p.id)
    if sup:
        out.supplier_id = sup[0]
        out.supplier_name = sup[1]
    return out


# ─── Admin: Export / Import filtros de catálogo ──────────────────────────────

_FILTER_COLS = [
    ("sku", "SKU", True),
    ("nombre", "Nombre", True),
    ("categoria", "Categoría", True),
    ("marca_display", "Marca (actual)", True),
    ("precio", "Precio", True),
    ("publicado", "Publicado", True),
    ("marca_normalizada", "Marca normalizada", False),
    ("tipo_mascota", "Tipo de mascota", False),
    ("etapa_vida", "Etapa de vida", False),
    ("tamaño_raza", "Tamaño de raza", False),
    ("problemas_salud", "Problemas de salud", False),
]

_DROPDOWNS = {
    "tipo_mascota": '"dog,cat,both,small_pet"',
    "etapa_vida": '"puppy,adult,senior,all"',
    "tamaño_raza": '"mini,small,medium,large,giant,all"',
}


@admin_products_router.get("/export-xlsx")
async def export_products_xlsx(db: DBSession):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation

    rows = (
        (
            await db.execute(
                select(Product).where(Product.deleted_at.is_(None)).order_by(Product.name)
            )
        )
        .scalars()
        .all()
    )

    wb = Workbook()
    ws = wb.active
    ws.title = "Productos"

    hdr_fill = PatternFill(start_color="1B5E20", fill_type="solid")
    lock_fill = PatternFill(start_color="E8E8E8", fill_type="solid")
    edit_fill = PatternFill(start_color="FFFDE7", fill_type="solid")
    hdr_font = Font(bold=True, color="FFFFFF")

    # Encabezados
    for col_i, (_, label, _locked) in enumerate(_FILTER_COLS, 1):
        cell = ws.cell(row=1, column=col_i, value=label)
        cell.fill = hdr_fill
        cell.font = hdr_font
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    # Datos
    for row_i, p in enumerate(rows, 2):
        brand_name = p.brand.name if p.brand else ""
        cat_name = p.category.name if p.category else ""
        hc_str = ", ".join(p.health_concerns) if p.health_concerns else ""

        values = [
            p.sku,
            p.name,
            cat_name,
            brand_name,
            float(p.price) if p.price else 0,
            "Sí" if p.is_published else "No",
            p.brand_normalized or "",
            p.pet_type or "",
            p.life_stage or "",
            p.size_range or "",
            hc_str,
        ]
        for col_i, (val, (_key, _label, locked)) in enumerate(
            zip(values, _FILTER_COLS, strict=False), 1
        ):
            cell = ws.cell(row=row_i, column=col_i, value=val)
            cell.fill = lock_fill if locked else edit_fill
            cell.alignment = Alignment(vertical="center")

    # Data validation (dropdowns) para columnas editables
    n = len(rows) + 1
    for key, formula in _DROPDOWNS.items():
        col_i = next(i for i, (k, _, _) in enumerate(_FILTER_COLS, 1) if k == key)
        dv = DataValidation(type="list", formula1=formula, allow_blank=True, showDropDown=False)
        col_letter = ws.cell(row=1, column=col_i).column_letter
        dv.sqref = f"{col_letter}2:{col_letter}{n}"
        ws.add_data_validation(dv)

    # Anchos de columna
    widths = [18, 45, 22, 22, 10, 10, 22, 16, 14, 16, 30]
    for col_i, w in enumerate(widths, 1):
        ws.column_dimensions[ws.cell(row=1, column=col_i).column_letter].width = w

    ws.freeze_panes = "A2"
    ws.row_dimensions[1].height = 30

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)

    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=productos_filtros.xlsx"},
    )


@admin_products_router.post("/import-xlsx")
async def import_products_xlsx(file: UploadFile = File(...), db: DBSession = ...):
    from openpyxl import load_workbook

    if not file.filename or not file.filename.endswith(".xlsx"):
        raise HTTPException(status_code=400, detail="Se requiere un archivo .xlsx")

    data = await file.read()
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Archivo Excel inválido o dañado") from exc

    ws = wb.active
    updated = skipped = errors = 0
    error_details: list[str] = []

    for row in ws.iter_rows(min_row=2, values_only=True):
        if not row or not row[0]:
            continue
        sku = str(row[0]).strip()
        brand_normalized = str(row[6]).strip() if row[6] is not None else None
        pet_type = str(row[7]).strip() if row[7] is not None else None
        life_stage = str(row[8]).strip() if row[8] is not None else None
        size_range = str(row[9]).strip() if row[9] is not None else None
        health_raw = str(row[10]).strip() if row[10] is not None else None

        health_concerns = (
            [x.strip() for x in health_raw.split(",") if x.strip()] if health_raw else None
        ) or None

        try:
            result = await db.execute(
                update(Product)
                .where(Product.sku == sku, Product.deleted_at.is_(None))
                .values(
                    brand_normalized=brand_normalized or None,
                    pet_type=pet_type or None,
                    life_stage=life_stage or None,
                    size_range=size_range or None,
                    health_concerns=health_concerns,
                    updated_at=datetime.now(UTC),
                )
            )
            if result.rowcount > 0:
                updated += 1
            else:
                skipped += 1
        except Exception as e:
            errors += 1
            error_details.append(f"SKU {sku}: {e}")

    await db.commit()
    return {
        "ok": errors == 0,
        "updated": updated,
        "skipped": skipped,
        "errors": errors,
        "error_details": error_details[:20],
    }


# ----------------------------- Brands ---------------------------------------
@brands_router.get("", response_model=list[BrandOut])
async def list_brands(db: DBSession):
    rows = (
        (await db.execute(select(Brand).where(Brand.deleted_at.is_(None)).order_by(Brand.name)))
        .scalars()
        .all()
    )
    return rows


# ----------------------------- Categories -----------------------------------
@categories_router.get("", response_model=list[CategoryOut])
async def list_categories(db: DBSession):
    rows = (
        (
            await db.execute(
                select(Category)
                .where(Category.deleted_at.is_(None))
                .order_by(Category.sort_order, Category.name)
            )
        )
        .scalars()
        .all()
    )
    return rows
