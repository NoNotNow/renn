import RAPIER from '@dimforge/rapier3d-compat'

/**
 * Rapier can push a capsule backwards and report it airborne at a stair lip.
 * Check for a fixed tread before crossing the lip, then check the capsule's
 * headroom and forward path before accepting the step.
 */
export function resolveExplorerStairStep(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  character: { explorerStepSupport?: number }, delta: RAPIER.Vector,
  result: { movement: { x: number; y: number; z: number }; grounded: boolean },
  maxHeight: number,
): typeof result {
  const distance = Math.hypot(delta.x, delta.z)
  const retained = character.explorerStepSupport
  const progress = (result.movement.x * delta.x + result.movement.z * delta.z) / Math.max(distance, 1e-8)
  if (distance < 1e-5 || (retained !== undefined && result.grounded &&
    result.movement.y >= -0.025 && progress >= distance * 0.9)) {
    character.explorerStepSupport = undefined
    return result
  }
  const shape = collider.shape
  const q = collider.rotation()
  if (Math.abs(q.x) > 0.001 || Math.abs(q.z) > 0.001 ||
    !(shape instanceof RAPIER.Capsule || shape instanceof RAPIER.Cuboid)) {
    character.explorerStepSupport = undefined
    return result
  }
  const half = shape instanceof RAPIER.Capsule ? shape.halfHeight + shape.radius : shape.halfExtents.y
  const radius = shape instanceof RAPIER.Capsule ? shape.radius : Math.min(shape.halfExtents.x, shape.halfExtents.z)
  const c = collider.translation(), bottom = c.y - half
  const x = delta.x / distance, z = delta.z / distance
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups = collider.collisionGroups()
  const ray = new RAPIER.Ray({
    x: c.x + delta.x + x * radius, y: bottom + maxHeight + 0.03,
    z: c.z + delta.z + z * radius,
  }, { x: 0, y: -1, z: 0 })
  // Moving bodies continue through the normal controller so their motion is
  // never mistaken for a fixed stair tread.
  const supportFlags = flags | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
  const hit = world.castRayAndGetNormal(ray, maxHeight + 0.06, true, supportFlags, groups, collider, body)
  const support = hit && hit.normal.y >= 0.75 ? ray.origin.y - hit.timeOfImpact : undefined
  if (support === undefined || support - bottom > maxHeight + 0.01 ||
    (support - bottom < 0.05 && (retained === undefined || Math.abs(support - retained) > 0.04))) {
    character.explorerStepSupport = undefined
    return result
  }
  const lift = Math.max(0, support + 0.01 - bottom)
  const sweep = (origin: RAPIER.Vector, movement: RAPIER.Vector) =>
    world.castShape(origin, q, movement, shape, 0, 1, false, flags, groups, collider, body)
  const raised = { x: c.x, y: c.y + lift, z: c.z }
  if ((lift > 0.0001 && sweep(c, { x: 0, y: lift, z: 0 })) ||
    sweep(raised, { x: delta.x, y: 0, z: delta.z })) {
    character.explorerStepSupport = undefined
    return result
  }
  character.explorerStepSupport = support
  return { grounded: true, movement: { x: delta.x, y: lift, z: delta.z } }
}
