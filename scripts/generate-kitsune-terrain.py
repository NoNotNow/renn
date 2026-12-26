"""Append the river, cedar forest and bridges around Kitsune Sanctuary."""
import json
import math
import random
from pathlib import Path
from shape_kitsune_hills import shape_hill

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
PREFIX = "kitsune_terrain_"
rng = random.Random(84021)
entities = []
water = "287f89"
shallows = "54a6a4"
foam = "a0d4c6"
gravel = "8b7464"
rock = "635e58"
wood = "a52c26"
dark = "3b2022"
gold = "d59b49"
moss = "41583b"
cedar = ("234c40", "305b45", "396449")


def add(name, shape, position, color, rotation=(0, 0, 0), roughness=0.82):
    entities.append({
        "id": f"{PREFIX}{len(entities):04d}", "name": f"Kitsune terrain • {name}",
        "bodyType": "static", "shape": shape, "position": list(position),
        "rotation": list(rotation), "scale": [1, 1, 1],
        "material": {"color": [int(color[i:i+2], 16) / 255 for i in (0, 2, 4)],
                     "roughness": roughness},
    })


def box(name, p, size, color, rotation=(0, 0, 0), roughness=0.82):
    add(name, dict(type="box", width=size[0], height=size[1], depth=size[2]),
        p, color, rotation, roughness)


def cylinder(name, p, radius, height, color):
    add(name, dict(type="cylinder", radius=radius, height=height), p, color)


def pyramid(name, p, base, height, color, angle=0):
    add(name, dict(type="pyramid", baseSize=base, height=height), p, color, (0, angle, 0))


def river_center(x):
    return -80 + 3 * math.sin(x / 27) + 1.5 * math.sin(x / 13)


# Angled sections follow the river's curve. Slightly staggered heights prevent
# coplanar surfaces where neighboring sections meet.
for index, x in enumerate(range(-130, 131, 10)):
    z0, z1 = river_center(x - 5), river_center(x + 5)
    z = (z0 + z1) / 2
    dz = z1 - z0
    length = math.hypot(10, dz) + 1.8
    angle = -math.atan2(dz, 10)
    nx, nz = -dz / math.hypot(10, dz), 10 / math.hypot(10, dz)
    half = 7.2 + 0.35 * math.cos(x / 19)
    step = (index % 2) * 0.003
    box("gravel bed", (x, 0.025 + step, z), (length, 0.05, 2 * half + 5), gravel, (0, angle, 0))
    box("river", (x, 0.115 + step, z), (length, 0.09, 2 * half), water,
        (0, angle, 0), roughness=0.22)
    for side in (-1, 1):
        offset = side * (half - 0.7)
        box("shallow water", (x + nx * offset, 0.17 + step, z + nz * offset),
            (length, 0.035, 1.35), shallows, (0, angle, 0), roughness=0.28)
        if abs(x) > 10:
            for j in range(2):
                px = x + rng.uniform(-4.4, 4.4)
                pz = river_center(px) + side * (half + rng.uniform(0.3, 2.2))
                size = rng.uniform(0.5, 1.4)
                pyramid("bank stone", (px, 0.18 + size * 0.24, pz),
                        size * 1.4, size * 0.7, rock, rng.random() * 1.5)
    for j in range(2):
        box("water glint", (x + rng.uniform(-3, 3), 0.175 + step, z + rng.uniform(-4, 4)),
            (rng.uniform(1, 2.8), 0.012, 0.09), foam, (0, angle, 0), roughness=0.3)


def rail_segment(name, x, z0, z1, y0, y1, width, thickness, color):
    dz, dy = z1 - z0, y1 - y0
    box(name, (x, (y0 + y1) / 2, (z0 + z1) / 2),
        (width, thickness, math.hypot(dz, dy)), color, (-math.atan2(dy, dz), 0, 0))


def bridge(x, z, width):
    # Seven rising deck sections make a low arch with walkable approaches.
    count = 8
    length = 20
    zs = [z - length / 2 + i * length / count for i in range(count + 1)]
    ys = [0.20 + 1.45 * math.sin(math.pi * i / count) for i in range(count + 1)]
    for i in range(count):
        rail_segment("bridge deck", x, zs[i], zs[i+1], ys[i], ys[i+1], width, 0.25, wood)
        for side in (-1, 1):
            px = x + side * (width / 2 - 0.18)
            rail_segment("bridge handrail", px, zs[i], zs[i+1], ys[i] + 1.15,
                         ys[i+1] + 1.15, 0.18, 0.2, wood)
            rail_segment("bridge lower rail", px, zs[i], zs[i+1], ys[i] + 0.55,
                         ys[i+1] + 0.55, 0.12, 0.12, dark)
    for i in range(count + 1):
        for side in (-1, 1):
            px = x + side * (width / 2 - 0.18)
            box("bridge post", (px, ys[i] + 0.65, zs[i]), (0.25, 1.45, 0.25), dark)
            cylinder("post cap", (px, ys[i] + 1.4, zs[i]), 0.19, 0.18, gold)
            if i in (2, 6):
                box("bridge pier", (px, 0.6, zs[i]), (0.5, 1.4, 0.5), dark)


for x in (-72, 0, 72):
    z = river_center(x)
    bridge(x, z, 8.6 if x == 0 else 4.8)
    if x:
        # Footpaths connect the side bridges to the district's cross street.
        start, end = -111, z - 10
        box("forest path", (x, 0.035, (start + end) / 2), (4.8, 0.07, end - start), gravel)
        box("forest path connection", ((x + math.copysign(52, x)) / 2, 0.04, -111),
            (abs(x) - 52, 0.07, 4.8), gravel)


def tree(x, z, height):
    trunk = height * 0.31
    cylinder("cedar trunk", (x, trunk / 2, z), 0.28, trunk, dark)
    color = rng.choice(cedar)
    angle = rng.uniform(0, math.pi / 2)
    pyramid("cedar lower crown", (x, trunk + height * 0.19, z),
            height * 0.62, height * 0.48, color, angle)
    pyramid("cedar upper crown", (x, trunk + height * 0.46, z),
            height * 0.43, height * 0.44, rng.choice(cedar), angle)


# Jittered groves flank the village, leaving its streets and bridge approaches clear.
# Grove rows, floor discs and tree sizes are placeholders: scripts/scatter-forests.py
# scatters them and plants every tree on the ground it stands on.
for side in (-1, 1):
    for ax in (64, 82, 100):
        for z in range(-190, -119, 17):
            cylinder("mossy forest floor", (side * (ax + rng.uniform(-2, 2)), 0.022 + rng.uniform(0, 0.008),
                                           z + rng.uniform(-2, 2)),
                     rng.uniform(6.5, 9.5), 0.045, rng.choice(("4c583c", "505c3f", "535e40")))
    for ax in (61, 69, 81, 91, 103):
        for z in range(-193, -119, 9):
            x = side * (ax + rng.uniform(-2.2, 2.2))
            pz = z + rng.uniform(-2, 2)
            tree(x, pz, rng.uniform(5.2, 9.2))
    for ax in (17, 29, 41, 54, 91, 104, 117):
        x = side * ax
        tree(x, river_center(x) - rng.uniform(13, 18), rng.uniform(4.5, 7.5))

# Small mossy outcrops and reeds along the water.
for side in (-1, 1):
    for x in range(-120, 121, 8):
        if min(abs(x - b) for b in (-72, 0, 72)) < 8:
            continue
        z = river_center(x) + side * 9.2
        for offset in (-0.55, 0, 0.55):
            pyramid("river reeds", (x + offset, 0.55, z + rng.uniform(-0.3, 0.3)),
                    0.33, rng.uniform(0.8, 1.3), "70854a", rng.random())


# Low ridges frame the forest and the shrine without blocking the avenue.
for side in (-1, 1):
    for z in range(-218, -109, 19):
        x = side * rng.uniform(120, 128)
        h = rng.uniform(7, 13)
        pyramid("wooded ridge", (x, h / 2 - 0.6, z), rng.uniform(21, 29), h, moss, rng.random() * 1.5)
for x in range(-100, 101, 22):
    h = rng.uniform(9, 17)
    pyramid("distant foothill", (x, h / 2 - 0.6, -222 - rng.uniform(0, 7)),
            rng.uniform(25, 34), h, rng.choice(cedar), rng.random() * 1.5)

for entity in entities:
    shape_hill(entity)


def update(text):
    world = json.loads(text)
    if any(e["id"].startswith(PREFIX) for e in world["entities"]):
        raise ValueError("Terrain already exists")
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
    print(f"Added {len(entities)} terrain entities to {WORLD}")
