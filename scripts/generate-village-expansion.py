"""Append drivable villages using the remaining animal, creature, alien and culture artwork."""
import json
import math
import random
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
MANIFEST = Path(__file__).with_name("kitsune-expansion-districts.json")
PREFIX = "village_expansion_"
districts = json.loads(MANIFEST.read_text())
next(d for d in districts if d["id"] == "astral")["assets"].append("alien_sky_dome")
rng = random.Random(73291)
entities = []


def add(name, shape, p, color, rotation=(0, 0, 0), scale=(1, 1, 1), texture=None):
    color = color.lstrip("#")
    mat = {"color": [int(color[i:i+2], 16)/255 for i in (0, 2, 4)], "roughness": 0.8}
    if texture:
        mat.update(color=[1, 1, 1], map=texture)
    entities.append({"id": f"{PREFIX}{len(entities):05d}", "name": name, "bodyType": "static",
                     "shape": shape, "position": list(p), "rotation": list(rotation),
                     "scale": list(scale), "material": mat})


def box(name, p, size, color, rotation=(0, 0, 0), texture=None):
    add(name, dict(type="box", width=size[0], height=size[1], depth=size[2]),
        p, color, rotation, texture=texture)


def pyramid(name, p, base, height, color, yaw=0):
    add(name, dict(type="pyramid", baseSize=base, height=height), p, color, (0, yaw, 0))


def cylinder(name, p, radius, height, color):
    add(name, dict(type="cylinder", radius=radius, height=height), p, color)


def oval(name, p, scale, color):
    add(name, dict(type="sphere", radius=1), p, color, scale=scale)


def road_rotation(dx, dz, dy):
    # Convert yaw * pitch to Three.js XYZ Euler angles.
    yaw = math.atan2(dx, dz)
    pitch = -math.atan2(dy, math.hypot(dx, dz))
    sy, cy = math.sin(yaw/2), math.cos(yaw/2)
    sx, cx = math.sin(pitch/2), math.cos(pitch/2)
    x, y, z, w = cy*sx, sy*cx, -sy*sx, cy*cx
    return (math.atan2(2*(w*x-y*z), 1-2*(x*x+y*y)),
            math.asin(max(-1, min(1, 2*(w*y+z*x)))),
            math.atan2(2*(w*z-x*y), 1-2*(y*y+z*z)))


def road_segment(a, b, name):
    x0, z0, y0 = a
    x1, z1, y1 = b
    dx, dz, dy = x1-x0, z1-z0, y1-y0
    dist = math.hypot(dx, dz)
    rot = road_rotation(dx, dz, dy)
    length = math.hypot(dist, dy) + 0.12
    x, z, y = (x0+x1)/2, (z0+z1)/2, (y0+y1)/2
    # Deep shoulders fill the space below raised road sections.
    box(name + " • embankment", (x, y-1.6, z), (15, 3, length), "76694e", rot)
    box(name + " • paving", (x, y-0.09, z), (11, 0.18, length), "514c47", rot)
    nx, nz = dz/dist, -dx/dist
    for side in (-1, 1):
        box(name + " • edge", (x+side*nx*5.2, y+0.012, z+side*nz*5.2),
            (0.18, 0.025, length-0.15), "d9bc79", rot)


centers = [tuple(d["center"]) for d in districts]


def gateway(center, toward):
    x, z = center
    dx, dz = toward[0]-x, toward[1]-z
    if abs(dx) > abs(dz):
        return x + math.copysign(47, dx), z
    return x, z + math.copysign(47, dz)


by_id = {d["id"]: tuple(d["center"]) for d in districts}
links = [
    ((-58, 0), by_id["ochre"], False, True),
    (by_id["ochre"], by_id["sunstone"], True, True),
    (by_id["sunstone"], by_id["savannah"], True, True),
    (by_id["savannah"], by_id["highlands"], True, True),
    (by_id["highlands"], by_id["jade"], True, True),
    (by_id["jade"], by_id["boreal"], True, True),
    (by_id["boreal"], by_id["tidal"], True, True),
    (by_id["tidal"], by_id["astral"], True, True),
    (by_id["astral"], by_id["ochre"], True, True),
    ((58, 0), by_id["boreal"], False, True),
    ((0, 57), by_id["astral"], False, True),
]
road_paths = []
for number, (a, b, gate_a, gate_b) in enumerate(links):
    start = gateway(a, b) if gate_a else a
    end = gateway(b, a) if gate_b else b
    road_paths.append((start, end))

    def outward(center, gate):
        dx, dz = gate[0]-center[0], gate[1]-center[1]
        length = math.hypot(dx, dz)
        return gate[0]+12*dx/length, gate[1]+12*dz/length

    # Approach each village along its street axis, with a paved turning pad
    # at the bend. This keeps the entry clear of the houses and terrace edge.
    route = [start]
    if gate_a:
        route.append(outward(a, start))
    else:
        # Continue the existing boulevard along its axis before turning.
        sx, sz = start
        route.append((sx + (12 if sx > 0 else -12 if sx < 0 else 0),
                      sz + (12 if sx == 0 else 0)))
    if gate_b:
        route.append(outward(b, end))
    route.append(end)
    lengths = [math.dist(p, q) for p, q in zip(route, route[1:])]
    distance = sum(lengths)
    rise = min(2.2, distance*0.022)
    traveled = 0
    for leg, (p, q, length) in enumerate(zip(route, route[1:], lengths)):
        count = max(1, math.ceil(length/20))
        pts = []
        for i in range(count+1):
            t = i/count
            progress = (traveled+length*t)/distance
            pts.append((p[0]+(q[0]-p[0])*t, p[1]+(q[1]-p[1])*t,
                        0.15+rise*math.sin(math.pi*progress)**2))
        for u, v in zip(pts, pts[1:]):
            road_segment(u, v, f"Country road {number+1}")
        if leg < len(lengths)-1:
            # Bends are not built here: scripts/unify-street-network.py reads these
            # slabs back as a centreline and lays tangent arcs through street_standard.
            x, z, y = pts[-1]
            cylinder("Road bend shoulder", (x, y-1.6, z), 8, 3, "76694e")
            cylinder("Road bend paving", (x, y-0.045, z), 5.65, 0.12, "514c47")
        traveled += length


def house(name, x, z, facing, palette, style, art):
    wall, roof, accent, _ = palette
    yaw = 0 if facing > 0 else math.pi
    def local(label, p, size, col, texture=None):
        dx, y, dz = p
        c, s = math.cos(yaw), math.sin(yaw)
        box(name+" • "+label, (x+c*dx+s*dz, y, z-s*dx+c*dz), size, col, (0, yaw, 0), texture)
    local("foundation", (0, 0.25, 0), (9.5, 0.5, 8), roof)
    local("walls", (0, 2.85, 0), (8.5, 4.7, 7), wall)
    local("door", (0, 1.7, 3.55), (1.45, 2.5, 0.16), roof)
    local("lintel", (0, 4.95, 0), (9, 0.24, 7.5), accent)
    for i, dx in enumerate((-2.65, 2.65)):
        local("art frame", (dx, 3.1, 3.55), (2.65, 2.65, 0.2), accent)
        local("art panel", (dx, 3.1, 3.69), (2.4, 2.4, 0.1), wall, art[i])
    if style in ("sunstone", "highlands", "astral"):
        local("roof base", (0, 5.3, 0), (10, 0.42, 8.5), roof)
        local("roof tier", (0, 5.75, 0), (8, 0.48, 6.8), roof)
        pyramid(name+" • roof crown", (x, 6.6, z), 6.5, 2, roof, math.pi/4)
    elif style == "tidal":
        local("roof base", (0, 5.35, 0), (10, 0.45, 8.5), roof)
        oval(name+" • dome", (x, 5.7, z), (3.4, 1.8, 2.8), roof)
        cylinder(name+" • finial", (x, 7.5, z), 0.22, 0.7, accent)
    else:
        local("roof eaves", (0, 5.35, 0), (10, 0.45, 8.5), roof)
        local("roof tier", (0, 5.8, 0), (8.5, 0.5, 6.9), roof)
        local("roof upper", (0, 6.25, 0), (6.7, 0.45, 5.2), roof)
        local("ridge", (0, 6.55, 0), (7.2, 0.2, 0.55), accent)


for district in districts:
    name, style = district["name"], district["id"]
    x, z = district["center"]
    palette = district["palette"]
    wall, roof, accent, ground = palette
    art = district["assets"]
    # Rounded outer plots soften the transition from village to countryside.
    cylinder(name+" • meadow edge", (x, 0.006, z), 64, 0.035, ground)
    box(name+" • terrace", (x, 0.025, z), (94, 0.05, 94), ground)
    # Street surface colours here are placeholders: scripts/unify-street-design.py
    # repaints them onto street_standard.PALETTE.
    box(name+" • east west street", (x, 0.09, z), (94, 0.12, 11), "514c47")
    box(name+" • north south street", (x, 0.095, z), (11, 0.12, 94), "514c47")
    for off in (-5.25, 5.25):
        # Break borders at the intersection to keep the crossing clear.
        for sign in (-1, 1):
            box(name+" • street edge", (x+off, 0.16, z+sign*26), (0.15, 0.03, 41), accent)
            box(name+" • street edge", (x+sign*26, 0.16, z+off), (41, 0.03, 0.15), accent)
    for n, (dx, dz) in enumerate((dx, dz) for dz in (-22, 22) for dx in (-34, -19, 19, 34)):
        panels = [art[(2*n+i) % len(art)] for i in (0, 1)]
        house(name+" house", x+dx, z+dz, 1 if dz < 0 else -1, palette, style, panels)
        box(name+" • doorstep path", (x+dx, 0.073, z+math.copysign(11.9, dz)),
            (2.5, 0.045, 13.5), "aa9272")
        # Small planted courts behind the houses keep the street open.
        for tree_dx in (-2.4, 2.4):
            tx, tz = x+dx+tree_dx, z+math.copysign(31.5, dz)
            cylinder(name+" • garden pot", (tx, 0.35, tz), 0.63, 0.6, roof)
            oval(name+" • garden shrub", (tx, 1.05, tz), (0.78, 0.75, 0.78), "58764d")
    for dx in (-9, 9):
        for dz in (-8, 8):
            cylinder(name+" • lamp foot", (x+dx, 0.22, z+dz), 0.42, 0.4, roof)
            cylinder(name+" • lamp post", (x+dx, 1.5, z+dz), 0.12, 2.4, roof)
            box(name+" • lamp glass", (x+dx, 2.7, z+dz), (0.65, 0.75, 0.65), accent)
            pyramid(name+" • lamp cap", (x+dx, 3.2, z+dz), 0.95, 0.4, roof)
    # A gallery marker stands outside both road corridors.
    px, pz = x+11, z+12
    cylinder(name+" • monument base", (px, 0.3, pz), 2.2, 0.55, roof)
    box(name+" • monument frame", (px, 2.8, pz), (4.1, 4.1, 0.4), accent)
    box(name+" • monument artwork", (px, 2.8, pz+0.25), (3.7, 3.7, 0.12), wall, texture=art[-1])
    pyramid(name+" • monument cap", (px, 5.2, pz), 4.5, 0.7, roof, math.pi/4)


def segment_distance(x, z, a, b):
    dx, dz = b[0]-a[0], b[1]-a[1]
    t = max(0, min(1, ((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz)))
    return math.hypot(x-a[0]-t*dx, z-a[1]-t*dz)


def clear(x, z, radius):
    return (all(math.hypot(x-cx, z-cz) > 66+radius for cx, cz in centers)
            and all(segment_distance(x, z, a, b) > 9+radius for a, b in road_paths)
            and not (-145-radius < x < 145+radius and -245-radius < z < 80+radius))


# Rounded hills and groves sit beyond the road shoulders and village lots.
for cx, cz in centers:
    for _ in range(14):
        angle = rng.uniform(0, math.tau)
        distance = rng.uniform(70, 105)
        x, z = cx+math.cos(angle)*distance, cz+math.sin(angle)*distance
        radius = rng.uniform(7, 14)
        if clear(x, z, radius):
            h = rng.uniform(2.5, 5)
            oval("Country • rolling hill", (x, -h*0.55, z), (radius, h, radius*0.85), "68734d")
    # Tree spots and sizes here are placeholders: scripts/scatter-forests.py scatters
    # them and plants them on the ground they stand on.
    for _ in range(24):
        angle = rng.uniform(0, math.tau)
        distance = rng.uniform(64, 100)
        x, z = cx+math.cos(angle)*distance, cz+math.sin(angle)*distance
        if clear(x, z, 2.5):
            cylinder("Country • tree trunk", (x, 0.9, z), 0.24, 1.8, "614738")
            pyramid("Country • tree canopy", (x, 2.8, z), 3.5, 3.8, rng.choice(("476448", "526d48", "62794f")),
                    rng.uniform(0, math.pi/2))


def update(text):
    world = json.loads(text)
    if any(e["id"].startswith(PREFIX) for e in world["entities"]):
        raise ValueError("Expansion already exists")
    maps = {e["material"]["map"] for e in entities if "map" in e["material"]}
    missing = maps - set(world["assets"])
    if missing:
        raise ValueError(f"Missing assets: {missing}")
    marker = '\n  ],\n  "scripts":'
    if marker not in text:
        raise ValueError("Unexpected world formatting")
    addition = ",\n" + ",\n".join(
        "\n".join("    "+line for line in json.dumps(e, ensure_ascii=False, indent=2).splitlines())
        for e in entities)
    return text.replace(marker, addition+marker, 1)


if __name__ == "__main__":
    WORLD.write_text(update(WORLD.read_text()))
    print(f"Added {len(entities)} entities across {len(districts)} villages")
