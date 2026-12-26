"""Install the west sentinel's short, flat patrol on the Foundry approach."""
import json
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
ENTITY = "baked-visual-nocturne-sentinel-west"
SCRIPT = "foundry-sentinel-patrol"
SOURCE = """const t = ctx.time % 16.8;
const smooth = x => x * x * (3 - 2 * x);
let z, yaw;
if (t < 6) {
  z = -190 - 14 * smooth(t / 6);
  yaw = Math.PI;
} else if (t < 8.4) {
  z = -204;
  yaw = Math.PI + Math.PI * smooth((t - 6) / 2.4);
} else if (t < 14.4) {
  z = -204 + 14 * smooth((t - 8.4) / 6);
  yaw = 2 * Math.PI;
} else {
  z = -190;
  yaw = 2 * Math.PI + Math.PI * smooth((t - 14.4) / 2.4);
}
ctx.setPosition(undefined, 412, 7.30, z);
ctx.setRotation(undefined, 0, yaw, 0);"""


def install(text):
    world = json.loads(text)
    entity = next(e for e in world["entities"] if e["id"] == ENTITY)
    world["assets"]["foundry-robot-articulated"] = {
        "type": "model", "path": "assets/foundry-robot-articulated.glb"
    }
    entity.update(model="foundry-robot-articulated", position=[412, 7.30, -190],
                  rotation=[0, 3.141592653589793, 0], bodyType="kinematic",
                  colliderEnabled=True, shape={"type": "box", "width": 3.5,
                  "height": 13.8, "depth": 3})
    entity["scripts"] = list(dict.fromkeys([*entity.get("scripts", []), SCRIPT]))
    world["entities"] = [e for e in world["entities"] if e["id"] not in
                         {"foundry-foot-west-left", "foundry-foot-west-right"}]
    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    result = patch(text, world)
    scripts = world.setdefault("scripts", {})
    scripts[SCRIPT] = {"event": "onUpdate", "source": SOURCE}
    old_scripts = json.dumps(json.loads(result).get("scripts", {}), ensure_ascii=False, indent=2).replace("\n", "\n  ")
    new_scripts = json.dumps(scripts, ensure_ascii=False, indent=2).replace("\n", "\n  ")
    marker = '"scripts": ' + old_scripts
    if marker not in result:
        raise ValueError("Unexpected scripts formatting")
    result = result.replace(marker, '"scripts": ' + new_scripts, 1)
    assert json.loads(result) == world
    return result


if __name__ == "__main__":
    WORLD.write_text(install(WORLD.read_text()))
