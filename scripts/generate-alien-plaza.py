"""Detail the three Nox Hollow exhibits with botanical walkways and lighting.

The archive quadrant stays untouched for its separate garden installation.
"""
import json
import math
import re
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
PREFIX = "nox_exhibit_garden_"
# X, Z, existing dais radius, directions of the two road approaches.
SITES = (
    (-485, -299, 9.0, ((1, 0), (0, 1))),
    (-436, -298, 6.5, ((-1, 0), (0, 1))),
    (-485, -252, 8.0, ((1, 0), (0, -1))),
)

SLATE = "283347"
EDGE = "43566a"
TEAL = "51c6c3"
LIME = "a6d9a1"
VIOLET = "a278d6"
PEARL = "d2b7ed"
STEM = "427b76"
GOLD = "d6ac6f"


def rgb(value):
    return [int(value[i:i+2], 16)/255 for i in (0, 2, 4)]


def rotation_to(direction):
    """Three.js XYZ Euler rotation taking local +Y onto direction."""
    x, y, z = direction
    n = math.sqrt(x*x+y*y+z*z)
    x, y, z = x/n, y/n, z/n
    az = math.atan2(x, z)
    tilt = math.acos(max(-1, min(1, y)))
    c, s = math.cos(az), math.sin(az)
    ct, st = math.cos(tilt), math.sin(tilt)
    m13, m23, m33 = s*ct, -st, c*ct
    m12, m11 = s*st, c
    ry = math.asin(max(-1, min(1, m13)))
    if abs(m13) < .9999999:
        return (math.atan2(-m23, m33), ry, math.atan2(-m12, m11))
    return (math.atan2(s, c), ry, 0)


def make_entities():
    entities = []

    def add(name, shape, pos, color, rotation=(0, 0, 0), scale=(1, 1, 1)):
        entities.append({
            "id": f"{PREFIX}{len(entities):04d}", "name": f"Nox garden • {name}",
            "bodyType": "static", "shape": shape,
            "position": [round(v, 5) for v in pos],
            "rotation": [round(v, 6) for v in rotation], "scale": list(scale),
            "material": {"color": rgb(color), "roughness": .62},
        })

    def box(name, pos, size, color, yaw=0):
        add(name, {"type": "box", "width": size[0], "height": size[1],
                   "depth": size[2]}, pos, color, (0, yaw, 0))

    def disc(name, pos, radius, height, color):
        add(name, {"type": "cylinder", "radius": radius, "height": height}, pos, color)

    def oval(name, pos, scale, color, rotation=(0, 0, 0)):
        add(name, {"type": "sphere", "radius": 1}, pos, color, rotation, scale)

    def stem(name, p, q, radius, color):
        direction = tuple(q[i]-p[i] for i in range(3))
        length = math.sqrt(sum(v*v for v in direction))
        add(name, {"type": "cylinder", "radius": radius, "height": length},
            tuple((p[i]+q[i])/2 for i in range(3)), color, rotation_to(direction))

    def radial(cx, cz, r, a, y):
        return (cx+r*math.cos(a), y, cz+r*math.sin(a))

    for cx, cz, radius, approaches in SITES:
        # A low ring of individual paving stones leaves the original dais clear.
        inner = radius+.38
        count = 24
        for i in range(count):
            a = math.tau*i/count
            yaw = math.pi/2-a
            r = inner+.64
            box("dais surround", radial(cx, cz, r, a, .215),
                (math.tau*r/count*.86, .13, 1.05), EDGE if i % 2 else SLATE, yaw)
            box("dais light tile", radial(cx, cz, inner-.12, a, .27),
                (.52, .10, .16), TEAL if i % 3 else VIOLET, yaw)

        # The outer promenade surrounds the exhibit without crossing the roads.
        for i in range(32):
            a = math.tau*i/32
            yaw = math.pi/2-a
            # Street surface colours here are placeholders: scripts/unify-street-design.py
            # repaints them onto street_standard.PALETTE.
            box("promenade paving", radial(cx, cz, 12.0, a, .205),
                (2.03, .14, 1.55), EDGE if i % 2 else SLATE, yaw)
            if i % 2 == 0:
                box("promenade marker", radial(cx, cz, 13.1, a, .23),
                    (.70, .12, .17), TEAL, yaw)

        # Connect the promenade to each road edge with a flush paved approach.
        for dx, dz in approaches:
            road_distance = (abs(-460-cx) if dx else abs(-275-cz))
            end = road_distance-6.15
            length = end-13.0
            yaw = math.atan2(dx, dz)
            mx, mz = cx+dx*(13+length/2), cz+dz*(13+length/2)
            box("approach paving", (mx, .205, mz), (2.55, .14, length), SLATE, yaw)
            for sign in (-1, 1):
                box("approach edge light",
                    (mx+sign*dz*1.12, .285, mz-sign*dx*1.12),
                    (.12, .06, length-.16), TEAL, yaw)

        # Small sculptural plants frame the exhibit and preserve the sight lines.
        for i in range(4):
            a = math.pi/4+i*math.pi/2
            x, _, z = radial(cx, cz, 15.1, a, 0)
            disc("garden planter", (x, .28, z), 1.12, .30, EDGE)
            disc("planter rim", (x, .45, z), 1.04, .08, GOLD)
            disc("plant bed", (x, .51, z), .91, .08, STEM)
            entities.append({
                "id": f"{PREFIX}{len(entities):04d}", "name": "Nox garden • living bloom",
                "bodyType": "static", "shape": {"type": "cylinder", "radius": .12, "height": .4},
                "position": [round(x, 5), .75, round(z, 5)],
                "rotation": [0, round(a, 6), 0], "model": "nox_bloom",
                "modelPosition": [0, 1.42612, 0],
                "modelScale": [3.25247, 3.25247, 3.25247],
            })

        # Seating on the two sides away from the road approaches.
        for dx, dz in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            if (dx, dz) in approaches:
                continue
            x, z = cx+dx*14.9, cz+dz*14.9
            yaw = math.atan2(dx, dz)
            tx, tz = math.cos(yaw), -math.sin(yaw)
            for s in (-.72, .72):
                box("seat support", (x+tx*s, .48, z+tz*s), (.24, .45, .72), EDGE, yaw)
            for s in (-.24, 0, .24):
                box("seat slat", (x+dx*s, .75, z+dz*s),
                    (2.05, .14, .19), GOLD if s == 0 else STEM, yaw)

    # Discontinuous roadside lights preserve exhibit entrances and intersections.
    for side in (-1, 1):
        for offset in range(-39, 40, 4):
            if abs(offset) < 11:
                continue
            # Along the avenue, omit the exhibit access on its respective side.
            z = -275+offset
            if all(abs(z-site[1]) > 3.2 for site in SITES
                   if (site[0]+460)*side > 0):
                box("avenue edge light", (-460+side*6.65, .20, z),
                    (.22, .10, 1.75), TEAL if offset % 3 else VIOLET)
            # Along the crossway, leave the same gaps for pedestrians.
            x = -460+offset
            if all(abs(x-site[0]) > 3.2 for site in SITES
                   if (site[1]+275)*side > 0):
                box("crossway edge light", (x, .20, -275+side*6.65),
                    (1.75, .10, .22), TEAL if offset % 3 else VIOLET)
    return entities


def update(text):
    """Replace only this installation; retain all characters and archive slabs."""
    match = re.search(r'"entities"\s*:\s*\[', text)
    if not match:
        raise ValueError("Missing entities array")
    decoder = json.JSONDecoder()
    start = cursor = match.end()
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
    ids = {e.get("id") for e, _ in entries}
    if not {"nocturne_district_00206", "nocturne_district_00263",
            "nocturne_district_00307"}.issubset(ids):
        raise ValueError("Nox Hollow exhibits missing")
    retained = [raw for e, raw in entries if not e.get("id", "").startswith(PREFIX)]
    generated = [json.dumps(e, ensure_ascii=False, indent=2) for e in make_entities()]
    replacement = "\n" + ",\n".join(
        ["    " + raw for raw in retained] +
        ["    " + raw.replace("\n", "\n    ") for raw in generated]
    ) + "\n  "
    result = text[:start] + replacement + text[cursor:]
    asset = {"type": "model", "path": "assets/nox-bloom.glb"}
    assets = json.loads(result)["assets"]
    if "nox_bloom" in assets and assets["nox_bloom"] != asset:
        raise ValueError("Bloom asset ID already in use")
    if "nox_bloom" not in assets:
        marker = '  "assets": {'
        entry = json.dumps(asset, indent=2).replace("\n", "\n    ")
        result = result.replace(marker, marker + '\n    "nox_bloom": ' + entry + ',', 1)
    json.loads(result)
    return result


if __name__ == "__main__":
    WORLD.write_text(update(WORLD.read_text()))
    print(f"Installed {len(make_entities())} Nox garden entities")
