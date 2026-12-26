import RAPIER from '@dimforge/rapier3d-compat'

/**
 * Find a nearby upright pose. Short shape sweeps prevent moving the chassis
 * through a wall or a thin ceiling when its current pose is wedged.
 */
export function findVehicleRecoveryTarget(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  upright: RAPIER.Rotation, lift: number,
): RAPIER.Vector | null {
  const p = body.translation()
  const rotation = body.rotation()
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
  const offsets = [{ x: 0, z: 0 }]
  for (const distance of [0.6, 1.2, 1.8]) {
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4
      offsets.push({ x: Math.cos(angle) * distance, z: Math.sin(angle) * distance })
    }
  }
  for (const offset of offsets) {
    if ((offset.x !== 0 || offset.z !== 0) &&
      world.castShape(p, rotation, { x: offset.x, y: 0, z: offset.z }, collider.shape,
        0, 1, false, flags, undefined, collider, body)) continue
    const shifted = { x: p.x + offset.x, y: p.y, z: p.z + offset.z }
    if (world.castShape(shifted, rotation, { x: 0, y: lift, z: 0 }, collider.shape,
      0, 1, false, flags, undefined, collider, body)) continue
    const target = { x: shifted.x, y: shifted.y + lift, z: shifted.z }
    if (!world.intersectionWithShape(target, upright, collider.shape, flags, undefined, collider, body)) {
      return target
    }
  }
  return null
}
