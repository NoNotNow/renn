import * as THREE from 'three'

type Pose = { position: THREE.Vector3; rotation: THREE.Quaternion }
type Drive = { input: number; output: number }

/** Local-space rate limits for models that explicitly opt in through GLTF extras. */
export class RobotNodeSpeedLimits {
  private readonly nodes: THREE.Object3D[] = []
  private readonly last = new Map<THREE.Object3D, Pose>()
  private readonly start = new Map<THREE.Object3D, Pose>()
  private readonly drives = new Map<THREE.Object3D, Drive>()
  private dt = 0

  static create(root: THREE.Object3D): RobotNodeSpeedLimits | null {
    let model: THREE.Object3D | undefined
    root.traverse(node => { if (!model && node.userData.rennNodeSpeedLimits) model = node })
    const limits = model?.userData.rennNodeSpeedLimits
    if (!model || !Number.isFinite(limits?.angular) || limits.angular <= 0 ||
      !Number.isFinite(limits?.linear) || limits.linear <= 0) return null
    return new RobotNodeSpeedLimits(model, limits.angular, limits.linear)
  }

  private constructor(model: THREE.Object3D, readonly angular: number, readonly linear: number) {
    model.traverse(node => {
      if (!(node instanceof THREE.Mesh)) this.nodes.push(node)
    })
    this.reset()
  }

  reset(): void {
    this.last.clear()
    this.start.clear()
    this.drives.clear()
    this.dt = 0
    for (const node of this.nodes) this.last.set(node, this.snapshot(node))
  }

  private snapshot(node: THREE.Object3D): Pose {
    return { position: node.position.clone(), rotation: node.quaternion.clone() }
  }

  /** Preserve continuous phase for wheels and treads when the requested rate is too high. */
  drive(node: THREE.Object3D, input: number, dt: number, radius?: number): number {
    const state = this.drives.get(node) ?? { input: 0, output: 0 }
    const speed = radius ? Math.min(this.linear, this.angular * radius) : this.angular
    state.output += THREE.MathUtils.clamp(input - state.input, -speed * dt, speed * dt)
    state.input = input
    this.drives.set(node, state)
    return state.output
  }

  begin(dt: number): void {
    this.dt = dt
    this.start.clear()
    for (const node of this.nodes) this.start.set(node, this.last.get(node) ?? this.snapshot(node))
  }

  /** Reprojection uses the same step start and never advances the allowance. */
  apply(commit: boolean): void {
    for (const node of this.nodes) {
      // Also constrain joint commands applied on top of a drive pose.
      const previous = this.start.get(node)
      if (previous) {
        const desired = node.quaternion.clone()
        node.quaternion.copy(previous.rotation).rotateTowards(desired, this.angular * this.dt)
        const delta = node.position.clone().sub(previous.position)
        const distance = delta.length()
        if (distance > this.linear * this.dt) {
          node.position.copy(previous.position).addScaledVector(delta, this.linear * this.dt / distance)
        }
      }
      if (commit) this.last.set(node, this.snapshot(node))
    }
  }
}
