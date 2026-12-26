"""Round the Kitsune ridges into broad, low, overlapping slopes."""
import json
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
NAMES = ("Kitsune terrain • wooded ridge", "Kitsune terrain • distant foothill")
GRASS = "caner-ercan-highresscreenshot00014-kopya"


def shape_hill(entity):
    """Convert the original pyramid once, retaining its ID and material."""
    if entity.get("name") not in NAMES or not entity.get("id", "").startswith("kitsune_terrain_"):
        return False
    shape = entity["shape"]
    if shape["type"] == "sphere":
        return False
    if shape["type"] != "pyramid":
        raise ValueError(f"Unexpected hill shape: {entity['id']}")
    base, height = shape["baseSize"], shape["height"]
    side_ridge = entity["name"] == NAMES[0]
    # Ellipsoids intersect the ground below their widest point. Their exposed
    # surface makes a gently rounded slope with a broad, overlapping foot.
    entity["shape"] = {"type": "sphere", "radius": 1}
    entity["position"][1] = -2
    entity["scale"] = [
        base * (0.78 if side_ridge else 1.05),
        height * 0.58 + 1.4,
        base * (1.12 if side_ridge else 0.74),
    ]
    entity["rotation"][1] = 0.16 * (entity["rotation"][1] - 0.75)
    return True


def update(text):
    doc = json.loads(text)
    changes = []
    for entity in doc["entities"]:
        changed = shape_hill(entity)
        if entity.get("name") not in NAMES or not entity.get("id", "").startswith("kitsune_terrain_"):
            continue
        material = entity.get("material", {})
        if material.get("map") and GRASS in doc.get("assets", {}) and material["map"] != GRASS:
            material.update(map=GRASS, mapRepeat=[3, 3, 1],
                            mapWrapS="mirroredRepeat", mapWrapT="mirroredRepeat")
            changed = True
        if not changed:
            continue
        marker = '"id": ' + json.dumps(entity["id"])
        at = text.find(marker)
        start = text.rfind("    {", 0, at)
        if at < 0 or start < 0:
            raise ValueError(f"Cannot find entity {entity['id']}")
        _, length = json.JSONDecoder().raw_decode(text[start:].lstrip())
        end = start + 4 + length
        replacement = "\n".join("    " + line for line in json.dumps(entity, ensure_ascii=False, indent=2).splitlines())
        changes.append((start, end, replacement))
    for start, end, replacement in reversed(changes):
        text = text[:start] + replacement + text[end:]
    json.loads(text)
    return text


if __name__ == "__main__":
    WORLD.write_text(update(WORLD.read_text()))
