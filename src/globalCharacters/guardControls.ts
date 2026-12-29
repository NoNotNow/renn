import type { TransformerDef } from '@/types/transformer'

export const GUARD_INPUT = 'global-guard-input'
export const GUARD_WALK = 'global-guard-walk'
export const GUARD_HOVER = 'global-guard-hover'
export const GUARD_DRIVE = 'global-guard-drive'
export const GUARD_ARM = 'global-guard-arm'
export const GUARD_STRIKE = 'global-guard-strike'
export const NOX_WALK = 'global-nox-walk'
export const NOX_GRIP = 'global-nox-grip'

const walk = `function transform(input, dt, params, state, api) {
  if (!input.isControlled || !(dt > 0) || !Number.isFinite(dt)) {
    state.speed = 0;
    state.turn = 0;
    return {};
  }
  const forward = api.vec.getForwardVector(input.rotation);
  const yaw = Math.atan2(-forward[0], -forward[2]);
  const approach = (value, target, amount) => value + Math.max(-amount, Math.min(amount, target - value));
  const drive = (input.actions.forward || 0) - (input.actions.backward || 0);
  const turn = (input.actions.turn_left || 0) - (input.actions.turn_right || 0);
  state.speed = approach(state.speed || 0, drive * params.speed, params.acceleration * dt);
  state.turn = approach(state.turn || 0, turn * params.turnRate, params.turnAcceleration * dt);
  if (!state.speed && !state.turn) return {};
  const nextYaw = yaw + state.turn * dt;
  const distance = state.speed * dt;
  return { setPose: {
    position: [input.position[0] - Math.sin(nextYaw) * distance, input.position[1],
      input.position[2] - Math.cos(nextYaw) * distance],
    rotation: [0, Math.atan2(Math.sin(nextYaw), Math.cos(nextYaw)), 0]
  } };
}`

const hover = `function transform(input, dt, params, state, api) {
  if (!input.isControlled || !(dt > 0) || !Number.isFinite(dt)) return {};
  const forward = api.vec.getForwardVector(input.rotation);
  const yaw = Math.atan2(-forward[0], -forward[2]);
  const nextYaw = yaw + ((input.actions.turn_left || 0) - (input.actions.turn_right || 0)) * params.turnRate * dt;
  const distance = ((input.actions.forward || 0) - (input.actions.backward || 0)) * params.speed * dt;
  const rise = ((input.actions.up || 0) - (input.actions.down || 0)) * params.verticalSpeed * dt;
  if (!distance && !rise && nextYaw === yaw) return {};
  return { setPose: {
    position: [input.position[0] - Math.sin(nextYaw) * distance, input.position[1] + rise,
      input.position[2] - Math.cos(nextYaw) * distance],
    rotation: [0, Math.atan2(Math.sin(nextYaw), Math.cos(nextYaw)), 0]
  } };
}`

const strike = `function transform(input, dt, params, state) {
  if (!input.isControlled) { state.time = 0; return {}; }
  if (!(dt > 0) || !Number.isFinite(dt)) return {};
  if (!state.time && input.actions.primary) state.time = dt;
  else if (state.time) state.time += dt;
  if (!state.time) return {};
  const t = state.time;
  const ease = v => { const u = Math.max(0, Math.min(1, v)); return u * u * (3 - 2 * u); };
  let shoulder = 0, elbow = 0, waist = 0;
  if (t < .65) { const u = ease(t / .65); shoulder = -2.7 * u; elbow = -1.65 * u; waist = -.15 * u; }
  else if (t < .9) { const u = ease((t - .65) / .25); shoulder = -2.7 + 1.55 * u; elbow = -1.65 * (1 - u * u); waist = -.15 + 1.3 * u; }
  else if (t < 1.05) { shoulder = -1.15; waist = 1.15; }
  else if (t < 1.65) { const u = 1 - ease((t - 1.05) / .6); shoulder = -1.15 * u; waist = 1.15 * u; }
  else { state.time = 0; return {}; }
  input.modelJoints = [{ nodeName: 'Waist', pitch: waist }, { nodeName: 'R_Shoulder', pitch: shoulder },
    { nodeName: 'R_Elbow', pitch: elbow }];
  input.modelPunch = { nodeName: 'R_StrikeSocket', radius: .55, active: t >= .65 && t < 1.05 };
  return {};
}`

const grip = `function transform(input, dt, params, state, api) {
  if (!input.isControlled) {
    if (state.held && input.grabbedEntityId === state.held)
      input.modelThrow = { targetId: state.held, velocity: [0, 0, 0] };
    state.held = null;
    return {};
  }
  const forward = api.vec.getForwardVector(input.rotation);
  if (input.actions.primary) {
    input.modelReach = { position: [input.position[0] + forward[0] * params.front,
      input.position[1] - params.down, input.position[2] + forward[2] * params.front], bend: 1 };
    if (input.grabbedEntityId) state.held = input.grabbedEntityId;
    input.modelGrab = { targetId: state.held || undefined, socketName: 'GrabSocket',
      reach: params.reach, nearest: !state.held, preserveContact: true, allowKinematic: true };
  } else if (state.held) {
    if (input.grabbedEntityId === state.held) input.modelThrow = { targetId: state.held,
      velocity: [forward[0] * params.throwSpeed, params.throwUp, forward[2] * params.throwSpeed] };
    state.held = null;
  }
  return {};
}`

// The tracked chassis uses the same suspension and torque control as the world guard.
const drive = `function transform(input, dt, params, state, api) {
  if (!input.isControlled || !(dt > 0)) return {};
  const forward = api.vec.getForwardVector(input.rotation);
  const up = api.vec.getUpVector(input.rotation);
  const thrust = (input.actions.forward || 0) - (input.actions.backward || 0);
  const turn = (input.actions.turn_left || 0) - (input.actions.turn_right || 0);
  const speed = params.speed * (input.actions.boost ? params.boostMultiplier : 1);
  const forwardSpeed = api.vec.getForwardSpeed(input.velocity, forward);
  if (input.environment.vehicleSuspension) {
    return { vehicleControl: {
      throttle: api.clamp((thrust * speed - forwardSpeed) / Math.max(0.5, speed * params.throttleRange), -1, 1),
      steering: turn * params.steering, power: params.mass * params.accel
    } };
  }
  const accel = api.clamp((thrust * speed - forwardSpeed) / Math.max(dt, 1e-3), -params.accel, params.accel);
  return { force: api.vec.scale(forward, accel * params.mass),
    addRotation: turn ? api.eulerDeltaAroundAxis(input.rotation, up, turn * params.turnRate * dt) : undefined };
}`

const arm = `function transform(input, dt, params, state, api) {
  if (!input.isControlled) {
    if (state.manualGrab && input.grabbedEntityId === state.manualGrab)
      input.modelThrow = { targetId: state.manualGrab, velocity: [0, 0, 0] };
    state.manualGrab = null;
    state.yaw = 0;
    state.pitch = 0;
    return {};
  }
  const turn = (input.actions.arm_left || 0) - (input.actions.arm_right || 0);
  const lift = (input.actions.arm_down || 0) - (input.actions.arm_up || 0);
  state.yaw = api.clamp((state.yaw || 0) + turn * params.yawRate * dt, -params.yawLimit, params.yawLimit);
  state.pitch = api.clamp((state.pitch || 0) + lift * params.pitchRate * dt, -params.pitchLimit, params.pitchLimit);
  if (state.yaw || state.pitch)
    input.modelJoint = { nodeName: 'Arm', yaw: state.yaw, pitch: state.pitch };
  if (input.actions.grip) {
    if (input.grabbedEntityId) {
      state.manualGrab = input.grabbedEntityId;
      input.modelGrab = { targetId: input.grabbedEntityId, socketName: 'GrabSocket', reach: params.reach };
    } else input.modelGrab = { socketName: 'GrabSocket', reach: params.reach, nearest: true };
  } else if (state.manualGrab) {
    if (input.grabbedEntityId === state.manualGrab)
      input.modelThrow = { targetId: state.manualGrab, velocity: [0, 0, 0] };
    state.manualGrab = null;
  }
  return {};
}`

const keyboard = { w: 'forward', s: 'backward', a: 'turn_left', d: 'turn_right', arrowUp: 'up', arrowDown: 'down', space: 'primary' }
const input = (keys: Record<string, string>): TransformerDef => ({
  type: 'input', priority: 0, enabled: true, name: 'Guard controls',
  inputMapping: { keyboard: keys, sensitivity: { keyboard: 1, wheel: 1 } },
})
const walker = (speed: number): TransformerDef => ({
  type: 'custom', priority: 10, enabled: true, name: 'Guard walking',
  params: { speed, acceleration: speed * 2, turnRate: 1.7, turnAcceleration: 4 }, code: walk,
})

export const GUARD_TRANSFORMERS: Record<string, TransformerDef> = {
  [GUARD_INPUT]: input(keyboard),
  [GUARD_WALK]: walker(6.5),
  [NOX_WALK]: walker(16),
  [GUARD_STRIKE]: { type: 'custom', priority: 11, enabled: true, name: 'Sentinel strike', params: {}, code: strike },
  [NOX_GRIP]: { type: 'custom', priority: 11, enabled: true, name: 'Vine grip',
    params: { front: 5.8, down: 6, reach: 1.35, throwSpeed: 30, throwUp: 8 }, code: grip },
  [GUARD_HOVER]: {
    type: 'custom', priority: 10, enabled: true, name: 'Guard hover',
    params: { speed: 5.5, verticalSpeed: 4, turnRate: 1.7 }, code: hover,
  },
  [GUARD_DRIVE]: {
    type: 'custom', priority: 10, enabled: true, name: 'Tracked drive',
    params: { mass: 2500, accel: 60, speed: 3.2, boostMultiplier: 3, throttleRange: 0.25, steering: 0.8, turnRate: 0.6 },
    code: drive,
  },
  [GUARD_ARM]: {
    type: 'custom', priority: 9, enabled: true, name: 'Manual arm',
    params: { yawRate: 1.2, pitchRate: 1, yawLimit: 1.2, pitchLimit: 0.9, reach: 3.2 }, code: arm,
  },
}

/** Input for each standalone character includes its available controls. */
export const HAULER_INPUT = 'global-hauler-input'
GUARD_TRANSFORMERS[HAULER_INPUT] = input({
  ...keyboard, shift: 'boost', space: 'grip', arrowUp: 'arm_up', arrowDown: 'arm_down',
  arrowLeft: 'arm_left', arrowRight: 'arm_right',
})
