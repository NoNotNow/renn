import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'

/** Resizes an upright collider about its bottom, keeping the body origin fixed. */
export class CharacterPosture {
  private amount = 0
  private readonly origin: THREE.Vector3
  private readonly localRotation: THREE.Quaternion
  private readonly standing: RAPIER.Shape

  private constructor(
    private readonly collider: RAPIER.Collider,
    private readonly shape: RAPIER.Capsule | RAPIER.Cuboid,
    private readonly ratio: number,
  ) {
    this.standing = shape
    const p = collider.translationWrtParent() ?? { x: 0, y: 0, z: 0 }
    const q = collider.rotationWrtParent() ?? { x: 0, y: 0, z: 0, w: 1 }
    this.origin = new THREE.Vector3(p.x, p.y, p.z)
    this.localRotation = new THREE.Quaternion(q.x, q.y, q.z, q.w)
  }

  static create(collider: RAPIER.Collider, ratio: number): CharacterPosture | null {
    const shape = collider.shape
    if (!(shape instanceof RAPIER.Capsule) && !(shape instanceof RAPIER.Cuboid)) return null
    // The local Y axis must be upright for a bottom-preserving resize.
    const q = collider.rotationWrtParent()
    if (q && (Math.abs(q.x) > 1e-5 || Math.abs(q.z) > 1e-5)) return null
    const height = shape instanceof RAPIER.Capsule ? shape.halfHeight + shape.radius : shape.halfExtents.y
    const minimum = shape instanceof RAPIER.Capsule ? shape.radius / height : 0.1
    return new CharacterPosture(collider, shape, Math.max(minimum, Math.min(1, ratio)))
  }

  get crouch(): number { return this.amount }

  private at(amount: number): { shape: RAPIER.Shape; position: THREE.Vector3 } {
    const factor = 1 - amount * (1 - this.ratio)
    let shape: RAPIER.Shape
    let shrink: number
    if (this.shape instanceof RAPIER.Capsule) {
      const { halfHeight, radius } = this.shape
      const next = Math.max(0, (halfHeight + radius) * factor - radius)
      shrink = halfHeight - next
      shape = new RAPIER.Capsule(next, radius)
    } else {
      const { x, y, z } = this.shape.halfExtents
      shrink = y * (1 - factor)
      shape = new RAPIER.Cuboid(x, y - shrink, z)
    }
    const position = this.origin.clone().add(new THREE.Vector3(0, -shrink, 0).applyQuaternion(this.localRotation))
    return { shape, position }
  }

  /** Expansion is allowed only when the proposed standing volume is clear. */
  update(crouch: boolean, dt: number, rate: number, world: RAPIER.World, body: RAPIER.RigidBody): void {
    const next = THREE.MathUtils.clamp(this.amount + (crouch ? 1 : -1) * rate * dt, 0, 1)
    if (next === this.amount) return
    const candidate = this.at(next)
    if (next < this.amount) {
      const b = body.translation(), r = body.rotation()
      const rotation = new THREE.Quaternion(r.x, r.y, r.z, r.w)
      const position = candidate.position.clone().applyQuaternion(rotation).add(new THREE.Vector3(b.x, b.y, b.z))
      const orientation = rotation.clone().multiply(this.localRotation)
      const hit = world.intersectionWithShape(position, orientation, candidate.shape,
        RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, this.collider.collisionGroups(), this.collider, body)
      if (hit) return
    }
    this.collider.setShape(candidate.shape)
    this.collider.setTranslationWrtParent(candidate.position)
    this.amount = next
  }

  restore(): void {
    if (!this.amount) return
    this.collider.setShape(this.standing)
    this.collider.setTranslationWrtParent(this.origin)
    this.amount = 0
  }
}
