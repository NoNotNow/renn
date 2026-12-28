export const SELF_HUNT_ROUTE = [
  [0, 1.34, -114], [0, 1.34, -103], [0, 1.45, -90],
  [0, 2.4, -86], [0, 2.97, -81], [0, 2.4, -74],
  [0, 1.85, -70], [0, 1.45, -60], [-2, 1.45, -22],
]

/**
 * World script for the fox encounter. Attach the returned script to the fox
 * entity only. The runtime keeps one onUpdate context per entity for the play
 * session, so encounter state is reset when the world is reloaded.
 */
export function createSelfHuntScripts({
  foxId = 'self-hunt-fox-guide',
  keyId = 'self-hunt-shrine-key',
  explorerId = 'explorer-player',
  vehicleId = 'plaza-coupe',
  // Optional world-space [x, y, z] points, ending beside the vehicle.
  route = SELF_HUNT_ROUTE,
  speed = 3,
  // Half the height of the centered, normalized fox model at its authored scale.
  groundOffset = 1.245,
} = {}) {
  const settings = { foxId, keyId, explorerId, vehicleId, route, speed, groundOffset }
  const source = `
const config = ${JSON.stringify(settings)};
const state = ctx.selfHuntEncounter ??= {
  started: false, waypoint: 0, arrived: false, hasKey: false,
  canBoard: false, nearVehicle: false, boarded: false
};
const explorer = ctx.getPosition(config.explorerId);
const vehicle = ctx.getPosition(config.vehicleId);
const key = ctx.getPosition(config.keyId);
const fox = ctx.getPosition(config.foxId);
if (!explorer || !vehicle || !fox) return;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const close = (a, b, radius, height) =>
  distance(a, b) <= radius && Math.abs(a[1] - b[1]) <= height;
const active = ctx.getCurrentAvatar();
if (active === config.explorerId && !state.started && close(explorer, fox, 7, 5)) {
  state.started = true;
  ctx.snackbar("The fox knows where to find a vehicle. Follow it.", 4);
}
// Wait at each point if the explorer falls behind.
if (state.started && !state.arrived && active === config.explorerId && close(explorer, fox, 14, 8)) {
  const points = config.route.length ? config.route : [[vehicle[0] - 3, fox[1], vehicle[2]]];
  const target = points[state.waypoint];
  if (target) {
    const dx = target[0] - fox[0], dz = target[2] - fox[2];
    const d = Math.hypot(dx, dz);
    const step = Math.min(d, Math.max(0, config.speed) * Math.max(0, Math.min(ctx.dt || 0, 0.1)));
    const ground = ctx.raycast([0, -1, 0], config.groundOffset + 1);
    // Keep the paws on the actual road or bridge deck. If no ground collider
    // is available, retain the authored elevation of the route as a fallback.
    const y = ground.hit && ground.distance > 0.01
      ? fox[1] - ground.distance + config.groundOffset
      : d > 0.001 ? fox[1] + (target[1] - fox[1]) * step / d : target[1];
    const heading = Math.atan2(dx, dz);
    // The guide is a non-colliding kinematic model. Check its forward
    // clearance before moving, including its broad fan of tails.
    const blocked = step > 0 && [-Math.PI / 3, -Math.PI / 6, 0, Math.PI / 6, Math.PI / 3].some(angle => {
      const x = Math.sin(heading + angle), z = Math.cos(heading + angle);
      return ctx.raycast([x, 0, z], step + 1.65).hit
        || ctx.raycast([x, -0.3, z], step + 1.65).hit;
    });
    if (!blocked) {
      const nextX = d <= step ? target[0] : fox[0] + dx * step / d;
      const nextZ = d <= step ? target[2] : fox[2] + dz * step / d;
      ctx.setPosition(config.foxId, nextX, y, nextZ);
      if (d <= step) {
        state.waypoint++;
        if (state.waypoint >= points.length) state.arrived = true;
      }
      if (step > 0) ctx.setRotation(config.foxId, 0, Math.atan2(-dx, -dz), 0);
    }
    if (state.arrived) ctx.snackbar("Find the key at the fox shrine, then return to the vehicle.", 5);
  }
}
// Only the astronaut can collect the key. Its position is read live so the
// shrine can be relocated in the world editor.
if (active === config.explorerId && !state.hasKey && key && close(explorer, key, 2, 2.5)) {
  state.hasKey = true;
  state.canBoard = !close(explorer, vehicle, 3.5, 3);
  ctx.setPosition(config.keyId, key[0], key[1] - 1000, key[2]);
  ctx.snackbar("Vehicle key collected. Return to the vehicle.", 4);
}
const nearVehicle = close(explorer, vehicle, 3.5, 3);
if (!nearVehicle && state.hasKey) state.canBoard = true;
if (active === config.explorerId && nearVehicle && !state.nearVehicle && !state.hasKey && state.started) {
  ctx.snackbar("The vehicle is locked. Find the key at the fox shrine.", 3);
}
state.nearVehicle = nearVehicle;
// Cycling back to the astronaut exits beside the vehicle at its current pose.
if (active === config.explorerId && state.boarded) {
  const yaw = ctx.getRotation(config.vehicleId)?.[1] ?? 0;
  ctx.setPosition(config.explorerId, vehicle[0] + Math.cos(yaw) * 4.5,
    vehicle[1] + 0.3, vehicle[2] - Math.sin(yaw) * 4.5);
  state.boarded = false;
  state.canBoard = true;
  ctx.snackbar("Exited the vehicle.", 2);
  return;
}
if (active === config.explorerId && nearVehicle && state.hasKey && state.canBoard && !state.boarded) {
  if (ctx.setCurrentAvatar(config.vehicleId)) {
    state.boarded = true;
    // Keep the inactive astronaut out of the vehicle's path.
    ctx.setPosition(config.explorerId, explorer[0], explorer[1] - 1000, explorer[2]);
    ctx.snackbar("Vehicle unlocked.", 3);
  }
}
// The standard avatar cycle also includes the vehicle. Keep it locked until
// the astronaut has actually returned to board it.
if (active === config.vehicleId && !state.boarded) {
  ctx.setCurrentAvatar(config.explorerId);
  ctx.snackbar("Return to the vehicle with the key to board.", 3);
}
`
  return {
    'self-hunt-fox-encounter': { event: 'onUpdate', source },
    'self-hunt-start-objective': {
      event: 'onSpawn',
      source: 'ctx.snackbar("Reach the fox shrine and follow the white fox to the vehicle.", 5);',
    },
  }
}

export const SELF_HUNT_FOX_SCRIPT_ID = 'self-hunt-fox-encounter'
export const SELF_HUNT_START_SCRIPT_ID = 'self-hunt-start-objective'
