"""Install the Foundry's surveyor, hauler and airborne maintenance drones."""
import argparse
import json
import math
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
MODELS = ("robot-surveyor", "robot-hover-drone", "robot-tracked-hauler")


def update(text):
    world = json.loads(text)
    entities = world["entities"]
    by_id = {e["id"]: e for e in entities}
    for model in MODELS:
        asset = {"type": "model", "path": f"assets/{model}.glb"}
        if model in world["assets"] and world["assets"][model] != asset:
            raise ValueError(f"Asset collision: {model}")
        world["assets"][model] = asset

    for entity_id, model, name, scale, height, width, depth in (
        ("nocturne_district_00145", "robot-surveyor", "Foundry • surveyor", 8, 8*2.18/2.972, 6.8, 7.2),
        ("nocturne_district_00147", "robot-tracked-hauler", "Foundry • tracked hauler", 8, 8, 7.2, 7.2),
    ):
        e = by_id[entity_id]
        x, _, z = e["position"]
        e.update(name=name, model=model, position=[x, .15+height/2, z],
                 modelScale=[scale]*3, colliderEnabled=False,
                 shape={"type": "box", "width": .01, "height": .01, "depth": .01})
        e.pop("modelPosition", None)
        e.pop("modelRotation", None)
        if model == "robot-surveyor":
            # Its long Z footprint triggers the loader's Z-up heuristic.
            # Restore the model's authored Y-up orientation after normalization.
            e["modelRotation"] = [math.pi / 2, 0, 0]
        entities[:] = [p for p in entities if not p["id"].startswith("foundry-fragment-foot-" + entity_id + "-")]
        proxy_id = "foundry-body-" + entity_id
        if model == "robot-surveyor":
            # The moving body supplies its own collider. A static proxy would
            # remain at the spawn point and obstruct foot-ground queries.
            entities[:] = [p for p in entities if p["id"] != proxy_id]
            e.update(colliderEnabled=True, shape={"type": "box", "width": 6.8, "height": 5.6, "depth": 7.5})
            continue
        proxy = {"id": proxy_id, "name": name + " collision", "bodyType": "static",
                 "visible": False, "position": [x, .15+height*.33, z],
                 "shape": {"type": "box", "width": width, "height": height*.66, "depth": depth}}
        if proxy_id in by_id:
            by_id[proxy_id].update(proxy)
        else:
            entities.append(proxy)

    for side, x, z in (("west", 423, -179), ("east", 447, -132)):
        entity_id = "foundry-maintenance-drone-" + side
        drone = {"id": entity_id, "name": "Foundry • maintenance drone", "bodyType": "static",
                 "colliderEnabled": False, "position": [x, 6.5, z],
                 "shape": {"type": "box", "width": .01, "height": .01, "depth": .01},
                 "model": "robot-hover-drone", "modelScale": [8, 8, 8]}
        if entity_id in by_id:
            by_id[entity_id].update(drone)
        else:
            entities.append(drone)

    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    return patch(text, world)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=WORLD)
    parser.add_argument("--output", type=Path, default=WORLD)
    args = parser.parse_args()
    args.output.write_text(update(args.input.read_text()))
