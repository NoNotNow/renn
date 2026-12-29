"""Install the tracked Foundry guard and its patrol and pursuit transformers."""
import json
import math
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
ENTITY = "nocturne_district_00147"
INPUT = "hauler-guard-input"
PATROL = "hauler-guard-patrol"
DETECTION = "hauler-guard-detection"
DRIVE = "hauler-guard-drive"
GRAB = "hauler-guard-grab"
ARM = "hauler-guard-manual-arm"
CENTER_Y = 4.07
MODEL_SCALE = 11.207571585457849
DRIVE_CODE = """function transform(input, dt, params, state, api) {
  // Dynamic tracked chassis: on wheels the suspension controller does the pushing, so walls,
  // drops and other bodies stop it instead of being driven through.
  const goal = input.isControlled ? null : input.target;
  const forward = api.vec.getForwardVector(input.rotation);
  const up = api.vec.getUpVector(input.rotation);
  const yaw = Math.atan2(-forward[0], -forward[2]);
  const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
  let thrust;
  let turn;
  let speed;
  if (goal) {
    const dx = goal.pose.position[0] - input.position[0];
    const dz = goal.pose.position[2] - input.position[2];
    const distance = Math.hypot(dx, dz);
    speed = goal.speed || params.speed;
    const heading = distance > params.stopDistance ? Math.atan2(-dx, -dz) : goal.pose.rotation[1];
    const delta = wrap(heading - yaw);
    turn = api.clamp(delta * params.headingGain, -1, 1);
    thrust = distance > params.stopDistance ? Math.max(0, Math.cos(delta)) : 0;
  } else {
    thrust = (input.actions.forward || 0) - (input.actions.backward || 0);
    turn = (input.actions.turn_left || 0) - (input.actions.turn_right || 0);
    speed = params.speed * (input.actions.boost ? params.boostMultiplier : 1);
  }
  const step = Math.max(dt, 1e-3);
  const forwardSpeed = api.vec.getForwardSpeed(input.velocity, forward);
  if (input.environment.vehicleSuspension) {
    // Wheels, not force: aim the throttle at the wanted speed and let the tyres push.
    const error = thrust * speed - forwardSpeed;
    const throttle = api.clamp(error / Math.max(0.5, Math.abs(speed) * params.throttleRange), -1, 1);
    // Differential track torque permits an autonomous pivot even at rest.
    // The suspension still supplies traction and collision response.
    const yawRate = input.angularVelocity[0] * up[0] + input.angularVelocity[1] * up[1] + input.angularVelocity[2] * up[2];
    const yawTorque = input.isControlled || !input.environment.isGrounded ? 0 : api.clamp(
      (turn * params.pivotRate - yawRate) * params.mass * params.pivotGain,
      -params.mass * params.pivotTorque, params.mass * params.pivotTorque
    );
    if (!throttle && !turn && Math.abs(yawTorque) < 1e-3) return {};
    return {
      vehicleControl: {
        throttle: throttle,
        steering: input.isControlled ? turn * params.steering : 0,
        power: params.mass * params.accel
      },
      torque: api.vec.scale(up, yawTorque)
    };
  }
  // Force, not delta-v: the chain applies one step of force, so mass * acceleration is the unit.
  const accel = api.clamp((thrust * speed - forwardSpeed) / step, -params.accel, params.accel);
  const force = api.vec.scale(forward, accel * params.mass);
  const addRotation = turn
    ? api.eulerDeltaAroundAxis(input.rotation, up, turn * params.turnRate * dt)
    : undefined;
  if (!accel && !addRotation) return {};
  return { force, addRotation };
}"""
PATROL_CODE = """function transform(input, dt, params, state, api) {
  // Waypoint loop for a force-driven chassis: advance on horizontal distance so a body that
  // settles a few centimetres low still counts as arrived.
  const poses = params.poses;
  if (!poses || !poses.length) return {};
  state.index = state.index || 0;
  const current = poses[state.index];
  const dx = current.position[0] - input.position[0];
  const dz = current.position[2] - input.position[2];
  if (Math.hypot(dx, dz) <= params.arriveRadius) state.index = (state.index + 1) % poses.length;
  const active = poses[state.index];
  input.target = {
    pose: { position: active.position, rotation: active.rotation },
    speed: params.speed,
    label: "patrol"
  };
  return { targetLabel: "patrol" };
}"""
ARM_CODE = """function transform(input, dt, params, state, api) {
  // Player-driven boom: the arrows aim it, holding space closes the claw on what it reaches.
  if (!input.isControlled) {
    // Hand the arm back to its authored idle and drop a grab the player left held.
    if (state.manualGrab && input.grabbedEntityId === state.manualGrab)
      input.modelThrow = { targetId: state.manualGrab, velocity: [0, 0, 0] };
    state.manualGrab = null;
    state.yaw = 0;
    state.pitch = 0;
    return {};
  }
  const turn = (input.actions.arm_left || 0) - (input.actions.arm_right || 0);
  // The boom runs along local +Z: a positive X rotation drops the claw, so +Y raises it.
  const lift = (input.actions.arm_down || 0) - (input.actions.arm_up || 0);
  state.yaw = api.clamp((state.yaw || 0) + turn * params.yawRate * dt, -params.yawLimit, params.yawLimit);
  state.pitch = api.clamp((state.pitch || 0) + lift * params.pitchRate * dt, -params.pitchLimit, params.pitchLimit);
  if (state.yaw || state.pitch)
    input.modelJoint = { nodeName: params.nodeName, yaw: state.yaw, pitch: state.pitch };
  if (input.actions.grip) {
    const held = input.grabbedEntityId;
    if (held) {
      state.manualGrab = held;
      input.modelGrab = { targetId: held, socketName: params.socketName, reach: params.reach };
    } else input.modelGrab = { socketName: params.socketName, reach: params.reach, nearest: true };
  } else if (state.manualGrab) {
    if (input.grabbedEntityId === state.manualGrab)
      input.modelThrow = { targetId: state.manualGrab, velocity: [0, 0, 0] };
    state.manualGrab = null;
  }
  return {};
}"""
TERRITORY_CHASE = """function transform(input, dt, params, state, api) {
  const id = resolveHuman(input, params, api);
  state.targetId = id;
  const position = id ? api.getWorldPosition(id) : null;
  input.modelLookAt = undefined;
  if (input.isControlled) { input.target = undefined; return {}; }
  const goal = territoryGoal(input, params, state, api, position, params.stopDistance);
  if (!goal) { input.target = undefined; return {}; }
  input.target = { pose: goal, speed: state.returning ? params.returnSpeed : params.speed,
    label: state.returning ? "territory-return" : "explorer" };
  return { targetLabel: input.target.label };
}"""

GRAB_CODE = """function transform(input, dt, params, state, api) {
  if (input.isControlled || input.modelFrozen) return {};
  state.cooldown = Math.max(0, (state.cooldown || 0) - dt);
  const playerId = resolveHuman(input, params, api);
  // A changed or missing human must release a previously held body without throwing it.
  const playerPosition = playerId ? api.getWorldPosition(playerId) : null;
  if (!playerId || playerId === input.entityId || !playerPosition) {
    state.held = 0;
    state.player = null;
    return {};
  }
  if (state.player !== playerId) {
    state.player = playerId;
    state.held = 0;
  }
  const held = input.grabbedEntityId;
  if (held) {
    if (held !== playerId) {
      state.held = 0;
      state.cooldown = params.cooldownSeconds;
      return {};
    }
    state.held = (state.held || 0) + dt;
    const position = playerPosition;
    const yaw = input.rotation[1];
    // Sweep the articulated arm from side to side while carrying the player.
    const swing = params.armYaw + Math.sin(state.held * Math.PI * 2 / params.swingSeconds) * params.swingAngle;
    input.modelJoint = { nodeName: "Arm", yaw: swing, pitch: params.armPitch };
    if (state.held >= params.holdSeconds) {
      input.modelThrow = {
        targetId: held,
        velocity: [-Math.sin(yaw + swing) * params.throwSpeed, params.throwUpSpeed,
                   -Math.cos(yaw + swing) * params.throwSpeed]
      };
      state.held = 0;
      state.cooldown = params.cooldownSeconds;
      return {};
    }
    input.modelGrab = { targetId: held, socketName: "GrabSocket", reach: params.reach, preserveContact: true, allowKinematic: true };
    const forward = api.vec.getForwardVector(input.rotation);
    input.target = {
      pose: {
        position: [input.position[0] + forward[0] * params.carryDistance, input.position[1], input.position[2] + forward[2] * params.carryDistance],
        rotation: input.rotation
      },
      speed: params.carrySpeed,
      label: "explorer"
    };
    return {};
  }
  state.held = 0;
  if (state.cooldown || input.target?.label !== "explorer") return {};
  const position = playerPosition;
  const distance = Math.hypot(position[0] - input.position[0], position[1] - input.position[1], position[2] - input.position[2]);
  if (distance > params.approachRange) return {};
  input.modelJoint = { nodeName: "Arm", yaw: params.armYaw, pitch: params.armPitch };
  input.modelGrab = { targetId: playerId, socketName: "GrabSocket", reach: params.reach, preserveContact: true, allowKinematic: true };
  return {};
}"""


def install(text):
    shared = runpy.run_path("scripts/install-foundry-patrol.py")
    world = json.loads(text)
    entity = next(e for e in world["entities"] if e["id"] == ENTITY)
    world["assets"]["robot-hauler-guard"] = {
        "type": "model", "path": "assets/robot-hauler-guard.glb"
    }
    entity.update(
        name="Foundry • tracked hauler guard", model="robot-hauler-guard",
        modelScale=[MODEL_SCALE] * 3, modelRotation=[0, math.pi, 0],
        position=[458, CENTER_Y, -155], rotation=[0, -math.pi / 2, 0],
        bodyType="dynamic", mass=2500, friction=.35,
        linearDamping=.2, angularDamping=3, colliderEnabled=True,
        vehicleSuspension=True, vehicleSuspensionSettings={"scale": .25},
        shape={"type": "box", "width": 7.2, "height": 7.5, "depth": 7.2},
        modelColliders=[{"nodeName": "Arm", "shape": {
            "type": "box", "width": 4.2, "height": 6, "depth": 8.6,
        }, "offset": [1.2, -.6, 3.9]}],
        transformers=[INPUT, PATROL, DETECTION, shared["WAKE"], GRAB, ARM, DRIVE],
        avatar={"enabled": True, "preferredCamera": {
            "control": "follow", "mode": "thirdPerson", "distance": 18, "height": 7
        }},
    )
    world["entities"] = [e for e in world["entities"]
                         if e["id"] != "foundry-body-" + ENTITY]
    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    result = patch(text, world)
    world["transformers"].update({
        shared["WAKE"]: shared["wake_config"](),
        PATROL: {"type": "custom", "priority": 5, "enabled": True, "name": "Tracked patrol",
                 "params": {"speed": 3.2, "arriveRadius": 2, "poses": [
                     {"position": [458, CENTER_Y, -155], "rotation": [0, -math.pi / 2, 0]},
                     {"position": [483, CENTER_Y, -155], "rotation": [0, -math.pi / 2, 0]},
                     {"position": [483, CENTER_Y, -155], "rotation": [0, math.pi / 2, 0]},
                     {"position": [448, CENTER_Y, -155], "rotation": [0, math.pi / 2, 0]},
                     {"position": [448, CENTER_Y, -155], "rotation": [0, -math.pi / 2, 0]},
                     {"position": [458, CENTER_Y, -155], "rotation": [0, -math.pi / 2, 0]},
                 ]}, "code": PATROL_CODE},
        DETECTION: {"type": "custom", "priority": 6, "enabled": True, "name": "Turret tracking",
                    "params": {"explorerId": "explorer-player", "stopDistance": 5, "speed": 4.8,
                               "home": [458, CENTER_Y, -155], "territoryRadius": 30,
                               "detectionRadius": 22, "pursuitRadius": 42, "returnSpeed": 3.2},
                    "code": shared["HUMAN_HELPER"] + "\n" + shared["TERRITORY_HELPER"] + "\n" + TERRITORY_CHASE},
        INPUT: {"type": "input", "priority": 0, "enabled": True, "name": "Hauler controls",
                "inputMapping": {"keyboard": {
                    "w": "forward", "s": "backward", "a": "turn_left", "d": "turn_right",
                    "shift": "boost", "space": "grip",
                    "arrowUp": "arm_up", "arrowDown": "arm_down",
                    "arrowLeft": "arm_left", "arrowRight": "arm_right",
                }, "sensitivity": {"keyboard": 1, "wheel": 1}}},
        DRIVE: {"type": "custom", "priority": 10, "enabled": True, "name": "Tracked drive",
                "params": {"mass": 2500, "accel": 60, "speed": 3.2, "turnRate": .6,
                           "boostMultiplier": 3, "headingGain": 2, "stopDistance": 1.2,
                           "steering": .8, "throttleRange": .25, "pivotRate": 1.2, "pivotGain": 500, "pivotTorque": 1000},
                "code": DRIVE_CODE},
        ARM: {"type": "custom", "priority": 9, "enabled": True, "name": "Manual arm",
              "params": {"nodeName": "Arm", "socketName": "GrabSocket", "yawRate": 1.2,
                         "pitchRate": 1, "yawLimit": 1.2, "pitchLimit": .9, "reach": 3.2},
              "code": ARM_CODE},
        GRAB: {"type": "custom", "priority": 9, "enabled": True, "name": "Player grab and throw",
               "params": {"explorerId": "explorer-player", "approachRange": 15, "reach": 3.2,
                          "holdSeconds": 4, "cooldownSeconds": 5, "carryDistance": 12, "carrySpeed": 3.2,
                          "armYaw": .8, "armPitch": 1.5, "swingSeconds": 1.2, "swingAngle": .5, "throwSpeed": 24, "throwUpSpeed": 10}, "code": shared["HUMAN_HELPER"] + "\n" + GRAB_CODE},
    })
    result = shared["replace_section"](result, "transformers", world["transformers"])
    assert json.loads(result) == world
    return result


if __name__ == "__main__":
    WORLD.write_text(install(WORLD.read_text()))
