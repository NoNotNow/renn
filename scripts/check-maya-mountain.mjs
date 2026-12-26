/** Verify the exported collision surfaces and their placement in the example world. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import RAPIER from '@dimforge/rapier3d-compat'
import { Euler, Quaternion, Vector3 } from 'three'

const root = 'public/exampleWorlds/self_hunt_rebuild'
const world = JSON.parse(await readFile(root + '/world.json', 'utf8'))
await RAPIER.init()

async function surface(id) {
  const entity = world.entities.find(e => e.id === 'maya-mountain-' + id)
  assert(entity && entity.shape.type === 'trimesh')
  const file = await readFile(root + '/' + world.assets[entity.shape.model].path)
  const jsonSize = file.readUInt32LE(12)
  const gltf = JSON.parse(file.subarray(20, 20 + jsonSize))
  const binaryStart = 20 + jsonSize + 8
  const primitive = gltf.meshes[0].primitives[0]
  function values(accessorIndex) {
    const a = gltf.accessors[accessorIndex], view = gltf.bufferViews[a.bufferView]
    const components = { SCALAR: 1, VEC3: 3 }[a.type]
    const bytes = { 5123: 2, 5125: 4, 5126: 4 }[a.componentType]
    assert(components && bytes)
    const start = binaryStart + (view.byteOffset ?? 0) + (a.byteOffset ?? 0)
    const stride = view.byteStride ?? components * bytes
    const out = []
    for (let i = 0; i < a.count; i++) for (let j = 0; j < components; j++) {
      const offset = start + i * stride + j * bytes
      out.push(a.componentType === 5126 ? file.readFloatLE(offset) :
        a.componentType === 5123 ? file.readUInt16LE(offset) : file.readUInt32LE(offset))
    }
    return out
  }
  const positions = values(primitive.attributes.POSITION)
  const rotation = new Quaternion().setFromEuler(new Euler(...(entity.modelRotation ?? [0, 0, 0])))
  const origin = new Vector3(...entity.position)
  const vertices = new Float32Array(positions.length)
  for (let i = 0; i < positions.length; i += 3) {
    const v = new Vector3(...positions.slice(i, i + 3)).applyQuaternion(rotation).add(origin)
    vertices.set(v.toArray(), i)
  }
  const indices = new Uint32Array(values(primitive.indices))
  const physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  physics.createCollider(RAPIER.ColliderDesc.trimesh(vertices, indices))
  physics.step()
  return { physics, vertices }
}

const terrain = await surface('terrain'), road = await surface('road')
function height(physics, x, z) {
  const ray = new RAPIER.Ray({ x, y: 1200, z }, { x: 0, y: -1, z: 0 })
  const hit = physics.castRay(ray, 1500, true)
  return hit ? 1200 - hit.timeOfImpact : null
}
assert(Math.abs(height(terrain.physics, 45, 1750) - 550.9) < 1)
const count = road.vertices.length / 3
assert.equal(count % 7, 0)
let previous, maxGrade = 0, maxGradeRow = 0, minClearance = Infinity
for (let row = 0; row < count / 7; row += 3) {
  const i = (row * 7 + 3) * 3
  const [x, y, z] = road.vertices.slice(i, i + 3)
  const roadY = height(road.physics, x, z), terrainY = height(terrain.physics, x, z)
  assert(roadY !== null, 'Road has a gap at row ' + row)
  if (terrainY !== null) minClearance = Math.min(minClearance, roadY - terrainY)
  if (previous) {
    const distance = Math.hypot(x - previous.x, z - previous.z)
    const grade = Math.abs(y - previous.y) / distance
    if (grade > maxGrade) { maxGrade = grade; maxGradeRow = row }
  }
  previous = { x, y, z }
}
assert(minClearance > 0, 'Terrain covers road: ' + minClearance)
assert(maxGrade < .095, 'Road grade exceeds limit: ' + maxGrade + ' at row ' + maxGradeRow)
console.log({ maxGrade, minClearance, sampledRows: Math.ceil(count / 21) })
terrain.physics.free()
road.physics.free()
