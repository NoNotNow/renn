import * as THREE from 'three'
import type { TransformInput } from '@/types/transformer'

interface MotionNode {
  node: THREE.Object3D
  rest: THREE.Quaternion
  axis: THREE.Vector3
  amplitude: number
  cyclesPerMeter: number
  phase: number
  offset: number
  idleAmplitude: number
  idleHz: number
}

const finiteNumber = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

function readMotion(node: THREE.Object3D): MotionNode | null {
  const data = node.userData.rennMotion
  if (!data || !Array.isArray(data.axis) || data.axis.length !== 3) return null
  if (!data.axis.every((component: unknown) => typeof component === 'number' && Number.isFinite(component))) return null
  const axis = new THREE.Vector3(...(data.axis as [number, number, number]))
  if (axis.lengthSq() === 0) return null
  return {
    node,
    rest: node.quaternion.clone(),
    axis: axis.normalize(),
    amplitude: finiteNumber(data.amplitude),
    cyclesPerMeter: finiteNumber(data.cyclesPerMeter),
    phase: finiteNumber(data.phase),
    offset: finiteNumber(data.offset),
    idleAmplitude: finiteNumber(data.idleAmplitude),
    idleHz: finiteNumber(data.idleHz),
  }
}

/** GLTF node extras opt in to distance-driven local joint rotations and optional idle motion. */
export function hasModelMotion(model: THREE.Object3D): boolean {
  let found = false
  model.traverse((node) => {
    if (!found && readMotion(node)) found = true
  })
  return found
}

export class ModelMotion {
  private readonly nodes: MotionNode[] = []
  private readonly rotation = new THREE.Quaternion()
  private readonly worldScale = new THREE.Vector3()
  private coordinateSpace: THREE.Object3D | null = null
  private readonly previousPosition = new THREE.Vector3()
  private readonly lookPosition = new THREE.Vector3()
  private readonly lookDirection = new THREE.Vector3()
  private readonly inverseRest = new THREE.Quaternion()
  private readonly lookEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  private lookNode: MotionNode | undefined
  private looking = false
  private lookYaw = 0
  private lookPitch = 0
  private distance = 0
  private elapsed = 0
  private movement = 0

  constructor(root: THREE.Object3D) {
    this.previousPosition.copy(root.position)
    root.traverse((node) => {
      if (node.userData.modelMotionCoordinateSpace === true) this.coordinateSpace = node
      const motion = readMotion(node)
      if (motion) this.nodes.push(motion)
    })
  }

  get enabled(): boolean {
    return this.nodes.length > 0
  }

  /** Aim a motion pivot at a world position, or smoothly return it to its gait pose. */
  setLookAt(target: TransformInput['modelLookAt']): void {
    this.looking = !!target
    if (!target) return
    this.lookNode = this.nodes.find(({ node }) => node.name === target.nodeName)
    if (!this.lookNode) {
      this.looking = false
      return
    }
    this.lookPosition.set(...target.position)
  }

  /** Advance the visual pose using horizontal world displacement from one physics step. */
  advance(position: THREE.Vector3, dt: number): void {
    if (!(dt > 0)) return
    const step = Math.hypot(position.x - this.previousPosition.x, position.z - this.previousPosition.z)
    this.previousPosition.copy(position)
    // Ignore discontinuous moves such as reset or teleport.
    const speed = step > 2 ? 0 : step / dt
    const authoredUnitScale = this.coordinateSpace?.getWorldScale(this.worldScale).y || 1
    if (speed > 0.02) this.distance += step / Math.abs(authoredUnitScale)
    this.elapsed += dt
    this.movement = THREE.MathUtils.lerp(this.movement, THREE.MathUtils.clamp(speed / (0.6 * Math.abs(authoredUnitScale)), 0, 1), 1 - Math.exp(-12 * dt))
    for (const motion of this.nodes) {
      const walkPhase = this.distance * motion.cyclesPerMeter * Math.PI * 2 + motion.phase
      const idlePhase = this.elapsed * motion.idleHz * Math.PI * 2 + motion.phase
      const angle = this.movement * (motion.offset + motion.amplitude * Math.sin(walkPhase)) +
        (1 - this.movement) * motion.idleAmplitude * Math.sin(idlePhase)
      this.rotation.setFromAxisAngle(motion.axis, angle)
      motion.node.quaternion.copy(motion.rest).multiply(this.rotation)
    }
    if (this.lookNode) {
      const { node, rest } = this.lookNode
      let yaw = 0
      let pitch = 0
      if (this.looking && node.parent) {
        this.lookDirection.copy(this.lookPosition)
        node.parent.worldToLocal(this.lookDirection)
        this.lookDirection.sub(node.position).applyQuaternion(this.inverseRest.copy(rest).invert())
        yaw = Math.atan2(this.lookDirection.x, this.lookDirection.z)
        pitch = -Math.atan2(this.lookDirection.y, Math.hypot(this.lookDirection.x, this.lookDirection.z))
      }
      const blend = this.looking ? 1 : 1 - Math.exp(-7 * dt)
      this.lookYaw = THREE.MathUtils.lerp(this.lookYaw, yaw, blend)
      this.lookPitch = THREE.MathUtils.lerp(this.lookPitch, pitch, blend)
      this.lookEuler.set(this.lookPitch, this.lookYaw, 0, 'YXZ')
      this.rotation.setFromEuler(this.lookEuler)
      if (this.looking) node.quaternion.copy(rest).multiply(this.rotation)
      else node.quaternion.multiply(this.rotation)
      if (!this.looking && Math.abs(this.lookYaw) + Math.abs(this.lookPitch) < 0.001) this.lookNode = undefined
    }
  }
}
