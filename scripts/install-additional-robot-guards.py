"""Install human-targeting guards on the remaining Self Hunt robot models."""
import json
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")

HUMAN_HELPER = runpy.run_path("scripts/install-foundry-patrol.py")["HUMAN_HELPER"]
TERRITORY_HELPER = runpy.run_path("scripts/install-foundry-patrol.py")["TERRITORY_HELPER"]
MOVE = "additional-robot-guard-chase"
STEER = "additional-robot-guard-movement"
ATTACK = "additional-robot-guard-contact"

# Range is measured from the model's center, with a separate height limit.
PROFILES = {
    "baked-visual-nocturne-sentinel-east": {"radius": 5.2, "height": 13.8, "speed": 6.5, "stop": 4.2, "drone": False, "home": [458, 7.75, -132]},
    "nocturne_district_00145": {"radius": 3.5, "height": 6.5, "speed": 4.5, "stop": 1.8, "drone": False, "home": [418, 3.0840511440107674, -131]},
    # The explorer runs at 7.56 m/s. Leave enough distance gain to escape a drone.
    "foundry-maintenance-drone-west": {"radius": 3.5, "height": 8, "speed": 5.5, "stop": 1.2, "drone": True, "home": [423, 6.5, -179]},
    "foundry-maintenance-drone-east": {"radius": 3.5, "height": 8, "speed": 5.5, "stop": 1.2, "drone": True, "home": [447, 6.5, -132]},
}
PROFILE_CODE = "const profiles = " + json.dumps(PROFILES) + ";\n"

MOVE_CODE = HUMAN_HELPER + "\n" + TERRITORY_HELPER + "\n" + PROFILE_CODE + """
function transform(input, dt, params, state, api) {
  const id = resolveHuman(input, params, api);
  const position = id && api.getWorldPosition(id);
  const profile = profiles[input.entityId];
  if (input.isControlled || !profile) {
    state.engaged = false;
    state.returning = false;
    input.target = undefined;
    return {};
  }
  const goal = territoryGoal(input, { ...params, home: profile.home }, state, api, position, profile.stop);
  if (!goal) {
    input.target = undefined;
    return {};
  }
  const motion = params.attackMotion || {};
  const dive = motion.dive || 0;
  if (profile.drone) {
    goal.position[1] = state.returning ? profile.home[1] : position[1] + 5 - 3.5 * dive;
  }
  if (input.entityId === "baked-visual-nocturne-sentinel-east") {
    input.modelJoints = [{ nodeName: "R_Shoulder", pitch: motion.shoulder || 0 }];
    if (state.engaged && position &&
        Math.hypot(position[0] - input.position[0], position[2] - input.position[2]) <= profile.stop + 0.05) {
      goal.rotation[1] += 0.93;
    }
  } else {
    goal.rotation[0] = motion.pitch || 0;
  }
  input.target = {
    pose: goal,
    speed: profile.speed,
    label: state.returning ? "home" : "explorer"
  };
  return {};
}
"""

ATTACK_CODE = HUMAN_HELPER + "\n" + PROFILE_CODE + """
const id = ctx.entity.id;
if (ctx.getCurrentAvatar() === id) {
  ctx.additionalRobotAttack = undefined;
  ctx.setTransformerParam(id, "custom", "attackMotion", { pitch: 0, dive: 0, shoulder: 0 });
  return;
}
const targetId = resolveHuman(
  { entityId: id, controlledEntityId: ctx.getCurrentAvatar() },
  { explorerId: "explorer-player" },
  { getEntity: key => ctx.getEntity(key) }
);
const target = targetId && ctx.getPosition(targetId);
const robot = ctx.getPosition(id);
const profile = profiles[id];
const attack = ctx.additionalRobotAttack ??= { targetId: null, elapsed: 0, checked: false };
const reset = () => { attack.targetId = null; attack.elapsed = 0; attack.checked = false; };
if (!target || !robot || !profile || attack.targetId && attack.targetId !== targetId) reset();
const close = !!(target && robot && profile &&
  Math.hypot(target[0] - profile.home[0], target[2] - profile.home[2]) <= 30 &&
  Math.hypot(robot[0] - profile.home[0], robot[2] - profile.home[2]) <= 38 &&
  Math.hypot(target[0] - robot[0], target[2] - robot[2]) <= profile.radius &&
  Math.abs(target[1] - robot[1]) <= profile.height);
if (!attack.targetId && close) attack.targetId = targetId;
let pitch = 0, dive = 0, shoulder = 0;
if (attack.targetId) {
  attack.elapsed += Math.max(0, ctx.dt || 0);
  const t = attack.elapsed;
  const ease = v => { const u = Math.max(0, Math.min(1, v)); return u * u * (3 - 2 * u); };
  if (t < 0.5) shoulder = -2.7 * ease(t / 0.5);
  else if (t < 0.75) shoulder = -2.7 + 1.55 * ease((t - 0.5) / 0.25);
  else if (t < 1.4) shoulder = -1.15 * (1 - ease((t - 0.75) / 0.65));
  if (t < 0.5) {
    pitch = 0.15 * ease(t / 0.5);
    if (profile.drone) dive = 0.85 * ease(t / 0.5);
  } else if (t < 0.75) {
    const u = ease((t - 0.5) / 0.25);
    pitch = 0.15 - (profile.drone ? 0.65 : 0.30) * u;
    dive = profile.drone ? 0.85 + 0.15 * u : u;
  } else if (t < 1.4) {
    const u = 1 - ease((t - 0.75) / 0.65);
    pitch = (profile.drone ? -0.5 : -0.15) * u;
    dive = u;
  }
  if (t >= 0.75 && !attack.checked) {
    attack.checked = true;
    const hitHeight = profile.drone ? 3.5 : profile.height;
    let impact = close && targetId === attack.targetId && Math.abs(target[1] - robot[1]) <= hitHeight;
    if (impact && id === "baked-visual-nocturne-sentinel-east") {
      const forward = ctx.getForwardVector(id);
      const fistX = forward ? forward[0] * 2.33 - forward[2] * 3.1 : Infinity;
      const fistZ = forward ? forward[2] * 2.33 + forward[0] * 3.1 : Infinity;
      impact = Math.hypot(target[0] - robot[0] - fistX, target[2] - robot[2] - fistZ) <= 1.65;
    }
    if (impact) {
      ctx.setDamage(Math.min(100, ctx.getDamage() + 10));
    }
  }
  if (t >= 1.8) reset();
}
ctx.setTransformerParam(id, "custom", "attackMotion", { pitch, dive, shoulder });
"""


def apply(world):
    entities = {entity["id"]: entity for entity in world["entities"]}
    # Only the named robot entities receive these behaviors.
    for entity_id in PROFILES:
        entity = entities[entity_id]
        if entity_id == "baked-visual-nocturne-sentinel-east":
            # Same sentinel model as the west guard, with distance-driven joints.
            entity["model"] = "foundry-robot-articulated"
            entity["modelRotation"] = [0, 3.141592653589793, 0]
        entity["bodyType"] = "kinematic"
        for key in ("transformers", "scripts"):
            entity.setdefault(key, [])
        for transformer in (MOVE, STEER):
            if transformer not in entity["transformers"]:
                entity["transformers"].append(transformer)
        if ATTACK not in entity["scripts"]:
            entity["scripts"].append(ATTACK)
    world.setdefault("transformers", {}).update({
        MOVE: {"type": "custom", "priority": 6, "enabled": True, "name": "Robot guard pursuit",
               "params": {"explorerId": "explorer-player"}, "code": MOVE_CODE},
        STEER: {"type": "kinematicMovement", "priority": 8, "enabled": True, "name": "Robot guard movement",
                "params": {"maxRotationRate": 2.4}},
    })
    world.setdefault("scripts", {})[ATTACK] = {"event": "onUpdate", "source": ATTACK_CODE}
    return world


def install(text):
    world = apply(json.loads(text))
    replace = runpy.run_path("scripts/install-foundry-patrol.py")["replace_section"]
    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    for key in ("scripts", "transformers"):
        text = replace(text, key, world[key])
    return patch(text, world)


if __name__ == "__main__":
    WORLD.write_text(install(WORLD.read_text()))
