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
HUMAN_HELPER = """function resolveHuman(input, params, api) {
  const isHuman = id => {
    if (!id || id === input.entityId) return false;
    const entity = api.getEntity(id);
    return !!entity && (entity.model === 'global-explorer-model' ||
      entity.characterRef === 'explorer' || entity.characterRef === 'explorer-fast');
  };
  if (isHuman(input.controlledEntityId)) return input.controlledEntityId;
  return isHuman(params.explorerId) ? params.explorerId : null;
}"""

# Shared by the Self Hunt guards. Distances are horizontal so airborne players
# and guards with different model origins use the same territory boundaries.
TERRITORY_HELPER = """function territoryGoal(input, params, state, api, position, stopDistance) {
  const home = params.homes?.[input.entityId] || params.home;
  if (!home) return null;
  const distanceFromHome = p => Math.hypot(p[0] - home[0], p[2] - home[2]);
  const ownDistance = distanceFromHome(input.position);
  const territory = params.territoryRadius ?? 30;
  const pursuit = params.pursuitRadius ?? 38;
  const detection = params.detectionRadius ?? 22;
  const targetDistance = position ? Math.hypot(position[0] - input.position[0],
    position[2] - input.position[2]) : Infinity;
  if (state.returning && ownDistance <= 1.5) state.returning = false;
  if (!position || distanceFromHome(position) > territory || ownDistance > pursuit) {
    if (ownDistance > 1.5) state.returning = true;
    state.engaged = false;
  } else if (!state.returning) {
    if (targetDistance <= detection) state.engaged = true;
  }
  if (state.returning) {
    state.engaged = false;
  } else if (!state.engaged) {
    return null;
  }
  const destination = state.returning ? home : position;
  if (!destination) return null;
  const x = destination[0] - input.position[0], z = destination[2] - input.position[2];
  const distance = Math.hypot(x, z);
  const stop = state.returning ? 0 : stopDistance;
  const forward = api.vec.getForwardVector(input.rotation);
  const aligned = distance > 0.001 &&
    (forward[0] * x + forward[2] * z) / distance > (params.alignmentThreshold ?? 0.97);
  const step = aligned && distance > stop ? (distance - stop) / distance : 0;
  return {
    position: [input.position[0] + x * step, input.position[1], input.position[2] + z * step],
    rotation: [0, distance > 0.001 ? Math.atan2(-x, -z) : input.rotation[1], 0]
  };
}"""

WAKE_CODE = HUMAN_HELPER + """
function transform(input, dt, params, state, api) {
  const id = input.entityId === "baked-visual-nocturne-sentinel-west" && input.controlledEntityId === "plaza-coupe"
    ? "plaza-coupe" : resolveHuman(input, params, api);
  state.awake = input.isControlled || !!id;
  if (!state.awake) {
    input.target = undefined;
    input.modelLookAt = undefined;
    input.modelFrozen = true;
  }
  return {};
}"""


def wake_config():
    return {"type": "custom", "priority": 7, "enabled": True, "name": "Guard activation",
            "params": {"explorerId": "explorer-player"}, "code": WAKE_CODE}


CHASE_CODE = HUMAN_HELPER + "\n" + TERRITORY_HELPER + """
function transform(input, dt, params, state, api) {
  const id = input.controlledEntityId === "plaza-coupe" && api.getEntity("plaza-coupe") ? "plaza-coupe" : resolveHuman(input, params, api);
  state.targetId = id;
  if (input.isControlled) {
    state.engaged = false;
    state.returning = false;
    input.target = undefined;
    input.modelLookAt = undefined;
    return {};
  }
  const position = id && api.getWorldPosition(id);
  const goal = territoryGoal(input, params, state, api, position, params.explorerStopDistance ?? params.stopDistance);
  if (!goal) {
    input.target = undefined;
    input.modelLookAt = undefined;
    return {};
  }
  input.modelLookAt = state.engaged && position ? { nodeName: "Head", position } : undefined;
  input.target = {
    pose: goal,
    speed: params.speed,
    label: state.returning ? "home" : id === "plaza-coupe" ? "car" : "explorer"
  };
  return { targetLabel: input.target.label };
}"""

CONTACT_CODE = """const active = ctx.getCurrentAvatar();
const isHuman = id => {
  if (!id) return false;
  const entity = ctx.getEntity(id);
  return !!entity && (entity.model === 'global-explorer-model' ||
    entity.characterRef === 'explorer' || entity.characterRef === 'explorer-fast');
};
const id = isHuman(active) ? active : (isHuman('explorer-player') ? 'explorer-player' : null);
if (!id) return;
const p = ctx.getPosition(id);
if (!p) return;
const guards = [
  { id: "myth-landmark-vine-emissary", radius: 5.3, height: 12.48 },
  { id: "nocturne_district_00147", radius: 5.8, height: 7.5 },
  { id: "baked-visual-nocturne-sentinel-west", radius: 4.5, height: 13.8 }
];
// Timer contexts advance by their interval; the runner does not assign ctx.dt to timers.
ctx.guardContactCooldown = Math.max(0, (ctx.guardContactCooldown || 0) - (ctx.interval || 0.75));
let damage = ctx.getDamage();
if (damage < 100) {
  const inContact = guards.some(guard => {
    const entity = ctx.getEntity(guard.id);
    // The sentinel has its own timed fist impact script.
    if (entity?.scripts?.includes("foundry-sentinel-fist-strike")) return false;
    const g = ctx.getPosition(guard.id);
    return g && Math.hypot(p[0] - g[0], p[2] - g[2]) <= guard.radius &&
      Math.abs(p[1] - g[1]) <= guard.height / 2 + 1.5;
  });
  if (!inContact || ctx.guardContactCooldown > 0) return;
  ctx.guardContactCooldown = 1.5;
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
  const drive = input.isControlled ? (input.actions.forward || 0) - (input.actions.backward || 0) : 0;
  const turn = input.isControlled ? (input.actions.turn_left || 0) - (input.actions.turn_right || 0) : 0;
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
                "keyboard": {"w": "forward", "s": "backward", "a": "turn_left", "d": "turn_right", "space": "primary"},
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
            "params": {"explorerId": "explorer-player", "home": [435, 7.30, -195],
                       "territoryRadius": 30, "pursuitRadius": 38, "detectionRadius": 22,
                       "explorerStopDistance": 4, "detectionRange": 100, "eyeHeight": 4,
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
