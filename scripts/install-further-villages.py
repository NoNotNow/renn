"""Install two small, connected villages using the world's existing 3D houses."""
import argparse
import json
import math
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
PREFIX = "further-village-"
# North and south facades are separate baked assets, already facing the street.
VILLAGES = (
    {
        "id": "lantern-meadow", "name": "Lantern Meadow", "center": (0, 285),
        "route": ((10, 190, 2.34), (10, 210, 2.0), (0, 229, .5), (0, 249, .18)),
        "houses": ("01001", "01018", "01069", "01086"),
        "earth": "809367", "stone": "668376", "trim": "dbb56b", "tree": "cedar",
        "gateway": "north",
    },
    {
        "id": "copper-terrace", "name": "Copper Terrace", "center": (350, 90),
        "route": ((263.125, 25.9375, 1.15), (279, 48, 1.05), (291, 90, .35), (314, 90, .18)),
        "houses": ("00496", "00512", "00560", "00576"),
        "earth": "a58b60", "stone": "927457", "trim": "e1b06b", "tree": "forest-fir",
        "gateway": "west",
    },
)


def install(world):
    entities = world["entities"]
    # Replacing our own additions makes the installer repeatable.
    entities[:] = [e for e in entities if not e["id"].startswith(PREFIX)]
    by_id = {e["id"]: e for e in entities}
    additions = []

    for village in VILLAGES:
        name, (cx, cz) = village["name"], village["center"]
        prefix = PREFIX + village["id"] + "-"
        serial = 0

        def add(label, shape, p, color=None, rotation=(0, 0, 0), **extra):
            nonlocal serial
            e = {"id": prefix + str(serial).zfill(3), "name": name + " • " + label,
                 "bodyType": "static", "shape": shape, "position": list(p),
                 "rotation": list(rotation), **extra}
            serial += 1
            if color:
                e["material"] = {"color": [int(color[i:i+2], 16)/255 for i in (0, 2, 4)], "roughness": .8}
            additions.append(e)
            return e

        def box(label, p, size, color, rotation=(0, 0, 0), **extra):
            return add(label, {"type": "box", "width": size[0], "height": size[1],
                               "depth": size[2]}, p, color, rotation, **extra)

        def disc(label, x, z, y, radius, height, color, **extra):
            return add(label, {"type": "cylinder", "radius": radius, "height": height},
                       (x, y, z), color, **extra)

        def visual(label, model, p, scale, rotation=(0, 0, 0)):
            if model not in world["assets"]:
                raise ValueError(f"Missing model {model}")
            return add(label, {"type": "box", "width": .01, "height": .01, "depth": .01},
                       p, rotation=rotation, model=model, modelScale=[scale]*3, colliderEnabled=False)

        # A low, broad terrace with a drivable cross and a circular central plaza.
        disc("meadow", cx, cz, .008, 37, .032, village["earth"], colliderEnabled=False)
        road = "57514a"
        box("east-west street", (cx, .07, cz), (72, .12, 9), road, colliderEnabled=False)
        box("north-south street", (cx, .075, cz), (9, .12, 72), road, colliderEnabled=False)
        disc("roundabout", cx, cz, .15, 11, .12, road, colliderEnabled=False)
        disc("fountain rim", cx, cz, .34, 3.4, .45, village["stone"])
        disc("fountain water", cx, cz, .575, 2.9, .08, "408b93", colliderEnabled=False)
        disc("fountain column", cx, cz, 1.35, .43, 1.6, village["trim"], colliderEnabled=False)
        add("fountain crown", {"type": "sphere", "radius": .65},
            (cx, 2.25, cz), village["trim"], colliderEnabled=False)
        for i in range(24):
            a = math.tau*i/24
            # A tangent dash marks the circular carriageway.
            box("roundabout marking", (cx+8.8*math.sin(a), .218, cz+8.8*math.cos(a)),
                (1.1, .018, .15), village["trim"], (0, a, 0), colliderEnabled=False)

        for sign in (-1, 1):
            for d in (15, 21, 27, 33):
                box("street marking", (cx+sign*d, .14, cz), (1.6, .018, .13),
                    village["trim"], colliderEnabled=False)
                box("street marking", (cx, .145, cz+sign*d), (.13, .018, 1.6),
                    village["trim"], colliderEnabled=False)

        # Reuse varied, textured house meshes. Their original centers are at
        # their correct height above the ground; the two rows face each other.
        templates = []
        for suffix in village["houses"]:
            key = "baked-visual-house-village_expansion_" + suffix
            if key not in by_id:
                raise ValueError(f"Missing house template {key}")
            templates.append(by_id[key])
        for row, dz in enumerate((-21, 21)):
            for col, dx in enumerate((-24, -11, 11, 24)):
                template = templates[row*2 + col % 2]
                model = template["model"]
                x, z = cx+dx, cz+dz
                visual("courtyard house", model, (x, template["position"][1]+.025, z), 10,
                       (0, math.pi if dz > 0 else 0, 0))
                box("house collision", (x, 2.39, z), (8.5, 4.7, 7), None, visible=False)
                box("doorstep path", (x, .049, cz+math.copysign(12, dz)), (2.3, .04, 10),
                    village["stone"], colliderEnabled=False)
                # Flower beds flank the paths, leaving the streets clear.
                for side in (-1, 1):
                    bx, bz = x+side*2.7, cz+math.copysign(13, dz)
                    box("flower bed", (bx, .08, bz), (1.7, .14, 2.8),
                        village["stone"], colliderEnabled=False)
                    visual("flowering shrub", "flowering-shrub", (bx, .78, bz), 1.35)

        # Groves behind the houses and lamp posts outside the carriageway.
        for dx in (-30, -17, 17, 30):
            for dz in (-30, 30):
                visual("garden tree", village["tree"], (cx+dx, 2.5, cz+dz), 5)
                box("tree trunk collision", (cx+dx, 1.25, cz+dz), (.6, 2.5, .6), None, visible=False)
        for dx in (-7.5, 7.5):
            for dz in (-11, 11):
                disc("lamp base", cx+dx, cz+dz, .24, .38, .4, village["stone"], colliderEnabled=False)
                disc("lamp post", cx+dx, cz+dz, 1.5, .12, 2.5, village["trim"], colliderEnabled=False)
                box("lamp glass", (cx+dx, 2.8, cz+dz), (.55, .7, .55), village["trim"],
                    colliderEnabled=False)

        # Smooth cubic approach, sampled into short, shallow road sections.
        route = village["route"]
        def point(t):
            u = 1-t
            return tuple(u**3*route[0][i]+3*u*u*t*route[1][i]+
                         3*u*t*t*route[2][i]+t**3*route[3][i] for i in range(3))

        for j in range(16):
            x0, z0, y0 = point(j/16)
            x1, z1, y1 = point((j+1)/16)
            dx, dz, dy = x1-x0, z1-z0, y1-y0
            dist = math.hypot(dx, dz)
            yaw, pitch = math.atan2(dx, dz), -math.atan2(dy, dist)
            sy, cy, sx, c = math.sin(yaw/2), math.cos(yaw/2), math.sin(pitch/2), math.cos(pitch/2)
            qx, qy, qz, qw = cy*sx, sy*c, -sy*sx, cy*c
            rotation = (math.atan2(2*(qw*qx-qy*qz), 1-2*(qx*qx+qy*qy)),
                        math.asin(max(-1, min(1, 2*(qw*qy+qz*qx)))),
                        math.atan2(2*(qw*qz-qx*qy), 1-2*(qy*qy+qz*qz)))
            x, z, y = (x0+x1)/2, (z0+z1)/2, (y0+y1)/2
            length = math.hypot(dist, dy)+.10
            box("approach embankment", (x, y-1.6, z), (11, 3, length), village["stone"], rotation,
                colliderEnabled=False)
            box("approach paving", (x, y-.08, z), (9, .16, length), road, rotation,
                colliderEnabled=True)

    entities.extend(additions)
    return world


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=WORLD)
    parser.add_argument("--output", type=Path, default=WORLD)
    args = parser.parse_args()
    text = args.input.read_text()
    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    args.output.write_text(patch(text, install(json.loads(text))))
