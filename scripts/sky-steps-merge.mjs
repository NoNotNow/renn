import { createHash } from 'node:crypto'
import * as THREE from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const entityKeys = new Set([
  'id', 'bodyType', 'position', 'rotation', 'scale', 'shape', 'material', 'visible',
  'colliderEnabled', 'friction', 'restitution', 'collisionGroups',
])
const materialKeys = new Set([
  'color', 'roughness', 'metalness', 'opacity', 'map', 'mapRepeat', 'mapOffset',
  'mapRotation', 'mapWrapS', 'mapWrapT',
])
const finiteVec3 = vector => Array.isArray(vector) && vector.length === 3 && vector.every(Number.isFinite)

function isMergeable(entity) {
  const { shape, material = {}, position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] } = entity
  if (entity.bodyType !== 'static' || entity.visible === false || shape?.type !== 'box') return false
  if (Object.keys(entity).some(key => !entityKeys.has(key))) return false
  if (Object.keys(shape).some(key => !['type', 'width', 'height', 'depth'].includes(key))) return false
  if (Object.keys(material).some(key => !materialKeys.has(key))) return false
  if (material.opacity !== undefined && material.opacity !== 1) return false
  if (!finiteVec3(position) || !finiteVec3(rotation) || !finiteVec3(scale) || scale.some(value => value <= 0)) return false
  if (![shape.width, shape.height, shape.depth].every(value => Number.isFinite(value) && value > 0)) return false
  // The runtime adjusts overlapping broad, thin box tops to avoid z-fighting.
  // Retain these surfaces so they continue receiving this correction on load.
  const [width, height, depth] = [shape.width, shape.height, shape.depth].map((value, i) => value * scale[i])
  if (entity.colliderEnabled === false && width >= 1 && depth >= 1 && height <= Math.min(0.5, width * 0.1, depth * 0.1)) return false
  return true
}

function createBoxGeometry(entity) {
  const { shape, position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] } = entity
  const geometry = new THREE.BoxGeometry(shape.width, shape.height, shape.depth)
  const transform = new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation, 'XYZ')),
    new THREE.Vector3(...scale),
  )
  geometry.applyMatrix4(transform)
  geometry.clearGroups()
  return geometry
}

async function exportBatch(boxes, id) {
  const geometries = boxes.map(createBoxGeometry)
  const geometry = mergeGeometries(geometries)
  for (const source of geometries) source.dispose()
  geometry.computeBoundingBox()
  const center = geometry.boundingBox.getCenter(new THREE.Vector3())
  const size = geometry.boundingBox.getSize(new THREE.Vector3())
  const largest = Math.max(size.x, size.y, size.z)
  geometry.translate(-center.x, -center.y, -center.z)

  // Material is applied by the world's existing asset resolver when the GLB is
  // loaded. Keeping the original BoxGeometry UVs means the exact same texture
  // repeat, offset, rotation and wrapping still apply to every individual box.
  const material = new THREE.MeshStandardMaterial()
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = id
  mesh.userData.rennUpAxis = 'Y' // prevents the loader's Z-dominant auto-orientation
  // Three's exporter expects the browser FileReader API even for geometry-only
  // binary GLBs. Node's Blob provides the underlying operation directly.
  globalThis.FileReader ??= class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then(result => {
        this.result = result
        this.onloadend?.()
      })
    }
  }
  const binary = await new GLTFExporter().parseAsync(mesh, { binary: true })
  geometry.dispose()
  material.dispose()
  return {
    binary: Buffer.from(binary),
    entity: {
      id,
      bodyType: 'static',
      colliderEnabled: false,
      position: center.toArray(),
      shape: { type: 'box', width: 0.01, height: 0.01, depth: 0.01 },
      model: id,
      // Renn normalizes static model geometry to a unit cube before applying
      // modelScale; undo this normalization to restore the authored dimensions.
      modelScale: [largest, largest, largest],
      material: boxes[0].material ?? {},
    },
  }
}

/**
 * Consolidates selected opaque static boxes into geometry-only GLBs, batched by
 * exact material, spatial cell, and collision-enabled status. By default selects existing visual-only boxes.
 * Collidable boxes require explicit selection; set retainCollision to preserve
 * their original collider entities as hidden boxes. The caller must ensure selected
 * IDs have no external references in scripts or world metadata.
 *
 * Returns a new entities array, asset metadata (to extend world.assets), a Map of
 * relative asset path to GLB Buffer (to write beneath the world directory), and
 * mergedIds (a Set of source entity IDs), and batches (the resulting entity IDs
 * with their original source IDs). Original inputs are left intact. Groups
 * of one, translucent boxes, interactive/named entities, hidden entities, and
 * broad flat decorative surfaces requiring depth separation remain in the original array.
 */
export async function mergeStaticBoxes(entities, {
  select = entity => entity.colliderEnabled === false,
  assetPrefix = 'sky-steps-merged',
  chunkSize = 24,
  retainCollision = false,
} = {}) {
  if (!Number.isFinite(chunkSize) || chunkSize <= 0) throw new RangeError('chunkSize must be positive')
  if (!/^[a-zA-Z0-9_-]+$/.test(assetPrefix)) throw new Error('assetPrefix must be a filename stem')
  const batches = new Map()
  if (new Set(entities.map(entity => entity.id)).size !== entities.length) {
    throw new Error('Entity IDs must be unique before merging')
  }
  for (const entity of entities) {
    if (!select(entity) || !isMergeable(entity)) continue
    const material = Object.fromEntries(Object.entries(entity.material ?? {}).sort(([a], [b]) => a.localeCompare(b)))
    const cell = (entity.position ?? [0, 0, 0]).map(value => Math.floor(value / chunkSize))
    const key = JSON.stringify([cell, material, entity.colliderEnabled !== false])
    if (!batches.has(key)) batches.set(key, [])
    batches.get(key).push(entity)
  }

  const assets = {}
  const files = new Map()
  const mergedIds = new Set()
  const merged = []
  const resultBatches = []
  const existingIds = new Set(entities.map(entity => entity.id))
  for (const [key, boxes] of batches) {
    if (boxes.length < 2) continue
    const hash = createHash('sha256').update(key).digest('hex').slice(0, 16)
    const id = `${assetPrefix}-${hash}`
    if (existingIds.has(id) || assets[id]) throw new Error(`Merged model ID collision: ${id}`)
    const { binary, entity } = await exportBatch(boxes, id)
    const path = `assets/${id}.glb`
    assets[id] = { type: 'model', path }
    files.set(path, binary)
    merged.push(entity)
    resultBatches.push({ entityId: id, sourceIds: boxes.map(source => source.id) })
    for (const source of boxes) mergedIds.add(source.id)
  }
  const remaining = entities.flatMap(entity => {
    if (!mergedIds.has(entity.id)) return [entity]
    return retainCollision && entity.colliderEnabled !== false ? [{ ...entity, visible: false }] : []
  })
  return { entities: [...remaining, ...merged], assets, files, mergedIds, batches: resultBatches }
}
