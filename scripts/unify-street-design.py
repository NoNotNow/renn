"""Put every street in self_hunt_rebuild on one design.

Each district used to lay its own street: villages ran 11 m taupe slabs with a warm
edge line, the boulevard ran 6 m of striped blue-grey asphalt inside a stone verge,
the Kitsune avenue was 10 m wide with a gold border, the Nox avenues were 12 m, and
only the Nocturne roads used the near-black surface with a cyan edge. Where two of
them met, the junction showed two street designs side by side.

This script brings the streets already in the world onto ``street_standard``: the
standard carriageway width and apron, flat untinted-by-texture surfaces from
``street_standard.PALETTE``, and the painted edge lines at the standard offset. It
classifies by entity name, so it is repeatable: run it on a standardised world and
nothing changes.
"""
import argparse
import collections
import json
import math
from pathlib import Path

import street_standard as street

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")

# Role per name suffix, first match wins. A carriageway ends in " road", " street",
# " avenue", " crossway", " paving" or " asphalt"; the slab under it ends in
# " embankment" or " verge"; paint ends in " edge", " marker", " marking",
# " light strip" or " border".
ROLES = (
    ("shoulder", (" embankment", " verge")),
    ("edge", (" edge", " lane marker", " promenade marker", " light strip", " edge light",
              " marking", " border")),
    ("paving", (" paving", " street", " avenue", " crossway", " road", " asphalt")),
)

# Ground slabs, decorative courts and props that share the street vocabulary but are
# not part of a carriageway. A village's "• terrace" is its ground slab, which is why
# the terrace test is a suffix: "Copper Terrace" is a district and stays a street.
NOT_STREET = (
    "baked ", "meadow edge", "patterned paving", "doorstep path", "mosaic",
    "foundation", "planter", "bench", "lamp", "monument", "finial", "ridge", "lintel",
    "art frame", "soil", "cherry", "azalea",
)
NOT_STREET_SUFFIX = (" • terrace", " • ground", " • courtyard")

# Cross-sections that are not the standard one, with the shape field that runs across
# the street. Streets that are missing here are already the standard width.
WIDTHS = {
    "Boulevard • asphalt": ("width", street.STREET_WIDTH),
    "Boulevard • stone verge": ("width", street.APRON_WIDTH),
    "Kitsune Sanctuary • main avenue": ("width", street.STREET_WIDTH),
    "Kitsune Sanctuary • approach paving": ("width", street.STREET_WIDTH),
    "Kitsune Sanctuary • cross street": ("depth", street.STREET_WIDTH),
    "Nox Hollow • avenue": ("width", street.STREET_WIDTH),
    "Nox Hollow • crossway": ("depth", street.STREET_WIDTH),
    "Obsidian Foundry • avenue": ("width", street.STREET_WIDTH),
    "Obsidian Foundry • crossway": ("depth", street.STREET_WIDTH),
    "Nocturne Launch Basin • avenue": ("width", street.STREET_WIDTH),
    "Nocturne Launch Basin • crossway": ("depth", street.STREET_WIDTH),
    "Copper Terrace • approach paving": ("width", street.STREET_WIDTH),
    "Copper Terrace • east-west street": ("depth", street.STREET_WIDTH),
    "Copper Terrace • north-south street": ("width", street.STREET_WIDTH),
    "Lantern Meadow • approach paving": ("width", street.STREET_WIDTH),
    "Lantern Meadow • east-west street": ("depth", street.STREET_WIDTH),
    "Lantern Meadow • north-south street": ("width", street.STREET_WIDTH),
}

# Paint that runs along a carriageway edge, with the streets it may belong to. A
# stripe is re-laid at the standard offset from its street; paint down the middle of
# a street is left where it is.
EDGE_PAINT = {
    "Kitsune Sanctuary • avenue border": ("Kitsune Sanctuary • main avenue",
                                          "Kitsune Sanctuary • approach paving"),
    "Kitsune Sanctuary • gold road border": ("Kitsune Sanctuary • approach paving",),
    "Kitsune Sanctuary • street border": ("Kitsune Sanctuary • cross street",),
    "Avenue light strip": ("Nocturne Launch Basin • avenue", "Nox Hollow • avenue",
                           "Obsidian Foundry • avenue"),
    "Crossway light strip": ("Nocturne Launch Basin • crossway", "Nox Hollow • crossway",
                             "Obsidian Foundry • crossway"),
}


def role(name):
    lowered = name.lower()
    if any(word in lowered for word in NOT_STREET):
        return None
    if name.endswith(NOT_STREET_SUFFIX):
        return None
    for face, suffixes in ROLES:
        if name.endswith(suffixes):
            return face
    return None


def surface(world, palette=street.PALETTE):
    """Repaint every street surface. Returns how many of each were rewritten."""
    changed = collections.Counter()
    for entity in world["entities"]:
        material = entity.get("material") or {}
        face = role(entity.get("name", ""))
        if face is None or "color" not in material:
            continue
        rewritten = street.painted(material, face, palette)
        if rewritten != material:
            entity["material"] = rewritten
            changed[face] += 1
    return changed


def _multiply(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def axes(rotation):
    """A slab's local (across, along) unit vectors in world space."""
    x, y, z = rotation
    rx = [[1, 0, 0], [0, math.cos(x), -math.sin(x)], [0, math.sin(x), math.cos(x)]]
    ry = [[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]]
    rz = [[math.cos(z), -math.sin(z), 0], [math.sin(z), math.cos(z), 0], [0, 0, 1]]
    m = _multiply(_multiply(rx, ry), rz)
    return [m[i][0] for i in range(3)], [m[i][2] for i in range(3)]


def _nearest(position, slabs):
    """The slab a piece sits alongside, and where the piece sits relative to it."""
    best = None
    for slab in slabs:
        x_unit, z_unit = axes(slab.get("rotation", [0, 0, 0]))
        offset = [position[k] - slab["position"][k] for k in range(3)]
        along_x = sum(offset[k] * x_unit[k] for k in range(3))
        along_z = sum(offset[k] * z_unit[k] for k in range(3))
        if (abs(along_x) > slab["shape"]["width"] / 2 + 2.0
                or abs(along_z) > slab["shape"]["depth"] / 2 + 2.0):
            continue
        key = (abs(along_x) + abs(along_z),)
        if best is None or key < best[0]:
            best = (key, slab, x_unit, z_unit, along_x, along_z)
    return best


def widen(world):
    """Lay every non-standard cross-section out at the standard one."""
    entities = world["entities"]
    slabs = collections.defaultdict(list)
    resized = []
    for entity in entities:
        entry = WIDTHS.get(entity["name"])
        if entry is None or entity["shape"]["type"] != "box":
            continue
        field, width = entry
        if entity["shape"][field] != width:
            entity["shape"][field] = width
            resized.append(entity)
        slabs[entity["name"]].append(entity)
    moved = collections.Counter()
    for entity in entities:
        owners = EDGE_PAINT.get(entity["name"])
        if not owners:
            continue
        found = _nearest(entity["position"], [slab for name in owners for slab in slabs[name]])
        if found is None:
            continue
        _, slab, x_unit, z_unit, along_x, along_z = found
        # The short axis of the slab runs across the street; paint is offset along it.
        across, along, sideways, forwards = ((x_unit, z_unit, along_x, along_z)
                                             if slab["shape"]["width"] < slab["shape"]["depth"]
                                             else (z_unit, x_unit, along_z, along_x))
        if abs(sideways) < 0.5:
            continue
        side = 1.0 if sideways > 0 else -1.0
        entity["position"] = [round(slab["position"][k]
                                    + side * street.PAINT_OFFSET * across[k]
                                    + forwards * along[k], 6) for k in range(3)]
        moved[entity["name"]] += 1
    return {"resized": resized, "paint": dict(moved)}


def _extent(entity):
    """Half sizes of an entity's footprint and of its height, in world units."""
    shape = entity["shape"]
    scale = entity.get("scale", [1, 1, 1])
    if shape["type"] == "box":
        across, along, height = (shape["width"] * scale[0], shape["depth"] * scale[2],
                                 shape["height"] * scale[1])
    elif shape["type"] == "cylinder":
        across = along = 2 * shape["radius"] * max(scale[0], scale[2])
        height = shape["height"] * scale[1]
    else:
        across = along = 2 * scale[0]
        height = 2 * scale[1]
    return across / 2, along / 2, height / 2


def _clear(world, slabs):
    """Move whole props the widened road now runs through out to its edge.

    ``slabs`` are the carriageways laid out at the standard cross-section on this
    run; only they can have grown over something. Only entities backed by a model
    move: a character or a gate is built from parts that share a name prefix, and
    shifting one part would pull the assembly apart, so those keep their place.
    """
    moved = collections.Counter()
    for entity in world["entities"]:
        if not entity.get("model") or role(entity.get("name", "")) is not None:
            continue
        half_across, half_along, half_height = _extent(entity)
        radius = math.hypot(half_across, half_along)
        if radius > 4.0:
            continue  # ground slabs and buildings, not props
        base = entity["position"][1] - half_height
        for slab in slabs:
            top = slab["position"][1] + slab["shape"]["height"] / 2
            if base > top + 0.05:
                continue  # it stands on something above the street
            x_unit, z_unit = axes(slab.get("rotation", [0, 0, 0]))
            offset = [entity["position"][k] - slab["position"][k] for k in range(3)]
            across = sum(offset[k] * x_unit[k] for k in range(3))
            along = sum(offset[k] * z_unit[k] for k in range(3))
            if (abs(across) > slab["shape"]["width"] / 2
                    or abs(along) > slab["shape"]["depth"] / 2):
                continue
            side = 1.0 if across >= 0 else -1.0
            reach = side * (slab["shape"]["width"] / 2 + radius + 0.3)
            # The slab says where the street is; it says nothing about how high the
            # prop stands, so its own height is carried over.
            height = entity["position"][1]
            entity["position"] = [round(slab["position"][k] + reach * x_unit[k]
                                        + along * z_unit[k], 6) for k in range(3)]
            entity["position"][1] = height
            moved[entity["name"]] += 1
            break
    return moved


def design(world):
    slabs = widen(world)
    cleared = _clear(world, slabs["resized"])
    painted = surface(world)
    return {"slabs": len(slabs["resized"]), "paint": slabs["paint"],
            "cleared": dict(cleared), "surfaces": dict(painted)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=WORLD)
    parser.add_argument("--output", type=Path, default=WORLD)
    parser.add_argument("--report", action="store_true", help="print what was rewritten")
    args = parser.parse_args()
    world = json.loads(args.input.read_text())
    surface_before = {entity["id"]: json.dumps(entity.get("material"), sort_keys=True)
                      for entity in world["entities"]}
    summary = design(world)
    if args.report:
        for entity in world["entities"]:
            was = surface_before[entity["id"]]
            now = json.dumps(entity.get("material"), sort_keys=True)
            if was != now:
                print(f"  {entity['name']:52s} {was[:70]} -> {now[:70]}")
        print(json.dumps(summary, indent=2))
    args.output.write_text(json.dumps(world, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
