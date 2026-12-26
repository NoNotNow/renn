"""Install the sentinel's patrol, car detection, and walking transformer chain."""
import json
import math
import re
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
ENTITY = "baked-visual-nocturne-sentinel-west"
OLD_SCRIPT = "foundry-sentinel-patrol"
INPUT = "foundry-patrol-path"
MOVEMENT = "foundry-patrol-movement"
CONTROLS = "foundry-walker-input"
WALKER = "foundry-walker-movement"
CHASE = "foundry-car-detection"
WAKE = "guard-wake"
WAKE_CODE = """function transform(input, dt, params, state, api) {
  if (!state.awake) {
    const playerId = input.controlledEntityId || params.fallbackId;
    const player = playerId && playerId !== input.entityId ? api.getWorldPosition(playerId) : null;
    if (input.isControlled || (player && Math.hypot(
      player[0] - input.position[0],
      player[1] - input.position[1],
      player[2] - input.position[2]
    ) < params.radius)) state.awake = true;
  }
  if (!state.awake) {
    input.target = undefined;
    input.modelLookAt = undefined;
    input.modelFrozen = true;
  }
  return {};
}"""


def wake_config():
    return {"type": "custom", "priority": 7, "enabled": True, "name": "Guard proximity activation",
            "params": {"radius": 20, "fallbackId": "plaza-coupe"}, "code": WAKE_CODE}
CHASE_CODE = """function transform(input, dt, params, state, api) {
  const car = api.getWorldPosition(params.carId);
  const dx = car ? car[0] - input.position[0] : 0;
  const dz = car ? car[2] - input.position[2] : 0;
  const distance = car ? Math.hypot(dx, car[1] - input.position[1], dz) : Infinity;
  let visible = false;
  if (car && distance <= params.detectionRange) {
    const eye = [input.position[0], input.position[1] + params.eyeHeight, input.position[2]];
    const dy = car[1] - eye[1];
    const length = Math.hypot(dx, dy, dz);
    if (length > 0.001) {
      const hit = api.raycast(eye, [dx / length, dy / length, dz / length], length + 1);
      visible = !hit.hit || hit.entityId === params.carId;
    } else {
      visible = true;
    }
  }
  if (visible) input.modelLookAt = { nodeName: "Head", position: car };
  if (input.isControlled) {
    input.target = undefined;
    state.remaining = 0;
    return {};
  }
  if (visible) {
    state.lastSeen = [car[0], car[2]];
    state.remaining = params.memorySeconds;
  } else {
    state.remaining = Math.max(0, (state.remaining || 0) - dt);
  }
  if (!car || !state.lastSeen || !state.remaining) return {};
  const x = state.lastSeen[0] - input.position[0];
  const z = state.lastSeen[1] - input.position[2];
  const d = Math.hypot(x, z);
  const forward = api.vec.getForwardVector(input.rotation);
  const aligned = d > 0.001 && (forward[0] * x + forward[2] * z) / d > 0.94;
  const step = aligned && d > params.stopDistance ? (d - params.stopDistance) / d : 0;
  const yaw = d > 0.001 ? Math.atan2(-x, -z) : null;
  input.target = {
    pose: {
      position: [input.position[0] + x * step, input.position[1], input.position[2] + z * step],
      rotation: yaw === null ? input.rotation : [0, yaw, 0]
    },
    speed: params.speed,
    label: "car"
  };
  return { targetLabel: "car" };
}"""


def patrol_poses():
    """Turn at each road junction before continuing along the next segment."""
    route = [(435, -195), (435, -115), (435, -155), (385, -155),
             (435, -155), (480, -155), (435, -155)]

    def yaw(a, b):
        return math.atan2(a[0] - b[0], a[1] - b[1])

    def pose(point, angle):
        return {"position": [point[0], 7.30, point[1]], "rotation": [0, angle, 0]}

    poses = [pose(route[0], yaw(route[0], route[1]))]
    for i in range(1, len(route) + 1):
        point = route[i % len(route)]
        incoming = yaw(route[i - 1], point)
        outgoing = yaw(point, route[(i + 1) % len(route)])
        poses.append(pose(point, incoming))
        if abs(math.sin((outgoing - incoming) / 2)) > 0.001:
            poses.append(pose(point, outgoing))
    return poses
WALKER_CODE = """function transform(input, dt, params, state, api) {
  const drive = (input.actions.forward || 0) - (input.actions.backward || 0);
  const turn = (input.actions.turn_left || 0) - (input.actions.turn_right || 0);
  if (!drive && !turn) return {};
  const forward = api.vec.getForwardVector(input.rotation);
  const yaw = Math.atan2(-forward[0], -forward[2]) + turn * params.turnRate * dt;
  const distance = drive * params.speed * dt;
  return {
    setPose: {
      position: [
        input.position[0] - Math.sin(yaw) * distance,
        input.position[1],
        input.position[2] - Math.cos(yaw) * distance
      ],
      rotation: [0, yaw, 0]
    }
  };
}"""


def replace_section(text, key, value):
    """Replace one top-level object without reformatting the rest of the world."""
    match = re.search(r'^  "' + re.escape(key) + r'"\s*:\s*', text, re.MULTILINE)
    if not match:
        raise ValueError(f"Missing section {key}")
    _, end = json.JSONDecoder().raw_decode(text, match.end())
    formatted = json.dumps(value, ensure_ascii=False, indent=2).replace("\n", "\n  ")
    return text[:match.end()] + formatted + text[end:]


def install(text):
    world = json.loads(text)
    entity = next(e for e in world["entities"] if e["id"] == ENTITY)
    world["assets"]["foundry-robot-articulated"] = {
        "type": "model", "path": "assets/foundry-robot-articulated.glb"
    }
    entity.update(model="foundry-robot-articulated", position=[435, 7.30, -195],
                  rotation=[0, math.pi, 0], modelRotation=[0, math.pi, 0],
                  bodyType="kinematic",
                  colliderEnabled=True, shape={"type": "box", "width": 3.5,
                  "height": 13.8, "depth": 3}, transformers=[CONTROLS, INPUT, CHASE, WAKE, MOVEMENT, WALKER],
                  avatar={"enabled": True, "preferredCamera": {
                      "control": "follow", "mode": "thirdPerson", "distance": 24, "height": 9
                  }})
    entity["scripts"] = [s for s in entity.get("scripts", []) if s != OLD_SCRIPT]
    if not entity["scripts"]:
        del entity["scripts"]
    world["entities"] = [e for e in world["entities"] if e["id"] not in
                         {"foundry-foot-west-left", "foundry-foot-west-right"}]
    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    result = patch(text, world)
    world.get("scripts", {}).pop(OLD_SCRIPT, None)
    world.setdefault("transformers", {}).update({
        CONTROLS: {
            "type": "input", "priority": 0, "enabled": True, "name": "Sentinel controls",
            "inputMapping": {
                "keyboard": {"w": "forward", "s": "backward", "a": "turn_left", "d": "turn_right"},
                "sensitivity": {"keyboard": 1, "wheel": 1},
            },
        },
        WALKER: {
            "type": "custom", "priority": 10, "enabled": True, "name": "Sentinel walking",
            "params": {"speed": 2.99, "turnRate": 0.9}, "code": WALKER_CODE,
        },
        INPUT: {
            "type": "targetPoseInput", "priority": 5, "enabled": True,
            "params": {
                "speed": 4.55, "mode": "cycle", "positionEpsilon": 0.05,
                "rotationEpsilon": 0.04,
                "poses": patrol_poses(),
            },
        },
        CHASE: {
            "type": "custom", "priority": 6, "enabled": True, "name": "Car detection",
            "params": {"carId": "plaza-coupe", "detectionRange": 100, "eyeHeight": 4,
                       "memorySeconds": 3, "stopDistance": 8, "speed": 5.46},
            "code": CHASE_CODE,
        },
        WAKE: wake_config(),
        MOVEMENT: {
            "type": "kinematicMovement", "priority": 8, "enabled": True,
            "params": {"maxRotationRate": 1.3},
        },
    })
    result = replace_section(result, "scripts", world.get("scripts", {}))
    result = replace_section(result, "transformers", world["transformers"])
    assert json.loads(result) == world
    return result


if __name__ == "__main__":
    WORLD.write_text(install(WORLD.read_text()))
