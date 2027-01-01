import * as THREE from 'three'
import { solveTwoBoneContact } from './twoBoneContact'

export type ExplorerLadder = {
  x: number
  y: number
  z: number
  height: number
  spacing: number
  firstRung: number
  /** Enables clearance around a supported landing and its wall. */
  transitions?: boolean
  /** Side of the ladder occupied by the climber. Defaults to +Z. */
  face?: 1 | -1
  /** Present only while crossing a supported upper landing. */
  transition?: { kind: 'enter' | 'exit'; progress: number; deckY: number; edgeZ: number; face?: 1 | -1 }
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

function aim(bone: THREE.Object3D, child: THREE.Object3D, destination: THREE.Vector3, weight: number): void {
  const origin = bone.getWorldPosition(new THREE.Vector3())
  const current = child.getWorldPosition(new THREE.Vector3()).sub(origin).normalize()
  const desired = destination.clone().sub(origin).normalize()
  if (current.lengthSq() < 1e-8 || desired.lengthSq() < 1e-8) return
  const rotation = new THREE.Quaternion().setFromUnitVectors(current, desired)
    .multiply(bone.getWorldQuaternion(new THREE.Quaternion()))
  if (bone.parent) rotation.premultiply(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
  bone.quaternion.slerp(rotation, weight)
  bone.updateWorldMatrix(false, true)
}

function orient(node: THREE.Object3D, world: THREE.Quaternion, weight: number): void {
  if (node.parent) world.premultiply(node.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
  node.quaternion.slerp(world, weight)
  node.updateWorldMatrix(false, true)
}

function limb(first: THREE.Object3D, second: THREE.Object3D,
  end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3, weight: number): void {
  const start = first.getWorldPosition(new THREE.Vector3())
  const joint = second.getWorldPosition(new THREE.Vector3())
  const tip = end.getWorldPosition(new THREE.Vector3())
  const solution = solveTwoBoneContact(start, target, pole, start.distanceTo(joint), joint.distanceTo(tip))
  if (!solution) return
  aim(first, second, solution.joint, weight)
  aim(second, end, solution.end, weight)
}

/** Lift the free contact above the lip before moving it onto the landing. */
function overLanding(from: THREE.Vector3, to: THREE.Vector3, amount: number,
  edgeZ: number, deckY: number, face: number, clearance: number): THREE.Vector3 {
  if (amount <= 0) return from
  if (amount >= 1) return to
  const outside = new THREE.Vector3(from.x, Math.max(from.y, deckY + clearance),
    face > 0 ? Math.max(from.z, edgeZ + 0.06) : Math.min(from.z, edgeZ - 0.06))
  if (amount < 0.55) return from.clone().lerp(outside, THREE.MathUtils.smoothstep(amount, 0, 0.55))
  return outside.lerp(to, THREE.MathUtils.smoothstep(amount, 0.55, 1))
}

function contactAmount(ladder: ExplorerLadder, limb: 'hand' | 'foot', index: number): number {
  const transition = ladder.transition
  if (!transition || ![transition.progress, transition.deckY, transition.edgeZ].every(Number.isFinite)) return 0
  // Reverse the same support sequence when entering from the landing.
  const t = THREE.MathUtils.clamp(transition.kind === 'enter' ? 1 - transition.progress : transition.progress, 0, 1)
  // Keep the second hand on the top rung until the first palm has landed.
  if (limb === 'hand') return THREE.MathUtils.smoothstep(t, index ? 0.48 : 0.04, index ? 0.65 : 0.43)
  return THREE.MathUtils.smoothstep(t, index ? 0.42 : 0.25, index ? 0.94 : 0.72)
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
  const face = (ladder.transition?.face ?? ladder.face) === -1 ? -1 : 1
  const facing = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), face === 1 ? 0 : Math.PI)
  const footRotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), face === 1 ? Math.PI : 0)
  const forward = new THREE.Vector3(0, 0, -face)
  const up = new THREE.Vector3(0, 1, 0)
  const flatHand = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    up.clone().cross(forward).normalize(), forward.clone().negate(), up))
  const transition = ladder.transition && [ladder.transition.progress, ladder.transition.deckY, ladder.transition.edgeZ]
    .every(Number.isFinite) ? ladder.transition : undefined
  const towardDeck = transition ? THREE.MathUtils.clamp(
    transition.kind === 'enter' ? 1 - transition.progress : transition.progress, 0, 1) : 0
  for (const [index, side] of ['L', 'R'].entries()) {
    const sign = index === 0 ? -1 : 1
    const thigh = root.getObjectByName(`Explorer_${side}_Thigh`)
    const shin = root.getObjectByName(`Explorer_${side}_Shin`)
    const foot = root.getObjectByName(`Explorer_${side}_Foot`)
    if (thigh && shin && foot) {
      const scale = Math.abs(foot.getWorldScale(new THREE.Vector3()).x)
      if (!(scale > 1e-5)) continue
      const baseToe = foot.localToWorld(new THREE.Vector3(0, -0.13, 0.042))
      const baseRotation = foot.getWorldQuaternion(new THREE.Quaternion())
      const rung = rungContact(height - 0.65 * scale, index, ladder)
      let toe = new THREE.Vector3(ladder.x + face * sign * 0.13 * scale,
        rung.height + 0.04 + 0.07 * scale * rung.clearance,
        ladder.z + face * ((ladder.transitions ? 0.13 : 0.03) + 0.22 * scale * rung.clearance))
      const amount = contactAmount(ladder, 'foot', index)
      if (transition && amount > 0) {
        const deckToe = new THREE.Vector3(ladder.x + face * sign * 0.13 * scale,
          transition.deckY + 0.04, transition.edgeZ - face * (0.15 + index * 0.19) * scale)
        toe = overLanding(toe, deckToe, amount, transition.edgeZ, transition.deckY + 0.04, face, 0.10 * scale)
      }
      const settle = THREE.MathUtils.smoothstep(towardDeck, index ? 0.77 : 0.75, 1)
      toe.lerp(baseToe, settle)
      if (transition && (toe.z - transition.edgeZ) * face < 0 && settle > 0) {
        toe.y = Math.max(toe.y, transition.deckY + 0.04 * scale)
      }
      const rotation = footRotation.clone().slerp(baseRotation, settle)
      const ankle = toe.clone().sub(new THREE.Vector3(0, -0.13, 0.042)
        .multiplyScalar(scale).applyQuaternion(rotation))
      // Raise the knee over the lip before the shin crosses the deck edge.
      const lift = THREE.MathUtils.smoothstep(towardDeck, 0.32, 0.60) * (1 - settle)
      const pole = new THREE.Vector3(face * sign * (ladder.transitions ? 0.65 : 0.35), 0,
        ladder.transitions ? face * 0.15 : -face)
        .lerp(new THREE.Vector3(0, 1, 0), lift)
      const weight = 1 - THREE.MathUtils.smoothstep(towardDeck, 0.98, 1)
      limb(thigh, shin, foot, ankle, pole, weight)
      orient(foot, rotation, weight)
    }
    const arm = root.getObjectByName(`Explorer_${side}_Arm`)
    const forearm = root.getObjectByName(`Explorer_${side}_Forearm`)
    const hand = root.getObjectByName(`Explorer_${side}_Hand`)
    if (arm && forearm && hand) {
      const scale = Math.abs(hand.getWorldScale(new THREE.Vector3()).x)
      if (!(scale > 1e-5)) continue
      const baseWrist = hand.getWorldPosition(new THREE.Vector3())
      const baseRotation = hand.getWorldQuaternion(new THREE.Quaternion())
      const rung = rungContact(height + 0.40 * scale, 1 - index, ladder)
      // The wrist sits in front of the bar, with the palm reaching over it.
      let wrist = new THREE.Vector3(ladder.x + face * sign * 0.20 * scale, rung.height + (0.075 + 0.05 * rung.clearance) * scale,
        ladder.z + face * (0.03 + (0.04 + 0.10 * rung.clearance) * scale))
      const amount = contactAmount(ladder, 'hand', index)
      if (transition && amount > 0) {
        const palmOffset = new THREE.Vector3(index ? -0.012 : 0.012, -0.035, -0.0136)
          .multiplyScalar(scale).applyQuaternion(flatHand)
        const deckWrist = new THREE.Vector3(ladder.x + face * sign * 0.24 * scale,
          transition.deckY + 0.015, transition.edgeZ - face * 0.17 * scale).sub(palmOffset)
        wrist = overLanding(wrist, deckWrist, amount, transition.edgeZ, transition.deckY + 0.04, face, 0.07 * scale)
      }
      const release = THREE.MathUtils.smoothstep(towardDeck, index ? 0.73 : 0.62, index ? 1 : 0.98)
      wrist.lerp(baseWrist, release)
      const weight = 1 - THREE.MathUtils.smoothstep(towardDeck, 0.98, 1)
      limb(arm, forearm, hand, wrist, new THREE.Vector3(face * sign * 0.45, -1, face * 0.25), weight)
      // The generated glove's palm faces local -Z. Face it toward the bar.
      orient(hand, facing.clone().slerp(flatHand, amount).slerp(baseRotation, release), weight)
    }
  }
}
