import * as THREE from 'three'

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
