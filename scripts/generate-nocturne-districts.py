"""Append three dark science-fiction districts to the example world."""
import json
import math
import random
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
PREFIX = "nocturne_district_"
entities = []
rng = random.Random(337)
basalt = "10121f"
rock = "202338"
metal = "33384a"
steel = "657083"
black = "0b0e18"
violet = "ad75e2"
cyan = "51e3d5"
amber = "f2ae54"
red = "c64e42"
white = "c6d5dc"


def add(name, shape, p, color, rotation=(0, 0, 0), scale=(1, 1, 1), texture=None, model=None):
    color = color.lstrip("#")
    mat = {"color": [int(color[i:i+2], 16)/255 for i in (0, 2, 4)], "roughness": 0.6}
    if texture:
        mat.update(color=[1, 1, 1], map=texture)
    entity = {"id": f"{PREFIX}{len(entities):05d}", "name": name, "bodyType": "static",
              "shape": shape, "position": list(p), "rotation": list(rotation),
              "scale": list(scale), "material": mat}
    if model:
        entity.pop("material")
        entity.update(model=model, modelScale=list(scale), scale=[1, 1, 1])
    entities.append(entity)


def box(n, p, size, c, rot=(0, 0, 0), texture=None):
    add(n, dict(type="box", width=size[0], height=size[1], depth=size[2]), p, c, rot, texture=texture)


def cyl(n, p, r, h, c, rot=(0, 0, 0)):
    add(n, dict(type="cylinder", radius=r, height=h), p, c, rot)


def cone(n, p, r, h, c, rot=(0, 0, 0)):
    add(n, dict(type="cone", radius=r, height=h), p, c, rot)


def oval(n, p, size, c, rot=(0, 0, 0)):
    add(n, dict(type="sphere", radius=1), p, c, rot, size)


def euler(x, y, z, w):
    return (math.atan2(2*(w*x-y*z), 1-2*(x*x+y*y)),
            math.asin(max(-1, min(1, 2*(w*y+z*x)))),
            math.atan2(2*(w*z-x*y), 1-2*(y*y+z*z)))


def tube(n, a, b, r, c):
    dx, dy, dz = (b[i]-a[i] for i in range(3))
    length = math.hypot(dx, dy, dz)
    vx, vy, vz = dx/length, dy/length, dz/length
    q = (vz, 0, -vx, 1+vy)
    norm = math.hypot(*q)
    rot = euler(*(v/norm for v in q)) if norm > 1e-8 else (math.pi, 0, 0)
    cyl(n, tuple((a[i]+b[i])/2 for i in range(3)), r, length, c, rot)


def model_shard(x, z, asset):
    cyl("Relic pedestal", (x, 0.45, z), 2.2, 0.9, metal)
    add("Recovered alloy fragment", dict(type="box", width=4, height=4, depth=4),
        (x, 2.7, z), steel, scale=(4, 4, 4), model=asset)


def robot(x, z, accent):
    def p(dx, y, dz=0):
        return (x+dx, y, z+dz)
    cyl("Sentinel plinth", p(0, 0.3), 5, 0.6, rock)
    for side in (-1, 1):
        dx = side*1.35
        box("Sentinel foot", p(dx, 0.95, 0.55), (1.8, 0.85, 3.2), metal)
        tube("Sentinel shin", p(dx, 1.4), p(dx, 4.1), 0.67, steel)
        box("Shin armor", p(dx, 2.7, 0.5), (1.3, 2.0, 0.65), metal)
        oval("Knee joint", p(dx, 4.1), (0.8, 0.8, 0.8), accent)
        tube("Sentinel thigh", p(dx, 4.3), p(dx*0.7, 6.7), 0.8, metal)
        oval("Hip joint", p(dx*0.7, 6.7), (0.85, 0.85, 0.85), steel)
    box("Pelvis", p(0, 6.8), (3.4, 1.1, 1.8), black)
    box("Armored torso", p(0, 8.9), (4.4, 3.4, 2.2), metal)
    box("Chest panel", p(0, 9.2, 1.15), (3.1, 1.8, 0.25), black)
    for dx in (-0.9, 0, 0.9):
        box("Chest status light", p(dx, 9.2, 1.32), (0.48, 1.1, 0.13), accent)
    for side in (-1, 1):
        oval("Shoulder joint", p(side*2.5, 9.8), (0.9, 0.9, 0.9), steel)
        box("Shoulder plate", p(side*2.8, 10.1), (1.8, 1.1, 2.4), metal)
        tube("Upper arm", p(side*2.8, 9.6), p(side*3.35, 7.7), 0.63, steel)
        oval("Elbow joint", p(side*3.35, 7.7), (0.65, 0.65, 0.65), accent)
        box("Forearm", p(side*3.45, 6.8), (1.15, 1.9, 1.35), metal)
        box("Manipulator palm", p(side*3.45, 5.55), (1.15, 0.75, 1.1), steel)
        for offset in (-0.36, 0, 0.36):
            box("Manipulator finger", p(side*3.45+offset, 4.98, 0.2), (0.25, 0.7, 0.48), metal)
    cyl("Neck bearing", p(0, 10.8), 0.75, 0.6, steel)
    box("Robot head", p(0, 12.0), (2.9, 2, 2.2), metal)
    box("Visor housing", p(0, 12.1, 1.13), (2.55, 0.85, 0.2), black)
    box("Visor light", p(0, 12.1, 1.26), (2.1, 0.35, 0.1), accent)
    tube("Antenna", p(1.1, 12.9), p(1.5, 14.3), 0.11, steel)
    oval("Antenna beacon", p(1.5, 14.3), (0.23, 0.23, 0.23), accent)


def walker(x, z):
    def p(dx, y, dz=0):
        return (x+dx, y, z+dz)
    cyl("Walker observation dais", p(0, 0.18), 9, 0.35, rock)
    oval("Walker abdomen", p(0, 10, -1), (4.3, 3.2, 5.2), violet)
    oval("Walker dorsal shell", p(0, 11.6, -1.3), (4.6, 2.2, 5.4), metal)
    oval("Walker head", p(0, 10.1, 4), (3.5, 2.8, 3.2), rock)
    for side in (-1, 1):
        oval("Walker eye", p(side*1.65, 10.4, 6.3), (1.25, 1.55, 0.65), cyan)
        oval("Walker pupil", p(side*1.65, 10.4, 6.85), (0.48, 0.95, 0.25), black)
        for dz in (-4.2, 0, 3.4):
            hip = p(side*3.1, 9.7, dz)
            knee = p(side*7.2, 6.1, dz*1.5)
            foot = p(side*8.2, 0.65, dz*1.8)
            tube("Walker upper limb", hip, knee, 0.75, metal)
            oval("Walker joint", knee, (0.9, 0.9, 0.9), violet)
            tube("Walker lower limb", knee, foot, 0.52, rock)
            oval("Walker foot", foot, (1.1, 0.55, 1.5), steel)
        tube("Walker feeler", p(side*1.4, 12.3, 5), p(side*3.4, 16, 5.8), 0.19, steel)
        oval("Feeler light", p(side*3.4, 16, 5.8), (0.5, 0.65, 0.5), cyan)
    for dx in (-2.5, 0, 2.5):
        oval("Dorsal light", p(dx, 13.3, -1), (0.35, 0.3, 3.5), cyan)
    for dz in (-4, -2, 0, 2):
        cone("Dorsal carapace crest", p(0, 14.2, dz), 0.65, 2.4, rock)
        for side in (-1, 1):
            oval("Shell plate", p(side*3.1, 11.6, dz), (1.3, 0.75, 1.1), rock)
    for side in (-1, 1):
        for dz in (-4.2, 0, 3.4):
            oval("Limb joint plate", p(side*7.2, 6.1, dz*1.5), (1.1, 0.65, 1.1), steel)


def tall_alien(x, z):
    def p(dx, y, dz=0):
        return (x+dx, y, z+dz)
    cyl("Alien dais", p(0, 0.25), 6.5, 0.5, rock)
    for side in (-1, 1):
        dx = side*1.3
        oval("Alien foot", p(dx, 0.95, 0.7), (0.95, 0.55, 1.8), metal)
        tube("Alien shin", p(dx, 1.2), p(side*1.9, 5.4, -0.5), 0.75, rock)
        oval("Alien knee", p(side*1.9, 5.4, -0.5), (0.95, 0.95, 0.95), violet)
        tube("Alien thigh", p(side*1.9, 5.4, -0.5), p(side*0.9, 9), 0.95, metal)
    oval("Alien torso", p(0, 10.2), (2.7, 3.7, 1.8), rock)
    oval("Alien thorax light", p(0, 10.8, 1.5), (0.8, 2.2, 0.45), cyan)
    for side in (-1, 1):
        tube("Alien upper arm", p(side*2.2, 12), p(side*4.2, 9.5), 0.7, metal)
        oval("Alien elbow", p(side*4.2, 9.5), (0.8, 0.8, 0.8), violet)
        tube("Alien forearm", p(side*4.2, 9.5), p(side*4.8, 6.8, 1), 0.58, rock)
        for j in (-1, 0, 1):
            tube("Alien digit", p(side*4.8+j*0.35, 6.8, 1), p(side*4.8+j*0.5, 5.6, 1.4), 0.16, steel)
    oval("Alien neck", p(0, 13), (0.8, 1.2, 0.8), metal)
    oval("Alien elongated skull", p(0, 15.6, 0.3), (2.1, 3.3, 1.7), rock)
    cone("Alien crown crest", p(0, 18.5, -0.5), 1.1, 3.1, violet)
    for y in (8.5, 9.5, 10.5, 11.5):
        for side in (-1, 1):
            tube("Thorax rib", p(side*0.7, y, 1.55), p(side*2.15, y+0.65, 1.05), 0.19, steel)
    for side in (-1, 1):
        oval("Alien eye", p(side*1.05, 15.8, 1.65), (0.83, 1.2, 0.48), violet, (0, 0, side*-0.4))
        oval("Alien pupil", p(side*1.05, 15.8, 2.05), (0.28, 0.85, 0.2), black, (0, 0, side*-0.4))
        tube("Jaw ridge", p(side*1.5, 14.7, 1.4), p(side*0.65, 13.5, 1.25), 0.23, steel)
        tube("Alien antenna", p(side*1.1, 17.5), p(side*2.1, 19.5), 0.2, steel)
        oval("Antenna pearl", p(side*2.1, 19.5), (0.46, 0.58, 0.46), cyan)


def floating_alien(x, z):
    cyl("Spore basin", (x, 0.2, z), 8, 0.4, black)
    cyl("Spore basin rim", (x, 0.43, z), 6.9, 0.12, violet)
    oval("Spore bell", (x, 10, z), (5.7, 3.5, 5.7), metal)
    oval("Spore rim", (x, 8.2, z), (5.8, 0.7, 5.8), violet)
    for i in range(10):
        a = i*math.tau/10
        dx, dz = math.cos(a), math.sin(a)
        tube("Spore tendril", (x+dx*4, 8, z+dz*4), (x+dx*3.2, 3+rng.random()*2, z+dz*3.2), 0.28, steel)
        oval("Tendril light", (x+dx*3.2, 3.3, z+dz*3.2), (0.38, 0.5, 0.38), cyan)
    oval("Spore eye", (x, 10.2, z+5), (1.6, 1.6, 0.8), cyan)
    oval("Spore pupil", (x, 10.2, z+5.6), (0.55, 1.1, 0.35), black)


def rocket(x, z):
    def p(dx, y, dz=0):
        return (x+dx, y, z+dz)
    cyl("Launch pad", p(0, 0.35), 8, 0.7, metal)
    cyl("Launch pad marking", p(0, 0.73), 6.7, 0.08, amber)
    cyl("Launch pad inset", p(0, 0.79), 6.1, 0.08, black)
    cyl("Rocket support", p(0, 1.2), 2.4, 0.8, steel)
    cyl("Rocket fuselage", p(0, 10), 1.7, 16.8, white)
    for y in (4.2, 11.4, 17.5):
        cyl("Rocket identification band", p(0, y), 1.73, 0.7, red)
    cone("Rocket nose", p(0, 20.1), 1.7, 4, white)
    cyl("Rocket window rim", p(0, 14.5, 1.55), 0.68, 0.18, steel, (math.pi/2, 0, 0))
    cyl("Rocket window", p(0, 14.5, 1.66), 0.48, 0.2, cyan, (math.pi/2, 0, 0))
    for i in range(3):
        a = math.tau*i/3
        dx, dz = math.cos(a)*2.1, math.sin(a)*2.1
        cyl("Auxiliary booster", p(dx, 5.1, dz), 0.65, 7.2, steel)
        cone("Booster nose", p(dx, 9.25, dz), 0.65, 1.3, red)
        cyl("Booster band", p(dx, 3, dz), 0.68, 0.45, amber)
    for i in range(8):
        a = math.tau*i/8
        cyl("Pad beacon", p(math.cos(a)*7.4, 0.85, math.sin(a)*7.4), 0.22, 0.35, cyan)
    for side in (-1, 1):
        add("Rocket stabilizer fin", dict(type="pyramid", baseSize=2.3, height=4),
            p(side*2.4, 3.5), steel, scale=(0.45, 1, 1))
    # A ground-side service tower beside the launch vehicle.
    for dz in (-1.0, 1.0):
        tube("Service tower column", p(5.2, 0.8, dz), p(5.2, 16, dz), 0.22, steel)
    for y in (2, 5, 8, 11, 14):
        tube("Service tower rung", p(5.2, y, -1), p(5.2, y, 1), 0.16, amber)
    box("Service platform", p(4.5, 15.8), (2.8, 0.4, 2.8), metal)



def mural(x, z, texture):
    box("Archive slab", (x, 3.8, z), (6.6, 7.5, 0.8), metal)
    box("Archive frame", (x, 4.1, z+0.46), (5.9, 5.9, 0.2), violet)
    box("Archive image", (x, 4.1, z+0.61), (5.5, 5.5, 0.12), white, texture=texture)


def plateau(name, x, z, accent):
    cyl(name+" • basalt shelf", (x, 0.015, z), 62, 0.09, basalt)
    cyl(name+" • inner floor", (x, 0.07, z), 48, 0.06, rock)
    box(name+" • avenue", (x, 0.13, z), (12, 0.1, 118), black)
    box(name+" • crossway", (x, 0.135, z), (118, 0.1, 12), black)
    for s in (-1, 1):
        for d in (-1, 1):
            box("Avenue light strip", (x+s*5.7, 0.2, z+d*32), (0.18, 0.04, 52), accent)
            box("Crossway light strip", (x+d*32, 0.205, z+s*5.7), (52, 0.04, 0.18), accent)
    for i in range(32):
        a = math.tau*i/32
        dx, dz = math.cos(a), math.sin(a)
        if min(abs(dx), abs(dz)) < 0.22:
            continue
        h = rng.uniform(2.5, 6)
        oval("Basalt outcrop", (x+dx*60, h*0.12, z+dz*60), (3.6, h, 3.6), basalt)
        cone("Outcrop crystal", (x+dx*59, h*1.3, z+dz*59), 0.75, 2.7, accent)


# Robot foundry and recovered fragments.
x, z = 435, -155
plateau("Obsidian Foundry", x, z, cyan)
robot(x-23, z-23, cyan)
robot(x+23, z+23, amber)
for dx in (-42, 42):
    box("Foundry hall", (x+dx, 3.2, z-22), (12, 6.4, 15), metal)
    box("Foundry roof", (x+dx, 6.6, z-22), (13, 0.7, 16), black)
    box("Foundry window", (x+dx, 3.8, z-14.4), (9, 1.4, 0.2), cyan)
model_shard(x-17, z+24, "Stunning Bruticus-Esboo")
model_shard(x+23, z-24, "Stunning_Bruticus-Esboo_1")
mural(x-39, z+22, "robotic-cyborg-alien")
mural(x+39, z-22, "insectoid-alien-warrior")

# Alien habitat.
x, z = -460, -275
plateau("Nox Hollow", x, z, violet)
walker(x-25, z-24)
tall_alien(x+24, z-23)
floating_alien(x-25, z+23)
for dx, art in ((12, "amphibian-sage-alien"), (21, "grey-classic-alien"),
                (30, "reptilian-alien-emissary"), (39, "arachnid-queen-alien")):
    mural(x+dx, z+43, art)

# Civilian space-launch basin.
x, z = 45, 435
plateau("Nocturne Launch Basin", x, z, amber)
rocket(x-25, z-24)
rocket(x+25, z-24)
rocket(x-25, z+24)
for dx in (16, 29, 42):
    box("Cargo module", (x+dx, 1.7, z+25), (9, 3.4, 7), metal)
    box("Cargo module stripe", (x+dx, 2.1, z+28.55), (8, 0.45, 0.12), amber)
mural(x+43, z+41, "energy-nebula-alien")


def gate(center, toward, radius):
    x, z = center
    dx, dz = toward[0]-x, toward[1]-z
    return (x+math.copysign(radius, dx), z) if abs(dx)>abs(dz) else (x, z+math.copysign(radius, dz))


def connect(source, target):
    a, b = gate(source, target, 47), gate(target, source, 59)

    def outward(center, point):
        dx, dz = point[0]-center[0], point[1]-center[1]
        d = math.hypot(dx, dz)
        return point[0]+12*dx/d, point[1]+12*dz/d

    route = [a, outward(source, a), outward(target, b), b]
    lengths = [math.dist(p, q) for p, q in zip(route, route[1:])]
    distance = sum(lengths)
    rise = min(1.8, distance*0.02)
    traveled = 0
    for leg, (p, q, length) in enumerate(zip(route, route[1:], lengths)):
        count = max(1, math.ceil(length/18))
        points = []
        for i in range(count+1):
            t = i/count
            progress = (traveled+length*t)/distance
            points.append((p[0]+(q[0]-p[0])*t, p[1]+(q[1]-p[1])*t,
                           0.15+0.04*progress+rise*math.sin(math.pi*progress)**2))
        for u, v in zip(points, points[1:]):
            x0, z0, y0 = u
            x1, z1, y1 = v
            yaw = math.atan2(x1-x0, z1-z0)
            pitch = -math.atan2(y1-y0, math.hypot(x1-x0, z1-z0))
            sy, cy, sx, cx = math.sin(yaw/2), math.cos(yaw/2), math.sin(pitch/2), math.cos(pitch/2)
            rot = euler(cy*sx, sy*cx, -sy*sx, cy*cx)
            span = math.hypot(x1-x0, z1-z0, y1-y0)+0.15
            px, pz, py = (x0+x1)/2, (z0+z1)/2, (y0+y1)/2
            box("Nocturne road embankment", (px, py-1.6, pz), (15, 3, span), basalt, rot)
            box("Nocturne road", (px, py-0.09, pz), (11, 0.18, span), black, rot)
            for side in (-1, 1):
                box("Nocturne road edge", (px+side*math.cos(yaw)*5.2, py+0.01,
                                           pz-side*math.sin(yaw)*5.2),
                    (0.18, 0.03, span-0.15), cyan, rot)
        if leg < 2:
            # Bends are not built here: scripts/unify-street-network.py reads these
            # slabs back as a centreline and lays tangent arcs through street_standard.
            x, z, y = points[-1]
            cyl("Road bend shoulder", (x, y-1.6, z), 8, 3, basalt)
            cyl("Road bend paving", (x, y-0.05, z), 5.65, 0.12, black)
        traveled += length


connect((280, -55), (435, -155))
connect((-205, -280), (-460, -275))
connect((190, 180), (45, 435))

# Keep the launch basin perimeter clear. Filter after generation so the
# sequential IDs and random placements of the remaining districts stay stable.
entities[:] = [
    e for e in entities
    if not (e["name"] in ("Basalt outcrop", "Outcrop crystal")
            and abs(e["position"][0] - 45) < 64
            and abs(e["position"][2] - 435) < 64)
]


def update(text):
    world = json.loads(text)
    if any(e["id"].startswith(PREFIX) for e in world["entities"]):
        raise ValueError("Nocturne districts already exist")
    for e in entities:
        for asset in (e.get("model"), e.get("material", {}).get("map")):
            if asset and asset not in world["assets"]:
                raise ValueError(f"Missing asset {asset}")
    marker = '\n  ],\n  "scripts":'
    if marker not in text:
        raise ValueError("Unexpected world formatting")
    addition = ",\n" + ",\n".join(
        "\n".join("    "+line for line in json.dumps(e, ensure_ascii=False, indent=2).splitlines())
        for e in entities)
    return text.replace(marker, addition+marker, 1)


if __name__ == "__main__":
    WORLD.write_text(update(WORLD.read_text()))
    print(f"Added {len(entities)} entities across three dark districts")
