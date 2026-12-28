import * as THREE from 'three'
import { explorerBodyCoefficients } from './explorerBodyReference'

/** Resolved movement in the explorer's +Z-forward, +Y-up frame. */
export interface ExplorerBodyInput {
  lateralSpeed: number
  forwardSpeed: number
  yawRate: number
}

type BonePose = { node: THREE.Object3D; base: THREE.Quaternion }

/** Additive steering offsets for the generated explorer rig. */
export class ExplorerBodyMotion {
  private readonly offset = new THREE.Quaternion()
  private readonly angles = new THREE.Euler()
  private lateral = 0
  private forward = 0
  private leanSpeed = 0
  private turn = 0
  private applied = false

  static create(root: THREE.Object3D): ExplorerBodyMotion | null {
    let enabled = false
    const roles = new Map<string, THREE.Object3D>()
    let hips: THREE.Object3D | undefined
    root.traverse(node => {
      const rig = node.userData.characterRig
      if (rig?.explorerGait === true && rig.forwardAxis === '+Z') enabled = true
      if (node.userData.characterRole) roles.set(node.userData.characterRole, node)
      if (node.name === 'Explorer_Hips') hips = node
    })
    const spine = roles.get('spine'), chest = roles.get('chest')
    const left = roles.get('leftUpperArm'), right = roles.get('rightUpperArm')
    if (!enabled || !hips || !spine || !chest || !left || !right) return null
    const pose = (node: THREE.Object3D): BonePose => ({ node, base: node.quaternion.clone() })
    return new ExplorerBodyMotion(pose(hips), pose(spine), pose(chest), pose(left), pose(right))
  }

  private constructor(
    private readonly hips: BonePose,
    private readonly spine: BonePose,
    private readonly chest: BonePose,
    private readonly left: BonePose,
    private readonly right: BonePose,
  ) {}

  private get poses(): readonly BonePose[] { return [this.hips, this.spine, this.chest, this.left, this.right] }

  /** Remove this layer before restoring lower layers or advancing the mixer. */
  restoreBase(): void {
    if (!this.applied) return
    for (const pose of this.poses) pose.node.quaternion.copy(pose.base)
    this.applied = false
  }

  /** Capture the pose after the mixer and any lower additive layers. */
  captureBase(): void {
    for (const pose of this.poses) pose.base.copy(pose.node.quaternion)
  }

  /** Discard steering history on a teleport, respawn or animation override. */
  reset(): void {
    this.restoreBase()
    this.lateral = this.forward = this.leanSpeed = this.turn = 0
  }

  /** Apply offsets to the captured pose. Call once per physics step. */
  advance(input: ExplorerBodyInput, dt: number): void {
    if (!(dt > 0) || !Number.isFinite(dt) ||
      ![input.lateralSpeed, input.forwardSpeed, input.yawRate].every(Number.isFinite)) return
    this.restoreBase()
    const blend = 1 - Math.exp(-10 * Math.min(dt, 0.25))
    const clamp = (x: number) => THREE.MathUtils.clamp(x, -1, 1)
    this.lateral += (clamp(input.lateralSpeed / 2.5) * 2.5 - this.lateral) * blend
    this.forward += (clamp(input.forwardSpeed / 4) * 4 - this.forward) * blend
    this.leanSpeed += (clamp(input.forwardSpeed / 7.2) * 7.2 - this.leanSpeed) * blend
    this.turn += (clamp(input.yawRate / 2.8) * 2.8 - this.turn) * blend

    // CMU directional residuals exclude the ordinary forward gait. Bound the
    // extrapolation because the source contains a limited range of speeds.
    const features = [this.lateral, this.turn, Math.abs(this.lateral), Math.abs(this.turn),
      this.forward * this.lateral, this.forward * this.turn]
    const residual = Array<number>(12).fill(0)
    for (let i = 0; i < features.length; i++) {
      for (let j = 0; j < residual.length; j++) residual[j] += features[i] * explorerBodyCoefficients[i][j]
    }
    for (let i = 0; i < residual.length; i++) residual[i] = THREE.MathUtils.clamp(residual[i], -0.15, 0.15)
    const apply = (pose: BonePose, x: number, y: number, z: number) => {
      this.angles.set(x, y, z)
      this.offset.setFromEuler(this.angles)
      pose.node.quaternion.copy(pose.base).multiply(this.offset)
    }
    // In the rig's +Z-forward frame, yaw about +Y accelerates a forward
    // runner toward +X. Tilting +Y toward +X requires negative local Z roll.
    // Reverse travel reverses the centripetal acceleration.
    const turnLean = 0.4 * THREE.MathUtils.clamp(Math.atan(this.leanSpeed * this.turn / 9.81), -0.38, 0.38)
    const lean = THREE.MathUtils.clamp(turnLean + 0.10 * this.lateral / 2.5, -0.42, 0.42)
    apply(this.hips, 0, -0.035 * this.turn / 2.8, -0.12 * lean)
    for (const [pose, i] of [[this.spine, 0], [this.chest, 3], [this.left, 6], [this.right, 9]] as const) {
      // The fitted torso roll can oppose the required balance on tight turns.
      // Use the physical lean for these two axes and retain the other fitted terms.
      const roll = i === 0 ? -0.55 * lean : i === 3 ? -0.33 * lean : residual[i + 2]
      apply(pose, residual[i], residual[i + 1], roll)
    }
    this.applied = true
  }
}
