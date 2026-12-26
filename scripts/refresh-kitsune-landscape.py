"""Refresh Kitsune hills and conifer materials while preserving unrelated world text."""
import json
import runpy
import sys
from pathlib import Path

from shape_kitsune_hills import GRASS, NAMES, shape_hill

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
CONIFER = runpy.run_path(str(Path(__file__).with_name("apply-conifer-texture.py")))


def update(text):
    doc = json.loads(text)
    selected = {}
    for entity in doc["entities"]:
        name = entity.get("name", "")
        ident = entity.get("id", "")
        if ident.startswith("kitsune_terrain_") and name in NAMES:
            shape_hill(entity)
            material = entity.setdefault("material", {})
            material.update(map=GRASS, mapRepeat=[3, 3, 1], mapWrapS="mirroredRepeat",
                            mapWrapT="mirroredRepeat", color=[0.88, 0.96, 0.83])
            selected[ident] = entity
    if GRASS not in doc["assets"]:
        raise ValueError("Missing grass texture")
    for name, prefix in (
        ("Country • tree canopy", "village_expansion_"),
        ("Kitsune terrain • cedar lower crown", "kitsune_terrain_"),
        ("Kitsune terrain • cedar upper crown", "kitsune_terrain_"),
    ):
        CONIFER["apply_texture"](doc, name, prefix)
        for entity in doc["entities"]:
            if entity.get("name") == name and entity.get("id", "").startswith(prefix) and entity.get("shape", {}).get("type") == "pyramid":
                selected[entity["id"]] = entity

    replacements = []
    for ident, entity in selected.items():
        marker = '"id": ' + json.dumps(ident)
        at = text.index(marker)
        start = text.rfind("    {", 0, at)
        if start < 0:
            raise ValueError(f"Cannot locate {ident}")
        _, length = json.JSONDecoder().raw_decode(text[start:].lstrip())
        replacement = "\n".join("    " + line for line in json.dumps(entity, ensure_ascii=False, indent=2).splitlines())
        replacements.append((start, start + 4 + length, replacement))
    for start, end, replacement in sorted(replacements, reverse=True):
        text = text[:start] + replacement + text[end:]
    if CONIFER["ASSET_ID"] not in json.loads(text)["assets"]:
        marker = '  "assets": {'
        if marker not in text:
            raise ValueError("Cannot locate assets")
        asset = json.dumps(CONIFER["ASSET"], ensure_ascii=False, indent=2).replace("\n", "\n    ")
        text = text.replace(marker, marker + '\n    "' + CONIFER["ASSET_ID"] + '": ' + asset + ',', 1)
    json.loads(text)
    return text


if __name__ == "__main__":
    if "--stdin" in sys.argv:
        sys.stdout.write(update(sys.stdin.read()))
    else:
        WORLD.write_text(update(WORLD.read_text()))
