"""Install the sculpted Foundry robots and clear the Nox approach road."""
import argparse
import json
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
ROBOT = {"type": "model", "path": "assets/foundry-robot.glb"}
TREE = "village_expansion_01853"
TREE_TARGET = [-273.3632375236871, .9, -268.6166740162393]
SITES = (("west", 412, -178), ("east", 458, -132))


def update(text):
    world = json.loads(text)
    entities = world["entities"]
    by_id = {e["id"]: e for e in entities}
    tree = by_id[TREE]
    if tree.get("model") != "forest-fir":
        raise ValueError("Expected roadside fir missing")
    if tree["position"] != TREE_TARGET:
        if abs(tree["position"][0] + 273.74471359411217) > .1:
            raise ValueError("Roadside tree has moved unexpectedly")
        tree["position"] = TREE_TARGET.copy()

    if "foundry-robot" in world["assets"] and world["assets"]["foundry-robot"] != ROBOT:
        raise ValueError("Foundry robot asset ID already in use")
    world["assets"]["foundry-robot"] = ROBOT
    old_models = set()
    for side, x, z in SITES:
        visual = by_id["baked-visual-nocturne-sentinel-" + side]
        if visual.get("model") != "foundry-robot":
            old_models.add(visual["model"])
        visual.update(model="foundry-robot", position=[x, 7.75, z],
                      modelScale=[14.3]*3, name="Obsidian Foundry • industrial sentinel")
        visual.pop("modelRotation", None)
        plinth = next(e for e in entities if e.get("name") == "Sentinel plinth"
                      and abs(e["position"][0]-x) < .1 and abs(e["position"][2]-z) < .1)
        plinth.update(shape={"type": "cylinder", "radius": 5, "height": .6},
                      colliderEnabled=False)
        plinth.pop("visible", None)
        # Discard the old foot proxies and install boxes matching the new feet.
        entities[:] = [e for e in entities if not (
            e.get("name") == "Sentinel foot" and e.get("visible") is False
            and abs(e["position"][0]-x) < 3 and abs(e["position"][2]-z) < 3)]
        proxies = [{
            "id": "foundry-plinth-" + side, "name": "Foundry plinth collision",
            "bodyType": "static", "visible": False,
            "position": [x, .3, z], "shape": {"type": "box", "width": 7,
                "height": .6, "depth": 7},
        }]
        for foot, sign in (("left", -1), ("right", 1)):
            proxies.append({"id": "foundry-foot-" + side + "-" + foot,
                "name": "Foundry sentinel foot collision", "bodyType": "static",
                "visible": False, "position": [x+sign*1.444, 1.22, z+.10],
                "shape": {"type": "box", "width": 1.73, "height": 1.23, "depth": 3.01}})
        existing = {e["id"] for e in entities}
        entities.extend(p for p in proxies if p["id"] not in existing)

    # The two smaller foundry exhibits also use robot models.
    for e in entities:
        if e.get("name") != "Recovered alloy fragment":
            continue
        if e.get("model") not in ("Stunning Bruticus-Esboo", "Stunning_Bruticus-Esboo_1", "foundry-robot"):
            continue
        x, _, z = e["position"]
        e.update(model="foundry-robot", position=[x, 2.9, z], modelScale=[4]*3,
                 colliderEnabled=False, shape={"type": "box", "width": .01, "height": .01, "depth": .01})
        e.pop("modelPosition", None)
        e.pop("modelRotation", None)
        for foot, sign in (("left", -1), ("right", 1)):
            pid = "foundry-fragment-foot-" + e["id"] + "-" + foot
            if not any(p["id"] == pid for p in entities):
                entities.append({"id": pid, "name": "Foundry exhibit foot collision",
                    "bodyType": "static", "visible": False,
                    "position": [x+sign*1.444*4/14.3, .9+.62*4/14.3, z+.10*4/14.3],
                    "shape": {"type": "box", "width": 1.73*4/14.3,
                              "height": 1.23*4/14.3, "depth": 3.01*4/14.3}})
    used = {e.get("model") for e in entities}
    for model in old_models - used:
        del world["assets"][model]
    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    return patch(text, world)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=WORLD)
    parser.add_argument("--output", type=Path, default=WORLD)
    args = parser.parse_args()
    args.output.write_text(update(args.input.read_text()))
