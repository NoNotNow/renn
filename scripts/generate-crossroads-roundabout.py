"""Add a circulating road around the existing Crossroads garden.

The asphalt disk lies below the raised plaza. Its outer edge overlaps all four
boulevards, and its surface remains clear of the garden and its furnishings.
Run from the repository root, or call update(world_text) to compose edits.
"""
import json
import math
import re
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
PREFIX = "crossroads_roundabout_"
ASPHALT = "crossroads-asphalt"


def make_entities():
    entities = []

    def add(name, shape, position, material, yaw=0):
        entities.append({
            "id": f"{PREFIX}{len(entities):04d}",
            "name": f"Crossroads roundabout • {name}",
            "bodyType": "static",
            "shape": shape,
            "position": [round(v, 6) for v in position],
            "rotation": [0, round(yaw, 6), 0],
            "scale": [1, 1, 1],
            "material": material,
        })

    # The road covers the old straight lane markings at the junction.
    # Its bottom reaches the ground in the diagonal sectors. The colour and the
    # texture here are placeholders: scripts/unify-street-design.py lays the whole
    # roundabout onto street_standard.PALETTE like every other street.
    asphalt = {
        "color": [1, 1, 1],
        "roughness": .8,
        "map": ASPHALT,
        "mapRepeat": [7, 7, 1],
    }
    add("asphalt", {"type": "cylinder", "radius": 17.5, "height": .15},
        (0, .065, 0), asphalt)

    paint = {"color": [230 / 255, 210 / 255, 154 / 255], "roughness": .8}

    def stripe(name, radius, angle, length, width):
        # Box local X follows the tangent. The paint sits just above asphalt.
        add(name, {"type": "box", "width": length, "height": .006,
                   "depth": width},
            (radius * math.cos(angle), .143, radius * math.sin(angle)),
            paint, math.pi / 2 - angle)

    # Edge lines are short tangent segments. Leave gaps at the four exits
    # wide enough for the six-metre boulevard carriageways.
    for i in range(72):
        angle = math.tau * i / 72
        stripe("inner edge", 12.35, angle, 1.04, .09)
        distance_to_approach = abs((angle + math.pi / 4) % (math.pi / 2) - math.pi / 4)
        if distance_to_approach > .26:
            stripe("outer edge", 17.1, angle, 1.43, .09)

    # Give-way lines mark the inbound half of each approach. Traffic travels
    # counterclockwise around the island in a single circulating lane.
    for i in range(4):
        angle = math.tau * i / 4
        c, s = math.cos(angle), math.sin(angle)
        for offset in (.45, 1.35, 2.25):
            add("give-way marking", {"type": "box", "width": .52,
                "height": .006, "depth": .14},
                (17.1 * c + offset * s, .143, 17.1 * s - offset * c),
                paint, math.pi / 2 - angle)
    return entities


def update(text):
    """Replace our installation and nearby straight-road paint only."""
    match = re.search(r'"entities"\s*:\s*\[', text)
    if not match:
        raise ValueError("Missing entities array")
    decoder = json.JSONDecoder()
    cursor = match.end()
    entries = []
    while True:
        while text[cursor].isspace():
            cursor += 1
        if text[cursor] == "]":
            break
        begin = cursor
        entity, cursor = decoder.raw_decode(text, cursor)
        entries.append((entity, text[begin:cursor]))
        while text[cursor].isspace():
            cursor += 1
        if text[cursor] == ",":
            cursor += 1
        elif text[cursor] != "]":
            raise ValueError("Unexpected entities array")
    if not any(e.get("id") == "district_0153" for e, _ in entries):
        raise ValueError("Crossroads foundation missing")

    def replaced(e):
        if e.get("id", "").startswith(PREFIX):
            return True
        if e.get("name") != "Boulevard • lane marker":
            return False
        x, _, z = e.get("position", [0, 0, 0])
        return math.hypot(x, z) < 18

    retained = ["    " + raw for e, raw in entries if not replaced(e)]
    generated = [
        "    " + json.dumps(e, ensure_ascii=False, indent=2).replace("\n", "\n    ")
        for e in make_entities()
    ]
    result = text[:match.end()] + "\n" + ",\n".join(retained + generated) + "\n  " + text[cursor:]
    assets = json.loads(result)["assets"]
    asset = {"type": "texture", "path": "assets/crossroads-asphalt.png"}
    if ASPHALT in assets and assets[ASPHALT] != asset:
        raise ValueError("Asphalt asset ID already belongs to another asset")
    if ASPHALT not in assets:
        marker = '  "assets": {'
        if marker not in result:
            raise ValueError("Missing assets section")
        entry = json.dumps(asset, indent=2).replace("\n", "\n    ")
        result = result.replace(marker, marker + '\n    "' + ASPHALT + '": ' + entry + ',', 1)
    return result


if __name__ == "__main__":
    WORLD.write_text(update(WORLD.read_text()))
    print(f"Installed {len(make_entities())} Crossroads roundabout entities")
