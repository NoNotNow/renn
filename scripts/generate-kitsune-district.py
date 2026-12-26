"""Append the Kitsune Sanctuary district to the example world without rewriting other entities."""
import json
import math
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
PREFIX = "kitsune_district_"
entities = []
red = "b72724"
bright = "e94a32"
black = "24151c"
roof = "38202a"
ivory = "f5e4d3"
gold = "e8ac48"
stone = "68434a"
water = "8e3838"


def rgb(value):
    return [int(value[i:i + 2], 16) / 255 for i in (0, 2, 4)]


def add(name, shape, pos, color, rotation=(0, 0, 0), texture=None):
    material = {"color": rgb(color), "roughness": 0.72}
    if texture:
        material.update(color=[1, 1, 1], map=texture)
    entities.append({
        "id": f"{PREFIX}{len(entities):04d}", "name": f"Kitsune Sanctuary • {name}",
        "bodyType": "static", "shape": shape, "position": list(pos),
        "rotation": list(rotation), "scale": [1, 1, 1], "material": material,
    })


def box(name, pos, size, color, rotation=(0, 0, 0), texture=None):
    add(name, dict(type="box", width=size[0], height=size[1], depth=size[2]),
        pos, color, rotation, texture)


def round_shape(name, kind, pos, radius, height, color, rotation=(0, 0, 0)):
    add(name, dict(type=kind, radius=radius, height=height), pos, color, rotation)


def gate(x, z, width=12):
    for side in (-1, 1):
        px = x + side * width * 0.36
        round_shape("gate stone socket", "cylinder", (px, 0.42, z), 0.95, 0.8, black)
        round_shape("vermilion pillar", "cylinder", (px, 4.1, z), 0.53, 7.4, red)
        round_shape("pillar gold collar", "cylinder", (px, 1.2, z), 0.59, 0.23, gold)
    box("torii crossbeam", (x, 6.05, z), (width * 0.91, 0.55, 0.78), red)
    box("torii plaque", (x, 6.28, z + 0.47), (1.1, 1.18, 0.18), gold)
    box("torii lintel", (x, 7.65, z), (width, 0.7, 1.05), red)
    box("black lintel cap", (x, 8.13, z), (width + 1, 0.32, 1.3), black)
    for side in (-1, 1):
        box("raised lintel end", (x + side * (width / 2 + 0.25), 8.32, z),
            (1.6, 0.32, 1.3), black, (0, 0, side * 0.2))


def lantern(x, z):
    round_shape("lantern foot", "cylinder", (x, 0.32, z), 0.55, 0.5, stone)
    round_shape("lantern post", "cylinder", (x, 1.1, z), 0.18, 1.2, black)
    box("lantern frame", (x, 1.94, z), (0.82, 0.72, 0.82), gold)
    box("lantern paper", (x, 1.96, z + 0.42), (0.59, 0.49, 0.04), ivory)
    add("lantern roof", dict(type="pyramid", baseSize=1.25, height=0.48),
        (x, 2.48, z), roof)


def house(x, z, facing, tall=False):
    # Local +Z is the front of the building.
    c, s = math.cos(facing), math.sin(facing)
    def local(name, p, size, color, texture=None):
        dx, y, dz = p
        box(name, (x + c * dx + s * dz, y, z - s * dx + c * dz),
            size, color, (0, facing, 0), texture)
    h = 6.3 if tall else 4.6
    local("stone foundation", (0, 0.3, 0), (9.1, 0.55, 7.4), stone)
    local("ivory plaster", (0, 0.55 + h / 2, 0), (8.2, h, 6.5), ivory)
    for dx in (-3.95, 0, 3.95):
        local("lacquer post", (dx, 0.55 + h / 2, 3.28), (0.27, h, 0.23), red)
    local("door", (-1.9, 1.85, 3.31), (1.55, 2.6, 0.2), black)
    local("window frame", (1.95, 2.8, 3.32), (2.65, 1.8, 0.23), red)
    local("paper window", (1.95, 2.8, 3.46), (2.25, 1.42, 0.08), gold)
    for dx in (1.2, 1.95, 2.7):
        local("window lattice", (dx, 2.8, 3.53), (0.08, 1.45, 0.08), black)
    local("fox crest", (0, h - 0.18, 3.44), (1.15, 1.15, 0.13), ivory,
          "kitsune-nine-tails")
    local("eave beam", (0, h + 0.57, 0), (9.1, 0.3, 7.2), gold)
    local("lower roof", (0, h + 0.93, 0), (10.2, 0.48, 8.4), roof)
    local("roof tier", (0, h + 1.4, 0), (8.5, 0.48, 6.8), roof)
    local("roof upper tier", (0, h + 1.86, 0), (6.7, 0.46, 5.2), roof)
    local("ridge", (0, h + 2.2, 0), (7.2, 0.26, 0.6), red)


# A broad approach connects the new district to the existing crossroads.
box("approach verge", (0, 0.025, -77), (12, 0.05, 70), stone)
# Street surface colours here are placeholders: scripts/unify-street-design.py
# repaints them onto street_standard.PALETTE.
box("approach paving", (0, 0.065, -77), (9.6, 0.06, 70), black)
for x in (-4.65, 4.65):
    box("gold road border", (x, 0.105, -77), (0.15, 0.035, 70), gold)

# Rectangular streets and a shrine court, substantially larger than the other plazas.
box("district terrace", (0, 0.015, -146), (104, 0.03, 88), stone)
box("main avenue", (0, 0.07, -146), (10, 0.07, 88), black)
for x in (-4.8, 4.8):
    box("avenue border", (x, 0.12, -146), (0.18, 0.04, 88), gold)
for z in (-111, -136, -161):
    box("cross street", (0, 0.065, z), (104, 0.06, 5), black)
    for dz in (-2.4, 2.4):
        box("street border", (0, 0.11, z + dz), (104, 0.03, 0.13), gold)

for z in (-121, -146, -171):
    for x in (-42, -26, 26, 42):
        house(x, z, math.pi / 2 if x < 0 else -math.pi / 2, tall=abs(x) == 42)
for z in (-119, -143, -158):
    for x in (-6.6, 6.6):
        lantern(x, z)
for z in (-91, -108, -133):
    gate(0, z)

# Shrine platform and stepped roof face the avenue.
box("shrine stair lower", (0, 0.22, -182), (22, 0.4, 15), stone)
box("shrine stair upper", (0, 0.55, -182), (20, 0.3, 13), black)
box("shrine floor", (0, 0.85, -183), (18, 0.3, 11), gold)
box("shrine sanctuary", (0, 3.9, -184), (16, 5.9, 8), ivory)
for x in (-7.7, -4.5, 4.5, 7.7):
    box("shrine pillar", (x, 3.9, -179.9), (0.55, 6.1, 0.55), red)
box("shrine crest frame", (0, 4.15, -179.85), (5.4, 5.4, 0.35), gold)
box("nine tails crest", (0, 4.15, -179.62), (4.9, 4.9, 0.16), ivory,
    texture="kitsune-nine-tails")
for y, width, depth in ((7.1, 21, 12), (7.65, 19, 10.5), (8.2, 16, 8.5),
                        (8.75, 12, 6.5), (9.3, 8, 4.5)):
    box("shrine roof", (0, y, -184), (width, 0.55, depth), roof)
box("shrine ridge", (0, 9.7, -184), (9, 0.3, 0.8), red)

# Nine tapered tail forms fan around the sanctuary's crest.
for index in range(9):
    angle = (index - 4) * 0.27
    x = math.sin(angle) * 7.2
    y = 11.0 + math.cos(angle) * 3.1
    round_shape("nine-tail crown", "cone", (x, y, -184), 0.65, 2.6,
                ivory if index % 2 == 0 else bright, (0, 0, -angle))

# Freestanding heraldic panels mark both sides of the entrance.
for x in (-10, 10):
    round_shape("banner post", "cylinder", (x, 2.8, -99), 0.22, 5.5, black)
    box("heraldic frame", (x, 3.5, -98.8), (3.4, 3.4, 0.32), gold)
    box("kitsune heraldry", (x, 3.5, -98.59), (3.05, 3.05, 0.12), ivory,
        texture="kitsune-nine-tails")


def update(text):
    world = json.loads(text)
    if "kitsune-nine-tails" not in world["assets"]:
        raise ValueError("Missing kitsune texture")
    if any(e["id"].startswith(PREFIX) for e in world["entities"]):
        raise ValueError("District already exists")
    marker = '\n  ],\n  "scripts":'
    if marker not in text:
        raise ValueError("Unexpected world formatting")
    addition = ",\n" + ",\n".join(
        "\n".join("    " + line for line in json.dumps(e, ensure_ascii=False, indent=2).splitlines())
        for e in entities
    )
    return text.replace(marker, addition + marker, 1)


if __name__ == "__main__":
    WORLD.write_text(update(WORLD.read_text()))
    print(f"Added {len(entities)} entities to {WORLD}")
