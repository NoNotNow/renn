import RAPIER from '@dimforge/rapier3d-compat'

/** Distance from the collider center to the first forward loss of walkable support. */
export function distanceToExplorerLip(
  world: RAPIER.World,
  body: RAPIER.RigidBody,
  collider: RAPIER.Collider,
  dx: number,
  dz: number,
  range: number,
  maxStepHeight: number,
): number | undefined {
  if (!(range > 0) || !Number.isFinite(range)) return undefined
  const center = collider.translation()
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
  const groups = collider.collisionGroups()
  const down = { x: 0, y: -1, z: 0 }
  const floorAt = (distance: number, top: number, depth: number) => {
    const ray = new RAPIER.Ray({ x: center.x + dx * distance, y: top, z: center.z + dz * distance }, down)
    const hit = world.castRayAndGetNormal(ray, depth, true, flags, groups, collider, body)
    return hit && hit.normal.y >= 0.65 ? top - hit.timeOfImpact : undefined
  }
  let height = floorAt(0, center.y, 3)
  if (height === undefined) return undefined
  const step = (Number.isFinite(maxStepHeight) ? Math.max(0, maxStepHeight) : 0.3) + 0.03
  const nextFloor = (distance: number, previousHeight: number) =>
    floorAt(distance, previousHeight + step, 2 * step)

  // Follow each tread from the preceding height, including descending stairs.
  // Refine the first unsupported interval to avoid frame-sized takeoff errors.
  let previousDistance = 0
  const samples = Math.ceil(range / 0.04)
  for (let i = 1; i <= samples; i++) {
    const distance = range * i / samples
    const nextHeight = nextFloor(distance, height)
    if (nextHeight !== undefined) {
      height = nextHeight
      previousDistance = distance
      continue
    }
    let low = previousDistance, high = distance
    for (let j = 0; j < 6; j++) {
      const mid = (low + high) / 2
      if (nextFloor(mid, height) === undefined) high = mid
      else low = mid
    }
    return (low + high) / 2
  }
  return undefined
}

export type RunningApproach = {
  x: number; z: number; dx: number; dz: number; speed: number; elapsed: number
}

/** Commit a jump tap to the last supported stride, even if Up is released. */
export function runningTakeoff(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  delta: { x: number; z: number }, dt: number, stepHeight: number, pending?: RunningApproach,
): RunningApproach | 'launch' | undefined {
  const center = collider.translation()
  const distance = Math.hypot(delta.x, delta.z)
  const speed = distance / dt
  if (!pending) {
    if (speed < 2.5) return
    const dx = delta.x / distance, dz = delta.z / distance
    const lip = distanceToExplorerLip(world, body, collider, dx, dz, Math.min(2.4, speed * 0.3), stepHeight)
    if (lip === undefined) return
    // Keep the last ground contact just inside the measured boundary.
    const advance = Math.max(0, lip - 0.008)
    pending = { x: center.x + dx * advance, z: center.z + dz * advance, dx, dz, speed, elapsed: 0 }
  }
  const { dx, dz } = pending
  const remaining = (pending.x - center.x) * dx + (pending.z - center.z) * dz
  const stride = Math.max(speed, pending.speed) * dt
  if (remaining <= 0.001 || pending.elapsed > 0.36) {
    delta.x = dx * stride
    delta.z = dz * stride
    return 'launch'
  }
  delta.x = dx * Math.min(stride, remaining)
  delta.z = dz * Math.min(stride, remaining)
  pending.elapsed += dt
  return pending
}
