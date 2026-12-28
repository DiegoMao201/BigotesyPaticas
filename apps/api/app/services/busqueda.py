"""Buscador de productos tolerante: orden de palabras, espacios, tildes y errores de letras.

Lo usan /v1/products (store, admin, portal) y /v1/inventory. Tres niveles, y se queda
con el primero que devuelva algo:

1. exacto: cada palabra aparece (sin importar orden, tildes ni espacios: "proplan om",
   "om pro plan" y "Pro Plan OM" son lo mismo).
2. parecido: cada palabra se parece a alguna del producto ("royl kanin urinari").
3. lo más cercano: si nada se parece lo suficiente, los productos más cercanos a la
   búsqueda completa, para que nunca quede "no existe".

Usa pg_trgm (word_similarity) y unaccent, ya instalados en la base.
"""

from __future__ import annotations

import math
import re
import unicodedata

from sqlalchemy import and_, case, func, literal, or_, select
from sqlalchemy.sql.elements import ColumnElement

from app.models.catalog import Brand, Category, Product, ProductBarcode

# Palabras que no ayudan a distinguir productos ("taste of the wild", "arena para gato").
_VACIAS = {
    "de",
    "del",
    "la",
    "el",
    "los",
    "las",
    "para",
    "con",
    "y",
    "x",
    "of",
    "the",
    "en",
    "a",
    "por",
    "un",
    "una",
}

_PARECIDO = 0.4  # nivel 2: cada palabra debe parecerse al menos esto
_CERCANO = 0.2  # nivel 3: piso para no devolver basura absoluta
_CERCA_DEL_MEJOR = 0.8  # niveles 2 y 3: solo lo que está cerca del mejor, no la cola de parecidos

# Lo que la gente escribe y el nombre del producto no dice. Valor = alternativas (sin espacios).
_SINONIMOS = {
    "purina": ["purina", "proplan", "dogchow", "catchow", "excellent", "felix", "beneful"],
    "champu": ["shampoo", "champu"],
    "shampo": ["shampoo"],
    "concentrado": ["concentrado", "alimento"],
    "comida": ["comida", "alimento", "concentrado"],
    "cachorro": ["cachorro", "puppy", "junior"],
    "cachorros": ["cachorro", "puppy", "junior"],
    "puppy": ["puppy", "cachorro"],
    "gatito": ["gatito", "kitten"],
    "gatitos": ["gatito", "kitten"],
    "kitten": ["kitten", "gatito"],
    "perro": ["perro", "canine", "canino", "dog"],
    "perros": ["perro", "canine", "canino", "dog"],
    "gato": ["gato", "feline", "felino"],
    "gatos": ["gato", "feline", "felino"],
}


def palabras(q: str) -> list[str]:
    s = unicodedata.normalize("NFKD", q.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    toks = re.findall(r"[a-z0-9]+", s)
    utiles = [t for t in toks if t not in _VACIAS]
    return utiles or toks


def _texto():
    return func.lower(
        func.unaccent(func.concat_ws(" ", Product.name, Product.brand_normalized, Product.sku))
    )


def _sin_tildes(col):
    return func.regexp_replace(func.lower(func.unaccent(col)), "[^a-z0-9]", "", "g")


def _por_marca_o_categoria(alternativas: list[str]) -> ColumnElement:
    """Coincidencia por nombre de marca o de categoría ("comida" → ALIMENTO SECO).

    Subconsultas NO correlacionadas: Postgres las resuelve una vez, no por fila
    (con subconsultas por fila la búsqueda tardaba el triple).
    """

    def con(col):
        return or_(*[_sin_tildes(col).like(f"%{a}%") for a in alternativas])

    return or_(
        Product.brand_id.in_(select(Brand.id).where(con(Brand.name))),
        Product.category_id.in_(select(Category.id).where(con(Category.name))),
    )


def _puntaje(t: str, d, compacto, codigo_crudo: str | None) -> ColumnElement:
    # t es [a-z0-9]+, así que es seguro dentro de la expresión regular
    if t in _SINONIMOS:
        alts = _SINONIMOS[t]
        exacto = or_(*[compacto.like(f"%{a}%") for a in alts], _por_marca_o_categoria(alts))
    elif t.isdigit():
        exacto = or_(compacto.like(f"%{t}%"), d.op("~")(r"\m" + t))
    elif len(t) >= 3:
        exacto = or_(compacto.like(f"%{t}%"), _por_marca_o_categoria([t]))
    else:  # "om", "ur", "nf": palabra completa, para que "om" no case con "comedero"
        exacto = d.op("~")(r"\m" + t + r"\M")
    if codigo_crudo:  # la pistola lectora manda el código de barras exacto
        exacto = or_(
            exacto,
            Product.id.in_(
                select(ProductBarcode.product_id).where(ProductBarcode.code == codigo_crudo)
            ),
        )
    return func.greatest(case((exacto, 1.0), else_=0.0), func.word_similarity(literal(t), d))


async def filtro_busqueda(db, q: str, base: list[ColumnElement]):
    """Devuelve (condición, puntaje, aproximado) para sumar a la consulta.

    (None, None, False) si q no trae palabras. `aproximado` es True cuando no hubo
    coincidencia exacta y lo que se devuelve es lo más parecido.

    `base` son los filtros que ya aplica el endpoint (publicado, categoría…): el nivel se
    elige contando sobre ese mismo universo, para que "exacto" no gane por un producto
    que el endpoint igual va a esconder.
    """
    toks = palabras(q)
    if not toks:
        return None, None, False
    crudos = {t.lower(): t for t in q.split()}
    d = _texto()
    compacto = func.regexp_replace(d, "[^a-z0-9]", "", "g")
    ps = [_puntaje(t, d, compacto, crudos.get(t) if t.isdigit() else None) for t in toks]
    minimo = ps[0] if len(ps) == 1 else func.least(*ps)
    # Peso por palabra: la que casi ningún producto tiene ("pañal") pesa más que la que
    # tienen cientos ("perro"); así "pañal perro" trae pañales y no concentrado de perro.
    # Una sola consulta cuenta cada palabra y, de paso, las coincidencias exactas.
    conteos = (
        await db.execute(
            select(*[func.count().filter(p >= 1.0) for p in ps], func.count().filter(minimo >= 1.0))
            .select_from(Product)
            .where(*base)
        )
    ).one()
    pesos = [1 / math.log(2 + n) for n in conteos[:-1]]
    promedio = sum(p * w for p, w in zip(ps, pesos, strict=True)) / sum(pesos)
    # desempate: el nombre que más se parece a la búsqueda entera ("Pro Plan OM" antes que "Pro Plan Omega")
    puntaje = promedio + func.similarity(literal(" ".join(toks)), d) * 0.01

    # 27-dic-2026: también lo que el producto HACE o TIENE y el nombre no dice ("pulgas"
    # trae los antiparasitarios, no solo el champú "antipulgas"; "fluralaner", "renal",
    # "struvite"). Las fichas investigadas en la web traen principio activo, para quién
    # es y beneficios. El nombre sigue pesando más en el orden (puntaje).
    cond_c = None
    if all(len(t) >= 4 for t in toks):
        ec = Product.enriched_content
        contenido = func.lower(
            func.unaccent(
                func.concat_ws(
                    " ",
                    d,
                    ec["detalles_tecnicos"]["principio_activo"].astext,
                    ec["descripcion_corta"].astext,
                    ec["recomendado_para"].astext,
                    ec["beneficios"].astext,
                )
            )
        )
        cond_c = and_(*[contenido.like(f"%{t}%") for t in toks])
    if conteos[-1]:
        return (or_(minimo >= 1.0, cond_c) if cond_c is not None else minimo >= 1.0), puntaje, False
    if (
        cond_c is not None
        and (
            await db.execute(select(func.count()).select_from(Product).where(*base, cond_c))
        ).scalar_one()
    ):
        return cond_c, puntaje, False
    for cond in (minimo >= _PARECIDO, promedio >= _CERCANO):
        mejor = (await db.execute(select(func.max(puntaje)).where(*base, cond))).scalar_one()
        if mejor is not None:
            return and_(cond, puntaje >= float(mejor) * _CERCA_DEL_MEJOR), puntaje, True
    return promedio >= _CERCANO, puntaje, True


def coincide_palabras(columnas: list, q: str) -> ColumnElement | None:
    """Para buscar personas (clientes): cada palabra debe estar en alguna columna, sin
    importar orden, tildes ni espacios. "jose garcia" encuentra "José Mauricio García" y
    "320 687" encuentra "3206876633". Sin parecidos: aquí un "casi" es otra persona.
    """
    toks = re.findall(
        r"[a-z0-9]+",
        "".join(
            c for c in unicodedata.normalize("NFKD", q.lower()) if not unicodedata.combining(c)
        ),
    )
    if not toks:
        return None
    # los números van pegados ("320 687 6633" → un solo bloque) para casar teléfonos y cédulas
    numeros = "".join(t for t in toks if t.isdigit())
    palabras_ = [t for t in toks if not t.isdigit()] + ([numeros] if numeros else [])
    return and_(
        *[
            or_(*[_sin_tildes(func.coalesce(c, "")).like(f"%{t}%") for c in columnas])
            for t in palabras_
        ]
    )
