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
            "params": {"radius": 23, "fallbackId": "plaza-coupe"}, "code": WAKE_CODE}
CHASE_CODE = """function transform(input, dt, params, state, api) {
  // The active avatar is the only target. Discard old sightings when control changes.
  const id = input.controlledEntityId;
  if (state.targetId !== id) {
    state.targetId = id;
    state.remaining = 0;
    state.lastSeen = null;
  }
  if (input.isControlled || !id || id === input.entityId) {
    if (input.isControlled) input.target = undefined;
    state.remaining = 0;
    state.lastSeen = null;
    return {};
  }
  const position = api.getWorldPosition(id);
  const dx = position ? position[0] - input.position[0] : 0;
  const dz = position ? position[2] - input.position[2] : 0;
  const distance = position ? Math.hypot(dx, position[1] - input.position[1], dz) : Infinity;
  let visible = false;
  if (position && distance <= params.detectionRange) {
    const eye = [input.position[0], input.position[1] + params.eyeHeight, input.position[2]];
    const dy = position[1] - eye[1], length = Math.hypot(dx, dy, dz);
    if (length > 0.001) {
      const hit = api.raycast(eye, [dx / length, dy / length, dz / length], length + 1);
      visible = !hit.hit || hit.entityId === id;
    } else visible = true;
  }
  if (visible) {
    input.modelLookAt = { nodeName: "Head", position };
    state.lastSeen = [position[0], position[2]];
    state.remaining = params.memorySeconds;
  } else {
    state.remaining = Math.max(0, (state.remaining || 0) - dt);
  }
  if (!state.lastSeen || !state.remaining) return {};
  const x = state.lastSeen[0] - input.position[0], z = state.lastSeen[1] - input.position[2];
  const d = Math.hypot(x, z);
  const forward = api.vec.getForwardVector(input.rotation);
  const aligned = d > 0.001 && (forward[0] * x + forward[2] * z) / d > 0.94;
  const label = id === params.carId ? "car" : "explorer";
  const stopDistance = label === "explorer" ? (params.explorerStopDistance ?? params.stopDistance) : params.stopDistance;
  const step = aligned && d > stopDistance ? (d - stopDistance) / d : 0;
  const yaw = d > 0.001 ? Math.atan2(-x, -z) : null;
  input.target = {
    pose: {
      position: [input.position[0] + x * step, input.position[1], input.position[2] + z * step],
      rotation: yaw === null ? input.rotation : [0, yaw, 0]
    },
    speed: params.speed,
    label
  };
  return { targetLabel: label };
}"""

CONTACT_CODE = """const id = ctx.getCurrentAvatar();
if (!id) return;
const p = ctx.getPosition(id);
if (!p) return;
const guards = [
  { id: "myth-landmark-vine-emissary", radius: 5.3, height: 12.48 },
  { id: "nocturne_district_00147", radius: 5.8, height: 7.5 }
];
let damage = ctx.getDamage();
if (damage < 100) {
  const inContact = guards.some(guard => {
    if (guard.id === id) return false;
    const g = ctx.getPosition(guard.id);
    return g && Math.hypot(p[0] - g[0], p[2] - g[2]) <= guard.radius &&
      Math.abs(p[1] - g[1]) <= guard.height / 2 + 1.5;
  });
  if (!inContact) return;
  damage = Math.min(100, damage + 10);
  ctx.setDamage(damage);
}
if (damage >= 100) {
  const landing = id === "explorer-player" ? [21, 1.055, 68] : ctx.getEntity(id)?.position;
  if (landing) ctx.setPosition(id, ...landing);
  ctx.setDamage(0);
  ctx.snackbar("Zum Landeplatz zurückgekehrt", 2);
} else {
  ctx.snackbar("Von der Wache getroffen", 0.6);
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
    robot_behavior = runpy.run_path("scripts/update-foundry-sentinel.py")
    if robot_behavior["ATTACK"] not in entity["scripts"]:
        entity["scripts"].append(robot_behavior["ATTACK"])
    world["entities"] = [e for e in world["entities"] if e["id"] not in
                         {"foundry-foot-west-left", "foundry-foot-west-right"}]
    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    result = patch(text, world)
    world.get("scripts", {}).pop(OLD_SCRIPT, None)
    if "explorer-guard-contact" in world.get("scripts", {}):
        world["scripts"]["explorer-guard-contact"]["source"] = CONTACT_CODE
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
            "type": "custom", "priority": 6, "enabled": True, "name": "Player detection",
            "params": {"carId": "plaza-coupe", "explorerStopDistance": 4, "detectionRange": 100, "eyeHeight": 4,
                       "memorySeconds": 3, "stopDistance": 8, "speed": 5.46},
            "code": CHASE_CODE,
        },
        WAKE: wake_config(),
        MOVEMENT: {
            "type": "kinematicMovement", "priority": 8, "enabled": True,
            "params": {"maxRotationRate": 1.3},
        },
    })
    robot_behavior["apply"](world)
    result = replace_section(result, "scripts", world.get("scripts", {}))
    result = replace_section(result, "transformers", world["transformers"])
    assert json.loads(result) == world
    return result


if __name__ == "__main__":
    WORLD.write_text(install(WORLD.read_text()))
