import RAPIER from '@dimforge/rapier3d-compat'
import { createExplorerTreadProbe } from './explorerTreadProbe'

/** Distance from the collider center to the first forward loss of walkable support. */
export function distanceToExplorerLip(
  world: RAPIER.World,
  body: RAPIER.RigidBody,
  collider: RAPIER.Collider,
  dx: number,
  dz: number,
  range: number,
  maxStepHeight: number,
  climbHeight = maxStepHeight,
): number | undefined {
  if (!(range > 0) || !Number.isFinite(range)) return undefined
  const { ground, heightAt } = createExplorerTreadProbe(world, body, collider, dx, dz, maxStepHeight, climbHeight)
  if (ground === undefined) return undefined

  // Follow each tread from the preceding height, including descending stairs.
  // Refine the first unsupported interval to avoid frame-sized takeoff errors.
  let previousDistance = 0
  const samples = Math.ceil(range / 0.04)
  for (let i = 1; i <= samples; i++) {
    const distance = range * i / samples
    const nextHeight = heightAt(distance)
    if (nextHeight !== undefined) {
      previousDistance = distance
      continue
    }
    let low = previousDistance, high = distance
    for (let j = 0; j < 6; j++) {
      const mid = (low + high) / 2
      if (heightAt(mid) === undefined) high = mid
      else low = mid
    }
    return (low + high) / 2
  }
  return undefined
}

export type RunningApproach = {
  x: number; z: number; dx: number; dz: number; speed: number; timeLeft: number
}

/** Commit a jump tap to the last supported stride, even if Up is released. */
export function runningTakeoff(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  delta: { x: number; z: number }, dt: number, stepHeight: number, pending?: RunningApproach, climbHeight?: number, chained = false,
): RunningApproach | 'launch' | undefined {
  const center = collider.translation()
  const distance = Math.hypot(delta.x, delta.z)
  const speed = distance / dt
  if (!pending) {
    if (speed < (chained ? 0.8 : 2.5)) return
    const dx = delta.x / distance, dz = delta.z / distance
    // A buffered landing can begin farther from the far lip than a normal
    // running tap. Bound the commitment so open ground still jumps promptly.
    const window = chained ? 0.6 : 0.3
    const lip = distanceToExplorerLip(world, body, collider, dx, dz, Math.min(8, speed) * window, stepHeight, climbHeight)
    if (lip === undefined) return
    // Keep the last ground contact just inside the measured boundary.
    const advance = Math.max(0, lip - 0.008)
    pending = { x: center.x + dx * advance, z: center.z + dz * advance, dx, dz, speed, timeLeft: window + 0.06 }
  }
  const { dx, dz } = pending
  const remaining = (pending.x - center.x) * dx + (pending.z - center.z) * dz
  const stride = Math.max(speed, pending.speed) * dt
  if (remaining <= 0.001 || pending.timeLeft <= 0) {
    delta.x = dx * stride
    delta.z = dz * stride
    return 'launch'
  }
  delta.x = dx * Math.min(stride, remaining)
  delta.z = dz * Math.min(stride, remaining)
  pending.timeLeft -= dt
  return pending
}
