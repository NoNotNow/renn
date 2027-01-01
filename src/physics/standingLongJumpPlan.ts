import RAPIER from '@dimforge/rapier3d-compat'

type Point = [number, number, number]
type Horizontal = [number, number]

/** A landing point with a validated character footprint. */
export type StandingJumpTarget = { center: Point; margin?: number }

export type StandingLongJumpPlan = {
  takeoff: Point
  direction: Horizontal
  speed: number
  flightTime: number
}

type PlanInput = {
  position: Point
  forward: Horizontal
  launchHeight: number
  gravity: number
  maxSpeed: number
  verticalSpeed: number
  targets: StandingJumpTarget[]
  lipDistance?: number
}

/** Plan a descending-plane landing at a validated footprint center. */
export function planStandingLongJump(input: PlanInput): StandingLongJumpPlan | null {
  const { position, forward, launchHeight, gravity, maxSpeed, verticalSpeed, targets } = input
  const length = Math.hypot(...forward)
  if (!(length > 1e-6 && gravity > 0 && maxSpeed > 0 && verticalSpeed > 0)) return null
  const fx = forward[0] / length, fz = forward[1] / length
  const advance = Math.max(0, (input.lipDistance ?? 0) - 0.025)
  const takeoff: Point = [position[0] + fx * advance, launchHeight, position[2] + fz * advance]
  let best: StandingLongJumpPlan | null = null
  let bestScore = Infinity
  for (const target of targets) {
    const dy = target.center[1] - launchHeight
    const discriminant = verticalSpeed * verticalSpeed - 2 * gravity * dy
    if (discriminant <= 0) continue
    const flightTime = (verticalSpeed + Math.sqrt(discriminant)) / gravity
    const maxDistance = maxSpeed * flightTime
    const dx = target.center[0] - takeoff[0], dz = target.center[2] - takeoff[2]
    const distance = Math.hypot(dx, dz)
    if (!(distance > 0.05 && distance <= maxDistance)) continue
    const ux = dx / distance, uz = dz / distance
    const alignment = ux * fx + uz * fz
    if (alignment < Math.cos(Math.PI / 6)) continue
    // Prefer a nearby, forward landing with spare speed for uncertainty.
    const score = distance + (1 - alignment) * 2 + Math.max(0, distance / maxDistance - 0.9) * 2
      - (target.margin ?? 0) * 3
    if (score >= bestScore) continue
    bestScore = score
    best = {
      takeoff, direction: [ux, uz], speed: distance / flightTime,
      flightTime,
    }
  }
  return best
}

/**
 * Probe the nearby lip and landing surfaces at the jump gesture. Static,
 * upward-facing surfaces only. All probes ignore the character and sensors.
 */
export function collectStandingLongJumpGeometry(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  position: Point, forward: Horizontal, gravity: number, maxSpeed: number,
  verticalSpeed: number, radius: number,
): { lipDistance: number; targets: StandingJumpTarget[] } | null {
  const length = Math.hypot(...forward)
  if (!(length > 1e-6 && gravity > 0 && maxSpeed > 0 && verticalSpeed > 0 && radius > 0)) return null
  const fx = forward[0] / length, fz = forward[1] / length
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS |
    RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
  const down = { x: 0, y: -1, z: 0 }
  const floorAt = (x: number, y: number, z: number, distance: number): number | undefined => {
    const hit = world.castRayAndGetNormal(new RAPIER.Ray({ x, y, z }, down), distance, true,
      flags, collider.collisionGroups(), collider, body)
    return hit && hit.normal.y >= 0.8 ? y - hit.timeOfImpact : undefined
  }
  const [x, y, z] = position
  const supported = (distance: number) => {
    const floor = floorAt(x + fx * distance, y + 0.09, z + fz * distance, 0.18)
    return floor !== undefined && Math.abs(floor - y) <= 0.07
  }
  if (!supported(0)) return null
  // Only assist near an actual drop. Refine the lip location between samples.
  let low = 0, high = 0
  for (let d = 0.08; d <= 1.04 + 1e-6; d += 0.08) {
    if (!supported(d)) { high = d; break }
    low = d
  }
  if (!high) return null
  for (let i = 0; i < 8; i++) {
    const mid = (low + high) / 2
    if (supported(mid)) low = mid
    else high = mid
  }
  const lipDistance = high
  const advance = Math.max(0, lipDistance - 0.025)
  const tx = x + fx * advance, tz = z + fz * advance
  const apex = verticalSpeed * verticalSpeed / (2 * gravity)
  // Bound work when gravity is very low. Search the forward cone, centerline first.
  const maxDrop = Math.min(2, Math.max(0.5, apex))
  const maxReach = Math.min(8, maxSpeed * (verticalSpeed + Math.sqrt(verticalSpeed ** 2 + 2 * gravity * maxDrop)) / gravity)
  const targets: StandingJumpTarget[] = []
  const footprint = radius + 0.035
  const spacing = 0.18
  const hasGap = (px: number, pz: number): boolean => {
    const distance = Math.hypot(px - tx, pz - tz)
    const steps = Math.ceil(distance / 0.08)
    for (let i = 1; i < steps; i++) {
      const t = i / steps
      const floor = floorAt(tx + (px - tx) * t, y + 0.09, tz + (pz - tz) * t, 0.18)
      if (floor === undefined || Math.abs(floor - y) > 0.07) return true
    }
    return false
  }
  for (let along = Math.max(lipDistance - advance + radius, spacing); along <= maxReach; along += spacing) {
    const sideSteps = Math.floor(along * Math.tan(Math.PI / 6) / spacing)
    for (let sideIndex = 0; sideIndex <= sideSteps * 2; sideIndex++) {
      const side = sideIndex === 0 ? 0 : Math.ceil(sideIndex / 2) * spacing * (sideIndex % 2 ? 1 : -1)
      const px = tx + fx * along - fz * side, pz = tz + fz * along + fx * side
      const floor = floorAt(px, y + apex + 0.04, pz, apex + maxDrop + 0.04)
      if (floor === undefined || floor > y + apex - 0.02 || floor < y - maxDrop) continue
      // Require a genuine break in the launch surface along this direction.
      if (!hasGap(px, pz)) continue
      let valid = true
      for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4
        const sample = floorAt(px + Math.cos(angle) * footprint, floor + 0.06,
          pz + Math.sin(angle) * footprint, 0.12)
        if (sample === undefined || Math.abs(sample - floor) > 0.035) { valid = false; break }
      }
      if (valid) {
        // Prefer the interior of a small landing over its nearest usable edge.
        let margin = 0
        for (const extra of [0.05, 0.1, 0.15, 0.2]) {
          let supported = true
          for (let i = 0; i < 8; i++) {
            const angle = i * Math.PI / 4
            const sample = floorAt(px + Math.cos(angle) * (footprint + extra), floor + 0.06,
              pz + Math.sin(angle) * (footprint + extra), 0.12)
            if (sample === undefined || Math.abs(sample - floor) > 0.035) {
              supported = false
              break
            }
          }
          if (!supported) break
          margin = extra
        }
        targets.push({ center: [px, floor, pz], margin })
      }
    }
  }
  return { lipDistance, targets }
}
