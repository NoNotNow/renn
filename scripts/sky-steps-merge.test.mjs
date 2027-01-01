import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeStaticBoxes } from './sky-steps-merge.mjs'

const stone = { color: [0.74, 0.6, 0.4], roughness: 0.85, map: 'stone', mapRepeat: [2.5, 3, 0] }
const box = (id, position, overrides = {}) => ({
  id, bodyType: 'static', colliderEnabled: false, position,
  shape: { type: 'box', width: 0.5, height: 1, depth: 2 }, material: stone,
  ...overrides,
})

async function loadAsset(result, entity) {
  const binary = result.files.get(result.assets[entity.model].path)
  const buffer = binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength)
  return (await new GLTFLoader().parseAsync(buffer, '')).scene
}

const approx = (actual, expected) => {
  assert.equal(actual.length, expected.length)
  for (let i = 0; i < actual.length; i++) assert(Math.abs(actual[i] - expected[i]) < 0.00001,
    `${i}: ${actual[i]} differs from ${expected[i]}`)
}

test('exported GLB restores both rotated boxes and UVs through loader normalization', async () => {
  const sources = [
    box('a', [5, 2, 1]),
    box('b', [5, 3, 10], { rotation: [0.2, 0.3, 0.4], scale: [1, 2, 0.5] }),
  ]
  const result = await mergeStaticBoxes(sources)
  assert.deepEqual([...result.mergedIds], ['a', 'b'])
  assert.equal(result.entities.length, 1)
  const entity = result.entities[0]
  assert.deepEqual(result.batches, [{ entityId: entity.id, sourceIds: ['a', 'b'] }])
  assert.equal(entity.colliderEnabled, false)
  assert.deepEqual(entity.material, stone)
  const scene = await loadAsset(result, entity)
  assert.equal(scene.children[0].userData.rennUpAxis, 'Y')
  assert.equal(scene.children.length, 1)
  const geometry = scene.children[0].geometry
  assert.equal(geometry.index.count, 72)
  const bounds = new THREE.Box3().setFromObject(scene)
  const center = bounds.getCenter(new THREE.Vector3())
  const maxDimension = Math.max(...bounds.getSize(new THREE.Vector3()).toArray())
  assert.deepEqual(entity.modelScale, [maxDimension, maxDimension, maxDimension])
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  let offset = 0
  for (const source of sources) {
    const sourceGeometry = new THREE.BoxGeometry(source.shape.width, source.shape.height, source.shape.depth)
    const sourceMesh = new THREE.Mesh(sourceGeometry)
    sourceMesh.position.set(...source.position)
    sourceMesh.rotation.set(...(source.rotation ?? [0, 0, 0]))
    sourceMesh.scale.set(...(source.scale ?? [1, 1, 1]))
    sourceMesh.updateMatrixWorld(true)
    const sourcePosition = sourceGeometry.getAttribute('position')
    const sourceUV = sourceGeometry.getAttribute('uv')
    for (let i = 0; i < sourcePosition.count; i++) {
      const expected = new THREE.Vector3().fromBufferAttribute(sourcePosition, i).applyMatrix4(sourceMesh.matrixWorld)
      const actual = new THREE.Vector3().fromBufferAttribute(position, offset + i)
        .sub(center).divideScalar(maxDimension).multiplyScalar(entity.modelScale[0]).add(new THREE.Vector3(...entity.position))
      approx(actual.toArray(), expected.toArray())
      approx([uv.getX(offset + i), uv.getY(offset + i)], [sourceUV.getX(i), sourceUV.getY(i)])
    }
    offset += sourcePosition.count
    sourceGeometry.dispose()
  }
})

test('selection preserves independent materials, distant cells and behavioral or transparent entities', async () => {
  const distinct = { ...stone, mapRepeat: [2, 3, 0] }
  const source = [
    box('a', [0, 1, 0]), box('b', [1, 1, 0]),
    box('c', [0, 1, 0], { material: distinct }), box('d', [1, 1, 0], { material: distinct }),
    box('e', [25, 1, 0]), box('f', [26, 1, 0]),
    box('glass', [0, 1, 0], { material: { ...stone, opacity: 0.8 } }),
    box('script', [0, 1, 0], { scripts: ['tick'] }),
    box('collider', [0, 1, 0], { colliderEnabled: true }),
    box('hidden', [0, 1, 0], { visible: false }),
    box('thin-surface', [0, 1, 0], { shape: { type: 'box', width: 2, height: 0.01, depth: 2 } }),
  ]
  const original = JSON.stringify(source)
  const result = await mergeStaticBoxes(source)
  assert.equal(result.files.size, 3)
  assert.deepEqual(result.batches.map(batch => batch.sourceIds), [['a', 'b'], ['c', 'd'], ['e', 'f']])
  assert.deepEqual(result.entities.slice(0, 5).map(e => e.id), ['glass', 'script', 'collider', 'hidden', 'thin-surface'])
  assert.equal(JSON.stringify(source), original)
})

test('explicit selection hands original solid IDs to caller for compound collision', async () => {
  const sources = [box('a', [3, 0, 0], { colliderEnabled: true }), box('b', [5, 0, 0], { colliderEnabled: true })]
  const result = await mergeStaticBoxes(sources, { select: () => true })
  assert.equal(result.entities.length, 1)
  assert.deepEqual(result.batches[0].sourceIds, ['a', 'b'])
  assert.deepEqual(result.entities[0].position, [4, 0, 0])
  assert.equal(result.entities[0].scale, undefined)
  assert.equal(result.entities[0].rotation, undefined)

  const mixed = await mergeStaticBoxes([...sources, box('c', [3, 0, 0]), box('d', [5, 0, 0])], { select: () => true })
  assert.deepEqual(mixed.batches.map(batch => batch.sourceIds), [['a', 'b'], ['c', 'd']])

  const retained = await mergeStaticBoxes(sources, { select: () => true, retainCollision: true })
  assert.deepEqual(retained.entities.slice(0, 2), sources.map(e => ({ ...e, visible: false })))
})
