import RAPIER from '@dimforge/rapier3d-compat'

type Landing = { adjusted: boolean; flightTime: number }

/**
 * Make a small correction to a running jump toward a reachable, supported
 * landing. The caller supplies the requested horizontal displacement for one
 * step. At a lip, the displacement may also be shortened to avoid overshooting.
 */
export function aimRunningJump(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  delta: { x: number; z: number }, dt: number, gravity: number, verticalSpeed: number,
  fromLip = false, origin?: RAPIER.Vector,
): Landing | undefined {
  const shape = collider.shape
  if (!(shape instanceof RAPIER.Capsule) && !(shape instanceof RAPIER.Cuboid)) return undefined
  const distancePerStep = Math.hypot(delta.x, delta.z)
  const speed = distancePerStep / dt
  if (!(dt > 0 && speed > 0.8 && gravity > 0 && verticalSpeed > 0)) return undefined
  const radius = shape instanceof RAPIER.Capsule
    ? shape.radius : Math.max(shape.halfExtents.x, shape.halfExtents.z)
  const halfHeight = shape instanceof RAPIER.Capsule
    ? shape.halfHeight + shape.radius : shape.halfExtents.y
  const center = origin ?? collider.translation()
  const x = center.x, y = center.y - halfHeight, z = center.z
  const fx = delta.x / distancePerStep, fz = delta.z / distancePerStep
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS |
    RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
  const down = { x: 0, y: -1, z: 0 }
  const floorAt = (px: number, top: number, pz: number, range: number) => {
    const hit = world.castRayAndGetNormal(new RAPIER.Ray({ x: px, y: top, z: pz }, down),
      range, true, flags, collider.collisionGroups(), collider, body)
    return hit && hit.normal.y >= 0.8
      ? { height: top - hit.timeOfImpact, collider: hit.collider.handle } : undefined
  }
  const footprint = radius + 0.035
  const apex = verticalSpeed ** 2 / (2 * gravity)
  const maxDrop = Math.min(1.5, Math.max(0.5, apex))
  const flightDistance = (height: number) => {
    const discriminant = verticalSpeed ** 2 - 2 * gravity * (height - y)
    return discriminant > 0 ? speed * (verticalSpeed + Math.sqrt(discriminant)) / gravity : 0
  }
  const supported = (px: number, pz: number, height: number, extent: number, handle: number) => {
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4
      const hit = floorAt(px + Math.cos(angle) * extent, height + 0.06,
        pz + Math.sin(angle) * extent, 0.12)
      if (!hit || hit.collider !== handle || Math.abs(hit.height - height) > 0.035) return false
    }
    return true
  }
  const hasGap = (px: number, pz: number) => {
    const length = Math.hypot(px - x, pz - z)
    const steps = Math.min(96, Math.ceil(length / 0.12))
    for (let i = 1; i < steps; i++) {
      const t = i / steps
      const hit = floorAt(x + (px - x) * t, y + apex + 0.04,
        z + (pz - z) * t, apex + 0.2)
      if (!hit || hit.height < y - 0.12) return true
    }
    return false
  }
  const landingAt = (ux: number, uz: number, estimate: number) => {
    let distance = flightDistance(estimate)
    if (!(distance > radius)) return undefined
    // Re-evaluate the ballistic endpoint using the measured surface height.
    const hit = floorAt(x + ux * distance, y + apex + 0.04, z + uz * distance, apex + maxDrop + 0.04)
    if (!hit || hit.height > y + apex - 0.02 || hit.height < y - maxDrop) return undefined
    distance = flightDistance(hit.height)
    if (!(distance > radius)) return undefined
    const px = x + ux * distance, pz = z + uz * distance
    const confirmed = floorAt(px, y + apex + 0.04, pz, apex + maxDrop + 0.04)
    if (!confirmed || confirmed.collider !== hit.collider || Math.abs(confirmed.height - hit.height) > 0.02 ||
      !supported(px, pz, confirmed.height, footprint, confirmed.collider)) return undefined
    return { px, pz, height: confirmed.height, handle: confirmed.collider }
  }
  // An already safe landing needs no assistance.
  const heightSteps = Math.min(48, Math.max(1, Math.ceil((apex + maxDrop) / 0.08)))
  const heights = Array.from({ length: heightSteps + 1 }, (_, i) =>
    y - maxDrop + (apex - 0.02 + maxDrop) * i / heightSteps)
  heights.unshift(y)
  for (const height of heights) {
    const direct = landingAt(fx, fz, height)
    if (direct) return { adjusted: false, flightTime: flightDistance(direct.height) / speed }
  }
  let best: { ux: number; uz: number; height: number } | undefined
  let bestScore = Infinity
  for (let degrees = 2; degrees <= 12; degrees += 2) {
    for (const sign of [-1, 1]) {
      const angle = sign * degrees * Math.PI / 180
      const ux = fx * Math.cos(angle) - fz * Math.sin(angle)
      const uz = fz * Math.cos(angle) + fx * Math.sin(angle)
      for (const height of heights) {
        const landing = landingAt(ux, uz, height)
        if (!landing || !hasGap(landing.px, landing.pz)) continue
        // Favor room beyond the minimum footprint and a small correction.
        let margin = 0
        for (const extra of [0.08, 0.16, 0.24]) {
          if (!supported(landing.px, landing.pz, landing.height, footprint + extra, landing.handle)) break
          margin = extra
        }
        const score = degrees * Math.PI / 180 - margin * 0.45
        if (score < bestScore) { bestScore = score; best = { ux, uz, height: landing.height } }
        // The confirmed endpoint already accounts for the measured elevation.
        break
      }
    }
  }
  if (best) {
    delta.x = best.ux * distancePerStep
    delta.z = best.uz * distancePerStep
    return { adjusted: true, flightTime: flightDistance(best.height) / speed }
  }
  if (!fromLip) return undefined

  // Sample the reachable corridor and solve for the speed needed to land on
  // each measured surface. Require a gap and a fully supported footprint.
  let shortened: { ux: number; uz: number; speed: number; flightTime: number } | undefined
  let shortestScore = Infinity
  const maxDistance = flightDistance(y - maxDrop)
  const minDistance = Math.max(radius * 2, maxDistance * 0.2)
  const samples = Math.min(64, Math.ceil((maxDistance - minDistance) / 0.1))
  if (samples < 1) return undefined
  for (const degrees of [0, -2, 2, -4, 4, -6, 6, -8, 8, -10, 10, -12, 12]) {
    const angle = degrees * Math.PI / 180
    const ux = fx * Math.cos(angle) - fz * Math.sin(angle)
    const uz = fz * Math.cos(angle) + fx * Math.sin(angle)
    for (let i = 1; i <= samples; i++) {
      const distance = maxDistance - (maxDistance - minDistance) * i / samples
      const px = x + ux * distance, pz = z + uz * distance
      const hit = floorAt(px, y + apex + 0.04, pz, apex + maxDrop + 0.04)
      if (!hit || hit.height > y + apex - 0.02 || hit.height < y - maxDrop) continue
      const discriminant = verticalSpeed ** 2 - 2 * gravity * (hit.height - y)
      if (discriminant <= 0) continue
      // Rapier resolves contact on a discrete step. Allow half a stride of
      // rounding, and prefer room around the feet over the farthest safe point.
      const flightTime = (verticalSpeed + Math.sqrt(discriminant)) / gravity
      const neededSpeed = distance / (flightTime + dt * 0.5)
      if (neededSpeed >= speed || !supported(px, pz, hit.height, footprint, hit.collider) || !hasGap(px, pz)) continue
      let margin = 0
      for (const extra of [0.05, 0.1, 0.15, 0.2]) {
        if (!supported(px, pz, hit.height, footprint + extra, hit.collider)) break
        margin = extra
      }
      const score = 1 - neededSpeed / speed + Math.abs(angle) * 0.5 - margin
      if (score >= shortestScore) continue
      shortestScore = score
      shortened = { ux, uz, speed: neededSpeed, flightTime }
    }
  }
  if (!shortened) return undefined
  delta.x = shortened.ux * shortened.speed * dt
  delta.z = shortened.uz * shortened.speed * dt
  return { adjusted: true, flightTime: shortened.flightTime }
}
