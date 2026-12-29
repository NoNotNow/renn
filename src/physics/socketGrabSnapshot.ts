import type { Vec3 } from '@/types/world'

export type SocketGrabQuaternion = [number, number, number, number]

/** Local joint frames and the motion retained while borrowing a kinematic body. */
export type SocketGrabSnapshot = {
  ownerId: string
  targetId: string
  anchor1: Vec3
  anchor2: Vec3
  frame1: SocketGrabQuaternion
  frame2: SocketGrabQuaternion
  contactsEnabled: boolean
  motion?: {
    originalBodyType: 2 | 3
    position: Vec3
    rotation: SocketGrabQuaternion
    velocity: Vec3
    angularVelocity: Vec3
  }
}

function finiteTuple(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && Array.from(value).every(
    component => Number.isFinite(component) && Number.isFinite(Math.fround(component))
  )
}

function quaternion(value: unknown): boolean {
  return finiteTuple(value, 4) && value.reduce((sum, component) => sum + component * component, 0) > 1e-12
    && Number.isFinite(value.reduce((sum, component) => sum + component * component, 0))
}

/** Validate saved data before passing it to the physics engine. */
export function isSocketGrabSnapshot(value: unknown): value is SocketGrabSnapshot {
  if (!value || typeof value !== 'object') return false
  const grab = value as Record<string, unknown>
  if (typeof grab.ownerId !== 'string' || !grab.ownerId || typeof grab.targetId !== 'string' || !grab.targetId
    || grab.ownerId === grab.targetId || !finiteTuple(grab.anchor1, 3) || !finiteTuple(grab.anchor2, 3)
    || !quaternion(grab.frame1) || !quaternion(grab.frame2) || typeof grab.contactsEnabled !== 'boolean') return false
  if (grab.motion === undefined) return true
  if (!grab.motion || typeof grab.motion !== 'object') return false
  const motion = grab.motion as Record<string, unknown>
  return (motion.originalBodyType === 2 || motion.originalBodyType === 3)
    && finiteTuple(motion.position, 3) && quaternion(motion.rotation)
    && finiteTuple(motion.velocity, 3) && finiteTuple(motion.angularVelocity, 3)
}
