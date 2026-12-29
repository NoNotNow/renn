import * as THREE from 'three'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { AvatarSession } from './avatarSession'
import type { VehicleClip } from './characterAnimation'
import type { EntityHandlePort } from './renderItemRegistryPorts'

export type VehicleMarker = 'VehicleSeatGround' | 'VehicleDoorApproach' | 'VehicleExitGround'

/** Markers are authored in the model, so normalization and model transforms are respected. */
export function vehicleMarker(model: THREE.Object3D, name: VehicleMarker): THREE.Vector3 | null {
  const marker = model.getObjectByName(name)
  if (!marker) return null
  marker.updateWorldMatrix(true, false)
  return marker.getWorldPosition(new THREE.Vector3())
}

export function setVehicleDoor(model: THREE.Object3D, openness: number): void {
  const door = model.getObjectByName('VehicleDoorPivot')
  if (!door) return
  // The pivot's local Y axis is vertical in the authored vehicle model.
  door.rotation.y = -1.12 * THREE.MathUtils.clamp(openness, 0, 1)
}

export function vehicleDoorOpenness(clip: 'EnterVehicle' | 'SeatedDrive' | 'ExitVehicle', t: number): number {
  const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b)
  if (clip === 'EnterVehicle') return smooth(.14, .29, t) * (1 - smooth(.84, 1, t))
  if (clip === 'ExitVehicle') return smooth(0, .17, t) * (1 - smooth(.83, 1, t))
  return 0
}

/** Root trajectory is independent of the baked joint poses. */
export function vehicleRootPose(
  approach: THREE.Vector3, seat: THREE.Vector3, yaw: number,
  clip: 'EnterVehicle' | 'SeatedDrive' | 'ExitVehicle', t: number,
): { position: THREE.Vector3; yaw: number } {
  const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b)
  const seated = clip === 'SeatedDrive' ? 1 :
    clip === 'EnterVehicle' ? smooth(.29, .72, t) : 1 - smooth(.17, .72, t)
  const pos = approach.clone().lerp(seat, seated)
  // The collider origin is at mid-height; markers identify the ground plane.
  pos.y += .925
  // Entering starts facing the cabin (the door approach continues into the seat), but
  // stepping out has to end facing away from the vehicle: the door marker sits outside
  // the seat, so the astronaut can walk off with the forward key instead of into the
  // chassis. Deriving the direction from the markers also covers right-hand doors.
  const outX = approach.x - seat.x
  const outZ = approach.z - seat.z
  const outLength = Math.hypot(outX, outZ)
  const sideYaw = clip === 'ExitVehicle' && outLength > 1e-4
    ? Math.atan2(-outX, -outZ)
    : yaw - Math.PI / 2
  const angle = Math.atan2(Math.sin(yaw - sideYaw), Math.cos(yaw - sideYaw))
  return { position: pos, yaw: sideYaw + angle * seated }
}

interface VehicleTransitionDependencies {
  getPhysicsWorld: () => PhysicsWorld | null
  getRenderItemRegistry: () => EntityHandlePort | null
  getRotation: (id: string) => [number, number, number] | null
  getUpVector: (id: string) => [number, number, number] | null
  getForwardVector: (id: string) => [number, number, number] | null
  setPosition: (id: string, x: number, y: number, z: number) => void
  setRotation: (id: string, x: number, y: number, z: number) => void
  avatarSession?: AvatarSession | null
}

/** Coordinate vehicle pose, interaction locks, collider and cinematic shot for scripts. */
export function createVehicleTransition({
  getPhysicsWorld, getRenderItemRegistry, getRotation, getUpVector, getForwardVector,
  setPosition, setRotation, avatarSession,
}: VehicleTransitionDependencies) {
  return {
    setVehicleTransitionLock(explorerId: string, vehicleId: string, locked: boolean) {
      const registry = getRenderItemRegistry()
      const actor = registry?.get(explorerId)
      const vehicle = registry?.get(vehicleId)
      if (actor) actor.vehicleTransitionLocked = locked
      if (vehicle) vehicle.vehicleTransitionLocked = locked
      if (locked) getPhysicsWorld()?.setColliderSensor(explorerId, true)
      // Handover to the vehicle: the keys still held from walking on foot must be
      // released first, otherwise "W" becomes instant throttle and the car drives off.
      else if (avatarSession?.getCurrentAvatarId() === vehicleId) registry?.holdInputUntilRelease?.(vehicleId)
    },
    setVehicleAnimation(explorerId: string, vehicleId: string, clip: VehicleClip, progress: number) {
      if (!Number.isFinite(progress)) return false
      // The astronaut is placed in the vehicle here, so his body must never push it — even
      // when the pose itself cannot be applied (a model without the clip leaves him standing).
      getPhysicsWorld()?.setColliderSensor(explorerId, true)
      const registry = getRenderItemRegistry()
      const actor = registry?.get(explorerId)
      const vehicle = registry?.get(vehicleId)
      if (!actor?.characterAnimation || !vehicle) return false
      const approach = vehicleMarker(vehicle.mesh, 'VehicleDoorApproach')
      const seat = vehicleMarker(vehicle.mesh, 'VehicleSeatGround')
      const forward = getForwardVector(vehicleId)
      if (!approach || !seat || !forward) return false
      if (!actor.characterAnimation.setVehiclePose(clip, progress)) return false
      const yaw = Math.atan2(-forward[0], -forward[2])
      const pose = vehicleRootPose(approach, seat, yaw, clip, progress)
      actor.vehicleTransitionLocked = true
      // A seated astronaut belongs to the car: follow its tilt and its own up axis, so a slope or a
      // vehicle lying on its side carries him along instead of leaving him upright.
      const carRotation = clip === 'SeatedDrive' ? getRotation(vehicleId) : null
      const carUp = clip === 'SeatedDrive' ? getUpVector(vehicleId) : null
      if (carRotation && carUp) {
        const onSeat = seat.clone().addScaledVector(new THREE.Vector3(carUp[0], carUp[1], carUp[2]), .925)
        setPosition(explorerId, onSeat.x, onSeat.y, onSeat.z)
        setRotation(explorerId, carRotation[0], carRotation[1], carRotation[2])
      } else {
        setPosition(explorerId, pose.position.x, pose.position.y, pose.position.z)
        setRotation(explorerId, 0, pose.yaw, 0)
      }
      setVehicleDoor(vehicle.mesh, vehicleDoorOpenness(clip, progress))
      const handle = vehicle.mesh.getObjectByName('VehicleDoorHandle')
      if (handle && clip !== 'SeatedDrive') {
        const t = THREE.MathUtils.clamp(progress, 0, 1)
        const smooth = (a: number, b: number) => THREE.MathUtils.smoothstep(t, a, b)
        const opening = clip === 'EnterVehicle'
          ? smooth(.08, .15) * (1 - smooth(.29, .43))
          : smooth(0, .05) * (1 - smooth(.17, .30))
        const closing = smooth(.75, .84) * (1 - smooth(.95, 1))
        actor.mesh.updateWorldMatrix(true, true)
        handle.updateWorldMatrix(true, false)
        actor.characterAnimation.reachVehicleHandle(handle.getWorldPosition(new THREE.Vector3()), Math.max(opening, closing))
      }
      const side = new THREE.Vector3(-3.8, 1.8, 2.4).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
      const center = approach.clone().lerp(seat, .45).add(new THREE.Vector3(0, .9, 0))
      const camera = center.clone().add(side)
      const dir = camera.clone().sub(center)
      const distance = dir.length()
      const hit = getPhysicsWorld()?.raycast(center.x, center.y, center.z, dir.x, dir.y, dir.z, distance, vehicleId, explorerId)
      if (hit?.hit) camera.copy(center).addScaledVector(dir.normalize(), Math.max(.3, hit.distance - .25))
      const t = THREE.MathUtils.clamp(progress, 0, 1)
      const weight = clip === 'SeatedDrive' ? 0 : Math.sin(Math.PI * t) ** 2 * .88
      avatarSession?.setVehicleShot(camera, center, weight)
      return true
    },
    clearVehicleAnimation(explorerId: string) {
      const actor = getRenderItemRegistry()?.get(explorerId)
      actor?.characterAnimation?.clearVehiclePose()
      if (actor) actor.vehicleTransitionLocked = false
      getPhysicsWorld()?.setColliderSensor(explorerId, actor?.entity.colliderSensor ?? false)
      avatarSession?.setVehicleShot(new THREE.Vector3(), new THREE.Vector3(), 0)
    },
  }
}
