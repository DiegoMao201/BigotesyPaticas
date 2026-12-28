"""Contenido de un producto leído de su nombre ("3k", "1,5k", "500gr", "6lb", "240 ml").

19-dic-2026: el feed de Merchant no entendía "3k" (así se llaman casi todos los
concentrados) y no le daba a Google el precio por kilo. La ficha del producto usa lo
mismo para mostrar el precio por kilo y las otras presentaciones de la misma línea.
"""

import re

_UNIDADES = re.compile(
    r"(\d+(?:[.,]\d+)?)\s*(kg|kilos?|k|g|gr|grs|gramos|ml|l|lt|litros?|lb|lbs)(?![a-záéíóúñ])", re.I
)
_NORMALIZA = {
    "kilo": "kg",
    "kilos": "kg",
    "k": "kg",
    "gr": "g",
    "grs": "g",
    "gramos": "g",
    "lt": "l",
    "litro": "l",
    "litros": "l",
    "lbs": "lb",
}
_A_KG = {"kg": 1.0, "g": 0.001, "lb": 0.453592}
_A_L = {"l": 1.0, "ml": 0.001}


def _ultima(texto: str):
    # La ÚLTIMA medida del nombre es la de la bolsa: "Milpro 16mg 40mg 4 tab" no es peso,
    # y en "Agility Gold Gatos 7K" la medida va al final.
    todas = list(_UNIDADES.finditer(texto or ""))
    return todas[-1] if todas else None


def contenido(texto: str) -> tuple[float, str] | None:
    """(cantidad, 'kg' | 'l') o None. Solo kg o litros: así el precio es comparable."""
    m = _ultima(texto)
    if not m:
        return None
    uni = _NORMALIZA.get(m.group(2).lower(), m.group(2).lower())
    try:
        f = float(m.group(1).replace(",", "."))
    except ValueError:
        return None
    if uni in _A_KG:
        v, base = f * _A_KG[uni], "kg"
    elif uni in _A_L:
        v, base = f * _A_L[uni], "l"
    else:
        return None
    return (round(v, 3), base) if 0 < v <= 200 else None


def linea(nombre: str) -> str:
    """Nombre sin la medida: 'Agility Gold Gatos 3k' y '... 7K' son la misma línea."""
    m = _ultima(nombre)
    base = (nombre[: m.start()] + nombre[m.end() :]) if m else nombre
    return re.sub(r"[\s*x×,-]+$", "", re.sub(r"\s+", " ", base)).strip().lower()


def etiqueta(nombre: str) -> str | None:
    """La medida como la lee una persona: '3k' → '3 kg', '500gr' → '500 g', '6lb' → '6 lb'."""
    m = _ultima(nombre)
    if not m or not contenido(nombre):
        return None
    uni = _NORMALIZA.get(m.group(2).lower(), m.group(2).lower())
    return f"{m.group(1).replace('.', ',')} {uni}"
