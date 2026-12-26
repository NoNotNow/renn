"""Place the sculpted creatures at accessible landmarks in the example world."""
import argparse
import json
import math
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
# Model dimensions are the exported Y-up bounds. The runtime fits the longest
# dimension to modelScale and centers the model on the entity position.
SITES = (
    ("kitsune", "Kitsune garden • fox guardian", -15, -151, 7.5, 4.270 / 5.536, 2.7, math.pi / 2),
    ("phoenix", "Saffron Court • phoenix monument", 42, -62, 10, 3.591 / 9.484, 2.5, 0),
    ("basilisk", "Lake shore • crowned basilisk", 160, -127, 8, 1, 2.4, math.pi / 2),
    ("griffin", "Wolfwood • griffin monument", -42, 62, 9, 3.058 / 6.263, 2.7, math.pi),
    ("stone-golem", "Obsidian Foundry • stone golem", 423, -167, 8, 1, 3.2, math.pi / 4),
    ("vine-emissary", "Nox Hollow • vine plant alien", -421, -257, 13, 1, 2.6, -math.pi / 2),
)


def update(text):
    world = json.loads(text)
    entities = world["entities"]
    entities[:] = [e for e in entities if not e["id"].startswith("myth-landmark-")]
    existing = {e["id"]: e for e in entities}

    def put(entity):
        if entity["id"] in existing:
            existing[entity["id"]].update(entity)
        else:
            entities.append(entity)
            existing[entity["id"]] = entity

    for kind, name, x, z, size, height_ratio, radius, yaw in SITES:
        model = ("alien-" if kind in ("stone-golem", "vine-emissary") else "myth-") + kind
        asset = {"type": "model", "path": f"assets/{model}.glb"}
        if model in world["assets"] and world["assets"][model] != asset:
            raise ValueError(f"Asset collision: {model}")
        world["assets"][model] = asset
        prefix = "myth-landmark-" + kind
        if kind in ("stone-golem", "vine-emissary"):
            # The aliens stand on the ground. A compact body proxy keeps
            # reachable collisions around their legs and torso.
            put({"id": prefix, "name": name, "bodyType": "static", "colliderEnabled": False,
                 "position": [x, .11 + size / 2, z], "rotation": [0, yaw, 0],
                 "shape": {"type": "box", "width": .01, "height": .01, "depth": .01},
                 "model": model, "modelScale": [size] * 3})
            put({"id": prefix + "-body", "name": name + " • collision", "bodyType": "static",
                 "visible": False, "position": [x, .11 + size * .32, z],
                 "rotation": [0, yaw, 0], "shape": {"type": "box",
                     "width": size * (.28 if kind == "vine-emissary" else .42),
                     "height": size * .64,
                     "depth": size * (.20 if kind == "vine-emissary" else .32)}})
            continue
        put({"id": prefix + "-base", "name": name + " • stone plinth",
             "bodyType": "static", "position": [x, .24, z],
             "shape": {"type": "cylinder", "radius": radius, "height": .48},
             "material": {"color": [.25, .28, .32], "roughness": .8}})
        # A thin upper cap is visual only, so the plinth is the sole collider.
        put({"id": prefix + "-cap", "name": name + " • bronze cap",
             "bodyType": "static", "colliderEnabled": False, "position": [x, .51, z],
             "shape": {"type": "cylinder", "radius": radius * .93, "height": .10},
             "material": {"color": [.62, .39, .13], "roughness": .38, "metalness": .6}})
        put({"id": prefix, "name": name, "bodyType": "static", "colliderEnabled": False,
             "position": [x, .56 + size * height_ratio / 2, z],
             "rotation": [0, yaw, 0], "shape": {"type": "box", "width": .01, "height": .01, "depth": .01},
             "model": model, "modelScale": [size] * 3})

    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    return patch(text, world)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=WORLD)
    parser.add_argument("--output", type=Path, default=WORLD)
    args = parser.parse_args()
    args.output.write_text(update(args.input.read_text()))
