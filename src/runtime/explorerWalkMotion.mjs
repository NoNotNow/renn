import { walkReference } from './explorerWalkReference.mjs'
import { sampleFootRoll } from './explorerFootRoll.mjs'

/** Periodic, phase-aligned fit of the public walking captures. */
export function sampleWalkReference(channel, phase) {
  const coefficients = walkReference[channel]
  let value = coefficients[0]
  for (let k = 1; k <= 3; k++) {
    const angle = 2 * Math.PI * k * phase
    value += coefficients[2*k-1] * Math.cos(angle) + coefficients[2*k] * Math.sin(angle)
  }
  return value
}

/** Preserve heel/ball contact and use the measured ankle shape in swing. */
export function sampleWalkFootRoll(phase) {
  const roll = sampleFootRoll(phase, 0.54, 0.65)
  const u = ((phase + 0.5) % 1 + 1) % 1 - 0.5
  if (Math.abs(u) > 0.27) {
    const t = ((u - 0.27 + 1) % 1) / 0.46
    const weight = Math.sin(Math.PI * t) ** 2
    roll.pitch += Math.max(-0.18, Math.min(0.18, sampleWalkReference('footPitch', phase) - roll.pitch)) * weight
  }
  return roll
}

/** Blend the walk roll into the existing running contact model. */
export function sampleLocomotionFootRoll(phase, stance, runBlend) {
  const walk = sampleWalkFootRoll(phase)
  const run = sampleFootRoll(phase, stance, runBlend)
  return { pitch: walk.pitch * (1 - runBlend) + run.pitch, toe: walk.toe * (1 - runBlend) + run.toe }
}

/** Lower the pelvis only as much as the planted legs need for reach.
 * The heel and ball offsets account for the foot rolling around the floor.
 */
export function sampleWalkPelvis(phase, stride) {
  const p = 2 * Math.PI * phase
  const forward = 0.04 * Math.sin(p) ** 2
  let height = 0.815 + 0.035 * Math.cos(2 * p)
  const length = Math.hypot(0.405, 0.026) + Math.hypot(0.34, 0.026) - 0.008
  for (const shift of [0, 0.5]) {
    const u = ((phase - shift + 0.5) % 1 + 1) % 1 - 0.5
    const distance = Math.abs(u)
    if (distance >= 0.32) continue
    const pitch = sampleWalkFootRoll(phase - shift).pitch
    const pivot = pitch >= 0 ? [0, -0.13, 0.088] : [0, -0.13, -0.078]
    const y = pivot[1], z = pivot[2], c = Math.cos(pitch), s = Math.sin(pitch)
    const offsetY = y - (y*c - z*s), offsetZ = z - (y*s + z*c)
    const reachZ = -stride*u + offsetZ - forward
    const maxHeight = Math.sqrt(Math.max(0, length*length - reachZ*reachZ)) + 0.13 + offsetY - 0.015
    const limited = (height + maxHeight - Math.sqrt((height - maxHeight)**2 + 0.003**2)) / 2
    const t = Math.max(0, Math.min(1, (distance - 0.27) / 0.05))
    const weight = 1 - t*t*(3 - 2*t)
    height += (limited - height) * weight
  }
  return { height, forward, lateral: 0.014 * Math.cos(p) }
}
