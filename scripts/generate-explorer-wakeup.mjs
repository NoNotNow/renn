/** Add a one-shot, grounded wake-up animation to the original explorer rig. */
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const assetDir = 'public/exampleWorlds/self_hunt_rebuild/assets'
const source = execFileSync('git', ['show', `HEAD:${assetDir}/explorer.glb`], { maxBuffer: 32 * 1024 * 1024 })
const jsonLength = source.readUInt32LE(12)
const document = JSON.parse(source.subarray(20, 20 + jsonLength).toString())
const originalBinary = source.subarray(28 + jsonLength)
const loader = new GLTFLoader()
const model = await loader.parseAsync(source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength), '')
const scene = model.scene
const idle = model.animations.find(clip => clip.name === 'Idle')
const idlePose = new Map(idle.tracks.map(track => [track.name, Array.from(track.values.slice(0, track.getValueSize()))]))
const rig = new Map()
const meshes = []
scene.traverse(object => {
  if (object.isBone) rig.set(object.name.replace('Explorer_', ''), object)
  if (object.isSkinnedMesh) meshes.push(object)
})
const radians = degrees => T.MathUtils.degToRad(degrees)
const euler = (x, y = 0, z = 0) => new T.Quaternion().setFromEuler(new T.Euler(radians(x), radians(y), radians(z)))
const hips = rig.get('Hips')
const resetIdle = () => {
  for (const [name, bone] of rig) {
    const rotation = idlePose.get(`Explorer_${name}.quaternion`) ?? [0, 0, 0, 1]
    bone.quaternion.fromArray(rotation)
  }
  hips.position.fromArray(idlePose.get('Explorer_Hips.position'))
}
const worldBounds = () => {
  scene.updateMatrixWorld(true)
  const bounds = new T.Box3()
  for (const mesh of meshes) {
    mesh.computeBoundingBox()
    bounds.union(mesh.boundingBox.clone().applyMatrix4(mesh.matrixWorld))
  }
  return bounds
}
resetIdle()
const ground = worldBounds().min.y

// Pose values are degrees. The hips and leg pitches are authored in world
// space, allowing the knees to bend naturally as the torso pivots upright.
// Arms first reach forward and then tuck back against the ground to push up.
const poses = [
  // time, pelvis pitch, spine curl, head nod, thigh pitch, shin pitch, arm pitch, elbow bend, hip depth
  [0.00, -90, 0, 0, -89, -89, -9, 12, 0.00],
  [0.30, -85, 8, 15, -105, -64, -35, 38, 0.00],
  [0.65, -63, 24, 20, -113, -23, -35, 56, -0.07],
  [1.01, -25, 20, 5, -103, 2, 45, 28, -0.23],
  [1.30, 3, 10, -5, -92, 12, 18, 30, -0.37],
  [1.61, 25, 20, -14, -69, 37, -79, 45, -0.22],
  [1.96, 27, 8, -9, -42, 30, -55, 37, -0.13],
  [2.30, 10, 4, -4, -16, 16, -24, 24, -0.04],
  [2.65, 0, 0, 0, -2, 2, 0, 17, 0.00],
]
const duration = poses.at(-1)[0]
const sampleCount = 81
const times = Array.from({ length: sampleCount }, (_, index) => duration * index / (sampleCount - 1))
const channels = new Map(idle.tracks.map(track => [track.name, []]))
function poseAt(time) {
  resetIdle()
  const rightIndex = Math.max(1, poses.findIndex(pose => pose[0] >= time))
  const previous = poses[rightIndex - 1]
  const next = poses[rightIndex]
  const fraction = (time - previous[0]) / (next[0] - previous[0])
  const pose = previous.map((value, index) => T.MathUtils.lerp(value, next[index], fraction))
  const [, pitch, curl, nod, thigh, shin, arm, elbow, depth] = pose
  const rotation = (name, x, y = 0, z = 0) => rig.get(name).quaternion.copy(euler(x, y, z))
  rotation('Hips', pitch)
  rotation('Spine', curl * 0.60)
  rotation('Chest', curl * 0.40)
  rotation('Head', nod)
  for (const [side, sign] of [['R', -1], ['L', 1]]) {
    rotation(`${side}_Thigh`, thigh - pitch, 0, sign * 3)
    rotation(`${side}_Shin`, shin - thigh)
    rotation(`${side}_Foot`, -shin * T.MathUtils.smoothstep(time, 0.35, 0.85))
    rotation(`${side}_Clavicle`, 0, 0, sign * 4)
    // Slightly offset the arms to provide clearance at the elbows and shoulders.
    rotation(`${side}_Arm`, arm, sign * 4, -sign * 25)
    const hinge = new T.Vector3(-0.19, -sign * 0.06, 0).normalize()
    rig.get(`${side}_Forearm`).quaternion.setFromAxisAngle(hinge, radians(elbow))
    rig.get(`${side}_ElbowSleeve`).quaternion.setFromAxisAngle(hinge, radians(elbow * 0.5))
    rotation(`${side}_Hand`, -5, sign * 60, 0)
  }
  hips.position.set(0, 0.86, depth)
  // The final few frames converge onto Idle's exact opening pose so there is
  // no visible jump when the runtime switches clips.
  const settle = T.MathUtils.smoothstep(time, 2.15, duration)
  for (const [name, bone] of rig) {
    const target = idlePose.get(`Explorer_${name}.quaternion`)
    if (target) bone.quaternion.slerp(new T.Quaternion().fromArray(target), settle)
  }
  hips.position.lerp(new T.Vector3().fromArray(idlePose.get('Explorer_Hips.position')), settle)
  // Solve the vertical placement against the actual deformed mesh each frame.
  hips.position.y += ground - worldBounds().min.y
}
for (const time of times) {
  poseAt(time)
  for (const [track, values] of channels) {
    const [name, property] = track.replace('Explorer_', '').split('.')
    values.push(...rig.get(name)[property].toArray())
  }
}

// Append glTF accessors without re-exporting the source geometry, materials,
// bind matrices, rig metadata or its three existing animations.
const chunks = [originalBinary]
let byteOffset = originalBinary.length
function accessor(values, type, dimension) {
  const floats = Float32Array.from(values)
  const buffer = Buffer.from(floats.buffer)
  const view = document.bufferViews.push({ buffer: 0, byteOffset, byteLength: buffer.length }) - 1
  chunks.push(buffer)
  byteOffset += buffer.length
  const entry = { bufferView: view, componentType: 5126, count: floats.length / dimension, type }
  if (type === 'SCALAR') {
    entry.min = [floats[0]]
    entry.max = [floats.at(-1)]
  }
  return document.accessors.push(entry) - 1
}
const input = accessor(times, 'SCALAR', 1)
const animation = { name: 'GetUp', samplers: [], channels: [] }
for (const [track, values] of channels) {
  const [name, property] = track.split('.')
  const node = document.nodes.findIndex(entry => entry.name === name)
  const isPosition = property === 'position'
  const output = accessor(values, isPosition ? 'VEC3' : 'VEC4', isPosition ? 3 : 4)
  const sampler = animation.samplers.push({ input, output, interpolation: 'LINEAR' }) - 1
  animation.channels.push({ sampler, target: { node, path: isPosition ? 'translation' : 'rotation' } })
}
document.animations.push(animation)
const binary = Buffer.concat(chunks)
document.buffers[0].byteLength = binary.length
const jsonText = Buffer.from(JSON.stringify(document))
const json = Buffer.concat([jsonText, Buffer.alloc((4 - jsonText.length % 4) % 4, 0x20)])
const header = Buffer.alloc(20)
header.writeUInt32LE(0x46546c67, 0)
header.writeUInt32LE(2, 4)
header.writeUInt32LE(28 + json.length + binary.length, 8)
header.writeUInt32LE(json.length, 12)
header.writeUInt32LE(0x4e4f534a, 16)
const binaryHeader = Buffer.alloc(8)
binaryHeader.writeUInt32LE(binary.length, 0)
binaryHeader.writeUInt32LE(0x004e4942, 4)
const output = Buffer.concat([header, json, binaryHeader, binary])
const result = await loader.parseAsync(output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength), '')
const getUp = result.animations.find(clip => clip.name === 'GetUp')
if (!getUp?.validate()) throw new Error('Invalid GetUp animation')
await writeFile(`${assetDir}/explorer-wakeup.glb`, output)
console.log(`Generated ${getUp.name} (${getUp.duration.toFixed(2)}s, ${getUp.tracks.length} tracks) from explorer.glb`)
for (const time of [0, 0.65, 1.30, 1.96, duration]) {
  poseAt(time)
  const bounds = worldBounds()
  console.log(`t=${time.toFixed(2)} hips=${hips.position.toArray().map(value => value.toFixed(3))} height=${(bounds.max.y - bounds.min.y).toFixed(3)} ground=${bounds.min.y.toFixed(3)}`)
}
