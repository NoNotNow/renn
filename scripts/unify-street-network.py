"""Rebuild every bent street of self_hunt_rebuild from the standard composites.

The world used to drop a round disc under each turn and butt straight slabs into
it, so a bend rendered as a pale blob wider than the carriageway, the painted
edges stopped short of it, and the two roads sharing a corner met at different
heights.

This script reads the existing carriageway slabs as a centreline, gives streets
that share a vertex one height, and lays the street again through
``street_standard``: a tangent arc at every turn, shoulder and painted edges
following the arc, and painted edges cut back from junction mouths.
"""
import argparse
import json
import math
from pathlib import Path

import street_standard as street

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
BEND_DISCS = ("Road bend shoulder", "Road bend paving")
PARTS = ("paving", "shoulder", "edge")

FAMILIES = (
    {
        "paving": "Country road {n} • paving",
        "shoulder": "Country road {n} • embankment",
        "edge": "Country road {n} • edge",
        "count": 11,
        "id": "country-road-{n}",
    },
    {
        "paving": "Nocturne road",
        "shoulder": "Nocturne road embankment",
        "edge": "Nocturne road edge",
        "count": 1,
        "id": "nocturne-road",
    },
    {
        "paving": "Lantern Meadow • approach paving",
        "shoulder": "Lantern Meadow • approach embankment",
        "edge": None,
        "count": 1,
        "id": "lantern-meadow-approach",
    },
    {
        "paving": "Copper Terrace • approach paving",
        "shoulder": "Copper Terrace • approach embankment",
        "edge": None,
        "count": 1,
        "id": "copper-terrace-approach",
    },
)


def rotation_matrix(x, y, z):
    def multiply(a, b):
        return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]

    rx = [[1, 0, 0], [0, math.cos(x), -math.sin(x)], [0, math.sin(x), math.cos(x)]]
    ry = [[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]]
    rz = [[math.cos(z), -math.sin(z), 0], [math.sin(z), math.cos(z), 0], [0, 0, 1]]
    return multiply(multiply(rx, ry), rz)


def slab(entity):
    """Both ends of one slab: ``(x, z, surface height)`` at each end."""
    shape, scale = entity["shape"], entity.get("scale", [1, 1, 1])
    matrix = rotation_matrix(*entity.get("rotation", [0, 0, 0]))
    forward = [matrix[i][2] for i in range(3)]
    up = [matrix[i][1] for i in range(3)]
    centre = entity["position"]
    width, height, depth = (shape["width"] * scale[0], shape["height"] * scale[1],
                            shape["depth"] * scale[2])
    a = (centre[0] - forward[0] * depth / 2, centre[2] - forward[2] * depth / 2,
         centre[1] - forward[1] * depth / 2 + up[1] * height / 2)
    b = (centre[0] + forward[0] * depth / 2, centre[2] + forward[2] * depth / 2,
         centre[1] + forward[1] * depth / 2 + up[1] * height / 2)
    return {"id": entity["id"], "a": a, "b": b, "width": width,
            "top": (a[2] + b[2]) / 2}


def chains(slabs, tolerance=0.6):
    """Order end-to-end slabs into runs; every run is one street end to end."""
    def near(p, q):
        return math.hypot(p[0] - q[0], p[1] - q[1]) < tolerance

    def flipped(item):
        return {"id": item["id"], "a": item["b"], "b": item["a"], "width": item["width"]}

    remaining = list(slabs)
    runs = []
    while remaining:
        run = [remaining.pop(0)]
        while True:
            node = run[-1]["b"]
            for candidate in remaining:
                if near(candidate["a"], node):
                    run.append(candidate)
                    remaining.remove(candidate)
                    break
                if near(candidate["b"], node):
                    run.append(flipped(candidate))
                    remaining.remove(candidate)
                    break
            else:
                break
        while True:
            node = run[0]["a"]
            for candidate in remaining:
                if near(candidate["b"], node):
                    run.insert(0, candidate)
                    remaining.remove(candidate)
                    break
                if near(candidate["a"], node):
                    run.insert(0, flipped(candidate))
                    remaining.remove(candidate)
                    break
            else:
                break
        runs.append(run)
    return runs


def run_nodes(run):
    """Centreline vertices of one run, with the surface height at each seam."""
    nodes = [run[0]["a"]]
    for previous, item in zip(run, run[1:]):
        nodes.append(((previous["b"][0] + item["a"][0]) / 2,
                      (previous["b"][1] + item["a"][1]) / 2,
                      (previous["b"][2] + item["a"][2]) / 2))
    nodes.append(run[-1]["b"])
    return nodes


def find(entities, name):
    return [entity for entity in entities if entity["name"] == name]


STREET_SURFACE = ("paving", "asphalt", "road", "street", "avenue", "crossway", "promenade")
NOT_SURFACE = ("edge", "marker", "light", "border", "verge", "embankment", "shoulder", "bend",
               "mosaic", "tessera", "planter", "bench", "strip", "kerb", "curb")


def street_surfaces(entities):
    """Every carriageway surface in the world that is not part of the rebuild."""
    out = []
    for entity in entities:
        name = entity["name"].lower()
        if not any(key in name for key in STREET_SURFACE):
            continue
        if any(key in name for key in NOT_SURFACE):
            continue
        if entity["shape"]["type"] != "box":
            continue
        out.append(slab(entity))
    return out


def anchor_ends(roads, surfaces, reach=2.5, band=0.6):
    """Make a street end that lands on another street meet it at that street's height.

    The world has country roads running into the boulevard and Nocturne roads into
    district plateaus; without this the two surfaces meet in a step.
    """
    for road in roads:
        for index in (0, len(road["nodes"]) - 1):
            x, z, height = road["nodes"][index]
            best = None
            for surface in surfaces:
                near = min(math.hypot(x - a, z - b)
                           for a, b in (surface["a"][:2], surface["b"][:2]))
                if near > reach:
                    continue
                candidate = surface["top"]
                if abs(candidate - height) > band:
                    continue
                if best is None or abs(candidate - height) < abs(best - height):
                    best = candidate
            if best is not None:
                road["nodes"][index] = (x, z, best)


def merge_heights(roads, tolerance=1.2, spec=street.SPEC):
    """Give streets that share a vertex one height, so their surfaces meet flush."""
    clusters = []
    for road in roads:
        for index, node in enumerate(road["nodes"]):
            for cluster in clusters:
                if math.hypot(node[0] - cluster["x"], node[1] - cluster["z"]) < tolerance:
                    cluster["members"].append((road, index))
                    break
            else:
                clusters.append({"x": node[0], "z": node[1], "members": [(road, index)]})
    junctions = []
    for cluster in clusters:
        heights = [road["nodes"][index][2] for road, index in cluster["members"]]
        height = sum(heights) / len(heights)
        legs = 0
        for road, index in cluster["members"]:
            x, z, _ = road["nodes"][index]
            road["nodes"][index] = (x, z, height)
            legs += 1 if index in (0, len(road["nodes"]) - 1) else 2
        if legs >= 3:  # a street ends or passes through here: cut edge paint back
            width = max(road["width"] for road, _ in cluster["members"])
            junctions.append((cluster["x"], cluster["z"],
                              width / 2 + spec["junction_clearance"]))
    return junctions


def rebuild(roads, junctions, spec=street.SPEC):
    """Every slab of every road, from the shared cross-section."""
    additions = []
    for road in roads:
        path = street.smooth_path(road["nodes"], road["width"], spec)
        counts = dict.fromkeys(PARTS, 0)
        pave_pieces = street.pieces(path, road["width"], spec)
        shoulder_pieces = street.pieces(path, road["width"] + 2 * spec["shoulder_overhang"], spec)
        for index, piece in enumerate(pave_pieces):
            for part, shape_for in (("paving", street.paving), ("shoulder", street.shoulder)):
                template = road["templates"].get(part)
                if template is None:
                    continue
                centre, shape = shape_for(
                    shoulder_pieces[index] if part == "shoulder" else piece, road["width"], spec)
                additions.append((template, road["id"], part, road["names"][part], centre,
                                  shape, piece["rotation"]))
                counts[part] += 1
        template = road["templates"].get("edge")
        if template is not None:
            near_junction = [disc for disc in junctions
                             if min(math.hypot(disc[0] - node[0], disc[1] - node[1])
                                    for node in road["nodes"]) < 1.5]
            for points in street.edge_paths(path, road["width"], spec):
                for run in street.clip_path(points, near_junction):
                    for piece in street.pieces(run, spec=spec, seam_lift=False):
                        centre, shape = street.part(piece, spec["edge_width"],
                                                    spec["edge_thickness"], spec["edge_lift"])
                        additions.append((template, road["id"], "edge", road["names"]["edge"],
                                          centre, shape, piece["rotation"]))
                        counts["edge"] += 1
        road["pieces"] = counts
    return additions


def collect(entities, family):
    """One road record per contiguous run of a street family."""
    roads = []
    for n in range(1, family["count"] + 1):
        names = {part: (family[part].format(n=n) if family.get(part) else None) for part in PARTS}
        paving = find(entities, names["paving"])
        if not paving:
            continue
        templates = {}
        for part in PARTS:
            matches = find(entities, names[part]) if names.get(part) else []
            if not matches:
                continue
            templates[part] = {key: value for key, value in matches[0].items()
                               if key not in ("id", "name", "shape", "position", "rotation")}
        runs = chains([slab(entity) for entity in paving])
        for index, run in enumerate(runs):
            roads.append({
                "id": family["id"].format(n=n) + (f"-{index + 1}" if len(runs) > 1 else ""),
                "names": names,
                "templates": templates,
                "width": round(run[0]["width"], 3),
                "nodes": run_nodes(run),
            })
    return roads


def build_entity(record, serials):
    template, road_id, part, name, centre, shape, rotation = record
    key = (road_id, part)
    serials[key] = serials.get(key, 0) + 1
    entity = dict(template)
    entity["id"] = f"{road_id}-{part}-{serials[key]:03d}"
    entity["name"] = name
    entity["shape"] = shape
    entity["position"] = [round(value, 6) for value in centre]
    entity["rotation"] = [round(value, 9) + 0.0 for value in rotation]
    entity["scale"] = [1, 1, 1]
    return entity


def unify(world, spec=street.SPEC):
    entities = world["entities"]
    # Replacing our own output keeps the script repeatable.
    prefixes = tuple(family["id"].split("{")[0] for family in FAMILIES)
    entities[:] = [entity for entity in entities if not entity["id"].startswith(prefixes)]
    roads = []
    for family in FAMILIES:
        roads.extend(collect(entities, family))
    if not roads:
        raise SystemExit(
            "no street to rebuild: run this on a world that still has the original street slabs")
    replace_names = {road["names"][part] for road in roads for part in PARTS
                     if road["names"].get(part)}
    replace_names.update(BEND_DISCS)
    others = [entity for entity in entities if entity["name"] not in replace_names]
    junctions = merge_heights(roads, spec=spec)
    anchor_ends(roads, street_surfaces(others))
    serials = {}
    added = [build_entity(record, serials) for record in rebuild(roads, junctions, spec)]

    replaced = {entity["id"] for entity in entities if entity["name"] in BEND_DISCS}
    for road in roads:
        for part in PARTS:
            name = road["names"].get(part)
            if name:
                replaced.update(entity["id"] for entity in find(entities, name))
    ids = {entity["id"] for entity in entities}
    added_ids = [entity["id"] for entity in added]
    if not replaced <= ids or set(added_ids) & ids or len(set(added_ids)) != len(added_ids):
        raise SystemExit("entity ids collided")
    first = next(index for index, entity in enumerate(entities) if entity["id"] in replaced)
    entities[:] = [entity for entity in entities if entity["id"] not in replaced]
    entities[first:first] = added
    return {
        "roads": len(roads),
        "junctions": [tuple(round(value, 2) for value in disc) for disc in junctions],
        "removed": len(replaced),
        "added": len(added),
        "pieces": {road["id"]: road["pieces"] for road in roads},
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=WORLD)
    parser.add_argument("--output", type=Path, default=WORLD)
    parser.add_argument("--report", action="store_true", help="print the rebuilt network")
    args = parser.parse_args()
    world = json.loads(args.input.read_text())
    summary = unify(world)
    args.output.write_text(json.dumps(world, indent=2, ensure_ascii=False) + "\n")
    if args.report:
        print(json.dumps({key: value for key, value in summary.items() if key != "pieces"},
                         indent=2))
        for road, pieces in summary["pieces"].items():
            print(f"  {road:28s} {pieces}")


if __name__ == "__main__":
    main()
