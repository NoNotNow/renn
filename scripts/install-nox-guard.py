"""Install the vine guard's articulated model and patrol transformer chain."""
import json
import math
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
ENTITY = "myth-landmark-vine-emissary"
PATH = "nox-guard-path"
CHASE = "nox-guard-detection"
ROUTE = [(-421, -275), (-510, -275), (-460, -275), (-460, -320),
         (-460, -230), (-460, -275), (-410, -275)]


def yaw(a, b):
    return math.atan2(a[0] - b[0], a[1] - b[1])


def poses():
    def pose(point, angle):
        return {"position": [point[0], 9.86, point[1]], "rotation": [0, angle, 0]}

    result = [pose(ROUTE[0], yaw(ROUTE[0], ROUTE[1]))]
    for i in range(1, len(ROUTE) + 1):
        point = ROUTE[i % len(ROUTE)]
        incoming = yaw(ROUTE[i - 1], point)
        outgoing = yaw(point, ROUTE[(i + 1) % len(ROUTE)])
        result.append(pose(point, incoming))
        if abs(math.sin((outgoing - incoming) / 2)) > .001:
            result.append(pose(point, outgoing))
    return result


def install(text):
    shared = runpy.run_path("scripts/install-foundry-patrol.py")
    world = json.loads(text)
    entity = next(e for e in world["entities"] if e["id"] == ENTITY)
    world["assets"]["alien-vine-guard"] = {
        "type": "model", "path": "assets/alien-vine-guard.glb"
    }
    entity.update(
        name="Nox Hollow • vine plant alien guard", model="alien-vine-guard", modelScale=[19.5] * 3,
        position=[ROUTE[0][0], 9.86, ROUTE[0][1]],
        rotation=[0, yaw(ROUTE[0], ROUTE[1]), 0], modelRotation=[0, math.pi, 0],
        bodyType="kinematic", colliderEnabled=True,
        shape={"type": "box", "width": 5.46, "height": 12.48, "depth": 3.9},
        transformers=[shared["CONTROLS"], PATH, CHASE, shared["WAKE"], shared["MOVEMENT"], shared["WALKER"]],
        avatar={"enabled": True, "preferredCamera": {
            "control": "follow", "mode": "thirdPerson", "distance": 30, "height": 12
        }},
    )
    world["entities"] = [e for e in world["entities"] if e["id"] != ENTITY + "-body"]
    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    result = patch(text, world)
    world["transformers"].update({
        shared["WAKE"]: shared["wake_config"](),
        PATH: {"type": "targetPoseInput", "priority": 5, "enabled": True,
               "params": {"speed": 4.55, "mode": "cycle", "positionEpsilon": .05,
                          "rotationEpsilon": .04, "poses": poses()}},
        CHASE: {"type": "custom", "priority": 6, "enabled": True, "name": "Car detection",
                "params": {"carId": "plaza-coupe", "detectionRange": 100, "eyeHeight": 6.5,
                           "memorySeconds": 3, "stopDistance": 8, "speed": 5.46},
                "code": shared["CHASE_CODE"]},
    })
    result = shared["replace_section"](result, "transformers", world["transformers"])
    assert json.loads(result) == world
    return result


if __name__ == "__main__":
    WORLD.write_text(install(WORLD.read_text()))
