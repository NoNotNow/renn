import * as THREE from 'three'
import { CameraController } from '@/camera/cameraController'
import type { CameraConfig, Entity } from '@/types/world'
import { eulerToQuaternion } from '@/utils/rotationUtils'
import type { WorldSimulator } from './worldSimulator'

type Point = { x: number; y: number; z: number }
export interface CameraTraceFrame {
  frame: number
  direction: string
  position: Point
  rotation: { x: number; y: number; z: number; w: number }
  camera: Point
  target: Point
  obstruction: boolean
  visibility: boolean
  lineBlocked: boolean
  cameraCollision: boolean
  visualCollision: boolean
}

const point = (v: THREE.Vector3): Point => ({ x: v.x, y: v.y, z: v.z })

/** Headless copy of the world's visible boxes, with a conservative local broad phase. */
export function createSkyStepsCameraTrace(entities: Entity[], sim: WorldSimulator, config: CameraConfig, direction: string) {
  const scene = new THREE.Scene()
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const material = new THREE.MeshBasicMaterial()
  const colliders: { mesh: THREE.Mesh; bounds: THREE.Box3; inverse: THREE.Matrix4; physical: boolean }[] = []
  for (const entity of entities) {
    if (entity.id === 'runner' || entity.visible === false ||
      entity.bodyType !== 'static' || entity.shape?.type !== 'box') continue
    const mesh = new THREE.Mesh(geometry, material)
    mesh.userData.entityId = entity.id
    mesh.userData.entity = entity
    mesh.position.fromArray(entity.position ?? [0, 0, 0])
    mesh.quaternion.copy(eulerToQuaternion(entity.rotation ?? [0, 0, 0]))
    mesh.scale.set(entity.shape.width, entity.shape.height, entity.shape.depth)
    if (entity.scale) mesh.scale.multiply(new THREE.Vector3().fromArray(entity.scale))
    mesh.updateMatrixWorld(true)
    mesh.matrixAutoUpdate = false
    const bounds = new THREE.Box3().setFromObject(mesh)
    colliders.push({ mesh, bounds, inverse: mesh.matrixWorld.clone().invert(), physical: entity.colliderEnabled !== false && !entity.colliderSensor })
  }
  scene.children = colliders.map(c => c.mesh)
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000)
  const position = new THREE.Vector3()
  const quaternion = new THREE.Quaternion()
  const controller = new CameraController({
    camera, scene, cameraConfig: config,
    getEntityPosition: () => position.clone(),
    getEntityQuaternion: () => quaternion.clone(),
    getEntityTraversal: () => true,
  })
  const frames: CameraTraceFrame[] = []
  const raycaster = new THREE.Raycaster()
  const directionVector = new THREE.Vector3()
  const target = new THREE.Vector3()
  const localBounds = new THREE.Box3()
  const closest = new THREE.Vector3()
  function sample() {
    position.fromArray(sim.getPosition('runner'))
    const q = sim.getRotation('runner')
    quaternion.set(q.x, q.y, q.z, q.w)
    localBounds.min.copy(position).addScalar(-16)
    localBounds.max.copy(position).addScalar(16)
    controller.update(1 / 60)
    camera.getWorldDirection(directionVector)
    target.copy(camera.position).addScaledVector(directionVector, camera.position.distanceTo(position))
    directionVector.copy(camera.position).sub(position)
    const length = directionVector.length()
    directionVector.normalize()
    raycaster.set(position, directionVector)
    raycaster.near = 0.15
    raycaster.far = Math.max(0.15, length - 0.1)
    const nearby = colliders.filter(c => c.bounds.intersectsBox(localBounds)).map(c => c.mesh)
    const lineBlocked = raycaster.intersectObjects(nearby, false).length > 0
    // Match the near-plane bounding sphere used by the follow camera.
    const radius = Math.max(0.08, Math.hypot(camera.near,
      Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.near,
      Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.near * camera.aspect) + 0.025)
    const intersectsCamera = ({ bounds, inverse, mesh }: (typeof colliders)[number]): boolean => {
      if (bounds.distanceToPoint(camera.position) > radius) return false
      closest.copy(camera.position).applyMatrix4(inverse).clampScalar(-0.5, 0.5).applyMatrix4(mesh.matrixWorld)
      return closest.distanceToSquared(camera.position) < radius * radius - 1e-8
    }
    const cameraCollision = colliders.some(c => c.physical && intersectsCamera(c))
    const visualCollision = colliders.some(intersectsCamera)
    const diagnostics = (controller as CameraController & {
      getSafeFollowDiagnostics?: () => { obstruction: boolean; visibility: boolean }
    }).getSafeFollowDiagnostics?.() ?? { obstruction: lineBlocked, visibility: !lineBlocked }
    frames.push({ frame: frames.length, direction, position: point(position), rotation: { ...q }, camera: point(camera.position),
      target: point(target), obstruction: config.safeFollow ? diagnostics.obstruction : lineBlocked,
      visibility: config.safeFollow ? diagnostics.visibility : !lineBlocked, lineBlocked, cameraCollision, visualCollision })
  }
  return { frames, sample, dispose: () => { geometry.dispose(); material.dispose() } }
}

export function summarizeCameraTrace(frames: CameraTraceFrame[]) {
  const positions = frames.map(f => new THREE.Vector3(f.camera.x, f.camera.y, f.camera.z))
  const speeds = positions.slice(1).map((p, i) => p.clone().sub(positions[i]).multiplyScalar(60))
  const accelerations = speeds.slice(1).map((v, i) => v.clone().sub(speeds[i]).multiplyScalar(60))
  const jerks = accelerations.slice(1).map((a, i) => a.clone().sub(accelerations[i]).multiplyScalar(60).length())
  let reversals = 0
  for (let i = 1; i < speeds.length; i++) {
    if (speeds[i].length() > 0.5 && speeds[i - 1].length() > 0.5 && speeds[i].dot(speeds[i - 1]) < 0) reversals++
  }
  const sorted = [...jerks].sort((a, b) => a - b)
  let visibilityChanges = 0
  let obstructionChanges = 0
  let cameraJumps = 0
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].lineBlocked !== frames[i - 1].lineBlocked) visibilityChanges++
    if (frames[i].obstruction !== frames[i - 1].obstruction) obstructionChanges++
    if (positions[i].distanceTo(positions[i - 1]) > 0.5) cameraJumps++
  }
  const views = frames.map(f => new THREE.Vector3(f.target.x - f.camera.x, f.target.y - f.camera.y, f.target.z - f.camera.z).normalize())
  const turnRates = views.slice(1).map((v, i) => v.angleTo(views[i]) * 60)
  const turnAccelerations = turnRates.slice(1).map((v, i) => Math.abs(v - turnRates[i]) * 60).sort((a, b) => a - b)
  return {
    frames: frames.length,
    obstructedFrames: frames.filter(f => f.obstruction).length,
    invisibleFrames: frames.filter(f => !f.visibility).length,
    blockedLineFrames: frames.filter(f => f.lineBlocked).length,
    cameraCollisionFrames: frames.filter(f => f.cameraCollision).length,
    visualCollisionFrames: frames.filter(f => f.visualCollision).length,
    reversals,
    visibilityChanges,
    obstructionChanges,
    cameraJumps,
    angularAccelerationP95: turnAccelerations[Math.floor((turnAccelerations.length - 1) * 0.95)] ?? 0,
    jerkP95: sorted[Math.floor((sorted.length - 1) * 0.95)] ?? 0,
    jerkMax: sorted.at(-1) ?? 0,
  }
}
