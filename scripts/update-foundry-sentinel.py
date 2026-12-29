"""Apply the Foundry sentinel behavior to a parsed Self Hunt world document."""

SENTINEL = "baked-visual-nocturne-sentinel-west"
ATTACK = "foundry-sentinel-fist-strike"

from pathlib import Path
import re

ATTACK_CODE = Path(__file__).with_name("foundry-sentinel-strike.js").read_text()


def apply(world):
    transforms = world["transformers"]
    transforms["foundry-car-detection"]["params"].update(explorerStopDistance=2.5, stopDistance=2.5, speed=10.5)
    chase = transforms["foundry-car-detection"]
    chase["code"] = re.sub(r'  // Align the right fist with the target once the sentinel reaches striking range\.\n'
        r'  if \(state\.engaged && position &&\n.*?\n    goal\.rotation\[1\] \+= 0\.93;\n  }\n',
        '', chase["code"], flags=re.DOTALL)
    chase["code"] = chase["code"].replace("  const id = resolveHuman(input, params, api);",
        '  const id = input.controlledEntityId === "plaza-coupe" ? "plaza-coupe" : resolveHuman(input, params, api);')
    chase["code"] = chase["code"].replace('input.controlledEntityId === "plaza-coupe" ?',
        'input.controlledEntityId === "plaza-coupe" && api.getEntity("plaza-coupe") ?')
    chase["code"] = chase["code"].replace('label: state.returning ? "home" : "explorer"',
        'label: state.returning ? "home" : id === "plaza-coupe" ? "car" : "explorer"')
    wake = transforms.get("guard-wake")
    if wake:
        wake["code"] = wake["code"].replace("  const id = resolveHuman(input, params, api);",
            '  const id = input.entityId === "baked-visual-nocturne-sentinel-west" && input.controlledEntityId === "plaza-coupe"\n'
            '    ? "plaza-coupe" : resolveHuman(input, params, api);')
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
    { nodeName: "R_Shoulder", pitch: pose.shoulder || 0 },
    { nodeName: "R_Elbow", pitch: pose.elbow || 0 }
  ];
"""
        assert joint_marker in code
        code = code.replace(joint_marker, joints + joint_marker, 1)
    if 'nodeName: "R_Elbow", pitch: pose.elbow' not in code:
        code = code.replace('{ nodeName: "R_Shoulder", pitch: pose.shoulder || 0 }',
            '{ nodeName: "R_Shoulder", pitch: pose.shoulder || 0 },\n'
            '    { nodeName: "R_Elbow", pitch: pose.elbow || 0 }')
    if "input.modelStrike =" not in code:
        code = code.replace(marker, """  input.modelStrike = pose.target && pose.weight > 0
    ? { position: pose.target, weight: pose.weight } : undefined;
""" + marker, 1)
    walker["code"] = code
    world.setdefault("scripts", {})[ATTACK] = {"event": "onUpdate", "source": ATTACK_CODE}
    robot = next(e for e in world["entities"] if e["id"] == SENTINEL)
    if ATTACK not in robot.setdefault("scripts", []):
        robot["scripts"].append(ATTACK)
