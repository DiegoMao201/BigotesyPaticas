from datetime import date

from app.api.v1.portal_orders import cada_cuantos_dias


def test_cada_cuantos_dias():
    d = date
    # Con menos de tres días distintos no hay costumbre: no se inventa una.
    assert cada_cuantos_dias([]) is None
    assert cada_cuantos_dias([d(2026, 10, 1), d(2026, 10, 1), d(2026, 11, 1)]) is None
    assert cada_cuantos_dias([d(2026, 10, 1), d(2026, 10, 31), d(2026, 12, 2)]) == 31
    # Una ausencia larga no mueve la mediana.
    assert cada_cuantos_dias([d(2026, 3, 1), d(2026, 3, 29), d(2026, 4, 26), d(2026, 9, 1)]) == 28
    # Dos compras seguidas de la misma semana no son «cada 2 días».
    assert cada_cuantos_dias([d(2026, 10, 1), d(2026, 10, 3), d(2026, 10, 5)]) is None
