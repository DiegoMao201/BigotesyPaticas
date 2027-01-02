"""Cada filtro solo ofrece lo que de verdad lleva a un producto (1-ene-2027).

En Medicamentos salían marcas de concentrado, y al elegirlas la página quedaba vacía.
"""

from app.api.v1.products import contar_facetas

FILAS = [
    # categoría, etapa, talla, especie, slug de marca, nombre de marca
    ("alimento-seco", "adult", "small", "dog", "pro-plan", "Pro Plan"),
    ("alimento-seco", "adult", None, "cat", "pro-plan", "Pro Plan"),
    ("alimento-seco", "puppy", "all", "dog", "monello", "Monello"),
    ("medicamentos", "all", None, "both", "nexgard", "NexGard"),
    ("medicamentos", None, None, "dog", None, None),
    ("medicamentos", None, None, "cat", "varios", "Varios"),
]
NADA = {"categories": [], "life_stages": [], "size_ranges": [], "brands": [], "pet_types": []}


def test_medicamentos_solo_marcas_de_medicamentos():
    f = contar_facetas(FILAS, NADA | {"categories": ["medicamentos"]})
    assert f["brands"] == {"nexgard": 1, "otras": 2}
    assert list(f["brands"])[-1] == "otras"
    assert f["brand_names"] == {"nexgard": "NexGard", "otras": "Otras marcas"}


def test_perro_y_concentrado():
    f = contar_facetas(FILAS, NADA | {"categories": ["alimento-seco"], "pet_types": ["dog"]})
    assert f["brands"] == {"pro-plan": 1, "monello": 1}
    assert f["life_stages"] == {"adult": 1, "puppy": 1}
    assert f["categories"] == {"alimento-seco": 2, "medicamentos": 2}


def test_la_marca_elegida_no_esconde_las_demas_pero_si_las_categorias():
    f = contar_facetas(FILAS, NADA | {"brands": ["pro-plan"]})
    assert f["brands"]["monello"] == 1
    assert f["categories"] == {"alimento-seco": 2}


def test_lo_que_sirve_para_ambos_cuenta_en_perro_y_en_gato():
    f = contar_facetas(FILAS, NADA | {"categories": ["medicamentos"]})
    assert f["pet_types"] == {"dog": 2, "cat": 2}
