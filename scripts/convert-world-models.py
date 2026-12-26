"""Replace procedural trees and bake detailed assemblies in Self Hunt Rebuild.

Run from the repository root. The input is preserved until conversion succeeds.
All visual models use primitive box collision or have collision disabled.
"""
import argparse
import json
import math
import re
import subprocess
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
ASSETS = WORLD.parent / "assets"
TREE_ASSETS = {
    "forest-fir": {"type": "model", "path": "assets/forest-fir.glb"},
    "cedar": {"type": "model", "path": "assets/cedar.glb"},
    "flowering-shrub": {"type": "model", "path": "assets/flowering-shrub.glb"},
}
PATTERNS = (
    ("Wolfwood • trunk", ("Wolfwood • evergreen",), "cedar"),
    ("Country • tree trunk", ("Country • tree canopy",), "forest-fir"),
    ("Kitsune terrain • cedar trunk", ("Kitsune terrain • cedar lower crown",
                                      "Kitsune terrain • cedar upper crown"), "cedar"),
    ("Kitsune garden • cherry trunk", ("Kitsune garden • cherry blossoms",) * 5, "crossroads-cherry"),
    ("Kitsune river • lakeside tree trunk", ("Kitsune river • lakeside blossoms",) * 2, "crossroads-cherry"),
)


def convert_trees(world):
    entities = world["entities"]
    result, counts = [], {}
    i = 0
    while i < len(entities):
        e = entities[i]
        name = e.get("name", "")
        match = next((p for p in PATTERNS if p[0] == name), None)
        if match:
            _, followers, model = match
            group = entities[i:i+1+len(followers)]
            if tuple(g.get("name") for g in group[1:]) != followers:
                raise ValueError(f"Unexpected tree components after {e['id']}")
            x, y, z = e["position"]
            trunk = e["shape"]
            base = y - trunk["height"]/2
            top = max(g["position"][1] + (
                g["shape"].get("height", 2*g["shape"].get("radius", 0))
                * g.get("scale", [1, 1, 1])[1])/2 for g in group)
            height = top-base
            # The canopy is visual only. Ground-level trunks remain solid.
            diameter = trunk["radius"]*2
            yaw = group[1].get("rotation", [0, 0, 0])[1]
            tree = {
                "id": e["id"], "name": name.replace("trunk", "3D tree"),
                "bodyType": "static",
                "shape": {"type": "box", "width": diameter, "height": trunk["height"], "depth": diameter},
                "position": [x, y, z], "rotation": [0, yaw, 0],
                "model": model, "modelPosition": [0, base+height/2-y, 0],
                "modelScale": [height]*3,
            }
            if base > 2.5:
                tree["colliderEnabled"] = False
            result.append(tree)
            counts[model] = counts.get(model, 0)+1
            i += len(group)
            continue
        if not e.get("model") and (name.endswith(" • garden shrub") or name == "Kitsune garden • azalea"):
            x, y, z = e["position"]
            height_scale = 1.5 if name.endswith(" • garden shrub") else 1.8
            pot_top = y - (.4 if name.endswith(" • garden shrub") else .48)
            result.append({
                "id": e["id"], "name": name, "bodyType": "static",
                "shape": {"type": "box", "width": .01, "height": .01, "depth": .01},
                "position": [x, pot_top+height_scale*(1.0488/1.4242)/2, z],
                "rotation": [0, (i*2.399963) % math.tau, 0],
                "model": "flowering-shrub", "modelScale": [height_scale]*3,
                "modelRotation": [-math.pi/2, 0, 0],
                "colliderEnabled": False,
            })
            counts["flowering-shrub"] = counts.get("flowering-shrub", 0)+1
        else:
            item = dict(e)
            if item.get("model") == "crossroads-cherry":
                s = item["shape"]
                if s["type"] == "cylinder":
                    item["shape"] = {"type": "box", "width": s["radius"]*2,
                                     "height": s["height"], "depth": s["radius"]*2}
            if item.get("model") in ("crossroads-azaleas", "nox_bloom"):
                item["colliderEnabled"] = False
            result.append(item)
        i += 1
    return {**world, "entities": result, "assets": {**world["assets"], **TREE_ASSETS}}, counts


def remove_decorative_colliders(world):
    """Keep driving surfaces and structural proxies, omit small visual details."""
    decorations = re.compile(
        r"(?:^Boulevard • lane marker$|^Nocturne road edge$|"
        r"^(?:Avenue|Crossway) light strip$|"
        r"^Kitsune terrain • (?:river reeds|water glint|post cap)$|"
        r"^Kitsune river • (?:water ripple|water lily leaf|water lily flower)$|"
        r"^Kitsune garden • water lily$|"
        r"^Nox garden • (?:dais light tile|promenade marker|approach edge light|"
        r"avenue edge light|crossway edge light|planter rim|plant bed)$|"
        r"^Outcrop crystal$|^Pad beacon$)"
    )
    dais_proxies = []
    existing_ids = {e["id"] for e in world["entities"]}
    for e in world["entities"]:
        if e.get("name") in ("Walker observation dais", "Alien dais", "Spore basin"):
            s = e["shape"]
            e["colliderEnabled"] = False
            proxy_id = "nox-dais-proxy-" + e["id"]
            if proxy_id in existing_ids:
                continue
            dais_proxies.append({
                "id": proxy_id, "name": "Nox exhibit • dais collision",
                "bodyType": "static", "visible": False,
                "position": e["position"], "rotation": e.get("rotation", [0, 0, 0]),
                "shape": {"type": "box", "width": s["radius"]*1.35,
                          "height": s["height"], "depth": s["radius"]*1.35},
            })
        if e.get("name") == "Spore basin rim":
            e["colliderEnabled"] = False
        if e.get("bodyType", "static") == "static" and decorations.search(e.get("name", "")):
            e["colliderEnabled"] = False
        if e.get("id") == "nox_portal_garden":
            e["shape"] = {"type": "box", "width": 10, "height": .4, "depth": 10}
        if e.get("model") == "crossroads-guardian" and e.get("shape", {}).get("type") == "cylinder":
            shape = e["shape"]
            e["shape"] = {"type": "box", "width": shape["radius"]*2,
                          "height": shape["height"], "depth": shape["radius"]*2}
    world["entities"].extend(dais_proxies)
    return world


def patch_document(text, world):
    """Keep unchanged entities byte-for-byte, including their original formatting."""
    old = json.loads(text)
    original = {e["id"]: e for e in old["entities"]}
    changed = {e["id"]: e for e in world["entities"]}
    if len(changed) != len(world["entities"]):
        raise ValueError("Duplicate entity IDs")
    marker = re.search(r'"entities"\s*:\s*\[', text)
    if not marker:
        raise ValueError("Missing entities")
    decoder = json.JSONDecoder()
    cursor = marker.end()
    raw = {}
    while True:
        while text[cursor].isspace():
            cursor += 1
        if text[cursor] == "]":
            break
        start = cursor
        entity, cursor = decoder.raw_decode(text, cursor)
        raw[entity["id"]] = text[start:cursor]
        while text[cursor].isspace():
            cursor += 1
        if text[cursor] == ",":
            cursor += 1
        elif text[cursor] != "]":
            raise ValueError("Invalid entities array")
    def format_entity(e):
        if original.get(e["id"]) == e:
            return raw[e["id"]]
        return json.dumps(e, ensure_ascii=False, indent=2).replace("\n", "\n    ")
    body = "\n" + ",\n".join("    "+format_entity(e) for e in world["entities"]) + "\n  "
    text = text[:marker.end()] + body + text[cursor:]
    for key in old["assets"].keys() - world["assets"].keys():
        # Generated entries use this exact formatting when inserted below.
        pattern = r'    "' + re.escape(key) + r'": \{.*?\n    \},\n'
        text, count = re.subn(pattern, "", text, count=1, flags=re.DOTALL)
        if count != 1:
            raise ValueError(f"Cannot remove asset {key}")
    for key, asset in world["assets"].items():
        if key in old["assets"]:
            if old["assets"][key] != asset:
                raise ValueError(f"Asset collision {key}")
            continue
        marker = '  "assets": {'
        entry = json.dumps(asset, ensure_ascii=False, indent=2).replace("\n", "\n    ")
        text = text.replace(marker, marker+"\n    "+json.dumps(key)+": "+entry+",", 1)
    if json.loads(text) != world:
        raise ValueError("Patched document differs from converted world")
    return text


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=WORLD)
    parser.add_argument("--output", type=Path, default=WORLD)
    parser.add_argument("--assets", type=Path, default=ASSETS)
    args = parser.parse_args()
    text = args.input.read_text()
    world, counts = convert_trees(json.loads(text))
    # Ground structures, foundations and bridge rails are reachable from the
    # terrain or deck. Elevated fittings are visual only.
    process = subprocess.run(["node", "scripts/convert-world-assemblies.mjs", str(args.assets)],
                             input=json.dumps(world), text=True, capture_output=True, check=True)
    converted = json.loads(process.stdout)
    converted_world = remove_decorative_colliders(converted["world"])
    # Preserve source order for existing IDs so reviews show local edits.
    by_id = {e["id"]: e for e in converted_world["entities"]}
    original_ids = [e["id"] for e in json.loads(text)["entities"]]
    original_set = set(original_ids)
    converted_world["entities"] = ([by_id[k] for k in original_ids if k in by_id] +
        [e for e in converted_world["entities"] if e["id"] not in original_set])
    result = patch_document(text, converted_world)
    args.output.write_text(result)
    print("Trees:", counts, "Assemblies:", converted["stats"])


if __name__ == "__main__":
    main()
