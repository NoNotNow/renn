export function sampleWalkReference(channel: 'armPitch' | 'elbowFlex' | 'kneeFlex' | 'footPitch', phase: number): number
export function sampleWalkFootRoll(phase: number): { pitch: number; toe: number }
export function sampleLocomotionFootRoll(phase: number, stance: number, runBlend: number): { pitch: number; toe: number }
export function sampleWalkPelvis(phase: number, stride: number): { height: number; forward: number; lateral: number }
