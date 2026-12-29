"""Apply the Foundry sentinel behavior to a parsed Self Hunt world document."""

SENTINEL = "baked-visual-nocturne-sentinel-west"
ATTACK = "foundry-sentinel-fist-strike"

ATTACK_CODE = """const id = ctx.entity.id;
const activeId = ctx.getCurrentAvatar();
if (activeId === id) {
  ctx.foundryAttack = undefined;
  ctx.setTransformerParam(id, "custom", "attackPose", { shoulder: 0, waist: 0 });
  return;
}
const isHuman = entity => !!entity && (entity.model === "global-explorer-model" ||
  entity.characterRef === "explorer" || entity.characterRef === "explorer-fast");
const active = activeId ? ctx.getEntity(activeId) : null;
const explorer = ctx.getEntity("explorer-player");
// The boarding script keeps the seated explorer's position current. Cars are never targets.
const playerId = isHuman(active) ? activeId : isHuman(explorer) ? explorer.id : null;
const robot = ctx.getPosition(id);
const player = playerId && playerId !== id ? ctx.getPosition(playerId) : null;
const forward = ctx.getForwardVector(id);
const x = player && robot ? player[0] - robot[0] : 0;
const z = player && robot ? player[2] - robot[2] : 0;
const distance = Math.hypot(x, z);
const inTerritory = !!(player && robot &&
  Math.hypot(player[0] - 435, player[2] + 195) <= 30 &&
  Math.hypot(robot[0] - 435, robot[2] + 195) <= 38);
const inRange = !!(inTerritory && forward && distance > 0.001 && distance <= 5.2 &&
  Math.abs(player[1] - (robot[1] - 6.9)) <= 3 &&
  (forward[0] * x + forward[2] * z) / distance >= 0.35);
const attack = ctx.foundryAttack ??= { targetId: null, elapsed: 0, checked: false };
if (attack.targetId && (attack.targetId !== playerId || !inTerritory)) {
  attack.targetId = null;
  attack.elapsed = 0;
  attack.checked = false;
}
if (!attack.targetId && inRange) {
  attack.targetId = playerId;
  attack.elapsed = 0;
  attack.checked = false;
}
let shoulder = 0, waist = 0;
if (attack.targetId) {
  attack.elapsed += Math.max(0, ctx.dt);
  const t = attack.elapsed;
  const ease = v => { const u = Math.max(0, Math.min(1, v)); return u * u * (3 - 2 * u); };
  if (t < 0.65) {
    const u = ease(t / 0.65);
    shoulder = -2.7 * u;
    waist = -0.15 * u;
  } else if (t < 0.9) {
    const u = ease((t - 0.65) / 0.25);
    shoulder = -2.7 + 1.55 * u;
    waist = -0.15 + 1.3 * u;
  } else if (t < 1.05) {
    shoulder = -1.15;
    waist = 1.15;
  } else if (t < 1.65) {
    const u = 1 - ease((t - 1.05) / 0.6);
    shoulder = -1.15 * u;
    waist = 1.15 * u;
  }
  if (t >= 0.9 && !attack.checked) {
    attack.checked = true;
    // The right fist lands ahead and to the right of the robot's centerline.
    const fistX = forward ? forward[0] * 2.33 - forward[2] * 3.1 : 0;
    const fistZ = forward ? forward[2] * 2.33 + forward[0] * 3.1 : 0;
    if (inRange && playerId === attack.targetId && Math.hypot(x - fistX, z - fistZ) <= 1.65) {
      ctx.setDamage(Math.min(100, ctx.getDamage() + 15));
    }
  }
  if (t >= 1.95) {
    attack.targetId = null;
    attack.elapsed = 0;
    attack.checked = false;
  }
}
ctx.setTransformerParam(id, "custom", "attackPose", { shoulder, waist });"""


def apply(world):
    transforms = world["transformers"]
    transforms["foundry-car-detection"]["params"].update(explorerStopDistance=4.2, stopDistance=4.2, speed=10.5)
    chase = transforms["foundry-car-detection"]
    aim_marker = '  input.modelLookAt = state.engaged && position ?'
    aim = """  // Align the right fist with the target once the sentinel reaches striking range.
  if (state.engaged && position &&
      Math.hypot(position[0] - input.position[0], position[2] - input.position[2]) <= params.explorerStopDistance + 0.05) {
    goal.rotation[1] += 0.93;
  }
"""
    if aim not in chase["code"]:
        assert aim_marker in chase["code"]
        chase["code"] = chase["code"].replace(aim_marker, aim + aim_marker, 1)
    transforms["foundry-patrol-path"]["params"]["speed"] = 7.5
    transforms["foundry-patrol-movement"]["params"]["maxRotationRate"] = 2.4
    walker = transforms["foundry-walker-movement"]
    walker["params"].update(speed=6.5, turnRate=1.7)
    code = walker["code"]
    code = code.replace('  input.modelJoint = { nodeName: "R_Shoulder", pitch: params.attackPitch || 0 };\n', "")
    marker = "  const drive ="
    pose = """  const pose = params.attackPose || {};
"""
    if 'const pose = params.attackPose || {};' not in code:
        assert marker in code
        code = code.replace(marker, pose + marker, 1)
    if '{ nodeName: "Waist", pitch: pose.waist' not in code:
        joint_marker = '  const drive ='
        joints = """  input.modelJoints = [
    { nodeName: "Waist", pitch: pose.waist || 0 },
    { nodeName: "R_Shoulder", pitch: pose.shoulder || 0 }
  ];
"""
        assert joint_marker in code
        code = code.replace(joint_marker, joints + joint_marker, 1)
    walker["code"] = code
    world.setdefault("scripts", {})[ATTACK] = {"event": "onUpdate", "source": ATTACK_CODE}
    robot = next(e for e in world["entities"] if e["id"] == SENTINEL)
    if ATTACK not in robot.setdefault("scripts", []):
        robot["scripts"].append(ATTACK)
