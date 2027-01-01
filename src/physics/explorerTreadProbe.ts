import RAPIER from '@dimforge/rapier3d-compat'

/** Follow successive tread heights along the direction of travel. */
export function createExplorerTreadProbe(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  dx: number, dz: number, maxStepHeight: number, climbHeight = maxStepHeight,
) {
  const center = collider.translation()
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
  const groups = collider.collisionGroups()
  const down = { x: 0, y: -1, z: 0 }
  const floorAt = (x: number, z: number, top: number, depth: number) => {
    const hit = world.castRayAndGetNormal(new RAPIER.Ray({ x, y: top, z }, down),
      depth, true, flags, groups, collider, body)
    return hit && hit.normal.y >= 0.65 ? top - hit.timeOfImpact : undefined
  }
  const ground = floorAt(center.x, center.z, center.y, 3)
  const step = (Number.isFinite(maxStepHeight) ? Math.max(0, maxStepHeight) : 0.3) + 0.03
  const climb = Math.max(step, (Number.isFinite(climbHeight) ? Math.max(0, climbHeight) : 0.3) + 0.03)
  const spacing = 0.04
  const forward: (number | undefined)[] = [ground]
  const backward: (number | undefined)[] = [ground]
  const forwardDrops = [-Infinity], backwardDrops = [-Infinity]
  const nextHeight = (distance: number, previous: number, lastDrop: number) => {
    const height = floorAt(center.x + dx * distance, center.z + dz * distance, previous + climb, 2 * climb)
    if (height === undefined || height >= previous - step) return height
    // A large descent is walkable when another nearby tread confirms a stair
    // flight, or when the preceding tread already established the descent.
    if (Math.abs(distance) - lastDrop <= 1) return height
    let probeHeight = height
    for (let d = spacing; d <= 1; d += spacing) {
      const ahead = distance + Math.sign(distance) * d
      const next = floorAt(center.x + dx * ahead, center.z + dz * ahead, probeHeight + step, step + climb)
      if (next === undefined) break
      if (next < probeHeight - 0.08) return height
      probeHeight = next
    }
    // At the last stair, the earlier descent can already be behind the
    // character. Verify the preceding tread from the current one.
    probeHeight = previous
    for (let d = spacing; d <= 1; d += spacing) {
      const behind = distance - Math.sign(distance) * d
      const next = floorAt(center.x + dx * behind, center.z + dz * behind, probeHeight + climb, 2 * climb)
      if (next === undefined) break
      if (next > probeHeight + 0.08) return height
      probeHeight = next
    }
    return undefined
  }
  const heightAt = (distance: number): number | undefined => {
    const sign = distance < 0 ? -1 : 1
    const heights = sign > 0 ? forward : backward
    const drops = sign > 0 ? forwardDrops : backwardDrops
    const index = Math.floor(Math.abs(distance) / spacing)
    while (heights.length <= index) {
      const previous = heights[heights.length - 1]
      const d = sign * heights.length * spacing
      const next = previous === undefined ? undefined : nextHeight(d, previous, drops[drops.length - 1])
      heights.push(next)
      drops.push(next !== undefined && previous !== undefined && next < previous - step ? Math.abs(d) : drops[drops.length - 1])
    }
    const previous = heights[index]
    if (previous === undefined) return undefined
    if (Math.abs(distance - sign * index * spacing) < 1e-8) return previous
    return nextHeight(distance, previous, drops[index])
  }
  return { center, ground, floorAt, heightAt, step }
}
