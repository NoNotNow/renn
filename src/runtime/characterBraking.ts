import * as THREE from 'three'

type Pose = { node: THREE.Object3D; base: THREE.Quaternion }

/** Add a short forward recovery lean when an opted-in rig loses running speed. */
export class CharacterBraking {
  private previousSpeed = 0
  private impact = 0
  private lean = 0
  private angularVelocity = 0
  private readonly axis = new THREE.Vector3(1, 0, 0)
  private readonly offset = new THREE.Quaternion()

  static create(root: THREE.Object3D): CharacterBraking | null {
    let enabled = false
    let sign = 1
    let spine: THREE.Object3D | undefined
    let chest: THREE.Object3D | undefined
    const arms: THREE.Object3D[] = []
    root.traverse((node) => {
      const rig = node.userData.characterRig
      if (rig?.brakingLean === true) {
        enabled = true
        sign = rig.forwardAxis === '-Z' ? -1 : 1
      }
      if (node.userData.characterRole === 'spine') spine = node
      if (node.userData.characterRole === 'chest') chest = node
      if (['leftUpperArm', 'rightUpperArm'].includes(node.userData.characterRole)) arms.push(node)
    })
    if (!enabled || !spine) return null
    const pose = (node: THREE.Object3D): Pose => ({ node, base: node.quaternion.clone() })
    return new CharacterBraking(pose(spine), chest ? pose(chest) : undefined, arms.map(pose), sign)
  }

  private constructor(
    private readonly spine: Pose,
    private readonly chest: Pose | undefined,
    private readonly arms: Pose[],
    private readonly sign: number,
  ) {}

  restoreBase(): void {
    this.spine.node.quaternion.copy(this.spine.base)
    this.chest?.node.quaternion.copy(this.chest.base)
    for (const arm of this.arms) arm.node.quaternion.copy(arm.base)
  }

  captureBase(): void {
    this.spine.base.copy(this.spine.node.quaternion)
    if (this.chest) this.chest.base.copy(this.chest.node.quaternion)
    for (const arm of this.arms) arm.base.copy(arm.node.quaternion)
  }

  reset(speed = 0): void {
    this.previousSpeed = speed
    this.impact = this.lean = this.angularVelocity = 0
  }

  advance(speed: number, dt: number): void {
    const deceleration = Math.max(0, (this.previousSpeed - speed) / dt)
    const running = THREE.MathUtils.smoothstep(this.previousSpeed, 2.5, 6)
    const hit = Math.min(1, deceleration / 18) * running
    this.impact = Math.max(hit, this.impact * Math.exp(-5 * dt))
    this.previousSpeed = speed

    // Substeps keep the damped spring stable at low frame rates.
    const steps = Math.max(1, Math.ceil(dt / 0.01))
    const h = dt / steps
    for (let i = 0; i < steps; i++) {
      const target = 0.36 * this.impact
      this.angularVelocity += (100 * (target - this.lean) - 16 * this.angularVelocity) * h
      this.lean += this.angularVelocity * h
    }
    const apply = (pose: Pose, angle: number) => {
      this.offset.setFromAxisAngle(this.axis, this.sign * angle)
      pose.node.quaternion.copy(pose.base).multiply(this.offset)
    }
    apply(this.spine, this.lean * (this.chest ? 0.65 : 1))
    if (this.chest) apply(this.chest, this.lean * 0.35)
    // Reach slightly forward to regain balance.
    for (const arm of this.arms) apply(arm, -this.lean * 0.9)
  }
}
