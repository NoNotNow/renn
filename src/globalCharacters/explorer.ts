import type { Entity } from '@/types/world'
import type { TransformerDef } from '@/types/transformer'

// The sole authoring definition for the shared explorer. Worlds store characterRef only.
export const EXPLORER = {
  "entity": {
    "bodyType": "kinematic",
    "characterController": {
      "maxStepHeight": 0.45,
      "maxSlopeAngle": 0.7853981633974483,
      "snapToGroundDistance": 0.2,
      "verticalMotion": {
        "jumpSpeed": 14,
        "climbHeight": 0.85,
        "automaticClimb": true,
        "ledgeGrab": { "shoulderHeightRatio": 0.7784220739729469, "armLengthRatio": 0.2791301611956688 },
        "crouchHeightRatio": 0.68
      }
    },
    "shape": {
      "type": "capsule",
      "radius": 0.28,
      "height": 1.85
    },
    "model": "global-explorer-model",
    "modelScale": [
      1.85,
      1.85,
      1.85
    ],
    "transformers": [
      "explorer-input",
      "explorer-walking"
    ],
    "avatar": {
      "enabled": true,
      "preferredCamera": {
        "control": "follow",
        "mode": "thirdPerson",
        "distance": 4.5,
        "height": 2.0,
        "targetVerticalAngle": 3
      }
    },
    "modelRotation": [
      0,
      3.141592653589793,
      0
    ]
  },
  "transformers": {
    "explorer-input": {
      "type": "input",
      "priority": 0,
      "enabled": true,
      "name": "Explorer controls",
      "inputMapping": {
        "keyboard": {
          "w": "forward",
          "s": "backward",
          "a": "turn_left",
          "d": "turn_right",
          "shift": "walk",
          "arrowLeft": "strafe_left",
          "arrowRight": "strafe_right",
          "arrowUp": "jump",
          "arrowDown": "crouch"
        },
        "sensitivity": {
          "keyboard": 1,
          "wheel": 1
        }
      }
    },
    "explorer-walking": {
      "type": "custom",
      "priority": 10,
      "enabled": true,
      "name": "Explorer walking",
      "params": {
        "walkSpeed": 1.8,
        "runSpeed": 8,
        "runAcceleration": 7.2,
        "walkAcceleration": 12,
        "deceleration": 20,
        "braking": 18,
        "turnRate": 2.4
      },
      "code": "function transform(input, dt, params, state, api) {\n  if (!input.isControlled || !(dt > 0) || !Number.isFinite(dt)) {\n    state.speed = 0;\n    state.lateralSpeed = 0;\n    state.acceleration = 0;\n    state.lateralAcceleration = 0;\n    state.reversing = false;\n    state.commandX = 0;\n    state.commandL = 0;\n    state.forwardHeld = state.backwardHeld = false;\n    state.driveDirection = 0;\n    return {};\n  }\n  const forward = input.actions.forward || 0;\n  const backward = input.actions.backward || 0;\n  // When W and S overlap, the most recently pressed direction wins.\n  if (forward && !state.forwardHeld) state.driveDirection = 1;\n  if (backward && !state.backwardHeld) state.driveDirection = -1;\n  if (forward && !backward) state.driveDirection = 1;\n  if (backward && !forward) state.driveDirection = -1;\n  state.forwardHeld = !!forward;\n  state.backwardHeld = !!backward;\n  const drive = forward && backward\n    ? (state.driveDirection === -1 ? -backward : forward)\n    : forward - backward;\n  const strafe = (input.actions.strafe_right || 0) - (input.actions.strafe_left || 0);\n  const turn = (input.actions.turn_left || 0) - (input.actions.turn_right || 0);\n  const characterMotion = { jump: !!(input.actions.jump || input.actions.ladder_up), crouch: !!(input.actions.crouch || input.actions.ladder_down) };\n  if (forward || backward || input.actions.strafe_left || input.actions.strafe_right) characterMotion.explorerDrive = true;\n  if (forward && !backward) characterMotion.standingJumpForward = true;\n  if (input.actions.ladder_up) characterMotion.ladderUp = true;\n  if (input.actions.ladder_down) characterMotion.ladderDown = true;\n  if (input.actions.sit) characterMotion.sit = true;\n  const walking = !!input.actions.walk;\n  const magnitude = Math.max(1, Math.hypot(drive, strafe));\n  const topSpeed = characterMotion.crouch ? params.walkSpeed * 0.5 : walking ? params.walkSpeed : params.runSpeed;\n  const desired = drive * topSpeed / magnitude;\n  const desiredLateral = 0.5 * strafe * topSpeed / magnitude;\n  const current = state.speed || 0;\n  const lateral = state.lateralSpeed || 0;\n  const reversing = current * desired + lateral * desiredLateral < 0;\n  const braking = (!drive && !strafe) || reversing;\n  const target = desired;\n  const targetLateral = desiredLateral;\n  const slowing = Math.hypot(target, targetLateral) < Math.hypot(current, lateral);\n  const rate = reversing ? 2 * params.braking : braking ? params.braking : slowing ? params.deceleration\n    : (walking || characterMotion.crouch) ? params.walkAcceleration : params.runAcceleration;\n  const directionalRate = braking || slowing ? rate : rate * Math.hypot(drive, 0.5 * strafe) / magnitude;\n  // Ramp acceleration as well as velocity, and taper it near the target.\n  const dv = target - current, dl = targetLateral - lateral;\n  const distance = Math.hypot(dv, dl);\n  const desiredAcceleration = Math.min(directionalRate, (reversing ? 18 : 6) * distance);\n  const wantedX = distance > 0 ? dv / distance * desiredAcceleration : 0;\n  const wantedL = distance > 0 ? dl / distance * desiredAcceleration : 0;\n  let ax = state.acceleration || 0, al = state.lateralAcceleration || 0;\n  // Respond on the first input frame. Subsequent changes still use the\n  // acceleration ramp, including braking and direction changes.\n  if (!braking && Math.hypot(current, lateral) < 0.0001 && Math.hypot(ax, al) < 0.0001) {\n    ax = wantedX;\n    al = wantedL;\n  }\n  // Releasing or reversing input must not keep adding speed during a tap.\n  // Remove acceleration along the current velocity before ramping the brake.\n  const velocitySquared = current * current + lateral * lateral;\n  const accelerating = ax * current + al * lateral;\n  if (braking && velocitySquared > 0 && accelerating > 0) {\n    ax -= current * accelerating / velocitySquared;\n    al -= lateral * accelerating / velocitySquared;\n  }\n  // A new direction takes effect immediately, even while still moving.\n  const priorCommand = Math.hypot(state.commandX || 0, state.commandL || 0);\n  const commandLength = Math.hypot(desired, desiredLateral);\n  const directionChanged = priorCommand > 0 && commandLength > 0 &&\n    ((state.commandX || 0) * desired + (state.commandL || 0) * desiredLateral) <\n      0.75 * priorCommand * commandLength;\n  if ((reversing && !state.reversing) || directionChanged) {\n    const response = reversing ? 1 : 0.5;\n    ax = wantedX * response;\n    al = wantedL * response;\n  }\n  state.commandX = desired;\n  state.commandL = desiredLateral;\n  state.reversing = reversing;\n  const accelerationSize = Math.hypot(ax, al);\n  if (!reversing && accelerationSize > directionalRate) {\n    ax *= directionalRate / accelerationSize;\n    al *= directionalRate / accelerationSize;\n  }\n  const change = Math.hypot(wantedX - ax, wantedL - al);\n  const jerk = (braking || slowing ? 64 : walking || characterMotion.crouch ? 48 : 32)\n    * (braking || slowing ? 1 : Math.hypot(drive, 0.5 * strafe) / magnitude);\n  const blend = change > 0 ? Math.min(1, jerk * dt / change) : 1;\n  let speed = current + (ax + (wantedX - ax) * blend) * dt;\n  let lateralSpeed = lateral + (al + (wantedL - al) * blend) * dt;\n  if (distance < 0.005 || (target - speed) * dv + (targetLateral - lateralSpeed) * dl <= 0) {\n    speed = target;\n    lateralSpeed = targetLateral;\n  }\n  state.acceleration = (speed - current) / dt;\n  state.lateralAcceleration = (lateralSpeed - lateral) / dt;\n  state.speed = speed;\n  state.lateralSpeed = lateralSpeed;\n  if (!speed && !lateralSpeed && !turn && !input.actions.look_yaw) return { characterMotion };\n  if (speed || lateralSpeed) characterMotion.explorerAssist = true;\n  if (characterMotion.explorerDrive === undefined && (speed || lateralSpeed)) characterMotion.explorerDrive = false;\n  const look = input.actions.look_yaw || 0;\n  let heading;\n  if (input.quaternion) {\n    const [x, y, z, w] = input.quaternion;\n    heading = Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));\n  } else {\n    const forward = api.vec.getForwardVector(input.rotation);\n    heading = Math.atan2(-forward[0], -forward[2]);\n  }\n  const next = heading + (turn * params.turnRate + look) * dt;\n  const yaw = Math.atan2(Math.sin(next), Math.cos(next));\n  return { characterMotion, setPose: {\n    position: [\n      input.position[0] + (-Math.sin(yaw) * speed + Math.cos(yaw) * lateralSpeed) * dt,\n      input.position[1],\n      input.position[2] + (-Math.cos(yaw) * speed - Math.sin(yaw) * lateralSpeed) * dt\n    ],\n    rotation: [0, yaw, 0]\n  } };\n}"
    }
  }
} satisfies { entity: Omit<Entity, 'id'>; transformers: Record<string, TransformerDef> }

/** Self Hunt keeps a separate movement binding for its explorer. */
export const EXPLORER_FAST = {
  entity: { ...EXPLORER.entity, transformers: ['explorer-input', 'explorer-fast-walking'] },
  transformers: {
    'explorer-input': EXPLORER.transformers['explorer-input']!,
    'explorer-fast-walking': {
      ...EXPLORER.transformers['explorer-walking']!,
      params: { ...EXPLORER.transformers['explorer-walking']!.params },
    },
  },
} satisfies { entity: typeof EXPLORER.entity; transformers: Record<string, TransformerDef> }

const controls = EXPLORER.transformers['explorer-input']
const controller = EXPLORER.entity.characterController

/** Separate bindings and controller keep the existing Explorer worlds unchanged. */
export const EXPLORER_TRAVERSAL = {
  entity: {
    ...EXPLORER.entity,
    characterController: {
      ...controller,
      verticalMotion: { ...controller.verticalMotion, traversal: true, cornerTransfer: true },
    },
    transformers: ['traversal-input', 'explorer-walking'],
  },
  transformers: {
    'traversal-input': {
      ...controls,
      inputMapping: {
        ...controls.inputMapping,
        keyboard: { ...controls.inputMapping.keyboard, space: 'sit', arrowUp: 'ladder_up', arrowDown: 'ladder_down' },
      },
    },
    'explorer-walking': EXPLORER.transformers['explorer-walking'],
  },
} satisfies { entity: Omit<Entity, 'id'>; transformers: Record<string, TransformerDef> }
