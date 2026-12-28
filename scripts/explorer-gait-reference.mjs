/** Fitted CMU 07_01 knee flexion, radians. See agent-context/explorer-motion-source.md. */
export const kneeCoefficients = [0.510879013,-0.301454372,-0.199878954,0.314742867,-0.037860126,-0.141495696,0.0188567,-0.038020169,-0.004071654,0.020044534,0.014294644]

/** Phase 0 is left midstance; right midstance is phase 0.5. */
export function sampleKneeFlex(side, phase) {
  const u = phase + (side === 'R' ? 0.5 : 0)
  let angle = kneeCoefficients[0]
  for (let k = 1; k <= 5; k++) {
    const p = 2 * Math.PI * k * u
    angle += kneeCoefficients[2*k-1] * Math.cos(p) + kneeCoefficients[2*k] * Math.sin(p)
  }
  return Math.max(0, angle)
}
