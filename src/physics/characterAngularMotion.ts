type Quaternion = { x: number; y: number; z: number; w: number }
type AngularVelocity = { x: number; y: number; z: number }

/** World-space angular velocity for the shortest rotation between two poses. */
export function characterAngularVelocity(from: Quaternion, to: Quaternion, dt: number): AngularVelocity {
  if (!(dt > 0)) return { x: 0, y: 0, z: 0 }
  let x = -to.w * from.x + to.x * from.w - to.y * from.z + to.z * from.y
  let y = -to.w * from.y + to.x * from.z + to.y * from.w - to.z * from.x
  let z = -to.w * from.z - to.x * from.y + to.y * from.x + to.z * from.w
  let w = to.w * from.w + to.x * from.x + to.y * from.y + to.z * from.z
  if (w < 0) { x = -x; y = -y; z = -z; w = -w }
  const length = Math.hypot(x, y, z)
  if (length < 1e-10) return { x: 0, y: 0, z: 0 }
  const rate = 2 * Math.atan2(length, w) / (length * dt)
  return { x: x * rate, y: y * rate, z: z * rate }
}

/** Apply a world-space angular velocity without introducing steering torque. */
export function integrateCharacterRotation(q: Quaternion, velocity: AngularVelocity, dt: number): Quaternion {
  const speed = Math.hypot(velocity.x, velocity.y, velocity.z)
  if (!(speed > 1e-10) || !(dt > 0)) return { x: q.x, y: q.y, z: q.z, w: q.w }
  const half = speed * dt / 2
  const scale = Math.sin(half) / speed
  const x = velocity.x * scale, y = velocity.y * scale, z = velocity.z * scale, w = Math.cos(half)
  return {
    x: w * q.x + x * q.w + y * q.z - z * q.y,
    y: w * q.y - x * q.z + y * q.w + z * q.x,
    z: w * q.z + x * q.y - y * q.x + z * q.w,
    w: w * q.w - x * q.x - y * q.y - z * q.z,
  }
}
