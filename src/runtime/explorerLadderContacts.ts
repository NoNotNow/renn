import * as THREE from 'three'
import { solveTwoBoneContact } from './twoBoneContact'

export type ExplorerLadder = {
  x: number
  y: number
  z: number
  height: number
  spacing: number
  firstRung: number
}

/** Alternate between fixed rungs. Each limb holds its rung for half of its cycle. */
function rungContact(nominal: number, parity: number, ladder: ExplorerLadder): { height: number; clearance: number } {
  const { firstRung, spacing } = ladder
  const last = Math.max(0, Math.floor((ladder.y + ladder.height / 2 - firstRung) / spacing + 1e-6))
  const cycle = ((nominal - firstRung) / spacing - parity) / 2
  const index = Math.floor(cycle)
  const fraction = cycle - index
  const t = THREE.MathUtils.clamp((fraction - 0.25) / 0.5, 0, 1)
  const blend = t * t * t * (10 + t * (-15 + 6 * t))
  const a = THREE.MathUtils.clamp(index * 2 + parity, 0, last)
  const b = THREE.MathUtils.clamp((index + 1) * 2 + parity, 0, last)
  return {
    height: firstRung + THREE.MathUtils.lerp(a, b, blend) * spacing,
    // Move the free limb out in front of the bars during the swing.
    clearance: Math.sin(Math.PI * t) * (a === b ? 0 : 1),
  }
}

function aim(bone: THREE.Object3D, child: THREE.Object3D, destination: THREE.Vector3): void {
  const origin = bone.getWorldPosition(new THREE.Vector3())
  const current = child.getWorldPosition(new THREE.Vector3()).sub(origin).normalize()
  const desired = destination.clone().sub(origin).normalize()
  if (current.lengthSq() < 1e-8 || desired.lengthSq() < 1e-8) return
  const rotation = new THREE.Quaternion().setFromUnitVectors(current, desired)
    .multiply(bone.getWorldQuaternion(new THREE.Quaternion()))
  if (bone.parent) rotation.premultiply(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
  bone.quaternion.copy(rotation)
  bone.updateWorldMatrix(false, true)
}

function orient(node: THREE.Object3D, world: THREE.Quaternion): void {
  if (node.parent) world.premultiply(node.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
  node.quaternion.copy(world)
  node.updateWorldMatrix(false, true)
}

function limb(first: THREE.Object3D, second: THREE.Object3D,
  end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3): void {
  const start = first.getWorldPosition(new THREE.Vector3())
  const joint = second.getWorldPosition(new THREE.Vector3())
  const tip = end.getWorldPosition(new THREE.Vector3())
  const solution = solveTwoBoneContact(start, target, pole, start.distanceTo(joint), joint.distanceTo(tip))
  if (!solution) return
  aim(first, second, solution.joint)
  aim(second, end, solution.end)
}

/**
 * Apply after the vertical posture pose. The caller restores that pose before
 * the next animation frame. Rung coordinates are in world space.
 */
export function applyLadderContacts(root: THREE.Object3D, ladder: ExplorerLadder): void {
  if (![ladder.x, ladder.y, ladder.z, ladder.height, ladder.spacing, ladder.firstRung].every(Number.isFinite) ||
    ladder.height <= 0 || ladder.spacing <= 0) return
  const hips = root.getObjectByName('Explorer_Hips')
  if (!hips) return
  const height = hips.getWorldPosition(new THREE.Vector3()).y
  const footRotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)
  for (const [index, side] of ['L', 'R'].entries()) {
    const sign = index === 0 ? -1 : 1
    const thigh = root.getObjectByName(`Explorer_${side}_Thigh`)
    const shin = root.getObjectByName(`Explorer_${side}_Shin`)
    const foot = root.getObjectByName(`Explorer_${side}_Foot`)
    if (thigh && shin && foot) {
      const scale = Math.abs(foot.getWorldScale(new THREE.Vector3()).x)
      if (!(scale > 1e-5)) continue
      const rung = rungContact(height - 0.65 * scale, index, ladder)
      const toe = new THREE.Vector3(ladder.x + sign * 0.13 * scale,
        rung.height + 0.04 + 0.07 * scale * rung.clearance,
        ladder.z + 0.03 + 0.22 * scale * rung.clearance)
      const ankle = toe.clone().sub(new THREE.Vector3(0, -0.13, 0.042)
        .multiplyScalar(scale).applyQuaternion(footRotation))
      limb(thigh, shin, foot, ankle, new THREE.Vector3(sign * 0.35, 0, -1))
      orient(foot, footRotation.clone())
    }
    const arm = root.getObjectByName(`Explorer_${side}_Arm`)
    const forearm = root.getObjectByName(`Explorer_${side}_Forearm`)
    const hand = root.getObjectByName(`Explorer_${side}_Hand`)
    if (arm && forearm && hand) {
      const scale = Math.abs(hand.getWorldScale(new THREE.Vector3()).x)
      if (!(scale > 1e-5)) continue
      const rung = rungContact(height + 0.40 * scale, 1 - index, ladder)
      // The wrist sits in front of the bar, with the palm reaching over it.
      const wrist = new THREE.Vector3(ladder.x + sign * 0.20 * scale, rung.height + (0.075 + 0.05 * rung.clearance) * scale,
        ladder.z + 0.03 + (0.04 + 0.10 * rung.clearance) * scale)
      limb(arm, forearm, hand, wrist, new THREE.Vector3(sign * 0.45, -1, 0.25))
      // The generated glove's palm faces local -Z. Face it toward the bar.
      orient(hand, new THREE.Quaternion())
    }
  }
}
