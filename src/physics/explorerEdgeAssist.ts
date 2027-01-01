import RAPIER from '@dimforge/rapier3d-compat'

type HorizontalDelta = { x: number; y: number; z: number }

/**
 * Keep slow Explorer travel on walkable support and guide shallow approaches
 * along an edge. Returns true when the requested movement was stopped.
 * Call only on grounded, non-jumping Explorer movement.
 */
export function assistExplorerEdge(
  world: RAPIER.World,
  body: RAPIER.RigidBody,
  collider: RAPIER.Collider,
  delta: HorizontalDelta,
  dt: number,
  maxStepHeight = 0.3,
  stopped = false,
): boolean {
  const distance = Math.hypot(delta.x, delta.z)
  if (distance < 1e-6 || dt <= 0) return false
  const speed = distance / dt
  const cautious = stopped || speed < 4
  const dx = delta.x / distance, dz = delta.z / distance
  const sideX = -dz, sideZ = dx
  const center = collider.translation()
  const groups = collider.collisionGroups()
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
  const down = { x: 0, y: -1, z: 0 }
  const ground = world.castRayAndGetNormal(new RAPIER.Ray(center, down), 3, true,
    flags, groups, collider, body)
  if (!ground || ground.normal.y < 0.65) return false

  const groundY = center.y - ground.timeOfImpact
  // A tread within the controller's step range remains valid support.
  const step = Number.isFinite(maxStepHeight) ? Math.max(0, Math.min(1, maxStepHeight)) : 0.3
  const allowance = Math.max(0.12, step + 0.06)
  const supported = (x: number, z: number): boolean => {
    const ray = new RAPIER.Ray({ x, y: groundY + allowance, z }, down)
    const hit = world.castRayAndGetNormal(ray, 2 * allowance, true, flags, groups, collider, body)
    return !!hit && hit.normal.y >= 0.65
  }
  // Look ahead before the centre passes the lip, even at running speeds.
  const ahead = cautious ? 0.22 : Math.max(0.22, Math.min(0.55, speed * 0.07))
  const x = center.x + dx * ahead, z = center.z + dz * ahead
  const flank = 0.28
  const middle = supported(x, z)
  const left = supported(x + sideX * flank, z + sideZ * flank)
  const right = supported(x - sideX * flank, z - sideZ * flank)
  if (middle && left && right) return false

  // Estimate the inward normal from support around the predicted position.
  // This distinguishes a shallow edge approach from a deliberate crossing.
  let nx = 0, nz = 0
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4
    const ux = Math.cos(angle), uz = Math.sin(angle)
    if (supported(x + ux * 0.38, z + uz * 0.38)) {
      nx += ux
      nz += uz
    }
  }
  const normalLength = Math.hypot(nx, nz)
  if (normalLength < 0.5) {
    // No reliable edge direction. A slow character stops at the lip.
    if (!middle && cautious) {
      delta.x = delta.z = 0
      return true
    }
    return false
  }
  nx /= normalLength
  nz /= normalLength
  const outward = -(dx * nx + dz * nz)
  if (cautious && !middle && outward > Math.sin(Math.PI / 15)) {
    delta.x = delta.z = 0
    return true
  }
  if (outward <= 0.04) return false
  // A steep approach at speed is an intentional run-off or takeoff.
  if (outward >= 0.6) {
    if (!cautious) return false
    if (!middle || stopped || outward >= 0.85) {
      delta.x = delta.z = 0
      return true
    }
  }

  // Cap the correction even when a corner makes the estimated normal noisy.
  const turn = Math.sign(nx * sideX + nz * sideZ) * Math.min(Math.PI / 15, Math.asin(outward) + 0.04)
  delta.x = (dx * Math.cos(turn) + sideX * Math.sin(turn)) * distance
  delta.z = (dz * Math.cos(turn) + sideZ * Math.sin(turn)) * distance
  return false
}
