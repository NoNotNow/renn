"""Install planted seating on the Crossroads mosaic.

Only the Crossroads beacon is replaced. Other world data is retained verbatim.
Run from the repository root to update the example world.
"""
import json
import math
import re
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
PREFIX = "crossroads_plaza_"
BEACON = "entity_1798236535335_9uconsy"
GUARDIAN = "crossroads-guardian"
CHERRY = "crossroads-cherry"
AZALEAS = "crossroads-azaleas"

STONE = "514651"
DARK = "302735"
GOLD = "d8ac59"
PALE = "f3d9bd"
PINK = "db759c"
ROSE = "a74777"
LEAF = "587d63"
WOOD = "925443"


def rgb(color):
    return [int(color[i:i+2], 16) / 255 for i in (0, 2, 4)]


def make_entities():
    entities = []

    def add(name, shape, pos, color, rotation=(0, 0, 0), scale=(1, 1, 1), **material):
        entities.append({
            "id": f"{PREFIX}{len(entities):04d}",
            "name": f"Crossroads plaza • {name}",
            "bodyType": "static", "shape": shape,
            "position": [round(v, 5) for v in pos],
            "rotation": [round(v, 6) for v in rotation],
            "scale": list(scale),
            "material": {"color": rgb(color), "roughness": .72, **material},
        })

    def box(name, pos, size, color, rotation=(0, 0, 0)):
        add(name, {"type": "box", "width": size[0], "height": size[1],
                   "depth": size[2]}, pos, color, rotation)

    def disc(name, pos, radius, height, color, **material):
        add(name, {"type": "cylinder", "radius": radius, "height": height},
            pos, color, **material)

    def radial(r, a, y):
        return (r*math.cos(a), y, r*math.sin(a))

    def model(name, asset, pos, shape, model_pos, size, yaw=0):
        entities.append({
            "id": f"{PREFIX}{len(entities):04d}", "name": f"Crossroads plaza • {name}",
            "bodyType": "static", "shape": shape, "position": list(pos),
            "rotation": [0, yaw, 0], "model": asset,
            "modelPosition": list(model_pos), "modelScale": [size, size, size],
        })

    # Flat stone tesserae form a radial pattern on the existing mosaic.
    for i in range(48):
        a = math.tau*i/48
        if abs(math.cos(a)) < .40 or abs(math.sin(a)) < .40:
            continue
        box("mosaic tessera", radial(5.05, a, .365), (.29, .025, .29),
            GOLD if i % 2 else ROSE, (0, math.pi/4-a, 0))

    # Plant only the four diagonal sectors. The cardinal road approaches stay open.
    for quadrant in range(4):
        a = math.pi/4 + quadrant*math.pi/2
        x, _, z = radial(9.05, a, 0)
        disc("tree planter", (x, .48, z), 1.0, .23, STONE)
        disc("planter soil", (x, .61, z), .86, .06, LEAF)
        model("flowering cherry", CHERRY, (x, 1.64, z),
              {"type": "cylinder", "radius": .20, "height": 2},
              (0, 1.019613, 0), 4.039226, quadrant*.73)

        bx, _, bz = radial(7.15, a, 0)
        # Bench local X runs along the tangent, with its back facing the tree.
        yaw = math.pi / 2 - a
        c, s = math.cos(yaw), math.sin(yaw)
        def local(dx, y, dz):
            return (bx+c*dx+s*dz, y, bz-s*dx+c*dz)
        for dx in (-.70, .70):
            box("bench foot", local(dx, .63, 0), (.17, .50, .64), DARK, (0, yaw, 0))
            box("bench back support", local(dx, 1.04, .30), (.12, .95, .12), DARK, (0, yaw, 0))
        for dz in (-.23, 0, .23):
            box("bench seat slat", local(0, .91, dz), (1.95, .13, .18), WOOD, (0, yaw, 0))
        for y in (1.23, 1.48):
            box("bench back slat", local(0, y, .30), (1.95, .18, .12), WOOD, (0, yaw, 0))

        for offset in (-math.pi/18, math.pi/18):
            b = a + offset
            lx, _, lz = radial(8.35, b, 0)
            disc("lantern base", (lx, .52, lz), .42, .30, STONE)
            disc("lantern post", (lx, 1.17, lz), .13, 1.05, DARK)
            box("lantern sill", (lx, 1.74, lz), (.65, .13, .65), GOLD)
            box("lantern paper", (lx, 2.04, lz), (.48, .52, .48), PALE)
            for dx in (-.27, .27):
                for dz in (-.27, .27):
                    box("lantern frame", (lx+dx, 2.04, lz+dz), (.07, .56, .07), DARK)
            add("lantern roof", {"type": "pyramid", "baseSize": .86, "height": .34},
                (lx, 2.48, lz), DARK)

        fx, _, fz = radial(9.75, a, 0)
        model("azalea border", AZALEAS, (fx, .355, fz),
              {"type": "box", "width": .01, "height": .01, "depth": .01},
              (0, .29082, 0), 2.82501, -a)
    # The normalized GLB retains its own porcelain, jade and bronze materials.
    # A compact collider represents the seated body; the tails extend above it.
    entities.append({
        "id": f"{PREFIX}{len(entities):04d}", "name": "Crossroads plaza • Kitsune guardian",
        "bodyType": "static", "shape": {"type": "cylinder", "radius": 0.9, "height": 2},
        "position": [0, 2.6, 0], "model": GUARDIAN,
        "modelPosition": [0, 1.263, -0.295], "modelScale": [5.2, 5.2, 5.2],
    })
    return entities


def update(text):
    """Replace our previous installation and the beacon, preserving other entries."""
    match = re.search(r'"entities"\s*:\s*\[', text)
    if not match:
        raise ValueError("Missing entities array")
    decoder = json.JSONDecoder()
    start = match.end()
    cursor = start
    entries = []
    while True:
        while text[cursor].isspace():
            cursor += 1
        if text[cursor] == "]":
            break
        begin = cursor
        entity, cursor = decoder.raw_decode(text, cursor)
        entries.append((entity, text[begin:cursor]))
        while text[cursor].isspace():
            cursor += 1
        if text[cursor] == ",":
            cursor += 1
        elif text[cursor] != "]":
            raise ValueError("Unexpected entities array")
    if not any(e.get("id") == "district_0153" for e, _ in entries):
        raise ValueError("Crossroads foundation missing")
    retained = [raw for e, raw in entries
                if e.get("id") != BEACON and not e.get("id", "").startswith(PREFIX)]
    generated = [json.dumps(e, ensure_ascii=False, indent=2) for e in make_entities()]
    def indent_generated(raw):
        return "    " + raw.replace("\n", "\n    ")
    replacement = "\n" + ",\n".join(
        ["    " + raw for raw in retained] + [indent_generated(raw) for raw in generated]
    ) + "\n  "
    result = text[:start] + replacement + text[cursor:]
    assets = json.loads(result)["assets"]
    for asset_id in (GUARDIAN, CHERRY, AZALEAS):
        model_asset = {"type": "model", "path": f"assets/{asset_id}.glb"}
        if asset_id in assets and assets[asset_id] != model_asset:
            raise ValueError("Plaza asset ID already belongs to another asset")
        if asset_id not in assets:
            marker = '  "assets": {'
            if marker not in result:
                raise ValueError("Missing assets section")
            asset = json.dumps(model_asset, indent=2).replace("\n", "\n    ")
            result = result.replace(marker, marker + '\n    "' + asset_id + '": ' + asset + ',', 1)
    json.loads(result)
    return result


if __name__ == "__main__":
    WORLD.write_text(update(WORLD.read_text()))
    print(f"Installed {len(make_entities())} Crossroads plaza entities")
