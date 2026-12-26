"""Scatter the forests and plant every tree on the ground it stands on.

The generator that laid the Kitsune cedar grove walked a lattice — five columns
across the village, a row every nine metres along it — and every other forest was
laid at ground level whatever it grew on, so cedars stand in ranks and the ones
over a ridge or a rolling hill come out half buried in the slope.

This script works from the trees already in the world: each forest tree moves to a
jittered spot inside the nine-metre cell it already sits in, its size and its
turn vary with its id, and its base is planted on the highest ground surface at its
new position. Cell and id are stable, so running it twice changes nothing. Garden
trees, which are placed deliberately in their beds, keep their spot and only get
their base planted.
"""
import argparse
import collections
import json
import math
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")

# Forests big enough to read as rows: they scatter within their cell and vary in
# size. Nominal height is the height every tree in the group was generated with.
FORESTS = {
    "Kitsune terrain • cedar 3D tree": {"cell": 9.0, "height": None},
    "Country • tree 3D tree": {"cell": 9.0, "height": 4.7},
    "Wolfwood • 3D tree": {"cell": 9.0, "height": 6.1},
}

# The mossy floor under the Kitsune grove was laid as separated discs on a 17 m
# lattice, which reads as polka dots. They scatter in their cell and grow until
# neighbours overlap, so the grove stands on one ragged floor instead of dots.
FLOORS = {
    "Kitsune terrain • mossy forest floor": {"cell": 17.0, "radius": (15.0, 18.0)},
}

# Everything that can be stood on, by the role word at the end of the entity name
# ("Boreal Crossing • terrace" is ground, "Lantern Meadow • garden tree" is not).
GROUND = ("rolling hill", "wooded ridge", "distant foothill", "mossy forest floor",
          "meadow edge", "terrace", "district terrace", "meadow", "garden lawn",
          "gravel bed", "forest path", "plaza base", "inner floor", "foundation")
SINK = 0.15


def _unit(seed):
    """Deterministic value in [0, 1) for a seed tuple."""
    state = 2166136261
    for value in seed:
        state = (state ^ (value & 0xFFFFFFFF)) * 16777619 & 0xFFFFFFFF
    state ^= state >> 13
    state = state * 1274126177 & 0xFFFFFFFF
    return ((state ^ (state >> 16)) & 0xFFFFFF) / 0x1000000


def _hash_id(entity_id):
    state = 0x811C9DC5
    for char in entity_id:
        state = (state ^ ord(char)) * 16777619 & 0xFFFFFFFF
    return state


def grounds(entities):
    """Terrain surfaces as (kind, position, yaw, a, b, c)."""
    out = []
    for entity in entities:
        if entity.get("model"):
            continue  # a tree or a prop stands on the ground, it is not the ground
        if entity.get("name", "").split(" • ")[-1] not in GROUND:
            continue
        shape, scale, position = entity["shape"], entity.get("scale", [1, 1, 1]), entity["position"]
        yaw = entity.get("rotation", [0, 0, 0])[1]
        if shape["type"] == "sphere":
            out.append(("dome", position, yaw, shape["radius"] * scale[0],
                        shape["radius"] * scale[1], shape["radius"] * scale[2]))
        elif shape["type"] == "cylinder":
            out.append(("disc", position, yaw, shape["radius"] * max(scale[0], scale[2]),
                        shape["height"] * scale[1], 0.0))
        elif shape["type"] == "box":
            out.append(("slab", position, yaw, shape["width"] * scale[0] / 2,
                        shape["height"] * scale[1] / 2, shape["depth"] * scale[2] / 2))
        elif shape["type"] == "pyramid":
            out.append(("peak", position, yaw, shape["baseSize"] * max(scale[0], scale[2]) / 2,
                        shape["height"] * scale[1], 0.0))
    return out


def height_at(surfaces, x, z):
    """Highest ground surface under (x, z); 0 is the world's base plane."""
    highest = 0.0
    for kind, position, yaw, a, b, c in surfaces:
        dx, dz = x - position[0], z - position[2]
        cos, sin = math.cos(yaw), math.sin(yaw)
        u, v = dx * cos - dz * sin, dx * sin + dz * cos
        if kind == "dome":
            if a <= 0 or c <= 0:
                continue
            r = (u / a) ** 2 + (v / c) ** 2
            if r < 1:
                highest = max(highest, position[1] + b * math.sqrt(1 - r))
        elif kind == "disc":
            if u * u + v * v < a * a:
                highest = max(highest, position[1] + b)
        elif kind == "slab":
            if abs(u) < a and abs(v) < c:
                highest = max(highest, position[1] + b)
        elif kind == "peak":
            if a > 0 and abs(u) < a and abs(v) < a:
                highest = max(highest, position[1] - b / 2 + b * (1 - max(abs(u), abs(v)) / a))
    return highest


def blocks(entities):
    """Carriageways and water: a tree scattered into one of these has to move again."""
    out = []
    for entity in entities:
        name = entity.get("name", "")
        tail = name.split(" • ")[-1]
        paved = tail in ("paving", "road", "asphalt", "street", "avenue", "crossway",
                         "approach paving", "promenade paving", "cross street",
                         "east west street", "north south street")
        wet = any(word in name.lower() for word in ("river", "shallow water", "water"))
        if not (paved or wet) or entity["shape"]["type"] != "box":
            continue
        scale = entity.get("scale", [1, 1, 1])
        out.append((entity["position"], entity.get("rotation", [0, 0, 0])[1],
                    entity["shape"]["width"] * scale[0] / 2,
                    entity["shape"]["depth"] * scale[2] / 2))
    return out


def _blocked(x, z, blockers, margin=1.2):
    for position, yaw, half_w, half_d in blockers:
        dx, dz = x - position[0], z - position[2]
        cos, sin = math.cos(yaw), math.sin(yaw)
        if (abs(dx * cos - dz * sin) < half_w + margin
                and abs(dx * sin + dz * cos) < half_d + margin):
            return True
    return False


def _scatter(cells, cell, blockers):
    """Give every tree of one forest a jittered spot inside its own cell."""
    for (cx, cz), group in cells.items():
        group.sort(key=lambda entity: entity["id"])
        count = len(group)
        corner = (cx, cz)
        phase = _unit((*corner, 7)) * math.tau
        reach = cell / 2 - 1.7
        for rank, entity in enumerate(group):
            for attempt in range(10):
                if count == 1:
                    radius = reach * math.sqrt(_unit((*corner, 1 + 3 * attempt)))
                    angle = _unit((*corner, 2 + 3 * attempt)) * math.tau
                else:
                    # Trees sharing a cell go on a small ring so they stay apart.
                    radius = reach * 0.8
                    angle = phase + math.tau * (rank + attempt) / count
                x = (cx + 0.5) * cell + math.cos(angle) * radius
                z = (cz + 0.5) * cell + math.sin(angle) * radius
                if not _blocked(x, z, blockers):
                    entity["position"][0] = round(x, 6)
                    entity["position"][2] = round(z, 6)
                    break


def forest(world):
    entities = world["entities"]
    blockers = blocks(entities)
    trees = [entity for entity in entities
             if entity.get("model") and "tree" in entity.get("name", "").lower()]
    for name, rule in FORESTS.items():
        cell = rule["cell"]
        cells = collections.defaultdict(list)
        for entity in trees:
            if entity["name"] != name:
                continue
            cells[(int(math.floor(entity["position"][0] / cell)),
                   int(math.floor(entity["position"][2] / cell)))].append(entity)
        _scatter(cells, cell, blockers)

    for name, rule in FLOORS.items():
        cell = rule["cell"]
        cells = collections.defaultdict(list)
        for entity in entities:
            if entity["name"] != name:
                continue
            cells[(int(math.floor(entity["position"][0] / cell)),
                   int(math.floor(entity["position"][2] / cell)))].append(entity)
        _scatter(cells, cell, ())
        low, high = rule["radius"]
        for entity in entities:
            if entity["name"] == name:
                entity["shape"]["radius"] = round(low + (high - low) * _unit((_hash_id(entity["id"]), 8)), 4)

    surfaces = grounds(entities)
    planted = collections.Counter()
    for entity in trees:
        name = entity["name"]
        seed = _hash_id(entity["id"])
        rule = FORESTS.get(name)
        height = entity["modelScale"][1]
        if rule and rule["height"]:
            height = rule["height"] * (0.78 + 0.44 * _unit((seed, 3)))
            entity["modelScale"] = [round(height * (0.88 + 0.24 * _unit((seed, 4))), 4),
                                    round(height, 4),
                                    round(height * (0.88 + 0.24 * _unit((seed, 5))), 4)]
        if rule:
            entity["rotation"] = [0, round(_unit((seed, 6)) * math.tau, 6), 0]
        ground = height_at(surfaces, entity["position"][0], entity["position"][2])
        lift = entity.get("modelPosition", [0, 0, 0])[1]
        entity["position"][1] = round(ground + SINK + height / 2 - lift, 6)
        planted[name] += 1
    return {"trees": dict(planted), "ground": len(surfaces)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=WORLD)
    parser.add_argument("--output", type=Path, default=WORLD)
    parser.add_argument("--report", action="store_true", help="print what was planted")
    args = parser.parse_args()
    world = json.loads(args.input.read_text())
    summary = forest(world)
    if args.report:
        print(json.dumps(summary, indent=2))
    args.output.write_text(json.dumps(world, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
