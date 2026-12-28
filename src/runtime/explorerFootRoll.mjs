// Local coordinates are relative to the ankle in the generated explorer rig.
export const heelPivot = [0, -0.13, -0.078]
export const toePivot = [0, -0.13, 0.088]
const smooth = x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t) }

// CMU 09_01 BVH, left ankle dorsiflexion in degrees, sampled at 1/16 stride.
// Two cycles aligned by ankle-height minima. See explorer-foot-research.md.
const ankleDorsiflexion = [-6.91, -3.38, -1.15, 0.88, -0.03, -3.14, -8.72, -16.29,
  -23.21, -19.04, -18.28, -19.22, -20.38, -20.75, -20.4, -17.26]
function ankleFlex(phase) {
  const x = ((phase % 1 + 1) % 1) * ankleDorsiflexion.length
  const i = Math.floor(x), t = x - i, n = ankleDorsiflexion.length
  const at = k => ankleDorsiflexion[(k + n) % n]
  // Periodic cubic interpolation.
  const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2)
  return (b + 0.5 * t * (c - a + t * (2*a - 5*b + 4*c - d + t * (3*(b-c) + d-a)))) * Math.PI / 180
}

/** Pitch is positive when the heel rises. Phase zero is midstance. */
export function sampleFootRoll(phase, stance, strength = 1) {
  const u = ((phase + 0.5) % 1 + 1) % 1 - 0.5
  const half = Math.max(0.001, Math.min(0.49, stance / 2))
  const heel = -0.20, push = 0.82 + 0.12 * Math.max(0, Math.min(1, (0.30 - stance) / 0.11))
  let pitch, toeFollow = 1
  if (u < -half || u > half) {
    const t = ((u - half + 1) % 1) / (1 - 2 * half)
    const measured = ankleFlex(half + t * (1 - 2 * half))
    const endpoints = ankleFlex(half) + (ankleFlex(-half) - ankleFlex(half)) * smooth(t)
    // Use the measured ankle's swing shape as a bounded correction to the
    // world-space foot pitch. Contact endpoints remain exactly unchanged.
    const correction = Math.max(-0.12, Math.min(0.12, -0.45 * (measured - endpoints))) * Math.sin(Math.PI * t) ** 2
    pitch = push + (heel - push) * smooth(t) + 0.12 * Math.sin(Math.PI * t) ** 2 + correction
    toeFollow = 1 - smooth(t / 0.35)
  } else {
    pitch = u < 0 ? heel * smooth(-u / half) : push * smooth(u / half)
  }
  pitch *= strength
  return { pitch, toe: -Math.max(0, pitch) * toeFollow }
}
