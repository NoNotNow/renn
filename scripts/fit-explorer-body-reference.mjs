// Fit directional upper-body offsets from CMU navigation references.
// Usage: node scripts/fit-explorer-body-reference.mjs /path/to/41_02.bvh /path/to/41_03.bvh
import { readFileSync } from 'node:fs'
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js'
import { Euler, Quaternion, Vector3 } from 'three'

const typescript = process.argv.includes('--typescript')
const paths = process.argv.slice(2).filter(arg => arg !== '--typescript')
if (paths.length !== 2) throw new Error('Provide CMU 41_02.bvh and 41_03.bvh')
const unit = 0.0564444 // CMU BVH units to metres (0.45 in × 2.54 cm)
const sampleRate = 30
const names = ['LowerBack', 'Spine1', 'LeftArm', 'RightArm']
const q = (track, frame) => new Quaternion().fromArray(track.values, 4 * frame).normalize()
const v = (track, frame) => new Vector3().fromArray(track.values, 3 * frame)

function samples(path) {
  const { skeleton, clip } = new BVHLoader().parse(readFileSync(path, 'utf8'))
  const tracks = new Map(clip.tracks.map(t => [t.name, t]))
  const fps = 1 / clip.tracks[0].times[1]
  const n = clip.tracks[0].times.length
  const getQ = (name, f) => q(tracks.get(name + '.quaternion'), f)
  const rootPos = f => v(tracks.get('Hips.position'), f).multiplyScalar(unit)
  const yaw = f => {
    const forward = new Vector3(0, 0, 1).applyQuaternion(getQ('Hips', f))
    return Math.atan2(forward.x, forward.z)
  }
  const byName = new Map(skeleton.bones.map(b => [b.name, b]))
  const footLocal = (name, f) => {
    const chain = []
    let bone = byName.get(name)
    while (bone && bone.name !== 'Hips') { chain.unshift(bone); bone = bone.parent?.isBone ? bone.parent : null }
    let position = new Vector3(), rotation = new Quaternion()
    for (const b of chain) {
      position.add(b.position.clone().multiplyScalar(unit).applyQuaternion(rotation))
      rotation.multiply(getQ(b.name, f))
    }
    const root = getQ('Hips', f)
    position.applyQuaternion(root)
    return position.applyAxisAngle(new Vector3(0,1,0), -yaw(f))
  }
  const out = []
  const gap = Math.round(fps * 0.10)
  const step = Math.round(fps / sampleRate)
  for (let f = 1 + gap; f < n-gap; f += step) {
    const dt = 2 * gap / fps
    const velocity = rootPos(f+gap).sub(rootPos(f-gap)).multiplyScalar(1/dt)
      .applyAxisAngle(new Vector3(0,1,0), -yaw(f))
    const turn = Math.atan2(Math.sin(yaw(f+gap)-yaw(f-gap)), Math.cos(yaw(f+gap)-yaw(f-gap))) / dt
    if (velocity.length() > 5 || Math.abs(turn) > 5) continue
    const footDiff = frame => footLocal('LeftFoot', frame).z - footLocal('RightFoot', frame).z
    const diff = footDiff(f)
    const derivative = (footDiff(f+gap)-footDiff(f-gap)) / dt
    const phase = Math.atan2(derivative / (2*Math.PI*1.6), diff)
    const forward = velocity.z, side = velocity.x
    const sin = Math.sin(phase), cos = Math.cos(phase)
    // Baseline terms account for ordinary gait and speed. Only directional terms
    // are exported, so the existing authored gait remains unchanged in a straight line.
    const features = [1, forward, Math.abs(forward), sin, cos, forward*sin, forward*cos,
      side, turn, Math.abs(side), Math.abs(turn), forward*side, forward*turn]
    const values = []
    for (const name of names) {
      let rotation = getQ(name, f)
      if (name.endsWith('Arm')) {
        // Convert the BVH T-pose arm basis to the explorer's relaxed A-pose.
        const sideSign = name.startsWith('Left') ? 1 : -1
        const basis = new Quaternion().setFromAxisAngle(new Vector3(0,0,1), -sideSign * 1.27)
        rotation = basis.clone().multiply(rotation).multiply(basis.clone().invert())
      }
      const e = new Euler().setFromQuaternion(rotation, 'XYZ')
      values.push(e.x, e.y, e.z)
    }
    if (values.every(Number.isFinite) && features.every(Number.isFinite)) out.push({ features, values })
  }
  return out
}

function fit(rows, ridge = 2) {
  const n = rows[0].features.length, m = rows[0].values.length
  const a = Array.from({length:n}, () => Array(n+m).fill(0))
  for (const {features:x, values:y} of rows) {
    for (let i=0;i<n;i++) {
      for (let j=0;j<n;j++) a[i][j] += x[i]*x[j]
      for (let j=0;j<m;j++) a[i][n+j] += x[i]*y[j]
    }
  }
  for (let i=0;i<n;i++) a[i][i] += ridge
  for (let i=0;i<n;i++) {
    let pivot=i
    for (let j=i+1;j<n;j++) if (Math.abs(a[j][i])>Math.abs(a[pivot][i])) pivot=j
    ;[a[i],a[pivot]]=[a[pivot],a[i]]
    const d=a[i][i]
    if (Math.abs(d)<1e-10) throw new Error('Singular fit')
    for (let k=i;k<n+m;k++) a[i][k]/=d
    for (let j=0;j<n;j++) if(j!==i) {
      const c=a[j][i]
      for(let k=i;k<n+m;k++) a[j][k]-=c*a[i][k]
    }
  }
  return a.map(row=>row.slice(n))
}
const train=samples(paths[0]), validation=samples(paths[1]), coefficients=fit(train)
function error(rows, directional) {
  const m=rows[0].values.length
  const sums=Array(m).fill(0)
  for(const {features, values} of rows) for(let j=0;j<m;j++){
    const pred=features.reduce((sum,x,i)=>sum+x*(directional || i<7 ? coefficients[i][j] : 0),0)
    sums[j]+=(pred-values[j])**2
  }
  return sums.map(n=>Math.sqrt(n/rows.length))
}
const report = {
  source: ['CMU 41_02','CMU 41_03'],
  trainingSamples:train.length, validationSamples:validation.length,
  joints:names, featureNames:['constant','forward','absForward','sinPhase','cosPhase','forwardSin','forwardCos','lateral','yawRate','absLateral','absYawRate','forwardLateral','forwardYawRate'],
  directionalCoefficients:coefficients.slice(7).map(row=>row.map(x=>+x.toFixed(5))),
  validationRmsRadians:error(validation,true).map(x=>+x.toFixed(3)),
  validationWithoutDirectionalRmsRadians:error(validation,false).map(x=>+x.toFixed(3))
}
if (typescript) {
  const rows = report.directionalCoefficients.map(row => '  [' + row.join(', ') + ']').join(',\n')
  console.log(`// Generated by scripts/fit-explorer-body-reference.mjs --typescript from CMU 41_02/03.
// The data used in this project was obtained from mocap.cs.cmu.edu.
// The database was created with funding from NSF EIA-0196217.
// See agent-context/explorer-body-motion-source.md for provenance and limitations.
/** Directional coefficients in radians per input unit.
 * Rows: lateral, yaw rate, abs(lateral), abs(yaw rate), forward*lateral,
 * forward*yaw rate. Columns: spine XYZ, chest XYZ, left arm XYZ, right arm XYZ.
 */
export const explorerBodyCoefficients: readonly (readonly number[])[] = [
${rows}
]`)
} else console.log(JSON.stringify(report, null, 2))
