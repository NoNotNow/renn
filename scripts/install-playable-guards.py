"""Install player controls on the Self Hunt guards without replacing their world AI."""
import json
import math
import re
import runpy
import subprocess
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
EAST = "baked-visual-nocturne-sentinel-east"
WEST = "baked-visual-nocturne-sentinel-west"
MODELS = {
    WEST: ("foundry-robot-articulated", "global-foundry-sentinel"),
    EAST: ("foundry-robot-articulated", "global-foundry-sentinel"),
    "myth-landmark-vine-emissary": ("alien-vine-guard", "global-nox-vine"),
    "nocturne_district_00145": ("robot-surveyor", "global-surveyor"),
    "nocturne_district_00147": ("robot-hauler-guard", "global-tracked-hauler"),
    "foundry-maintenance-drone-west": ("robot-hover-drone", "global-maintenance-drone"),
    "foundry-maintenance-drone-east": ("robot-hover-drone", "global-maintenance-drone"),
}


def install(text):
    world = json.loads(text)
    entities = {entity["id"]: entity for entity in world["entities"]}
    shared = runpy.run_path("scripts/install-foundry-patrol.py")
    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    replace = shared["replace_section"]
    controls = json.loads(subprocess.check_output([
        "node", "--import", "tsx", "--input-type=module", "-e",
        "import { GUARD_TRANSFORMERS, GUARD_INPUT, GUARD_WALK, GUARD_HOVER, GUARD_STRIKE, NOX_GRIP } from './src/globalCharacters/guardControls.ts'; "
        "console.log(JSON.stringify({transformers: GUARD_TRANSFORMERS, input: GUARD_INPUT, walk: GUARD_WALK, hover: GUARD_HOVER, strike: GUARD_STRIKE, grip: NOX_GRIP}))",
    ], text=True))
    world["transformers"].update(controls["transformers"])
    world["transformers"][shared["CONTROLS"]]["inputMapping"]["keyboard"]["space"] = "primary"
    for entity_id, stage in ((WEST, controls["strike"]), (EAST, controls["strike"]),
                             ("myth-landmark-vine-emissary", controls["grip"])):
        stages = entities[entity_id].setdefault("transformers", [])
        if stage not in stages:
            stages.append(stage)
    for entity_id, (local, global_id) in MODELS.items():
        # Keep a disk path for portable/headless world exports. The renderer resolves
        # the reserved ID to the same shared model in every world.
        world["assets"][global_id] = {"type": "model", "path": world["assets"].get(
            global_id, world["assets"].get(local, {"path": f"assets/{local}.glb"})
        )["path"]}
        entities[entity_id]["model"] = global_id
    used_models = {entity.get("model") for entity in world["entities"]}
    for local, _ in MODELS.values():
        if local not in used_models:
            world["assets"].pop(local, None)
    walker = world["transformers"][shared["WALKER"]]
    walker["code"] = walker["code"].replace(
        "const drive = (input.actions.forward || 0) - (input.actions.backward || 0);",
        "const drive = input.isControlled ? (input.actions.forward || 0) - (input.actions.backward || 0) : 0;"
    ).replace(
        "const turn = (input.actions.turn_left || 0) - (input.actions.turn_right || 0);",
        "const turn = input.isControlled ? (input.actions.turn_left || 0) - (input.actions.turn_right || 0) : 0;"
    )

    def avatar(distance, height):
        return {"enabled": True, "preferredCamera": {
            "control": "follow", "mode": "thirdPerson", "distance": distance, "height": height}}

    ground_controller = {"maxStepHeight": .5, "maxSlopeAngle": math.pi / 4, "snapToGroundDistance": .3}

    # Both sentinels use the same manual walk and the same strike animation.
    # Their patrol origins and territory settings remain independent.
    east = entities[EAST]
    for sentinel_id in (WEST, EAST):
        entities[sentinel_id]["modelColliders"] = [
            {"nodeName": "R_Elbow", "shape": {"type": "box", "width": .95, "height": 3, "depth": 1.05},
             "offset": [0, -1.7, .15]},
            {"nodeName": "R_StrikeSocket", "shape": {"type": "sphere", "radius": .55}},
        ]
    east.update(colliderEnabled=True, shape={"type": "box", "width": 3.5, "height": 13.8, "depth": 3},
                characterController=ground_controller, avatar=avatar(24, 9))
    east["transformers"] = [shared["CONTROLS"], *[key for key in east.get("transformers", [])
                            if key not in (shared["CONTROLS"], shared["WALKER"], controls["strike"])],
                            shared["WALKER"], controls["strike"]]
    east["scripts"] = [key for key in east.get("scripts", []) if key != "additional-robot-guard-contact"]
    strike = "foundry-sentinel-fist-strike"
    if strike not in east["scripts"]:
        east["scripts"].append(strike)
    source = world["scripts"][strike]["source"]
    if "if (activeId === id)" not in source:
        source = source.replace("const activeId = ctx.getCurrentAvatar();", """const activeId = ctx.getCurrentAvatar();
if (activeId === id) {
  ctx.foundryAttack = undefined;
  ctx.setTransformerParam(id, "custom", "attackPose", { shoulder: 0, waist: 0 });
  return;
}""")
    if "const home = id ===" not in source:
        source = source.replace("const id = ctx.entity.id;", "const id = ctx.entity.id;\n"
            'const home = id === "baked-visual-nocturne-sentinel-east" ? [458, 7.75, -132] : [435, 7.3, -195];')
        source = source.replace("player[0] - 435", "player[0] - home[0]").replace(
            "player[2] + 195", "player[2] - home[2]").replace(
            "robot[0] - 435", "robot[0] - home[0]").replace("robot[2] + 195", "robot[2] - home[2]")
    world["scripts"][strike]["source"] = source
    contact = world["scripts"]["additional-robot-guard-contact"]
    # The east sentinel now uses the shared Foundry strike script.
    contact["source"] = re.sub(
        r'    if \(impact && id === "baked-visual-nocturne-sentinel-east"\) \{\n.*?\n    \}\n',
        '', contact["source"], flags=re.DOTALL)
    if "ctx.additionalRobotAttack = undefined;" not in contact["source"]:
        contact["source"] = contact["source"].replace("const id = ctx.entity.id;", """const id = ctx.entity.id;
if (ctx.getCurrentAvatar() === id) {
  ctx.additionalRobotAttack = undefined;
  ctx.setTransformerParam(id, "custom", "attackMotion", { pitch: 0, dive: 0, shoulder: 0 });
  return;
}""")
    chase = world["transformers"]["additional-robot-guard-chase"]
    code = chase["code"]
    if 'input.modelJoints = [{ nodeName: "R_Shoulder"' in code:
        code = code.replace('    input.modelJoints = [{ nodeName: "R_Shoulder", pitch: motion.shoulder || 0 }];',
                            '    input.modelLookAt = state.engaged && position ? { nodeName: "Head", position } : undefined;')
        code = code.replace("  const position = id && api.getWorldPosition(id);",
            '  const position = id && api.getWorldPosition(id);\n'
            '  if (input.entityId === "baked-visual-nocturne-sentinel-east") input.modelLookAt = undefined;')
    code = code.replace("  const id = resolveHuman(input, params, api);",
        '  const id = input.entityId === "baked-visual-nocturne-sentinel-east" && input.controlledEntityId === "plaza-coupe"\n'
        '    ? "plaza-coupe" : resolveHuman(input, params, api);')
    code = code.replace('input.controlledEntityId === "plaza-coupe"\n',
                        'input.controlledEntityId === "plaza-coupe" && api.getEntity("plaza-coupe")\n')
    code = code.replace('"speed": 6.5, "stop": 4.2', '"speed": 6.5, "stop": 2.5')
    code = code.replace('label: state.returning ? "home" : "explorer"',
                        'label: state.returning ? "home" : id === "plaza-coupe" ? "car" : "explorer"')
    code = code.replace("""    if (state.engaged && position &&
        Math.hypot(position[0] - input.position[0], position[2] - input.position[2]) <= profile.stop + 0.05) {
      goal.rotation[1] += 0.93;
    }
""", "")
    chase["code"] = code

    # The surveyor walks on the ground. Maintenance drones retain their flight.
    for entity_id, hover in (("nocturne_district_00145", False),
                             ("foundry-maintenance-drone-west", True),
                             ("foundry-maintenance-drone-east", True)):
        entity = entities[entity_id]
        manual = controls["hover"] if hover else controls["walk"]
        keys = [controls["input"], *entity.get("transformers", []), manual]
        entity["transformers"] = list(dict.fromkeys(keys))
        entity.update(avatar=avatar(10, 4) if hover else avatar(14, 6), colliderEnabled=True,
                      shape={"type": "box", "width": 7.6 if hover else 6.8,
                             "height": 4.2 if hover else 5.6, "depth": 4.9 if hover else 7.5})
        if hover:
            entity.pop("characterController", None)
        else:
            entity["characterController"] = ground_controller
    runpy.run_path("scripts/update-foundry-sentinel.py")["apply"](world)
    for key in ("scripts", "transformers"):
        text = replace(text, key, world[key])
    result = patch(text, world)
    assert json.loads(result) == world
    return result


if __name__ == "__main__":
    WORLD.write_text(install(WORLD.read_text()))
