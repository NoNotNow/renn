"""Install the Nox guard's close-range vine snatch in the example world."""
import json
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
ENTITY = "myth-landmark-vine-emissary"
STRIKE = "nox-vine-strike"
HUMAN_HELPER = runpy.run_path("scripts/install-foundry-patrol.py")["HUMAN_HELPER"]
CODE = HUMAN_HELPER + """
function transform(input, dt, params, state, api) {
  const player = resolveHuman(input, params, api);
  const target = input.target;
  const visible = input.modelLookAt?.nodeName === 'Head';
  const position = input.modelLookAt?.position || (state.phase === 'pull' || state.phase === 'release'
    ? (player ? api.getWorldPosition(player) : null) : null);
  const eligible = !input.isControlled && !input.modelFrozen && player &&
    player !== input.entityId &&
    ((target?.label === 'explorer' && visible) ||
      (input.grabbedEntityId === player && state.player === player)) && position;
  state.cooldown = Math.max(0, (state.cooldown || 0) - dt);
  if (!eligible || (state.player && state.player !== player)) {
    state.phase = null;
    state.player = null;
    state.time = 0;
    return {};
  }
  const dx = position[0] - input.position[0], dz = position[2] - input.position[2];
  const distance = Math.hypot(dx, dz);
  const yaw = distance > 0.001 ? Math.atan2(-dx, -dz) : input.rotation[1];
  const angle = Math.atan2(Math.sin(yaw - input.rotation[1]), Math.cos(yaw - input.rotation[1]));
  const grabbed = input.grabbedEntityId === player;
  if (!state.phase) {
    if (state.cooldown || distance > params.range || Math.abs(angle) > 0.3) return {};
    state.phase = 'windup';
    state.player = player;
    state.time = 0;
  }
  if (distance > params.range * 1.6 || (state.phase === 'pull' && !grabbed)) {
    state.phase = null;
    state.player = null;
    state.cooldown = params.cooldown;
    return {};
  }
  // Hold position and keep facing the target throughout the snatch.
  input.target = {
    pose: { position: input.position.slice(), rotation: [0, yaw, 0] },
    speed: 0, label: 'explorer'
  };
  state.time += dt;
  const front = (height, length) => [
    input.position[0] - Math.sin(yaw) * length,
    input.position[1] + height,
    input.position[2] - Math.cos(yaw) * length
  ];
  const ease = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;
  const grab = () => {
    input.modelGrab = {
      targetId: player, socketName: 'GrabSocket', reach: params.reach,
      preserveContact: true, allowKinematic: true
    };
  };
  if (state.phase === 'windup') {
    input.modelReach = { position: front(-1, 3.8), bend: 1 };
    if (state.time >= params.windupSeconds) { state.phase = 'strike'; state.time = 0; }
  } else if (state.phase === 'strike') {
    input.modelReach = { position, bend: 0.1 };
    grab();
    if (grabbed) { state.phase = 'pull'; state.time = 0; state.start = position.slice(); }
    else if (state.time >= params.strikeSeconds) {
      state.phase = 'recover'; state.time = 0;
    }
  } else if (state.phase === 'pull') {
    const t = ease(state.time / params.pullSeconds);
    const end = front(-2, 4.3);
    input.modelReach = { position: state.start.map((v, i) => mix(v, end[i], t)), bend: 0.7 };
    grab();
    if (state.time >= params.pullSeconds) { state.phase = 'release'; state.time = 0; }
  } else if (state.phase === 'release') {
    input.modelReach = { position: front(-1, 6), bend: 0.1 };
    if (grabbed) input.modelThrow = {
      targetId: player,
      velocity: [-Math.sin(yaw) * params.throwSpeed, params.throwUpSpeed, -Math.cos(yaw) * params.throwSpeed]
    };
    state.phase = 'recover'; state.time = 0;
  } else if (state.phase === 'recover') {
    input.modelReach = { position: front(-1, 3.8), bend: 1 };
    if (state.time >= params.recoverySeconds) {
      state.phase = null; state.player = null; state.cooldown = params.cooldown;
    }
  }
  return {};
}"""


def config():
    return {
        "type": "custom", "priority": 8, "enabled": True, "name": "Nox vine snatch",
        "params": {"explorerId": "explorer-player", "range": 8, "reach": 1.3,
                   "windupSeconds": .65, "strikeSeconds": .55, "pullSeconds": .8,
                   "recoverySeconds": .6, "cooldown": 3, "throwSpeed": 12, "throwUpSpeed": 5},
        "code": CODE,
    }


def replace_entity(text, entity_id, entity):
    """Keep the other entities in their existing compact or formatted form."""
    import re
    match = re.search(r'^  "entities"\s*:\s*\[', text, re.MULTILINE)
    if not match:
        raise ValueError("Missing entities")
    decoder = json.JSONDecoder()
    offset = match.end()
    while True:
        while text[offset].isspace() or text[offset] == ",":
            offset += 1
        if text[offset] == "]":
            raise ValueError(f"Missing entity {entity_id}")
        value, end = decoder.raw_decode(text, offset)
        if value["id"] == entity_id:
            formatted = json.dumps(entity, ensure_ascii=False, indent=2).replace("\n", "\n    ")
            return text[:offset] + formatted + text[end:]
        offset = end


def install(text):
    world = json.loads(text)
    entity = next(e for e in world["entities"] if e["id"] == ENTITY)
    chain = [key for key in entity["transformers"] if key not in (STRIKE, "nox-guard-car-lift")]
    chain.insert(chain.index("nox-guard-running"), STRIKE)
    entity["transformers"] = chain
    world["transformers"][STRIKE] = config()
    replace = runpy.run_path("scripts/install-foundry-patrol.py")["replace_section"]
    result = replace_entity(text, ENTITY, entity)
    result = replace(result, "transformers", world["transformers"])
    assert json.loads(result) == world
    return result


if __name__ == "__main__":
    WORLD.write_text(install(WORLD.read_text()))
