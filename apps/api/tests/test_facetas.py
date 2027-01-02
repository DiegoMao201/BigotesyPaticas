"""Cada filtro solo ofrece lo que de verdad lleva a un producto (1-ene-2027).

En Medicamentos salían marcas de concentrado, y al elegirlas la página quedaba vacía.
"""

import re

import pytest
from app.api.v1.products import HUMEDO, contar_facetas

FILAS = [
    # categoría, dónde más iría si fuera dieta, etapa, talla, especie, slug de marca, nombre de marca
    ("alimento-seco", "alimento-seco", "adult", "small", "dog", "pro-plan", "Pro Plan"),
    ("alimento-seco", "alimento-seco", "adult", None, "cat", "pro-plan", "Pro Plan"),
    ("alimento-seco", "alimento-seco", "puppy", "all", "dog", "monello", "Monello"),
    ("medicamentos", "alimento-seco", "all", None, "both", "nexgard", "NexGard"),
    ("medicamentos", "alimento-seco", None, None, "dog", None, None),
    ("medicamentos", "alimento-seco", None, None, "cat", "varios", "Varios"),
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


def test_la_dieta_veterinaria_sale_tambien_en_concentrado():
    dieta = ("alimento-medicado", "alimento-seco", None, None, "dog", "hills", "Hill's")
    f = contar_facetas([*FILAS, dieta], NADA | {"categories": ["alimento-seco"]})
    assert f["brands"]["hills"] == 1
    assert f["categories"] == {"alimento-seco": 4, "medicamentos": 3, "alimento-medicado": 1}


@pytest.mark.parametrize(
    ("nombre", "humedo"),
    [
        ("Lata Proplan En Gastrornteric 380gr", True),
        ("Hills Lata A/D 5,5 Oz", True),
        ("Pro Plan Perro NF Kidney Function  377 Gr", True),
        ("Vetsolution Renal/Oxalate Cat 100g", True),
        ("Disugual Dog Hipoallergenic conejo 400Gr", True),
        ("Br For Cat Kidney Function 500gr", False),
        ("Royal Canin Gato Renal 400 g", False),
        ("Hills Gato C/D Urinary Care 4 Lb (1,81 Kg)", False),
        ("Pro Plan Gato Nf Funcion Renal Early Care 1.43 Kg", False),
        ("Royal Cannin urinary s/o Gato", False),
        ("Hills Perro Metabolic Small  3.3lb ", False),
    ],
)
def test_la_forma_sale_del_nombre(nombre, humedo):
    assert bool(re.search(HUMEDO, nombre, re.I)) is humedo
