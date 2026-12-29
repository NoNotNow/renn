/** Keep phase unwrapped so callers can detect crossings in either direction. */
export function advanceGaitPhase(phase: number, signedDistance: number, strideLength: number): number {
  if (!Number.isFinite(phase) || !Number.isFinite(signedDistance) ||
    !Number.isFinite(strideLength) || strideLength <= 0) return phase
  return phase + signedDistance / strideLength
}

export function wrapGaitPhase(phase: number): number {
  return phase - Math.floor(phase)
}
