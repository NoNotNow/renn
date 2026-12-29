// Fit phase-aligned walking joint priors from public CMU BVH conversions.
// Usage: node scripts/fit-explorer-walk-reference.mjs walk.bvh slow-walk.bvh
import { readFileSync } from 'node:fs'
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js'
import { Quaternion, Vector3 } from 'three'

const paths = process.argv.slice(2)
if (paths.length !== 2) throw new Error('Provide CMU 07_01 and 07_04 BVH files')
const rows = []
for (const path of paths) {
  const { skeleton, clip } = new BVHLoader().parse(readFileSync(path, 'utf8'))
  const bones = new Map(skeleton.bones.map(b => [b.name, b]))
  const tracks = new Map(clip.tracks.map(t => [t.name, t]))
  const dt = clip.tracks[0].times[1], count = clip.tracks[0].times.length
  const up = new Vector3(0, 1, 0)
  function sample(frame) {
    const cache = new Map()
    function transform(name) {
      if (cache.has(name)) return cache.get(name)
      const bone = bones.get(name), track = tracks.get(name + '.quaternion')
      const q = new Quaternion().fromArray(track.values, 4 * frame).normalize()
      const p = bone.position.clone()
      if (name === 'Hips') p.fromArray(tracks.get('Hips.position').values, 3 * frame)
      else if (bone.parent?.isBone) {
        const parent = transform(bone.parent.name)
        p.applyQuaternion(parent.q).add(parent.p)
        q.premultiply(parent.q)
      }
      const result = { p, q }
      cache.set(name, result)
      return result
    }
    const root = transform('Hips')
    const forward = new Vector3(0, 0, 1).applyQuaternion(root.q)
    const yaw = Math.atan2(forward.x, forward.z)
    const local = name => transform(name).p.clone().sub(root.p).applyAxisAngle(up, -yaw)
    const diff = local('LeftFoot').z - local('RightFoot').z
    return { root: root.p, diff, local }
  }
  for (let frame = 12; frame < count - 12; frame += 4) {
    const current = sample(frame), before = sample(frame - 8), after = sample(frame + 8)
    const speed = after.root.clone().sub(before.root).length() * 0.0564444 / (16 * dt)
    if (speed < 0.35 || speed > 2.3) continue
    const derivative = (after.diff - before.diff) / (16 * dt)
    const phase = Math.atan2(-current.diff, -derivative / (2 * Math.PI * 1.15))
    for (const [side, shift] of [['Left', 0], ['Right', Math.PI]]) {
      const arm = current.local(side + 'ForeArm').sub(current.local(side + 'Arm')).normalize()
      const fore = current.local(side + 'Hand').sub(current.local(side + 'ForeArm')).normalize()
      const thigh = current.local(side + 'Leg').sub(current.local(side + 'UpLeg')).normalize()
      const shin = current.local(side + 'Foot').sub(current.local(side + 'Leg')).normalize()
      const toe = current.local(side + 'ToeBase').sub(current.local(side + 'Foot')).normalize()
      rows.push({ phase: phase + shift, values: [
        -Math.atan2(arm.z, -arm.y),
        Math.acos(Math.max(-1, Math.min(1, arm.dot(fore)))),
        Math.acos(Math.max(-1, Math.min(1, thigh.dot(shin)))),
        -Math.atan2(toe.y, toe.z) - Math.atan2(0.5, 1.98),
      ] })
    }
  }
}
// Least squares with a small ridge penalty on higher harmonics.
const harmonics = 3, n = 1 + 2 * harmonics, m = 4
const matrix = Array.from({ length: n }, () => Array(n + m).fill(0))
for (const { phase, values } of rows) {
  const x = [1]
  for (let k = 1; k <= harmonics; k++) x.push(Math.cos(k * phase), Math.sin(k * phase))
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) matrix[i][j] += x[i] * x[j]
    for (let j = 0; j < m; j++) matrix[i][n+j] += x[i] * values[j]
  }
}
for (let i = 1; i < n; i++) matrix[i][i] += i * i * 0.3
for (let i = 0; i < n; i++) {
  let pivot = i
  for (let j = i + 1; j < n; j++) if (Math.abs(matrix[j][i]) > Math.abs(matrix[pivot][i])) pivot = j
  ;[matrix[i], matrix[pivot]] = [matrix[pivot], matrix[i]]
  const divisor = matrix[i][i]
  for (let k = i; k < n + m; k++) matrix[i][k] /= divisor
  for (let j = 0; j < n; j++) if (j !== i) {
    const factor = matrix[j][i]
    for (let k = i; k < n + m; k++) matrix[j][k] -= factor * matrix[i][k]
  }
}
const names = ['armPitch', 'elbowFlex', 'kneeFlex', 'footPitch']
const result = Object.fromEntries(names.map((name, j) => [name,
  matrix.map(row => +row[n+j].toFixed(7))]))
console.log('export const walkReference = ' + JSON.stringify(result, null, 2))
console.error('Fitted', rows.length, 'bilateral samples')
