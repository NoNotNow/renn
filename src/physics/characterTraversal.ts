import RAPIER from '@dimforge/rapier3d-compat'
import type { CharacterState } from './characterMovement'

/** Distance to the first drop in the direction of travel, within the jump buffer. */
export function distanceToTraversalEdge(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  dx: number, dz: number, range: number,
): number | undefined {
  const center = collider.translation()
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
  const down = { x: 0, y: -1, z: 0 }
  const ground = world.castRayAndGetNormal(new RAPIER.Ray(center, down), 3, true,
    flags, collider.collisionGroups(), collider, body)
  if (!ground || ground.normal.y < 0.65) return undefined
  const groundY = center.y - ground.timeOfImpact
  const supported = (distance: number) => {
    const ray = new RAPIER.Ray({
      x: center.x + dx * distance, y: groundY + 0.12, z: center.z + dz * distance,
    }, down)
    const hit = world.castRayAndGetNormal(ray, 0.32, true, flags, collider.collisionGroups(), collider, body)
    return !!hit && hit.normal.y >= 0.65
  }
  let previous = 0
  for (let distance = Math.min(0.1, range); distance <= range + 1e-6; distance = Math.min(range, distance + 0.1)) {
    if (!supported(distance)) {
      let low = previous, high = distance
      for (let i = 0; i < 7; i++) {
        const mid = (low + high) / 2
        if (supported(mid)) low = mid
        else high = mid
      }
      return high
    }
    if (distance >= range) break
    previous = distance
  }
  return undefined
}

/** Clear transient traversal state after an external pose reset. */
export function resetTraversal(character: CharacterState): void {
  character.traversalJumpTime = undefined
  character.traversalPeakY = undefined
  character.fallHeight = undefined
  character.sitting = false
  character.seatPose = undefined
  character.sitHeld = false
  character.ladderPhase = undefined
  character.ladderTransition = undefined
}

/** Track the actual apex and resolved landing position, including falls off edges. */
export function trackTraversalFall(character: CharacterState, wasGrounded: boolean, startY: number, nextY: number): void {
  if (!character.verticalMotion?.traversal) return
  if (!character.grounded) {
    character.traversalPeakY = Math.max(character.traversalPeakY ?? startY, startY, nextY)
  } else if (!wasGrounded) {
    character.fallHeight = Math.max(0, (character.traversalPeakY ?? startY) - nextY)
    character.traversalPeakY = undefined
  }
}
