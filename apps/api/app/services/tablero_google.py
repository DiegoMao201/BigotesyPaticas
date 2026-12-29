"""Pestaña «Google» del tablero: cómo nos encuentran y qué hacen después.

Lee `analytics.google_dia` y `analytics.google_tabla`, que llena `tablero_google.py` desde
el Mac de Diego dos veces al día (el servidor no tiene el permiso de Google). Aquí no se
llama a Google: solo se suma lo guardado, así que la pestaña abre igual de rápido que las demás.

Google publica con retraso (Search Console 2-3 días, la ficha 1-2). Para que la comparación
sea justa, cada fuente se corta en su último día con datos y se compara contra el mismo
número de días inmediatamente anteriores; si no, los días sin publicar harían ver una caída
que no existe.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import text

from app.services import contabilidad

_TZ = ZoneInfo("America/Bogota")
EMBUDO = [
    ("view_item", "Vieron un producto"),
    ("add_to_cart", "Agregaron al carrito"),
    ("begin_checkout", "Empezaron a pagar"),
    ("purchase", "Compraron"),
]
CANALES = {
    "Organic Search": "Buscador (gratis)",
    "Direct": "Directo",
    "Organic Social": "Redes sociales",
    "Paid Social": "Anuncios en redes",
    "Paid Search": "Anuncios en buscador",
    "Organic Shopping": "Google Shopping (gratis)",
    "Paid Shopping": "Anuncios de Shopping",
    "Referral": "Otras páginas",
    "AI Assistant": "Asistentes de IA",
    "Email": "Correo",
    "Organic Video": "Video",
    "Unassigned": "Sin clasificar",
    "Cross-network": "Anuncios multicanal",
}


def _delta(a: float, b: float) -> float | None:
    return round((a - b) / abs(b) * 100, 1) if b else None


def _kpi(a: float, b: float) -> dict:
    return {"valor": a, "anterior": b, "delta_pct": _delta(a, b)}


def _n(v: float) -> str:
    return f"{v:,.0f}".replace(",", ".")


def _ventana(d1: date, d2: date, ultimo: date | None) -> dict | None:
    """El rango pedido, cortado en el último día publicado, y el tramo igual de largo anterior."""
    if ultimo is None:
        return None
    fin = min(d2, ultimo)
    if fin < d1:
        return None
    n = (fin - d1).days + 1
    return {
        "desde": d1,
        "hasta": fin,
        "dias": n,
        "antes_desde": d1 - timedelta(days=n),
        "antes_hasta": d1 - timedelta(days=1),
    }


def _fechas(v: dict | None) -> dict | None:
    return {k: (x.isoformat() if isinstance(x, date) else x) for k, x in v.items()} if v else None


def _rango(dias: dict[date, dict], a: date, b: date) -> list[tuple[date, dict]]:
    return [
        (a + timedelta(days=i), dias.get(a + timedelta(days=i), {}))
        for i in range((b - a).days + 1)
    ]


def _suma(filas: list[tuple[date, dict]], clave: str) -> float:
    return float(sum(d.get(clave, 0) or 0 for _, d in filas))


def _posicion(filas: list[tuple[date, dict]]) -> float | None:
    """Posición media ponderada por impresiones (promediar los días a secas engaña)."""
    imp = sum(d.get("impresiones", 0) for _, d in filas)
    if not imp:
        return None
    return round(sum(d.get("posicion", 0) * d.get("impresiones", 0) for _, d in filas) / imp, 1)


def _buscador(dias: dict, v: dict | None, tablas: dict) -> dict:
    out: dict = {"ventana": _fechas(v), "kpis": None, "serie": []}
    if v:
        act = _rango(dias, v["desde"], v["hasta"])
        ant = _rango(dias, v["antes_desde"], v["antes_hasta"])
        ca, cb = _suma(act, "clics"), _suma(ant, "clics")
        ia, ib = _suma(act, "impresiones"), _suma(ant, "impresiones")
        pa, pb = _posicion(act), _posicion(ant)
        out["kpis"] = {
            "clics": _kpi(ca, cb),
            "impresiones": _kpi(ia, ib),
            "ctr": {
                "valor": round(ca / ia * 100, 2) if ia else 0,
                "anterior": round(cb / ib * 100, 2) if ib else 0,
            },
            "posicion": {"valor": pa, "anterior": pb},
        }
        out["serie"] = [
            {
                "dia": f.isoformat(),
                "clics": d.get("clics", 0),
                "impresiones": d.get("impresiones", 0),
                "posicion": d.get("posicion"),
            }
            for f, d in act
        ]

    def tabla(clave: str, recortar=lambda s: s) -> dict:
        t = tablas.get(clave) or {}
        filas = [{**r, "clave": recortar(r["clave"])} for r in t.get("filas", [])]
        cambio = sorted(filas, key=lambda r: r["clics"] - r["clics_antes"])
        return {
            "desde": t.get("desde"),
            "hasta": t.get("hasta"),
            "antes_desde": t.get("antes_desde"),
            "antes_hasta": t.get("antes_hasta"),
            "top": filas[:25],
            "suben": [r for r in reversed(cambio[-8:]) if r["clics"] > r["clics_antes"]],
            "bajan": [r for r in cambio[:8] if r["clics"] < r["clics_antes"]],
            "total": len(filas),
        }

    cons = tabla("gsc_consultas")
    todas = (tablas.get("gsc_consultas") or {}).get("filas", [])
    # Cerca de la primera página: mucha gente lo ve, pero salimos del puesto 4 al 20.
    cons["oportunidades"] = sorted(
        [r for r in todas if r["impresiones"] >= 30 and r["posicion"] and 4 <= r["posicion"] <= 20],
        key=lambda r: -r["impresiones"],
    )[:15]
    out["consultas"] = cons
    out["paginas"] = tabla(
        "gsc_paginas",
        lambda u: u.replace("https://www.bigotesypaticas.com", "").replace(
            "https://bigotesypaticas.com", ""
        )
        or "/",
    )
    out["aparatos"] = (tablas.get("gsc_aparatos") or {}).get("filas", [])
    return out


def _web(dias: dict, v: dict | None) -> dict:
    out: dict = {"ventana": _fechas(v), "kpis": None, "serie": [], "embudo": [], "canales": []}
    if not v:
        return out
    act = _rango(dias, v["desde"], v["hasta"])
    ant = _rango(dias, v["antes_desde"], v["antes_hasta"])
    out["kpis"] = {
        "sesiones": _kpi(_suma(act, "sesiones"), _suma(ant, "sesiones")),
        "vistas": _kpi(_suma(act, "vistas"), _suma(ant, "vistas")),
    }
    out["serie"] = [
        {"dia": f.isoformat(), "sesiones": d.get("sesiones", 0), "vistas": d.get("vistas", 0)}
        for f, d in act
    ]

    def ev(filas, clave):
        return float(sum((d.get("eventos") or {}).get(clave, 0) for _, d in filas))

    out["embudo"] = [
        {"clave": k, "nombre": nombre, "valor": ev(act, k), "anterior": ev(ant, k)}
        for k, nombre in EMBUDO
    ]

    def canales(filas):
        c: dict[str, float] = {}
        for _, d in filas:
            for k, n in (d.get("canales") or {}).items():
                c[k] = c.get(k, 0) + n
        return c

    ca, cb = canales(act), canales(ant)
    out["canales"] = sorted(
        [
            {"clave": k, "nombre": CANALES.get(k, k), "sesiones": n, "anterior": cb.get(k, 0)}
            for k, n in ca.items()
        ],
        key=lambda r: -r["sesiones"],
    )
    return out


def _ficha(dias: dict, v: dict | None, tablas: dict) -> dict:
    out: dict = {"ventana": _fechas(v), "kpis": None, "serie": []}
    if v:
        act = _rango(dias, v["desde"], v["hasta"])
        ant = _rango(dias, v["antes_desde"], v["antes_hasta"])

        def k(*claves):
            return _kpi(sum(_suma(act, c) for c in claves), sum(_suma(ant, c) for c in claves))

        out["kpis"] = {
            "vistas": k("vistas_busqueda", "vistas_mapa"),
            "vistas_mapa": k("vistas_mapa"),
            "llamadas": k("llamadas"),
            "rutas": k("rutas"),
            "web": k("web"),
            "acciones": k("llamadas", "rutas", "web"),
        }
        out["serie"] = [
            {
                "dia": f.isoformat(),
                "busqueda": d.get("vistas_busqueda", 0),
                "mapa": d.get("vistas_mapa", 0),
                "acciones": d.get("llamadas", 0) + d.get("rutas", 0) + d.get("web", 0),
            }
            for f, d in act
        ]
    # Términos: el último mes que Google ya publicó contra el anterior. Google no da la
    # cifra cuando son menos de 15 búsquedas: llega 0 y aquí se muestra como «menos de 15».
    term = tablas.get("ficha_terminos") or {}
    meses = sorted(m for m, t in term.items() if any(t.values()))
    out["terminos"] = None
    if meses:
        ult = meses[-1]
        prev = term.get(meses[-2], {}) if len(meses) > 1 else {}
        out["terminos"] = {
            "mes": ult,
            "mes_anterior": meses[-2] if len(meses) > 1 else None,
            "filas": [
                {"termino": t, "n": n, "antes": prev.get(t)}
                for t, n in sorted(term[ult].items(), key=lambda x: -x[1])[:25]
                if n
            ],
        }
    out["resenas"] = tablas.get("resenas")
    return out


def _shopping(dias: dict, v: dict | None, tablas: dict) -> dict:
    out: dict = {"ventana": _fechas(v), "kpis": None, "serie": [], "estado": None}
    if v:
        act = _rango(dias, v["desde"], v["hasta"])
        ant = _rango(dias, v["antes_desde"], v["antes_hasta"])
        out["kpis"] = {
            "impresiones": _kpi(_suma(act, "impresiones"), _suma(ant, "impresiones")),
            "clics": _kpi(_suma(act, "clics"), _suma(ant, "clics")),
        }
        out["serie"] = [
            {
                "dia": f.isoformat(),
                "impresiones": d.get("impresiones", 0),
                "clics": d.get("clics", 0),
            }
            for f, d in act
        ]
    m = tablas.get("merchant")
    if m:
        dest = m.get("destinos", {})
        out["estado"] = {
            "productos": m.get("productos", 0),
            "gratis": dest.get("FREE_LISTINGS"),
            "local": dest.get("FREE_LOCAL_LISTINGS"),
        }
    return out


def _mensual(por_fuente: dict[str, dict], meses: int = 12) -> list[dict]:
    """Los últimos meses completos y el que va corriendo: la tendencia larga de cada fuente."""
    acum: dict[str, dict] = {}
    campos = {
        "gsc": [("clics", "clics"), ("impresiones", "impresiones")],
        "ga4": [("sesiones", "sesiones")],
        "ficha": [
            ("vistas_busqueda", "ficha_vistas"),
            ("vistas_mapa", "ficha_vistas"),
            ("llamadas", "ficha_acciones"),
            ("rutas", "ficha_acciones"),
            ("web", "ficha_acciones"),
        ],
        "merchant": [("impresiones", "shopping_impresiones"), ("clics", "shopping_clics")],
    }
    for fuente, dias in por_fuente.items():
        for f, d in dias.items():
            m = acum.setdefault(f.strftime("%Y-%m"), {})
            for origen, destino in campos.get(fuente, []):
                m[destino] = m.get(destino, 0) + (d.get(origen, 0) or 0)
            if fuente == "ga4":
                m["compras"] = m.get("compras", 0) + (d.get("eventos") or {}).get("purchase", 0)
    claves = [
        "clics",
        "impresiones",
        "sesiones",
        "ficha_vistas",
        "ficha_acciones",
        "shopping_impresiones",
        "shopping_clics",
        "compras",
    ]
    return [{"mes": k, **{c: acum[k].get(c) for c in claves}} for k in sorted(acum)[-meses:]]


def _hallazgos(b: dict, w: dict, f: dict, s: dict, estado: dict, hoy: date) -> list[dict]:
    h: list[dict] = []

    def add(tono, titulo, detalle):
        h.append({"tono": tono, "titulo": titulo, "detalle": detalle})

    corrida = estado.get("corrida")
    if corrida:
        horas = (datetime.now(_TZ) - datetime.fromisoformat(corrida)).total_seconds() / 3600
        if horas > 36:
            add(
                "alerta",
                "Los datos de Google están viejos",
                f"La última actualización fue hace {horas / 24:.0f} días. Se actualizan desde el Mac: revisa que esté encendido.",
            )
    for fuente, err in (estado.get("errores") or {}).items():
        add("alerta", f"No se pudo leer {fuente.replace('_', ' ')}", str(err)[:160])

    if b["kpis"]:
        k = b["kpis"]["clics"]
        if k["delta_pct"] is not None and abs(k["delta_pct"]) >= 10:
            sube = k["delta_pct"] > 0
            add(
                "bueno" if sube else "malo",
                f"El buscador trae {'más' if sube else 'menos'} gente",
                f"{_n(k['valor'])} clics contra {_n(k['anterior'])} en los {b['ventana']['dias']} días anteriores ({k['delta_pct']:+.0f} %).".replace(
                    ".0 %", " %"
                ),
            )
    op = b["consultas"].get("oportunidades") or []
    if op:
        add(
            "info",
            f"{len(op)} búsquedas a un paso de la primera página",
            f"La más vista: «{op[0]['clave']}», {_n(op[0]['impresiones'])} veces en 28 días y salimos en el puesto {op[0]['posicion']:.0f}.",
        )
    if f["kpis"]:
        k = f["kpis"]["acciones"]
        if k["delta_pct"] is not None and abs(k["delta_pct"]) >= 15:
            sube = k["delta_pct"] > 0
            add(
                "bueno" if sube else "malo",
                f"La ficha genera {'más' if sube else 'menos'} llamadas, rutas y visitas a la web",
                f"{_n(k['valor'])} contra {_n(k['anterior'])} antes.",
            )
    r = f.get("resenas")
    if r:
        mes = hoy.strftime("%Y-%m")
        nuevas = (r.get("por_mes") or {}).get(mes, 0)
        if r.get("sin_responder"):
            add(
                "alerta",
                f"{r['sin_responder']} reseñas sin responder",
                "Responderlas es de lo poco que se puede mover en el mapa sin depender de la cercanía.",
            )
        if nuevas < 4:
            add(
                "alerta",
                f"Solo {nuevas} reseñas nuevas este mes",
                f"Van {r.get('total')} en total. Las reseñas recientes pesan en el mapa.",
            )
    if s["kpis"]:
        k = s["kpis"]["impresiones"]
        if k["anterior"] >= 200 and k["valor"] < k["anterior"] * 0.5:
            add(
                "malo",
                "Google Shopping cayó a menos de la mitad",
                f"{_n(k['valor'])} impresiones contra {_n(k['anterior'])} antes. Revisar Merchant.",
            )
    est = s.get("estado") or {}
    if est.get("gratis") and est["gratis"].get("rechazados"):
        add(
            "info",
            f"{est['gratis']['rechazados']} productos rechazados en Shopping",
            f"De {est['productos']} enviados, {est['gratis']['aprobados']} están aprobados.",
        )
    if w["embudo"]:
        e = {x["clave"]: x["valor"] for x in w["embudo"]}
        if e["view_item"] >= 50:
            tasa = e["add_to_cart"] / e["view_item"] * 100
            add(
                "info" if tasa >= 5 else "alerta",
                f"De cada 100 que ven un producto, {tasa:.0f} lo agregan al carrito",
                f"{_n(e['view_item'])} vistas de producto, {_n(e['add_to_cart'])} al carrito, {_n(e['purchase'])} compras registradas por Analytics.",
            )
    return h


async def google(db, since: datetime, until: datetime) -> dict:
    d1 = contabilidad.fecha_bogota(since)
    d2 = contabilidad.fecha_bogota(until - timedelta(seconds=1))
    hoy = datetime.now(_TZ).date()

    filas = (
        await db.execute(
            text("SELECT dia, fuente, datos FROM analytics.google_dia WHERE dia >= :d"),
            {"d": min(d1 - (d2 - d1) - timedelta(days=2), hoy - timedelta(days=400))},
        )
    ).all()
    por_fuente: dict[str, dict[date, dict]] = {"gsc": {}, "ga4": {}, "ficha": {}, "merchant": {}}
    for dia, fuente, datos in filas:
        por_fuente.setdefault(fuente, {})[dia] = datos
    tablas = dict((await db.execute(text("SELECT clave, datos FROM analytics.google_tabla"))).all())
    estado = tablas.get("estado") or {}
    ultimo = {k: date.fromisoformat(v) for k, v in (estado.get("ultimo_dia") or {}).items()}
    # GA4 y Merchant traen el día de hoy a medias: se compara hasta ayer.
    for k in ("ga4", "merchant"):
        if k in ultimo:
            ultimo[k] = min(ultimo[k], hoy - timedelta(days=1))

    b = _buscador(por_fuente["gsc"], _ventana(d1, d2, ultimo.get("gsc")), tablas)
    w = _web(por_fuente["ga4"], _ventana(d1, d2, ultimo.get("ga4")))
    f = _ficha(por_fuente["ficha"], _ventana(d1, d2, ultimo.get("ficha")), tablas)
    s = _shopping(por_fuente["merchant"], _ventana(d1, d2, ultimo.get("merchant")), tablas)

    return {
        "periodo": {"desde": d1.isoformat(), "hasta": d2.isoformat(), "dias": (d2 - d1).days + 1},
        "hay_datos": bool(filas),
        "estado": {
            "corrida": estado.get("corrida"),
            "errores": estado.get("errores") or {},
            "ultimo_dia": estado.get("ultimo_dia") or {},
        },
        "hallazgos": _hallazgos(b, w, f, s, estado, hoy) if filas else [],
        "buscador": b,
        "web": w,
        "ficha": f,
        "shopping": s,
        "mensual": _mensual(por_fuente),
    }
