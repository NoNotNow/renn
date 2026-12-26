"""Install the biomechanical portal garden in Nox Hollow's open quadrant."""
import json
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
ID = "nox_portal_garden"
ASSET = {"type": "model", "path": "assets/nox-portal-garden.glb"}
ENTITY = {
    "id": ID, "name": "Nox Hollow • living portal garden", "bodyType": "static",
    "shape": {"type": "cylinder", "radius": 7.45, "height": .4},
    "position": [-436, .3, -252], "model": ID,
    "modelPosition": [0, 4.57355, 0], "modelScale": [14.9, 14.9, 14.9],
}


def update(text):
    doc = json.loads(text)
    if not any(e["id"] == "nocturne_district_00263" for e in doc["entities"]):
        raise ValueError("Nox Hollow alien dais missing")
    assets = doc["assets"]
    if ID in assets and assets[ID] != ASSET:
        raise ValueError("Portal asset ID already in use")
    formatted = "\n".join("    " + line for line in json.dumps(ENTITY, ensure_ascii=False, indent=2).splitlines())
    existing = next((e for e in doc["entities"] if e["id"] == ID), None)
    if existing is None:
        marker = '\n  ],\n  "scripts":'
        if marker not in text:
            raise ValueError("Cannot locate end of entities")
        text = text.replace(marker, ",\n" + formatted + marker, 1)
    elif existing != ENTITY:
        at = text.index('"id": "' + ID + '"')
        start = text.rfind("    {", 0, at)
        _, length = json.JSONDecoder().raw_decode(text[start:].lstrip())
        text = text[:start] + formatted + text[start + 4 + length:]
    if ID not in assets:
        marker = '  "assets": {'
        if marker not in text:
            raise ValueError("Cannot locate assets")
        entry = json.dumps(ASSET, indent=2).replace("\n", "\n    ")
        text = text.replace(marker, marker + '\n    "' + ID + '": ' + entry + ',', 1)
    json.loads(text)
    return text


if __name__ == "__main__":
    WORLD.write_text(update(WORLD.read_text()))
