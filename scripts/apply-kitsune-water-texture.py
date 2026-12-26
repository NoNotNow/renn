"""Map the river and pond water surfaces of self_hunt_rebuild to the caustics texture.

The material `color` stays as it is, so the map only adds detail on top of the
existing teal tint. UV repeats are derived from each surface size in world
units, which keeps one tile = 4 m everywhere: neighbouring river segments then
share the same pattern phase and the seams between them stay invisible.

    python3 scripts/apply-kitsune-water-texture.py
    python3 scripts/apply-kitsune-water-texture.py --check
"""
import argparse
import json
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
ASSET_ID = "kitsune-water"
ASSET = {"type": "texture", "path": "assets/kitsune-water.png"}
TILE_UNITS = 4.0

WATER_NAMES = {
    # Deep water.
    "Kitsune terrain • river",
    "Kitsune river • river water",
    "Kitsune river • tunnel water",
    "Kitsune river • lake water",
    "Koi Harbor • water",
    "Saffron Court • water",
    "Wolfwood • water",
    "Prism Reach • water",
    # Shallows and pond surfaces.
    "Kitsune terrain • shallow water",
    "Kitsune river • shallow margin",
    "Kitsune river • tunnel shallow margin",
    "Kitsune river • lake shallows",
    "Kitsune garden • pond water",
}


def uv_repeat(entity):
    """Tiles per surface derived from its world-space span."""
    shape = entity["shape"]
    scale = entity.get("scale") or [1, 1, 1]
    if shape["type"] == "box":
        span_u = shape["width"] * scale[0]
        span_v = shape["depth"] * scale[2]
    elif shape["type"] == "cylinder":
        # The cylinder cap maps its diameter onto 0..1 in both axes.
        span_u = 2 * shape["radius"] * scale[0]
        span_v = 2 * shape["radius"] * scale[2]
    else:
        raise ValueError(f"Unexpected water shape {shape['type']} on {entity['id']}")
    return [round(span_u / TILE_UNITS, 3), round(span_v / TILE_UNITS, 3), 1]


def water_entities(world):
    selected = [
        entity for entity in world["entities"]
        if entity.get("name") in WATER_NAMES
        and entity.get("shape", {}).get("type") in ("box", "cylinder")
    ]
    if not selected:
        raise ValueError("No matching water surfaces")
    return selected


def apply(world):
    entities = water_entities(world)
    assets = world.setdefault("assets", {})
    if ASSET_ID in assets and assets[ASSET_ID] != ASSET:
        raise ValueError("Water asset ID already belongs to another asset")
    assets[ASSET_ID] = ASSET.copy()
    for entity in entities:
        material = entity.setdefault("material", {})
        material.update(map=ASSET_ID, mapRepeat=uv_repeat(entity))
    return len(entities)


def check(world):
    entities = water_entities(world)
    if world.get("assets", {}).get(ASSET_ID) != ASSET:
        raise ValueError("Missing or incorrect water asset")
    for entity in entities:
        material = entity.get("material", {})
        if material.get("map") != ASSET_ID:
            raise ValueError(f"Texture not applied: {entity['id']}")
        if material.get("mapRepeat") != uv_repeat(entity):
            raise ValueError(f"Incorrect UV repeat: {entity['id']}")
    return len(entities)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify an already updated world")
    args = parser.parse_args()

    world = json.loads(WORLD.read_text(encoding="utf-8"))
    count = check(world) if args.check else apply(world)
    if not args.check:
        WORLD.write_text(json.dumps(world, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{count} water surfaces {'already textured' if args.check else 'textured'}")
