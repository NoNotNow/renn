import * as THREE from 'three'
import { solveTwoBoneKnee, wrapGaitPhase } from './explorerGaitMath'

export type FootGround = { point: THREE.Vector3; normal: THREE.Vector3 }
export type FootGroundQuery = (sole: THREE.Vector3) => FootGround | null

type Leg = {
  thigh: THREE.Object3D
  shin: THREE.Object3D
  foot: THREE.Object3D
  anchor: (FootGround & { rotation: THREE.Quaternion }) | null
}

const SOLE = new THREE.Vector3(0, -0.13, 0.042)
const FORWARD = new THREE.Vector3(0, 0, 1)

/** World-space sole constraints for the generated explorer rig. */
export class ExplorerFootPlant {
  private readonly base = new Map<THREE.Object3D, THREE.Quaternion>()

  static create(root: THREE.Object3D): ExplorerFootPlant | null {
    let enabled = false
    root.traverse(node => { if (node.userData.characterRig?.explorerGait === true) enabled = true })
    if (!enabled) return null
    const legs: Leg[] = []
    for (const side of ['L', 'R']) {
      const thigh = root.getObjectByName(`Explorer_${side}_Thigh`)
      const shin = root.getObjectByName(`Explorer_${side}_Shin`)
      const foot = root.getObjectByName(`Explorer_${side}_Foot`)
      if (!thigh || !shin || !foot || shin.parent !== thigh || foot.parent !== shin) return null
      legs.push({ thigh, shin, foot, anchor: null })
    }
    return new ExplorerFootPlant(root, legs)
  }

  private constructor(private readonly root: THREE.Object3D, private readonly legs: Leg[]) {}

  /** Restore additive rotations before evaluating the next animation frame. */
  reset(): void {
    for (const [bone, rotation] of this.base) bone.quaternion.copy(rotation)
    this.base.clear()
  }

  /** Drop contacts on teleports, animation overrides and discontinuities. */
  clear(): void {
    this.reset()
    for (const leg of this.legs) leg.anchor = null
  }

  /** Apply after sampling the authored pose. L stance is centred at phase 0. */
  apply(phase: number, weight: number, groundQuery: FootGroundQuery): void {
    if (!Number.isFinite(phase) || !(weight > 0)) {
      this.clear()
      return
    }
    const pole = FORWARD.clone().applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion()))
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i]
      const cycle = wrapGaitPhase(phase - i * 0.5)
      const offset = Math.min(cycle, 1 - cycle)
      if (offset >= 0.3) {
        leg.anchor = null
        continue
      }
      leg.foot.updateWorldMatrix(true, false)
      if (!leg.anchor) {
        const sole = SOLE.clone().applyMatrix4(leg.foot.matrixWorld)
        const hit = groundQuery(sole)
        if (!hit || !hit.normal.toArray().every(Number.isFinite) || hit.normal.lengthSq() < 1e-8 ||
          !hit.point.toArray().every(Number.isFinite)) continue
        const normal = hit.normal.clone().normalize()
        const forward = pole.clone().addScaledVector(normal, -pole.dot(normal))
        if (forward.lengthSq() < 1e-8) continue
        forward.normalize()
        const right = new THREE.Vector3().crossVectors(normal, forward).normalize()
        const rotation = new THREE.Quaternion().setFromRotationMatrix(
          new THREE.Matrix4().makeBasis(right, normal, forward))
        leg.anchor = { point: hit.point.clone(), normal, rotation }
      }
      // Keep the entire sole transform fixed throughout this stance.
      const footRotation = leg.anchor.rotation
      const scale = leg.foot.getWorldScale(new THREE.Vector3())
      const ankle = leg.anchor.point.clone().sub(SOLE.clone().multiply(scale).applyQuaternion(footRotation))
      const hip = leg.thigh.getWorldPosition(new THREE.Vector3())
      const knee = leg.shin.getWorldPosition(new THREE.Vector3())
      const oldAnkle = leg.foot.getWorldPosition(new THREE.Vector3())
      const a = hip.distanceTo(knee)
      const b = knee.distanceTo(oldAnkle)
      const solution = solveTwoBoneKnee(hip, ankle, pole, a, b)
      if (!solution) continue
      // A planted sole stays fixed throughout stance. Fade only for unreachable targets.
      const reachError = solution.ankle.distanceTo(ankle)
      const strength = (weight > 0.999 ? 1 : THREE.MathUtils.clamp(weight, 0, 1)) *
        (1 - THREE.MathUtils.smoothstep(reachError, 0.005, 0.08))
      if (strength <= 0) continue
      const aim = (bone: THREE.Object3D, child: THREE.Object3D, target: THREE.Vector3) => {
        const origin = bone.getWorldPosition(new THREE.Vector3())
        const current = child.getWorldPosition(new THREE.Vector3()).sub(origin).normalize()
        const desired = target.clone().sub(origin).normalize()
        const rotation = new THREE.Quaternion().setFromUnitVectors(current, desired)
          .multiply(bone.getWorldQuaternion(new THREE.Quaternion()))
        if (bone.parent) rotation.premultiply(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
        const original = bone.quaternion.clone()
        this.base.set(bone, original)
        bone.quaternion.slerp(rotation, strength)
        bone.updateWorldMatrix(false, true)
      }
      aim(leg.thigh, leg.shin, solution.knee)
      aim(leg.shin, leg.foot, solution.ankle)
      const localFoot = footRotation.clone()
      if (leg.foot.parent) localFoot.premultiply(leg.foot.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
      this.base.set(leg.foot, leg.foot.quaternion.clone())
      leg.foot.quaternion.slerp(localFoot, strength)
      leg.foot.updateWorldMatrix(false, true)
    }
  }
}
