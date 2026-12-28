// Offline experiment. Frame indices refer to local BVH files, never shipped as a dataset.
import { readFileSync } from 'node:fs'
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js'
import { Quaternion, Vector3 } from 'three'

const UP = new Vector3(0, 1, 0)
export const horizons = [0.15, 0.30, 0.50]
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))

/** Predict a local X/Z path for constant body-frame velocity and yaw rate. */
export function predictTrajectory(lateral, forward, yawRate) {
  return horizons.map(t => {
    const a = yawRate * t
    const s = Math.abs(yawRate) < 1e-8 ? t : Math.sin(a) / yawRate
    const c = Math.abs(yawRate) < 1e-8 ? 0 : (1 - Math.cos(a)) / yawRate
    return [lateral * s + forward * c, -lateral * c + forward * s, a]
  })
}

/** BVH source units are CMU's 0.45 inch units. The first frame is a T-pose. */
export function buildMotionIndex(path, trial) {
  const { skeleton, clip } = new BVHLoader().parse(readFileSync(path, 'utf8'))
  const tracks = new Map(clip.tracks.map(t => [t.name, t]))
  const bones = new Map(skeleton.bones.map(b => [b.name, b]))
  const fps = 1 / clip.tracks[0].times[1]
  const count = clip.tracks[0].times.length
  const unit = 0.0564444
  const quat = (name, f) => new Quaternion().fromArray(tracks.get(name + '.quaternion').values, f * 4).normalize()
  const root = f => new Vector3().fromArray(tracks.get('Hips.position').values, f * 3).multiplyScalar(unit)
  const yaw = f => {
    const v = new Vector3(0, 0, 1).applyQuaternion(quat('Hips', f))
    return Math.atan2(v.x, v.z)
  }
  const foot = (name, f, heading) => {
    const chain = []
    let bone = bones.get(name)
    if (!bone) throw new Error('Missing ' + name)
    while (bone && bone.name !== 'Hips') {
      chain.unshift(bone)
      bone = bone.parent?.isBone ? bone.parent : null
    }
    const position = new Vector3(), rotation = quat('Hips', f)
    for (const b of chain) {
      position.add(b.position.clone().multiplyScalar(unit).applyQuaternion(rotation))
      rotation.multiply(quat(b.name, f))
    }
    return position.applyAxisAngle(UP, -heading)
  }
  const frames = []
  const step = Math.max(1, Math.round(fps / 30))
  const delta = Math.round(fps * 0.05)
  const future = horizons.map(t => Math.round(t * fps))
  for (let f = 1 + delta; f + future.at(-1) < count; f += step) {
    const h = yaw(f), p = root(f)
    const feet = ['LeftFoot', 'RightFoot'].map(n => foot(n, f, h).toArray())
    const footVelocity = ['LeftFoot', 'RightFoot'].map(n => foot(n, f + delta, h)
      .sub(foot(n, f - delta, h)).multiplyScalar(fps / (2 * delta)).toArray())
    const trajectory = future.map(d => {
      const v = root(f + d).sub(p).applyAxisAngle(UP, -h)
      return [v.x, v.z, wrap(yaw(f + d) - h)]
    })
    frames.push({ trial, frame: f, feet, footVelocity, trajectory })
  }
  return frames
}

/** Return a deterministic nearest frame, optionally using the current foot pose. */
export function matchMotion(frames, query, options = {}) {
  const trajectory = query.trajectory
  if (!Array.isArray(trajectory) || trajectory.length !== horizons.length ||
    trajectory.some(p => p.length !== 3 || !p.every(Number.isFinite))) return null
  let best = null
  const distance3 = (a, b) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0)
  for (const candidate of frames) {
    if (options.excludeTrial === candidate.trial) continue
    let trajectoryCost = 0
    for (let i = 0; i < horizons.length; i++) {
      const a = candidate.trajectory[i], b = trajectory[i]
      trajectoryCost += (a[0]-b[0])**2 + (a[1]-b[1])**2 + 0.25*wrap(a[2]-b[2])**2
    }
    let poseCost = 0
    if (query.feet) for (let side = 0; side < 2; side++) poseCost += distance3(candidate.feet[side], query.feet[side])
    if (query.footVelocity) for (let side = 0; side < 2; side++) poseCost += 0.01 * distance3(candidate.footVelocity[side], query.footVelocity[side])
    const cost = trajectoryCost + 2 * poseCost
    if (Number.isFinite(cost) && (!best || cost < best.cost)) best = { candidate, cost, trajectoryCost, poseCost }
  }
  return best
}
