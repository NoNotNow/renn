"""Install the vine guard's articulated model and interaction transformer chain."""
import json
import math
import runpy
from pathlib import Path

WORLD = Path("public/exampleWorlds/self_hunt_rebuild/world.json")
ENTITY = "myth-landmark-vine-emissary"
PATH = "nox-guard-path"
CHASE = "nox-guard-detection"
CARRY = "nox-guard-car-lift"
RUN = "nox-guard-running"
ROUTE = [(-421, -275), (-432, -275), (-432, -285), (-421, -285)]

OCCUPIED_CAR = """function occupiedCarPosition(input, params, api) {
  if (input.controlledEntityId !== params.carId) return null;
  const entity = api.getEntity(params.explorerId);
  if (!entity || !(entity.model === 'global-explorer-model' ||
      entity.characterRef === 'explorer' || entity.characterRef === 'explorer-fast')) return null;
  const human = api.getWorldPosition(params.explorerId);
  const car = api.getWorldPosition(params.carId);
  // SeatedDrive keeps the explorer at the seat. The car's origin is near that seat.
  if (!human || !car || Math.hypot(human[0] - car[0], human[1] - car[1], human[2] - car[2]) > 4.5)
    return null;
  return car;
}"""

TERRITORY_CHASE = """function transform(input, dt, params, state, api) {
  const id = resolveHuman(input, params, api);
  state.targetId = id;
  const driving = input.controlledEntityId === params.carId;
  const car = driving ? occupiedCarPosition(input, params, api) : null;
  const position = car || (id ? api.getWorldPosition(id) : null);
  input.modelLookAt = undefined;
  if (input.isControlled) { input.target = undefined; return {}; }
  const goal = territoryGoal(input, params, state, api, position, params.stopDistance);
  if (!goal) { input.target = undefined; return {}; }
  if (state.engaged && position) input.modelLookAt = { nodeName: "Head", position };
  input.target = { pose: goal, speed: state.returning ? params.returnSpeed : params.speed,
    label: state.returning ? "territory-return" : car ? "car" : "explorer" };
  return { targetLabel: input.target.label };
}"""

CARRY_CODE = """function transform(input, dt, params, state, api) {
  // Stop the interaction when the car is no longer occupied by a human.
  const car = occupiedCarPosition(input, params, api);
  if (!car) {
    state.sequence = null;
    state.contactTime = 0;
    return {};
  }
  // Drive the reach pose and the physics request from a single interaction timeline.
  if (input.isControlled || input.modelFrozen || !car) {
    state.sequence = null;
    state.contactTime = 0;
    return {};
  }
  const home = params.home;
  const fromHome = p => Math.hypot(p[0] - home[0], p[2] - home[2]);
  if (!state.sequence && (fromHome(car) > params.territoryRadius ||
      fromHome(input.position) > params.pursuitRadius)) {
    state.contactTime = 0;
    return {};
  }
  const forward = api.vec.getForwardVector(input.rotation);
  const currentYaw = Math.atan2(-forward[0], -forward[2]);
  const pose = (position, yaw) => ({ setPose: { position, rotation: [0, yaw, 0] } });
  const ease = value => {
    const t = Math.max(0, Math.min(1, value));
    return t * t * (3 - 2 * t);
  };
  const mix = (a, b, t) => a + (b - a) * t;
  const grabbed = input.grabbedEntityId === params.carId;
  state.cooldown = Math.max(0, (state.cooldown || 0) - dt);
  const grab = () => {
    input.modelGrab = { targetId: params.carId, socketName: 'GrabSocket', reach: params.reach, preserveContact: true };
  };
  if (grabbed && !state.sequence) {
    state.contactTime = 0;
    state.sequence = {
      phase: 'lift', time: 0, yaw: currentYaw,
      startFront: (car[0] - input.position[0]) * forward[0] + (car[2] - input.position[2]) * forward[2],
      startSide: (car[0] - input.position[0]) * Math.cos(currentYaw) - (car[2] - input.position[2]) * Math.sin(currentYaw),
      baseHeight: car[1] - input.position[1]
    };
  }
  const sequence = state.sequence;
  if (sequence && !grabbed && sequence.phase !== 'followThrough') {
    // The target may be deleted or the grab interrupted while lifting.
    state.sequence = null;
    state.contactTime = 0;
  }
  if (state.sequence) {
    const action = state.sequence;
    input.target = undefined;
    const fx = -Math.sin(action.yaw), fz = -Math.cos(action.yaw);
    const sideX = Math.cos(action.yaw), sideZ = -Math.sin(action.yaw);
    const hold = (position, front, rise, bend, side = 0) => {
      input.modelReach = {
        position: [position[0] + fx * front + sideX * side,
          position[1] + action.baseHeight + rise,
          position[2] + fz * front + sideZ * side],
        bend
      };
    };
    const position = input.position.slice();
    const before = action.time;
    action.time += dt;
    if (action.phase === 'lift') {
      const t = ease(action.time / params.liftSeconds);
      hold(position, mix(action.startFront, params.carryFront, t), params.liftHeight * t,
        mix(1, 0.18, t), action.startSide * (1 - t));
      grab();
      if (action.time >= params.liftSeconds) { action.phase = 'carry'; action.time = 0; }
    } else if (action.phase === 'carry') {
      const previous = ease(before / params.carrySeconds);
      const t = ease(action.time / params.carrySeconds);
      const distance = params.carryDistance * (t - previous);
      position[0] += fx * distance;
      position[2] += fz * distance;
      hold(position, params.carryFront, params.liftHeight, 0.18);
      grab();
      if (action.time >= params.carrySeconds) { action.phase = 'windup'; action.time = 0; }
    } else if (action.phase === 'windup') {
      const t = ease(action.time / params.windupSeconds);
      hold(position, mix(params.carryFront, params.windupFront, t),
        mix(params.liftHeight, params.windupHeight, t), mix(0.18, 0.38, t));
      grab();
      if (action.time >= params.windupSeconds) { action.phase = 'swing'; action.time = 0; }
    } else if (action.phase === 'swing') {
      // A slow gather followed by a fast full-body extension sells the weight of the car.
      const t = Math.min(1, action.time / params.swingSeconds) ** 2;
      hold(position, mix(params.windupFront, params.releaseFront, t),
        mix(params.windupHeight, params.releaseHeight, t), mix(0.38, 0.04, t));
      if (action.time >= params.swingSeconds) {
        input.modelThrow = { targetId: params.carId, velocity: [fx * params.throwSpeed, params.throwUpSpeed, fz * params.throwSpeed] };
        action.phase = 'followThrough';
        action.time = 0;
        state.cooldown = params.cooldownSeconds;
      } else grab();
    } else if (action.phase === 'followThrough') {
      const t = ease(action.time / params.followThroughSeconds);
      hold(position, mix(params.releaseFront, params.carryFront, t),
        mix(params.releaseHeight, params.liftHeight, t), mix(0.04, 0.18, t));
      if (grabbed) input.modelThrow = { targetId: params.carId,
        velocity: [fx * params.throwSpeed, params.throwUpSpeed, fz * params.throwSpeed] };
      if (action.time >= params.followThroughSeconds) state.sequence = null;
    }
    return pose(position, action.yaw);
  }
  if (state.cooldown > 0) {
    // Recover from the throw before returning to patrol. Ignore pursuit until cooldown ends.
    if (state.cooldown > params.cooldownSeconds - params.recoverySeconds || input.target?.label === 'car') {
      input.target = undefined;
      return pose(input.position.slice(), currentYaw);
    }
    return {};
  }
  const dx = car[0] - input.position[0], dz = car[2] - input.position[2];
  const distance = Math.hypot(dx, dz);
  // Reach only for a car we can see, and remain responsive if it evades our hands.
  if (!input.modelLookAt || distance > params.approachRange || Math.abs(car[1] - input.position[1]) > params.maxGrabHeightDifference) {
    state.contactTime = 0;
    return {};
  }
  const yaw = distance > 0.01 ? Math.atan2(-dx, -dz) : currentYaw;
  const delta = Math.atan2(Math.sin(yaw - currentYaw), Math.cos(yaw - currentYaw));
  const step = distance > params.stopDistance ? (distance - params.stopDistance) / distance : 0;
  input.target = { pose: { position: [input.position[0] + dx * step, input.position[1], input.position[2] + dz * step],
    rotation: [0, yaw, 0] }, speed: params.approachSpeed, label: 'car' };
  if (distance <= params.reachStartDistance && Math.abs(delta) < 0.65) {
    const bend = 0.25 + 0.75 * ease((params.reachStartDistance - distance) / (params.reachStartDistance - params.stopDistance));
    input.modelReach = { position: car, bend };
  }
  const speed = Math.hypot(input.velocity[0], input.velocity[2]);
  if (distance <= params.stopDistance + 0.65 && Math.abs(delta) < 0.16 && speed < 2.5) {
    state.contactTime = (state.contactTime || 0) + dt;
    if (state.contactTime >= params.contactSeconds) grab();
  } else state.contactTime = 0;
  return {};
}"""

CARRY_CODE = CARRY_CODE.replace("  // Stop the interaction", OCCUPIED_CAR + "\n  // Stop the interaction", 1)

RUN_CODE = """function transform(input, dt, params, state, api) {
  if (input.modelFrozen) { state.speed = 0; state.turn = 0; return {}; }
  const forward = api.vec.getForwardVector(input.rotation);
  const currentYaw = Math.atan2(-forward[0], -forward[2]);
  const approach = (value, target, step) => value + Math.max(-step, Math.min(step, target - value));
  let desiredSpeed = 0;
  let desiredTurn = 0;
  let distance = Infinity;
  let angle = Infinity;
  if (input.isControlled) {
    desiredSpeed = ((input.actions.forward || 0) - (input.actions.backward || 0)) * params.speed;
    desiredTurn = ((input.actions.turn_left || 0) - (input.actions.turn_right || 0)) * params.turnRate;
  } else if (input.target) {
    const target = input.target;
    const dx = target.pose.position[0] - input.position[0], dz = target.pose.position[2] - input.position[2];
    distance = Math.hypot(dx, dz);
    const targetForward = api.vec.getForwardVector(target.pose.rotation);
    const yaw = distance > 0.05 ? Math.atan2(-dx, -dz) : Math.atan2(-targetForward[0], -targetForward[2]);
    angle = Math.atan2(Math.sin(yaw - currentYaw), Math.cos(yaw - currentYaw));
    desiredTurn = Math.sign(angle) * Math.min(params.turnRate, Math.sqrt(2 * params.turnAcceleration * Math.abs(angle)));
    // Brake before waypoints and catches, and never slide sideways around a corner.
    desiredSpeed = Math.min(target.speed, Math.sqrt(2 * params.deceleration * distance)) * Math.max(0, Math.cos(angle)) ** 4;
  } else {
    state.speed = 0;
    state.turn = 0;
    return {};
  }
  const currentSpeed = state.speed || 0;
  const rate = Math.abs(desiredSpeed) < Math.abs(currentSpeed) ? params.deceleration : params.acceleration;
  state.speed = approach(currentSpeed, desiredSpeed, rate * dt);
  state.turn = approach(state.turn || 0, desiredTurn, params.turnAcceleration * dt);
  let turnStep = state.turn * dt;
  if (!input.isControlled && Math.abs(turnStep) > Math.abs(angle)) { turnStep = angle; state.turn = 0; }
  const yaw = currentYaw + turnStep;
  let dx, dz;
  if (input.isControlled) {
    dx = -Math.sin(yaw) * state.speed * dt;
    dz = -Math.cos(yaw) * state.speed * dt;
  } else {
    const move = Math.min(distance, Math.max(0, state.speed) * dt) * Math.max(0, Math.cos(angle)) ** 2;
    dx = -Math.sin(yaw) * move;
    dz = -Math.cos(yaw) * move;
  }
  return { setPose: { position: [input.position[0] + dx, input.position[1], input.position[2] + dz], rotation: [0, yaw, 0] } };
}"""


def yaw(a, b):
    return math.atan2(a[0] - b[0], a[1] - b[1]) or 0


def poses():
    def pose(point, angle):
        return {"position": [point[0], 9.86, point[1]], "rotation": [0, angle, 0]}

    result = [pose(ROUTE[0], yaw(ROUTE[0], ROUTE[1]))]
    for i in range(1, len(ROUTE) + 1):
        point = ROUTE[i % len(ROUTE)]
        incoming = yaw(ROUTE[i - 1], point)
        outgoing = yaw(point, ROUTE[(i + 1) % len(ROUTE)])
        result.append(pose(point, incoming))
        if abs(math.sin((outgoing - incoming) / 2)) > .001:
            result.append(pose(point, outgoing))
    return result


def install(text):
    shared = runpy.run_path("scripts/install-foundry-patrol.py")
    world = json.loads(text)
    entity = next(e for e in world["entities"] if e["id"] == ENTITY)
    world["assets"]["alien-vine-guard"] = {
        "type": "model", "path": "assets/alien-vine-guard.glb"
    }
    entity.update(
        name="Nox Hollow • vine plant alien guard", model="alien-vine-guard", modelScale=[19.5] * 3,
        position=[ROUTE[0][0], 9.86, ROUTE[0][1]],
        rotation=[0, yaw(ROUTE[0], ROUTE[1]), 0], modelRotation=[0, math.pi, 0],
        bodyType="kinematic", colliderEnabled=True,
        shape={"type": "box", "width": 5.46, "height": 12.48, "depth": 3.9},
        transformers=[shared["CONTROLS"], PATH, CHASE, shared["WAKE"], CARRY, RUN],
        avatar={"enabled": True, "preferredCamera": {
            "control": "follow", "mode": "thirdPerson", "distance": 30, "height": 12
        }},
    )
    world["entities"] = [e for e in world["entities"] if e["id"] != ENTITY + "-body"]
    patch = runpy.run_path("scripts/convert-world-models.py")["patch_document"]
    result = patch(text, world)
    world["transformers"].update({
        shared["WAKE"]: shared["wake_config"](),
        PATH: {"type": "targetPoseInput", "priority": 5, "enabled": True,
               "params": {"speed": 15, "mode": "cycle", "positionEpsilon": .05,
                          "rotationEpsilon": .04, "poses": poses()}},
        CARRY: {"type": "custom", "priority": 9, "enabled": True,
                "name": "Nox car catch, carry and throw",
                "params": {"carId": "plaza-coupe", "explorerId": "explorer-player",
                           "home": [-421, 9.86, -275], "territoryRadius": 35, "pursuitRadius": 48, "approachRange": 30, "approachSpeed": 19,
                           "stopDistance": 5.5, "reachStartDistance": 11, "maxGrabHeightDifference": 9,
                           "contactSeconds": .35, "reach": 1.35, "carryFront": 5.8,
                           "liftHeight": 7.5, "liftSeconds": 1.45, "carryDistance": 5.5, "carrySeconds": 1.35,
                           "windupFront": 3.8, "windupHeight": 8, "windupSeconds": .70,
                           "releaseFront": 8.2, "releaseHeight": 10.5, "swingSeconds": .46,
                           "followThroughSeconds": .65, "throwSpeed": 170, "throwUpSpeed": 100,
                           "cooldownSeconds": 6, "recoverySeconds": 1.35}, "code": CARRY_CODE},
        RUN: {"type": "custom", "priority": 10, "enabled": True, "name": "Nox locomotion",
              "params": {"speed": 16, "acceleration": 15, "deceleration": 18,
                         "turnRate": 1.3, "turnAcceleration": 3.0}, "code": RUN_CODE},
        CHASE: {"type": "custom", "priority": 6, "enabled": True, "name": "Player detection",
                "params": {"carId": "plaza-coupe", "explorerId": "explorer-player", "explorerStopDistance": 4.5, "detectionRange": 100, "eyeHeight": 6.5,
                           "memorySeconds": 3, "stopDistance": 5.5, "speed": 12,
                           "home": [-421, 9.86, -275], "territoryRadius": 35,
                           "detectionRadius": 25, "pursuitRadius": 48, "returnSpeed": 9},
                "code": shared["HUMAN_HELPER"] + "\n" + shared["TERRITORY_HELPER"] + "\n" + OCCUPIED_CAR + "\n" + TERRITORY_CHASE},
    })
    result = shared["replace_section"](result, "transformers", world["transformers"])
    assert json.loads(result) == world
    return runpy.run_path("scripts/install-nox-vine-strike.py")["install"](result)


if __name__ == "__main__":
    WORLD.write_text(install(WORLD.read_text()))
