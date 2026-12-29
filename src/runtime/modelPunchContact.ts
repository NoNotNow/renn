import * as THREE from 'three'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { TransformInput } from '@/types/transformer'

/** Keeps the previous fist pose and stops the swing at its first contact. */
export class ModelPunchContact {
  private previous: THREE.Vector3[] = []
  private blocked = false
  private pose: { node: THREE.Object3D; rotation: THREE.Quaternion }[] = []

  update(root: THREE.Object3D, physics: PhysicsWorld, owner: string,
    request: NonNullable<TransformInput['modelPunch']>): void {
    const socket = root.getObjectByName(request.nodeName)
    if (!socket) return
    const fist = socket.getWorldPosition(new THREE.Vector3())
    const elbow = root.getObjectByName('R_Elbow')?.getWorldPosition(new THREE.Vector3())
    const current = elbow ? [fist, ...[.25, .5, .75].map(t => elbow.clone().lerp(fist, t))] : [fist]
    if (!request.active) this.blocked = false
    if (request.active && !this.blocked) {
      let first: { entityId: string; point: [number, number, number]; direction: THREE.Vector3; time: number } | null = null
      for (const [i, point] of current.entries()) {
        const from = this.previous[i]
        if (!from) continue
        const direction = point.clone().sub(from)
        const lengthSq = direction.lengthSq()
        if (lengthSq < 1e-8) continue
        const hit = physics.sweepPunch(owner, from.toArray(), point.toArray(), request.radius * (i === 0 ? 1 : .85))
        if (!hit) continue
        const time = THREE.MathUtils.clamp(new THREE.Vector3(...hit.point).sub(from).dot(direction) / lengthSq, 0, 1)
        if (!first || time < first.time) first = { ...hit, direction, time }
      }
      if (first) {
        const impulse = first.direction.normalize().multiplyScalar(3000)
        physics.applyImpact(first.entityId, impulse.toArray(), first.point)
        this.blocked = true
      }
    }
    if (this.blocked) {
      for (const { node, rotation } of this.pose) node.quaternion.copy(rotation)
    }
    this.previous = this.blocked ? [] : current
    if (!this.blocked) {
      this.pose = ['Waist', 'R_Shoulder', 'R_Elbow'].flatMap(name => {
        const node = root.getObjectByName(name)
        return node ? [{ node, rotation: node.quaternion.clone() }] : []
      })
    }
  }
}
