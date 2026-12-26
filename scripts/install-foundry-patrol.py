"""Install the west sentinel's waypoint input and kinematic movement chain."""
import json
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
    entity.update(model="foundry-robot-articulated", position=[412, 7.30, -190],
                  rotation=[0, 0, 0], modelRotation=[0, 3.141592653589793, 0],
                  bodyType="kinematic",
                  colliderEnabled=True, shape={"type": "box", "width": 3.5,
                  "height": 13.8, "depth": 3}, transformers=[CONTROLS, WALKER],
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
            "params": {"speed": 2.3, "turnRate": 0.9}, "code": WALKER_CODE,
        },
        INPUT: {
            "type": "targetPoseInput", "priority": 5, "enabled": True,
            "params": {
                "speed": 2.3, "mode": "cycle", "positionEpsilon": 0.05,
                "rotationEpsilon": 0.04,
                "poses": [
                    {"position": [412, 7.30, -190], "rotation": [0, 0, 0]},
                    {"position": [412, 7.30, -204], "rotation": [0, 0, 0]},
                    {"position": [412, 7.30, -204], "rotation": [0, 3.141592653589793, 0]},
                    {"position": [412, 7.30, -190], "rotation": [0, 3.141592653589793, 0]},
                    {"position": [412, 7.30, -190], "rotation": [0, 0, 0]},
                ],
            },
        },
        MOVEMENT: {
            "type": "kinematicMovement", "priority": 6, "enabled": True,
            "params": {"maxRotationRate": 1.3},
        },
    })
    result = replace_section(result, "scripts", world.get("scripts", {}))
    result = replace_section(result, "transformers", world["transformers"])
    assert json.loads(result) == world
    return result


if __name__ == "__main__":
    WORLD.write_text(install(WORLD.read_text()))
