import type RAPIER from '@dimforge/rapier3d-compat'

/** Reusable scalar storage. No manifold, collider, or body wrappers escape the callbacks. */
export interface RapierContactSample {
  touching: boolean
  side: boolean
  supported: boolean
  velocityX: number
  velocityY: number
  velocityZ: number
  velocityCount: number
  groundVelocityX: number
  groundVelocityY: number
  groundVelocityZ: number
  groundVelocityCount: number
}

export function createRapierContactSample(): RapierContactSample {
  return {
    touching: false, side: false, supported: false,
    velocityX: 0, velocityY: 0, velocityZ: 0, velocityCount: 0,
    groundVelocityX: 0, groundVelocityY: 0, groundVelocityZ: 0, groundVelocityCount: 0,
  }
}

/**
 * Sample other entities' velocities at solver contact points, falling back to
 * linear velocity once per manifold without solver contacts. Cache sampling
 * also records contact normals and support-only velocity. Direct averaging
 * includes all contacts and skips bodyless colliders before querying manifolds.
 */
export function sampleRapierContacts(
  world: Pick<RAPIER.World, 'contactPairsWith' | 'contactPair'>,
  collider: RAPIER.Collider,
  entityId: string,
  colliderHandleToEntityId: ReadonlyMap<number, string>,
  mode: 'cache' | 'average',
  sample: RapierContactSample,
): void {
  let touching = false, side = false, supported = false
  let sx = 0, sy = 0, sz = 0, n = 0
  let gx = 0, gy = 0, gz = 0, gn = 0
  world.contactPairsWith(collider, (other) => {
    const otherEntityId = colliderHandleToEntityId.get(other.handle)
    if (!otherEntityId || otherEntityId === entityId) return
    const body = mode === 'average' ? other.parent() : null
    if (mode === 'average' && !body) return
    world.contactPair(collider, other, (manifold, flipped) => {
      let groundContact = false
      if (mode === 'cache') {
        const contacts = manifold.numContacts()
        const normalY = contacts > 0 ? manifold.normal().y : 0
        if (contacts > 0 && Math.abs(normalY) < 0.5) side = true
        // The flipped normal points from this collider toward the other one.
        groundContact = contacts > 0 && normalY * (flipped ? -1 : 1) <= -0.65
        if (groundContact) supported = true
      }
      const ns = manifold.numSolverContacts()
      if (ns > 0) {
        touching = true
        const otherBody = body ?? other.parent()
        if (otherBody) {
          for (let i = 0; i < ns; i++) {
            const p = manifold.solverContactPoint(i)
            const v = otherBody.velocityAtPoint(p)
            sx += v.x; sy += v.y; sz += v.z
            n++
            if (groundContact) { gx += v.x; gy += v.y; gz += v.z; gn++ }
          }
        }
      } else if (manifold.numContacts() > 0) {
        touching = true
        const otherBody = body ?? other.parent()
        if (otherBody) {
          const v = otherBody.linvel()
          sx += v.x; sy += v.y; sz += v.z
          n++
          if (groundContact) { gx += v.x; gy += v.y; gz += v.z; gn++ }
        }
      }
    })
  })
  sample.touching = touching
  sample.side = side
  sample.supported = supported
  sample.velocityX = sx; sample.velocityY = sy; sample.velocityZ = sz; sample.velocityCount = n
  sample.groundVelocityX = gx; sample.groundVelocityY = gy; sample.groundVelocityZ = gz; sample.groundVelocityCount = gn
}
