#!/usr/bin/env python3
"""Fichas de producto investigadas en la web (27-dic-2026).

El enriquecimiento viejo (enrich_products_catalog.py) escribía con lo que Haiku
"sabía": 225 caracteres genéricos, sin ingredientes ni fabricante. Este busca el
producto en internet (fabricante, distribuidores, fichas técnicas) y solo escribe
lo que encontró; lo que no aparece queda en null y no se menciona.

Uso:
  python scripts/enriquecer_web.py entrada.json salida.jsonl [--concurrencia=4]

entrada.json: lista de {id, name, cat, brand, pet, slug}. Retoma: los id que ya
están en salida.jsonl se saltan. Imprime el costo real al final (tokens + búsquedas).
Cargar en la base es un paso aparte (con respaldo), no lo hace este script.
"""

import asyncio
import json
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _claude import URL, _llave

MODELO = "claude-haiku-5-5"
# US$ por millón de tokens (Haiku 5.5, prompts < 100K) y por búsqueda web.
P_IN, P_OUT, P_BUSQ = 0.10, 0.50, 0.01
#: --a-fondo: segunda pasada para los "no hallado" (más búsquedas, más esfuerzo).
A_FONDO = "--a-fondo" in sys.argv

SYSTEM = """Eres el redactor de fichas de producto de Bigotes y Paticas, tienda especializada en mascotas en Dosquebradas (Colombia).
Investiga el producto en la web (sitio del fabricante primero; luego distribuidores y fichas técnicas) y escribe su ficha en español colombiano, claro y útil para quien decide la compra.

CÓMO LEER LOS NOMBRES (vienen del punto de venta, abreviados):
- "3M" / "1M" en antiparasitarios = meses de protección. "K"/"Kg" = kilos, "Lb" = libras, "Gr" = gramos, "und" = unidades.
- En dietas veterinarias: NF = función renal, UR = urinario, HA = hidrolizado, OM = control de peso/obesidad, s/o = struvite/oxalato.
- "Br for Dog" / "Br for Cat" es la marca BR (Bioalimentar). Los errores de ortografía del nombre no son parte del producto.

REGLAS DURAS:
- Solo datos que aparezcan en las fuentes. Ingredientes, análisis garantizado, principio activo, concentraciones, fabricante, registro: si no los encontraste, null. Nunca inventes cifras ni beneficios.
- Lo que no encontraste NO se menciona en ningún texto: nada de "no encontramos", "las fuentes no indican", "verifique con la tienda". Escribe solo lo que sabes.
- No digas "según las fuentes" ni "según las fichas": escribe el dato directamente.
- Medicamentos, antiparasitarios y suplementos veterinarios: qué es, principio activo, contra qué actúa, especie y rango de peso, duración de la protección si la fuente lo dice. La dosis y la frecuencia SIEMPRE remiten al médico veterinario y al empaque. Nada de promesas de curación.
- Dietas veterinarias: para qué condición está formulada y que se usa con indicación del veterinario.
- Nada de relleno ("ideal para tu peludo", "la mejor opción", "calidad premium"). Cada frase dice algo concreto de ESTE producto.
- No nombres otras tiendas ni precios. No escribas el nombre de la tienda.
- Al final responde SOLO un JSON válido (sin ```), con esta forma:
{"encontrado": true,
 "descripcion": "3 a 5 párrafos cortos separados por \\n\\n: qué es, qué lo hace distinto, para quién es, cómo se sirve o se usa",
 "descripcion_corta": "1 frase concreta de máximo 160 caracteres",
 "beneficios": ["3 a 5 beneficios concretos"],
 "recomendado_para": ["2 a 4 perfiles"],
 "modo_de_uso": "...",
 "advertencias": ["..."],
 "detalles_tecnicos": {"presentacion": null, "especie": null, "edad_recomendada": null, "tamano_recomendado": null, "principio_activo": null, "ingredientes_principales": null, "analisis_garantizado": null, "fabricante": null, "registro_ica": null},
 "faqs": [{"pregunta": "...", "respuesta": "..."}],
 "fuentes": ["urls usadas"]}
faqs: 3 o 4 preguntas que un comprador real haría de ESTE producto, respondidas con datos.
Cuenta como encontrado cuando hallas la misma marca y línea de producto, aunque sea otro tamaño u otra presentación (la presentación de la tienda la tomas del nombre). Ejemplo: "Pro Plan Perro NF Funcion Renal 2K" es Purina Pro Plan Veterinary Diets NF Kidney Function para perro, bolsa de 2 kg.
Responde solo {"encontrado": false} únicamente si no hay ninguna información confiable de esa marca y línea."""


async def una(client: httpx.AsyncClient, p: dict) -> dict:
    key, ws = _llave()
    h = {"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"}
    if ws:
        h["anthropic-workspace-id"] = ws
    pista = (
        (
            "\nEs un producto comercial que se vende en Colombia: búscalo con variantes del nombre "
            "(marca completa, nombre en inglés, sin el tamaño, en tiendas colombianas y en el sitio de la marca) "
            "antes de concluir que no hay información."
        )
        if A_FONDO
        else ""
    )
    usuario = (
        f"Producto: {p['name']}\nMarca registrada en la tienda: {p.get('brand') or 'sin marca'}\n"
        f"Categoría: {p.get('cat') or 'sin categoría'}\nEspecie: {p.get('pet') or 'sin dato'}{pista}"
    )
    mensajes = [{"role": "user", "content": usuario}]
    uso = {"in": 0, "out": 0, "busq": 0}
    for _ in range(4):  # pause_turn: se reenvía el turno pausado
        cuerpo = {
            "model": MODELO,
            "max_tokens": 8000,
            "system": SYSTEM,
            "output_config": {"effort": "medium" if A_FONDO else "low"},
            "tools": [
                {
                    "type": "web_search_20260318",
                    "name": "web_search",
                    "max_uses": 6 if A_FONDO else 3,
                }
            ],
            "messages": mensajes,
        }
        r = await client.post(URL, headers=h, json=cuerpo, timeout=300)
        d = r.json()
        if r.status_code != 200:
            return {"id": p["id"], "error": d, "uso": uso}
        u = d.get("usage", {})
        uso["in"] += (
            u.get("input_tokens", 0)
            + u.get("cache_read_input_tokens", 0)
            + u.get("cache_creation_input_tokens", 0)
        )
        uso["out"] += u.get("output_tokens", 0)
        uso["busq"] += (u.get("server_tool_use") or {}).get("web_search_requests", 0)
        if d.get("stop_reason") != "pause_turn":
            break
        mensajes = [*mensajes, {"role": "assistant", "content": d["content"]}]
    texto = "".join(b.get("text", "") for b in d["content"] if b.get("type") == "text").strip()
    ini, fin = texto.find("{"), texto.rfind("}")
    try:
        ficha = json.loads(texto[ini : fin + 1])
    except Exception:
        return {"id": p["id"], "error": "json", "crudo": texto[-1500:], "uso": uso}
    return {"id": p["id"], "name": p["name"], "ficha": ficha, "uso": uso}


def costo(u: dict) -> float:
    return u["in"] / 1e6 * P_IN + u["out"] / 1e6 * P_OUT + u["busq"] * P_BUSQ


async def main():
    entrada, salida = Path(sys.argv[1]), Path(sys.argv[2])
    conc = next((int(a.split("=")[1]) for a in sys.argv if a.startswith("--concurrencia=")), 4)
    productos = json.loads(entrada.read_text())
    hechos = set()
    if salida.exists():
        hechos = {
            json.loads(ln)["id"]
            for ln in salida.read_text().splitlines()
            if ln.strip() and json.loads(ln).get("ficha", {}).get("encontrado")
        }
    pend = [p for p in productos if p["id"] not in hechos]
    print(f"{len(pend)} por hacer ({len(hechos)} ya hechos)", flush=True)
    sem = asyncio.Semaphore(conc)
    total = {"in": 0, "out": 0, "busq": 0}

    async with httpx.AsyncClient() as client:

        async def tarea(p):
            async with sem:
                try:
                    res = await una(client, p)
                except Exception as e:  # red caída, timeout
                    res = {"id": p["id"], "error": repr(e), "uso": {"in": 0, "out": 0, "busq": 0}}
            for k in total:
                total[k] += res["uso"][k]
            with salida.open("a") as f:
                f.write(json.dumps(res, ensure_ascii=False) + "\n")
            est = (
                "ok"
                if res.get("ficha", {}).get("encontrado")
                else ("no hallado" if "ficha" in res else "ERROR")
            )
            print(f"{est:10} US${costo(res['uso']):.3f}  {p['name']}", flush=True)

        await asyncio.gather(*(tarea(p) for p in pend))
    print(f"\nTOTAL: {total} = US${costo(total):.2f}")


if __name__ == "__main__":
    asyncio.run(main())
