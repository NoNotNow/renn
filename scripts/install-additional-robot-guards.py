"""Install human-targeting guards on the remaining Self Hunt robot models."""
import json
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")

HUMAN_HELPER = runpy.run_path("scripts/install-foundry-patrol.py")["HUMAN_HELPER"]
MOVE = "additional-robot-guard-chase"
STEER = "additional-robot-guard-movement"
ATTACK = "additional-robot-guard-contact"

# Range is measured from the model's center, with a separate height limit.
PROFILES = {
    "baked-visual-nocturne-sentinel-east": {"radius": 4.5, "height": 9.5, "speed": 6.5, "stop": 2.4, "drone": False},
    "nocturne_district_00145": {"radius": 3.5, "height": 6.5, "speed": 4.5, "stop": 1.8, "drone": False},
    # The explorer runs at 7.56 m/s. Leave enough distance gain to escape a drone.
    "foundry-maintenance-drone-west": {"radius": 3.5, "height": 8, "speed": 5.5, "stop": 1.2, "drone": True},
    "foundry-maintenance-drone-east": {"radius": 3.5, "height": 8, "speed": 5.5, "stop": 1.2, "drone": True},
}
PROFILE_CODE = "const profiles = " + json.dumps(PROFILES) + ";\n"

MOVE_CODE = HUMAN_HELPER + "\n" + PROFILE_CODE + """
function transform(input, dt, params, state, api) {
  const id = resolveHuman(input, params, api);
  const position = id && api.getWorldPosition(id);
  if (input.isControlled || !position) {
    input.target = undefined;
    return {};
  }
  const profile = profiles[input.entityId];
  const dx = position[0] - input.position[0], dz = position[2] - input.position[2];
  const distance = Math.hypot(dx, dz);
  const step = distance > profile.stop ? (distance - profile.stop) / distance : 0;
  const motion = params.attackMotion || {};
  const dive = motion.dive || 0;
  const y = profile.drone ? position[1] + 5 - 3.5 * dive : input.position[1];
  const yaw = distance > 0.001 ? Math.atan2(-dx, -dz) : input.rotation[1];
  input.target = {
    pose: {
      position: [input.position[0] + dx * step, y, input.position[2] + dz * step],
      rotation: [motion.pitch || 0, yaw, 0]
    },
    speed: profile.speed,
    label: "explorer"
  };
  return { targetLabel: "explorer" };
}
"""

ATTACK_CODE = HUMAN_HELPER + "\n" + PROFILE_CODE + """
const id = ctx.entity.id;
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
  Math.hypot(target[0] - robot[0], target[2] - robot[2]) <= profile.radius &&
  Math.abs(target[1] - robot[1]) <= profile.height);
if (!attack.targetId && close) attack.targetId = targetId;
let pitch = 0, dive = 0;
if (attack.targetId) {
  attack.elapsed += Math.max(0, ctx.dt || 0);
  const t = attack.elapsed;
  const ease = v => { const u = Math.max(0, Math.min(1, v)); return u * u * (3 - 2 * u); };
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
    if (close && targetId === attack.targetId && Math.abs(target[1] - robot[1]) <= hitHeight) {
      ctx.setDamage(Math.min(100, ctx.getDamage() + 10));
    }
  }
  if (t >= 1.8) reset();
}
ctx.setTransformerParam(id, "custom", "attackMotion", { pitch, dive });
"""


def apply(world):
    entities = {entity["id"]: entity for entity in world["entities"]}
    # Only the named robot entities receive these behaviors.
    for entity_id in PROFILES:
        entity = entities[entity_id]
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
