"""Install the tracked Foundry guard and its patrol and pursuit transformers."""
import json
import math
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
ENTITY = "nocturne_district_00147"
PATH = "hauler-guard-path"
DETECTION = "hauler-guard-detection"
DRIVE = "hauler-guard-drive"
MOVER = "hauler-guard-movement"
GRAB = "hauler-guard-grab"
CENTER_Y = 4.180448262934092
MODEL_SCALE = 11.207571585457849
GRAB_CODE = """function transform(input, dt, params, state, api) {
  if (input.modelFrozen || input.isControlled) return {};
  state.cooldown = Math.max(0, (state.cooldown || 0) - dt);
  if (input.grabbedEntityId === params.carId) {
    state.held = (state.held || 0) + dt;
    if (state.held >= params.holdSeconds) {
      state.held = 0;
      state.cooldown = params.cooldownSeconds;
      return {};
    }
    const car = api.getWorldPosition(params.carId);
    if (car) input.modelLookAt = { nodeName: "Turret", position: car, yawOnly: true, yawOffset: -0.5 };
    input.modelGrab = { targetId: params.carId, socketName: "GrabSocket", reach: params.reach };
    return {};
  }
  state.held = 0;
  if (!state.cooldown && input.modelLookAt?.nodeName === "Turret") {
    const car = api.getWorldPosition(params.carId);
    if (car && Math.hypot(car[0] - input.position[0], car[2] - input.position[2]) < params.approachRange)
      input.modelGrab = { targetId: params.carId, socketName: "GrabSocket", reach: params.reach };
  }
  return {};
}"""


def install(text):
    shared = runpy.run_path("scripts/install-foundry-patrol.py")
    world = json.loads(text)
    entity = next(e for e in world["entities"] if e["id"] == ENTITY)
    world["assets"]["robot-hauler-guard"] = {
        "type": "model", "path": "assets/robot-hauler-guard.glb"
    }
    entity.update(
        name="Foundry • tracked hauler guard", model="robot-hauler-guard",
        modelScale=[MODEL_SCALE] * 3, modelRotation=[0, math.pi, 0],
        position=[458, CENTER_Y, -155], rotation=[0, -math.pi / 2, 0],
        bodyType="kinematic", colliderEnabled=True,
        shape={"type": "box", "width": 7.2, "height": 7.5, "depth": 7.2},
        transformers=[shared["CONTROLS"], PATH, DETECTION, shared["WAKE"], MOVER, GRAB, DRIVE],
        avatar={"enabled": True, "preferredCamera": {
            "control": "follow", "mode": "thirdPerson", "distance": 18, "height": 7
        }},
    )
    world["entities"] = [e for e in world["entities"]
                         if e["id"] != "foundry-body-" + ENTITY]
    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    result = patch(text, world)
    world["transformers"].update({
        shared["WAKE"]: shared["wake_config"](),
        PATH: {"type": "targetPoseInput", "priority": 5, "enabled": True,
               "params": {"speed": 3.2, "mode": "cycle", "positionEpsilon": .05,
                          "rotationEpsilon": .04, "poses": [
                              {"position": [458, CENTER_Y, -155], "rotation": [0, -math.pi / 2, 0]},
                              {"position": [483, CENTER_Y, -155], "rotation": [0, -math.pi / 2, 0]},
                              {"position": [483, CENTER_Y, -155], "rotation": [0, math.pi / 2, 0]},
                              {"position": [448, CENTER_Y, -155], "rotation": [0, math.pi / 2, 0]},
                              {"position": [448, CENTER_Y, -155], "rotation": [0, -math.pi / 2, 0]},
                              {"position": [458, CENTER_Y, -155], "rotation": [0, -math.pi / 2, 0]},
                          ]}},
        DETECTION: {"type": "custom", "priority": 6, "enabled": True, "name": "Turret tracking",
                    "params": {"carId": "plaza-coupe", "detectionRange": 100, "eyeHeight": 1.5,
                               "memorySeconds": 3, "stopDistance": 5.5, "speed": 4.8},
                    "code": shared["CHASE_CODE"].replace('nodeName: "Head"', 'nodeName: "Turret", yawOnly: true, yawOffset: -0.5')},
        DRIVE: {"type": "custom", "priority": 10, "enabled": True, "name": "Tracked drive",
                "params": {"speed": 3.2, "turnRate": .6}, "code": shared["WALKER_CODE"]},
        MOVER: {"type": "kinematicMovement", "priority": 8, "enabled": True,
                "params": {"maxRotationRate": .6}},
        GRAB: {"type": "custom", "priority": 9, "enabled": True, "name": "Car grab",
               "params": {"carId": "plaza-coupe", "approachRange": 10, "reach": 3.2,
                          "holdSeconds": 5, "cooldownSeconds": 5}, "code": GRAB_CODE},
    })
    result = shared["replace_section"](result, "transformers", world["transformers"])
    assert json.loads(result) == world
    return result


if __name__ == "__main__":
    WORLD.write_text(install(WORLD.read_text()))
