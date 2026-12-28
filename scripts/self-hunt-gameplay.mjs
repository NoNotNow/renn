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
  canBoard: false, nearVehicle: false, boarded: false, interactionWasDown: false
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
const interactionDown = ctx.isInteractionDown();
const interact = interactionDown && !state.interactionWasDown;
state.interactionWasDown = interactionDown;
if (active === config.explorerId && !state.started && close(explorer, fox, 7, 5)) {
  state.started = true;
  ctx.snackbar("Der Fuchs kennt den Weg zum Fahrzeug. Folge ihm.", 4);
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
    if (state.arrived) ctx.snackbar("Finde den Schlüssel am Fuchsschrein und kehre zum Fahrzeug zurück.", 5);
  }
}
// Only the astronaut can collect the key. Its position is read live so the
// shrine can be relocated in the world editor.
if (active === config.explorerId && !state.hasKey && key && close(explorer, key, 2, 2.5)) {
  state.hasKey = true;
  state.canBoard = !close(explorer, vehicle, 3.5, 3);
  ctx.setPosition(config.keyId, key[0], key[1] - 1000, key[2]);
  ctx.snackbar("Fahrzeugschlüssel eingesammelt. Kehre zum Fahrzeug zurück.", 4);
}
const nearVehicle = close(explorer, vehicle, 3.5, 3);
if (!nearVehicle && state.hasKey) state.canBoard = true;
if (active === config.explorerId && nearVehicle && !state.nearVehicle) {
  if (!state.hasKey && state.started) ctx.snackbar("Das Fahrzeug ist verschlossen. Finde den Schlüssel am Fuchsschrein.", 3);
  else if (state.hasKey && state.canBoard) ctx.snackbar("E: Einsteigen", 3);
}
state.nearVehicle = nearVehicle;
// The vehicle interaction owns input and animation until the transition ends.
// All positions supplied by the runtime are world-space collider centers.
state.vehiclePhase ??= state.boarded ? "Driving" : "OnFoot";
const phase = state.vehiclePhase;
const dt = Math.max(0, Math.min(ctx.dt || 0, 0.1));
const lock = value => ctx.setVehicleTransitionLock(config.explorerId, config.vehicleId, value);
const animate = (clip, progress) =>
  ctx.setVehicleAnimation(config.explorerId, config.vehicleId, clip, Math.min(1, Math.max(0, progress)));
const begin = next => { state.vehiclePhase = next; state.phaseTime = 0; };
const stopped = () => ctx.isVehicleStopped(config.vehicleId);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = t => t * t * (3 - 2 * t);
if (phase === "ApproachingDoor") {
  const door = ctx.getVehicleDoorPosition(config.vehicleId);
  if (!door || !stopped()) {
    lock(false);
    ctx.clearVehicleAnimation(config.explorerId);
    begin("OnFoot");
    ctx.snackbar("Einsteigen ist bei fahrendem Fahrzeug oder blockierter Tür nicht möglich.", 3);
    return;
  }
  state.phaseTime += dt;
  const t = smooth(Math.min(1, state.phaseTime / state.approachDuration));
  const start = state.approachStart;
  ctx.setPosition(config.explorerId, ...start.map((v, i) => lerp(v, door[i], t)));
  const yaw = state.approachYaw + Math.atan2(
    Math.sin(state.doorYaw - state.approachYaw), Math.cos(state.doorYaw - state.approachYaw)) * t;
  ctx.setRotation(config.explorerId, 0, yaw, 0);
  if (t >= 1) {
    begin("OpeningDoor");
    animate("EnterVehicle", 0);
  }
  return;
}
if ((!state.exiting && phase === "OpeningDoor") || phase === "Entering" ||
    (phase === "ClosingDoor" && !state.exiting)) {
  state.phaseTime += dt;
  const t = Math.min(1, state.phaseTime / 3);
  animate("EnterVehicle", t);
  state.vehiclePhase = t < 0.25 ? "OpeningDoor" : t < 0.8 ? "Entering" : "ClosingDoor";
  if (t >= 1) {
    if (ctx.setCurrentAvatar(config.vehicleId)) {
      state.boarded = true;
      begin("Driving");
      animate("SeatedDrive", 0);
      lock(false);
      ctx.snackbar("E: Aussteigen", 3);
    } else {
      ctx.clearVehicleAnimation(config.explorerId);
      lock(false);
      begin("OnFoot");
    }
  }
  return;
}
if (state.exiting && (phase === "OpeningDoor" || phase === "Exiting" || phase === "ClosingDoor")) {
  state.phaseTime += dt;
  const t = Math.min(1, state.phaseTime / 2.5);
  animate("ExitVehicle", t);
  state.vehiclePhase = t < 0.2 ? "OpeningDoor" : t < 0.8 ? "Exiting" : "ClosingDoor";
  if (t >= 1) {
    if (ctx.setCurrentAvatar(config.explorerId)) {
      ctx.clearVehicleAnimation(config.explorerId);
      state.boarded = false;
      state.exiting = false;
      state.canBoard = true;
      begin("OnFoot");
      lock(false);
      ctx.snackbar("Du bist ausgestiegen.", 2);
    }
  }
  return;
}
if (phase === "Driving" && state.boarded) {
  // Avatar cycling must not bypass the exit animation.
  if (active !== config.vehicleId) ctx.setCurrentAvatar(config.vehicleId);
  animate("SeatedDrive", 0);
  if (active === config.vehicleId && interact) {
    if (!stopped()) {
      ctx.snackbar("Halte das Fahrzeug vor dem Aussteigen an.", 3);
    } else if (!ctx.getVehicleExitPosition(config.vehicleId)) {
      ctx.snackbar("Die Fahrertür ist blockiert. Versetze das Fahrzeug, um auszusteigen.", 3);
    } else {
      state.exiting = true;
      lock(true);
      begin("OpeningDoor");
      animate("ExitVehicle", 0);
    }
  }
  return;
}
if (active === config.explorerId && nearVehicle && state.hasKey && state.canBoard && interact) {
  const door = ctx.getVehicleDoorPosition(config.vehicleId);
  if (!stopped()) {
    ctx.snackbar(\"Halte das Fahrzeug vor dem Einsteigen an.\", 3);
    return;
  }
  if (!door) {
    ctx.snackbar(\"Die Fahrertür ist blockiert oder es fehlt sicherer Boden.\", 3);
    return;
  }
  // Approach only from the driver's side so the interpolated walk cannot
  // cross the cabin from the passenger side.
  const forward = ctx.getForwardVector(config.vehicleId);
  if (!forward) return;
  const carYaw = Math.atan2(-forward[0], -forward[2]);
  const localSide = Math.cos(carYaw) * (explorer[0] - vehicle[0])
    - Math.sin(carYaw) * (explorer[2] - vehicle[2]);
  if (localSide > -0.65 || distance(explorer, door) > 2.5) {
    ctx.snackbar("Gehe zum Einsteigen zur Fahrertür.", 3);
    return;
  }
  const direction = ctx.getForwardVector(config.explorerId);
  state.approachStart = [...explorer];
  state.approachYaw = direction ? Math.atan2(-direction[0], -direction[2]) : 0;
  state.doorYaw = Math.atan2(door[0] - vehicle[0], door[2] - vehicle[2]);
  state.approachDuration = Math.max(0.25, Math.min(1.2, distance(explorer, door) / 2));
  state.exiting = false;
  lock(true);
  begin("ApproachingDoor");
  return;
}
// Prevent the ordinary avatar cycle from bypassing the key requirement.
if (active === config.vehicleId && !state.boarded) {
  ctx.setCurrentAvatar(config.explorerId);
  ctx.snackbar("Kehre mit dem Schlüssel zum Fahrzeug zurück, um einzusteigen.", 3);
}

`
  return {
    'self-hunt-fox-encounter': { event: 'onUpdate', source },
    'self-hunt-start-objective': {
      event: 'onSpawn',
      source: 'ctx.snackbar("Drücke eine beliebige Taste, um aufzustehen. Erreiche den Fuchsschrein und folge dem weißen Fuchs zum Fahrzeug.", 5);',
    },
  }
}

export const SELF_HUNT_FOX_SCRIPT_ID = 'self-hunt-fox-encounter'
export const SELF_HUNT_START_SCRIPT_ID = 'self-hunt-start-objective'
