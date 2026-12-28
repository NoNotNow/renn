// Fitted from CMU 09_01. See agent-context/explorer-running-research.md.
// The data used in this project was obtained from mocap.cs.cmu.edu.
// The database was created with funding from NSF EIA-0196217.
export const runKneeCoefficients = [
  0.896976555, -0.678537685, -0.171773626, 0.415762521, 0.054767546,
  0.094486428, 0.040859607, 0.001678626, 0.015707686, -0.029849211, -0.007948753,
]

/** Phase zero approximates left midstance, and phase 0.5 right midstance. */
export function sampleRunKneeFlex(side, phase) {
  const u = phase + (side === 'R' ? 0.5 : 0)
  let angle = runKneeCoefficients[0]
  for (let k = 1; k <= 5; k++) {
    const p = 2 * Math.PI * k * u
    angle += runKneeCoefficients[2 * k - 1] * Math.cos(p) + runKneeCoefficients[2 * k] * Math.sin(p)
  }
  return Math.max(0, angle)
}
