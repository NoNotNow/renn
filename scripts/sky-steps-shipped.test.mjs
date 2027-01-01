import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const root = 'public/exampleWorlds/sky_steps'
const world = JSON.parse(readFileSync(root + '/world.json', 'utf8'))

test('shipped merged models load and the walkable shell aligns with its box colliders', async () => {
  const batches = world.entities.filter(entity => entity.id.startsWith('sky-steps-merged-'))
  assert.equal(batches.length, 150)
  let shellBoxes = 0
  for (const entity of batches) {
    const asset = world.assets[entity.model]
    assert.equal(asset.type, 'model')
    const bytes = readFileSync(root + '/' + asset.path)
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    const scene = (await new GLTFLoader().parseAsync(buffer, '')).scene
    assert.equal(scene.children[0].userData.rennUpAxis, 'Y')
    if (!entity.compoundBoxes) {
      assert.equal(entity.colliderEnabled, false)
      continue
    }
    shellBoxes += entity.compoundBoxes.length
    scene.updateMatrixWorld(true)
    const bounds = new THREE.Box3().setFromObject(scene)
    const center = bounds.getCenter(new THREE.Vector3())
    const size = bounds.getSize(new THREE.Vector3())
    const maxDimension = Math.max(size.x, size.y, size.z)
    const mesh = scene.children[0]
    const positions = mesh.geometry.getAttribute('position')
    assert.equal(positions.count, entity.compoundBoxes.length * 24)
    for (let i = 0; i < entity.compoundBoxes.length; i++) {
      const box = entity.compoundBoxes[i]
      const actual = new THREE.Box3()
      for (let j = 0; j < 24; j++) {
        const vertex = new THREE.Vector3().fromBufferAttribute(positions, i * 24 + j)
          .applyMatrix4(mesh.matrixWorld).sub(center).divideScalar(maxDimension)
          .multiply(new THREE.Vector3(...entity.modelScale))
        actual.expandByPoint(vertex)
      }
      const expectedCenter = new THREE.Vector3(...box.position)
      const half = new THREE.Vector3(box.width, box.height, box.depth).multiplyScalar(0.5)
      assert(actual.min.distanceTo(expectedCenter.clone().sub(half)) < 0.0001, entity.id)
      assert(actual.max.distanceTo(expectedCenter.clone().add(half)) < 0.0001, entity.id)
    }
  }
  assert.equal(shellBoxes, 1008)
})
