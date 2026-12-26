"""Add orbital station service modules to the Nocturne Launch Basin.

The three launch pads and their service towers remain intact. Each tower links
to a raised pressure module, with docking collars and deployable solar wings.
"""
import json
import math
import re
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
PREFIX = "launch_station_"
PADS = ((20, 411), (70, 411), (20, 459))

HULL = "d1dce0"
DARK = "25323e"
STEEL = "637885"
GOLD = "e9ad52"
GLASS = "174b69"
SOLAR = "244f86"
CELL = "3478ad"
LAMP = "8ae5ee"


def rgb(color):
    return [int(color[i:i+2], 16)/255 for i in (0, 2, 4)]


def rotation_to(direction):
    """Three.js XYZ Euler rotation taking local +Y onto direction."""
    x, y, z = direction
    length = math.sqrt(x*x+y*y+z*z)
    x, y, z = x/length, y/length, z/length
    azimuth = math.atan2(x, z)
    tilt = math.acos(max(-1, min(1, y)))
    c, s = math.cos(azimuth), math.sin(azimuth)
    ct, st = math.cos(tilt), math.sin(tilt)
    m13, m23, m33 = s*ct, -st, c*ct
    m12, m11 = s*st, c
    ry = math.asin(max(-1, min(1, m13)))
    if abs(m13) < .9999999:
        return (math.atan2(-m23, m33), ry, math.atan2(-m12, m11))
    return (math.atan2(s, c), ry, 0)


def make_entities():
    entities = []

    def add(name, shape, pos, color, rotation=(0, 0, 0), **material):
        entities.append({
            "id": f"{PREFIX}{len(entities):04d}", "name": f"Launch station • {name}",
            "bodyType": "static", "shape": shape,
            "position": [round(v, 5) for v in pos],
            "rotation": [round(v, 6) for v in rotation], "scale": [1, 1, 1],
            "material": {"color": rgb(color), "roughness": .65, **material},
        })

    def box(name, pos, size, color, rotation=(0, 0, 0)):
        add(name, {"type": "box", "width": size[0], "height": size[1],
                   "depth": size[2]}, pos, color, rotation)

    def cylinder(name, pos, radius, height, color, rotation=(0, 0, 0), **material):
        add(name, {"type": "cylinder", "radius": radius, "height": height},
            pos, color, rotation, **material)

    def beam(name, a, b, radius, color):
        delta = tuple(b[i]-a[i] for i in range(3))
        length = math.sqrt(sum(v*v for v in delta))
        cylinder(name, tuple((a[i]+b[i])/2 for i in range(3)), radius, length,
                 color, rotation_to(delta))

    for pad_x, pad_z in PADS:
        # Stations lie beyond the existing tower, away from the launch pad.
        x, z = pad_x+13, pad_z
        axis_z = (math.pi/2, 0, 0)
        box("foundation", (x, .36, z), (5.8, .52, 8.6), DARK)
        box("foundation rim", (x, .65, z), (5.6, .13, 8.35), GOLD)
        box("foundation deck", (x, .77, z), (5.35, .15, 8.1), STEEL)

        # Four pylons and crossed braces support the pressure vessel.
        for dx in (-1.9, 1.9):
            for dz in (-2.9, 2.9):
                cylinder("pylon socket", (x+dx, 1.05, z+dz), .48, .42, DARK)
                beam("pressure module pylon", (x+dx, 1.15, z+dz),
                     (x+dx*.78, 7.6, z+dz), .23, HULL)
        for dx in (-1.9, 1.9):
            beam("diagonal support", (x+dx, 1.4, z-2.9),
                 (x+dx*.78, 7.4, z+2.9), .12, STEEL)
            beam("diagonal support", (x+dx, 1.4, z+2.9),
                 (x+dx*.78, 7.4, z-2.9), .12, STEEL)

        # The pressure vessel has raised end bands and a darker docking face.
        cylinder("pressure vessel", (x, 9.1, z), 2.30, 7.5, HULL, axis_z,
                 metalness=.32, roughness=.38)
        for side in (-1, 1):
            cylinder("pressure band", (x, 9.1, z+side*3.35), 2.38, .32,
                     STEEL, axis_z)
            cylinder("band stripe", (x, 9.1, z+side*3.57), 2.39, .09,
                     GOLD, axis_z)
            cylinder("docking collar", (x, 9.1, z+side*4.05), 1.65, .67,
                     DARK, axis_z)
            cylinder("docking flange", (x, 9.1, z+side*4.43), 1.78, .18,
                     GOLD, axis_z)
            cylinder("docking seal", (x, 9.1, z+side*4.56), 1.48, .15,
                     STEEL, axis_z)
            cylinder("docking hatch", (x, 9.1, z+side*4.65), 1.06, .12,
                     DARK, axis_z)
            # Fasteners around the flange make the hatch readable up close.
            for j in range(8):
                a = math.tau*j/8
                cylinder("flange fastener",
                         (x+1.53*math.cos(a), 9.1+1.53*math.sin(a),
                          z+side*4.56), .105, .17, HULL, axis_z)

        # Observation windows on the rocket-facing side of the module.
        for dz in (-2.35, -.78, .78, 2.35):
            box("window frame", (x-2.20, 9.35, z+dz), (.22, 1.12, 1.22), DARK)
            box("observation glass", (x-2.33, 9.35, z+dz), (.07, .82, .93), GLASS)
            box("window header", (x-2.37, 9.91, z+dz), (.08, .08, .91), LAMP)
        box("module underside rail", (x, 6.84, z), (.48, .26, 6.8), GOLD)

        # The upper access bridge meets the pre-existing service platform.
        cylinder("upper access riser", (x, 13.1, z), 1.15, 4.2, HULL)
        cylinder("riser collar", (x, 11.5, z), 1.35, .28, GOLD)
        cylinder("access cap", (x, 15.26, z), 1.4, .26, STEEL)
        box("access deck", (x-3.85, 15.65, z), (8.0, .30, 2.0), STEEL)
        for side in (-1, 1):
            rz = z+side*.88
            box("bridge handrail", (x-3.85, 16.65, rz), (7.8, .10, .10), GOLD)
            for dx in (-7.5, -5.2, -2.9, -.6):
                box("rail stanchion", (x+dx, 16.17, rz), (.09, .96, .09), HULL)
            beam("bridge brace", (x-1, 12.25, z+side*.65),
                 (x-6.7, 15.45, z+side*.65), .14, STEEL)
        for dx in (-7, -5.5, -4, -2.5):
            box("deck tread", (x+dx, 15.82, z), (.12, .035, 1.62), DARK)

        # A rotating habitat ring gives each service module a station silhouette.
        cylinder("habitat mast", (x, 17.45, z), .36, 4.25, STEEL)
        cylinder("habitat hub", (x, 19.45, z), 1.02, .92, HULL)
        cylinder("hub rim", (x, 19.90, z), 1.14, .16, GOLD)
        cylinder("hub dome", (x, 20.10, z), .72, .30, GLASS)
        ring_radius = 4.65
        def ring_point(angle, y=19.45):
            return (x+ring_radius*math.cos(angle), y, z+ring_radius*math.sin(angle))
        for j in range(16):
            a, b = math.tau*j/16, math.tau*(j+1)/16
            beam("habitat ring section", ring_point(a), ring_point(b), .67, HULL)
            beam("ring lower rim", ring_point(a, 18.94), ring_point(b, 18.94), .16, GOLD)
            mid = (a+b)/2
            px, _, pz = ring_point(mid, 19.93)
            cylinder("ring observation light", (px, 20.02, pz), .22, .10, LAMP)
            if j % 4 == 0:
                beam("habitat spoke", (x, 19.45, z), ring_point(a), .18, STEEL)
        cylinder("antenna mast", (x, 20.95, z), .075, 1.7, STEEL)
        cylinder("antenna dish", (x, 21.67, z), .48, .13, HULL)
        cylinder("beacon light", (x, 21.82, z), .14, .20, LAMP)

        # Two solar wings extend along Z, leaving the central roads open.
        for side in (-1, 1):
            for dx in (-1.15, 1.15):
                beam("solar boom chord", (x+dx, 9.1, z+side*4.7),
                     (x+dx, 9.1, z+side*10.0), .13, STEEL)
                beam("solar boom brace", (x+dx, 9.1, z+side*4.7),
                     (x-dx, 9.1, z+side*9.5), .085, GOLD)
            center_z = z+side*12.3
            box("solar spine", (x, 9.08, center_z), (.24, .26, 6.2), STEEL)
            for row in (-1, 0, 1):
                for col in (-1, 1):
                    px, pz = x+col*1.85, center_z+row*2.15
                    box("solar panel frame", (px, 9.18, pz), (3.45, .19, 2.02), GOLD)
                    box("photovoltaic panel", (px, 9.30, pz), (3.25, .08, 1.82), SOLAR)
                    for dx in (-1.04, 0, 1.04):
                        box("solar cell strip", (px+dx, 9.35, pz), (.88, .025, 1.67), CELL)

    return entities


def update(text):
    """Replace only this generator's entities, leaving the rest untouched."""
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
    fuselages = [e.get("position", []) for e, _ in entries
                 if e.get("name") == "Rocket fuselage"]
    if not all(any(len(p) == 3 and abs(p[0]-x) < .01 and abs(p[2]-z) < .01
                   for p in fuselages) for x, z in PADS):
        raise ValueError("Expected launch basin rockets missing")
    retained = [raw for e, raw in entries if not e.get("id", "").startswith(PREFIX)]
    generated = [json.dumps(e, ensure_ascii=False, indent=2) for e in make_entities()]
    replacement = "\n" + ",\n".join(
        ["    " + raw for raw in retained] +
        ["    " + raw.replace("\n", "\n    ") for raw in generated]
    ) + "\n  "
    result = text[:start] + replacement + text[cursor:]
    json.loads(result)
    return result


if __name__ == "__main__":
    WORLD.write_text(update(WORLD.read_text()))
    print(f"Installed {len(make_entities())} launch station entities")
