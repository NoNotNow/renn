"""Append portrait murals and static sculpted inhabitants to Kitsune Sanctuary."""
import json
import math
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
PREFIX = "kitsune_inhabitant_"
entities = []
ink = "24151c"
gold = "e8ac48"
cream = "f5e4d3"
red = "b72724"


def add(name, shape, p, color, yaw=0, scale=(1, 1, 1), texture=None):
    material = {"color": [int(color[i:i+2], 16) / 255 for i in (0, 2, 4)], "roughness": 0.75}
    if texture:
        material.update(color=[1, 1, 1], map=texture)
    entities.append({"id": f"{PREFIX}{len(entities):04d}", "name": f"Kitsune • {name}",
                     "bodyType": "static", "shape": shape, "position": list(p),
                     "rotation": [0, yaw, 0], "scale": list(scale), "material": material})


def transform(x, z, yaw, dx, dz):
    return x + math.cos(yaw) * dx + math.sin(yaw) * dz, z - math.sin(yaw) * dx + math.cos(yaw) * dz


def box(name, p, size, color, yaw=0, texture=None):
    add(name, dict(type="box", width=size[0], height=size[1], depth=size[2]),
        p, color, yaw, texture=texture)


portraits = [
    "amphibian-sage-alien", "fairy-butterfly-sprite", "stone-golem-titan-alien",
    "grey-classic-alien", "reptilian-alien-emissary", "jellyfish-floating-alien",
    "robotic-cyborg-alien", "celestial-star-dragon", "kitsune-nine-tails",
    "fungal-spore-alien", "vine-plant-alien", "dragon-turtle-ancient",
]
index = 0
for z in (-121, -146, -171):
    for x in (-42, -26, 26, 42):
        facing = math.pi / 2 if x < 0 else -math.pi / 2
        # The side wall facing the approach is visible from the cross streets.
        side = -1 if x < 0 else 1
        px, pz = transform(x, z, facing, side * 4.16, 0)
        yaw = facing + side * math.pi / 2
        box("portrait frame", (px, 2.85, pz), (3.3, 3.3, 0.22), gold, yaw)
        px, pz = transform(px, pz, yaw, 0, 0.15)
        box("creature portrait", (px, 2.85, pz), (2.96, 2.96, 0.12), cream, yaw, portraits[index])
        index += 1


def character(name, x, z, yaw, kind, skin, robe):
    def part(label, shape, p, color, scale=(1, 1, 1)):
        px, pz = transform(x, z, yaw, p[0], p[2])
        add(f"{name} • {label}", shape, (px, p[1], pz), color, yaw, scale)

    def oval(label, p, size, color):
        part(label, dict(type="sphere", radius=1), p, color, size)

    def block(label, p, size, color):
        part(label, dict(type="box", width=size[0], height=size[1], depth=size[2]), p, color)

    def cone(label, p, radius, height, color):
        part(label, dict(type="cone", radius=radius, height=height), p, color)

    if kind == "jelly":
        # A floating bell, bright rim and hanging tendrils.
        oval("bell", (0, 2.45, 0), (0.92, 0.67, 0.92), skin)
        oval("bell rim", (0, 2.12, 0), (0.97, 0.18, 0.97), gold)
        for dx in (-0.65, -0.32, 0, 0.32, 0.65):
            oval("tendril", (dx, 1.4 + abs(dx) * 0.35, 0), (0.11, 0.65, 0.11), robe)
        for dx in (-0.32, 0.32):
            oval("eye", (dx, 2.47, 0.78), (0.15, 0.23, 0.1), ink)
        return

    for dx in (-0.28, 0.28):
        oval("foot", (dx, 0.18, 0.13), (0.23, 0.18, 0.41), ink)
    cone("robe", (0, 1.13, 0), 0.73, 1.65, robe)
    block("sash", (0, 1.24, 0.39), (0.93, 0.18, 0.18), gold)
    for dx in (-1, 1):
        oval("sleeve", (dx * 0.69, 1.4, 0), (0.24, 0.56, 0.25), robe)
        oval("hand", (dx * 0.72, 0.94, 0.04), (0.19, 0.22, 0.19), skin)

    if kind == "golem":
        block("stone head", (0, 2.2, 0), (1.05, 0.89, 0.84), skin)
        for dx in (-0.25, 0.25):
            block("eye", (dx, 2.27, 0.44), (0.24, 0.18, 0.07), gold)
        cone("crown", (0, 2.83, 0), 0.3, 0.48, gold)
        return

    wide = 0.79 if kind in ("frog", "grey") else 0.59
    oval("head", (0, 2.19, 0), (wide, 0.65, 0.52), skin)
    for dx in (-1, 1):
        oval("eye", (dx * wide * 0.43, 2.25, 0.44), (0.2, 0.26, 0.13), ink)
        oval("eye glint", (dx * wide * 0.43 - 0.045, 2.34, 0.55), (0.055, 0.07, 0.04), cream)
    if kind == "fox":
        oval("muzzle", (0, 2.02, 0.47), (0.3, 0.22, 0.23), cream)
        oval("nose", (0, 2.1, 0.66), (0.12, 0.09, 0.09), ink)
        for dx in (-0.39, 0.39):
            cone("ear", (dx, 2.82, 0), 0.23, 0.63, red)
        for j in range(5):
            dx = (j - 2) * 0.42
            oval("tail", (dx, 0.91 + 0.21 * (2 - abs(j - 2)), -0.62),
                 (0.25, 0.66, 0.25), red)
            oval("tail tip", (dx, 1.42 + 0.21 * (2 - abs(j - 2)), -0.62),
                 (0.17, 0.25, 0.17), cream)
    elif kind == "fairy":
        for dx in (-1, 1):
            oval("upper wing", (dx * 0.92, 1.94, -0.42), (0.5, 0.78, 0.14), gold)
            oval("lower wing", (dx * 0.82, 1.28, -0.43), (0.35, 0.46, 0.13), skin)
            cone("antenna", (dx * 0.27, 2.85, 0), 0.09, 0.45, gold)
    elif kind in ("reptile", "cyborg"):
        if kind == "reptile":
            oval("snout", (0, 2.0, 0.49), (0.43, 0.23, 0.31), skin)
            for dx in (-0.35, 0, 0.35):
                cone("crest", (dx, 2.77, -0.12), 0.16, 0.4, gold)
        else:
            block("visor", (0, 2.26, 0.48), (0.94, 0.27, 0.17), gold)
            cone("antenna", (0, 2.9, 0), 0.11, 0.4, ink)
    elif kind == "frog":
        for dx in (-0.49, 0.49):
            oval("eye ridge", (dx, 2.54, 0.17), (0.25, 0.25, 0.25), skin)
            oval("raised eye", (dx, 2.56, 0.37), (0.14, 0.15, 0.12), ink)
    else:
        for dx in (-0.25, 0.25):
            cone("feeler", (dx, 2.86, 0), 0.1, 0.4, gold)


cast = [
    ("Fox keeper", -12, -117, "fox", cream, red),
    ("Marsh sage", 12, -117, "frog", "45b7a3", "235b70"),
    ("Wing keeper", -12, -142, "fairy", "be83c7", "704d9b"),
    ("Stone elder", 12, -142, "golem", "82786a", "61584e"),
    ("Star visitor", -12, -166, "grey", "a9b5b1", "446778"),
    ("Reed emissary", 12, -166, "reptile", "63965b", "435d38"),
    ("Clockwork keeper", -15, -177, "cyborg", "89969b", "704434"),
    ("River spirit", 15, -177, "jelly", "6bbeb6", "ad79c4"),
]
for name, x, z, kind, skin, robe in cast:
    character(name, x, z, math.pi / 5 if x < 0 else -math.pi / 5, kind, skin, robe)


def update(text):
    world = json.loads(text)
    if any(e["id"].startswith(PREFIX) for e in world["entities"]):
        raise ValueError("Inhabitants already exist")
    for portrait in portraits:
        if portrait not in world["assets"]:
            raise ValueError(f"Missing portrait asset {portrait}")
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
    print(f"Added {len(entities)} inhabitant and mural entities")
