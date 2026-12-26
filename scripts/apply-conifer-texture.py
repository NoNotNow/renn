"""Apply the generated conifer texture to selected pyramid canopies.

Read JSON from stdin and write the updated JSON to stdout. Selection is exact
by name and ID prefix. Use --check to verify an already updated document.
"""
import argparse
import json
import sys

ASSET_ID = "conifer-needles"
ASSET = {"type": "texture", "path": "assets/conifer-needles.png"}


def apply_texture(world, name, id_prefix, check=False):
    selected = [
        entity for entity in world["entities"]
        if entity.get("name") == name
        and entity.get("id", "").startswith(id_prefix)
        and entity.get("shape", {}).get("type") == "pyramid"
    ]
    if not selected:
        raise ValueError("No matching pyramid canopies")
    if check:
        if world.get("assets", {}).get(ASSET_ID) != ASSET:
            raise ValueError("Missing or incorrect conifer asset")
        for entity in selected:
            material = entity.get("material", {})
            if material.get("map") != ASSET_ID or material.get("color") != [1, 1, 1]:
                raise ValueError(f"Incorrect conifer material: {entity['id']}")
    else:
        assets = world.setdefault("assets", {})
        if ASSET_ID in assets and assets[ASSET_ID] != ASSET:
            raise ValueError("Conifer asset ID already belongs to another asset")
        assets[ASSET_ID] = ASSET.copy()
        for entity in selected:
            material = entity.setdefault("material", {})
            material.update(map=ASSET_ID, color=[1, 1, 1], roughness=0.95)
    return len(selected)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--name", required=True, help="Exact canopy entity name")
    parser.add_argument("--id-prefix", required=True, help="Canopy entity ID prefix")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    world = json.load(sys.stdin)
    count = apply_texture(world, args.name, args.id_prefix, args.check)
    print(f"{count} matching canopies", file=sys.stderr)
    if not args.check:
        json.dump(world, sys.stdout, ensure_ascii=False, indent=2)
        sys.stdout.write("\n")
