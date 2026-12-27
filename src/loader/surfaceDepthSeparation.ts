import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { acquireGeometry, geometryCacheKey, releaseGeometry } from './sharedAssets'

// Small physical gaps can collapse to the same depth value on mobile GPUs.
// Only separate overlapping, parallel opaque surfaces. Physics and
// document poses remain unchanged.
const MIN_SURFACE_GAP = 0.03
const COPLANAR_TOLERANCE = 0.001
const CELL_SIZE = 32
const MAX_CELLS = 64

type Surface = {
  id: string
  mesh: THREE.Mesh
  corners: THREE.Vector3[]
  bounds: THREE.Box3
  normal: THREE.Vector3
  distance: number
  area: number
  canLift: boolean
}

function surfaceFor(entity: Entity, mesh: THREE.Mesh): Surface | null {
  const shape = entity.shape
  if (!shape || entity.model || (entity.bodyType && entity.bodyType !== 'static')) return null
  if (shape.type !== 'plane' && shape.type !== 'box' && shape.type !== 'cylinder') return null
  if (Array.isArray(mesh.material) || !mesh.material.visible || mesh.material.transparent) return null
  if (mesh.scale.x <= 0 || mesh.scale.y <= 0 || mesh.scale.z <= 0) return null
  const normal = new THREE.Vector3(0, shape.type === 'plane' ? 0 : 1, shape.type === 'plane' ? 1 : 0)
    .applyQuaternion(mesh.quaternion)
  // Give opposite-facing parallel surfaces the same plane orientation.
  const dominant = Math.abs(normal.x) > Math.abs(normal.y)
    ? (Math.abs(normal.x) > Math.abs(normal.z) ? normal.x : normal.z)
    : (Math.abs(normal.y) > Math.abs(normal.z) ? normal.y : normal.z)
  if (dominant < 0) normal.negate()
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
  const box = mesh.geometry.boundingBox
  if (!box || box.isEmpty()) return null
  const size = box.getSize(new THREE.Vector3()).multiply(mesh.scale)
  const width = size.x
  const depth = shape.type === 'plane' ? size.y : size.z
  const thickness = shape.type === 'plane' ? 0 : size.y
  if (width < 1 || depth < 1) return null
  // Solid objects can be a base for an overlay, but must never be moved.
  const canLift = thickness <= Math.min(0.5, width * 0.1, depth * 0.1)
  const corners: THREE.Vector3[] = []
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const x = u ? box.max.x : box.min.x
    const y = shape.type === 'plane' ? (v ? box.max.y : box.min.y) : box.max.y
    const z = shape.type === 'plane' ? box.max.z : (v ? box.max.z : box.min.z)
    corners.push(new THREE.Vector3(x, y, z).multiply(mesh.scale).applyQuaternion(mesh.quaternion).add(mesh.position))
  }
  const bounds = new THREE.Box3().setFromPoints(corners)
  return { id: entity.id, mesh, corners, bounds, normal, distance: normal.dot(corners[0]!), area: width * depth, canLift }
}

/** Separating-axis test in the shared surface plane. */
function overlaps(a: Surface, b: Surface): boolean {
  if (a.normal.dot(b.normal) < 0.99999) return false
  if (!a.bounds.clone().expandByScalar(COPLANAR_TOLERANCE).intersectsBox(b.bounds)) return false
  for (const surface of [a, b]) {
    for (let i = 0; i < 2; i++) {
      const p = surface.corners[i]!
      const q = surface.corners[i + 1]!
      const axis = q.clone().sub(p).cross(surface.normal).normalize()
      const project = (s: Surface): [number, number] => {
        const values = s.corners.map(c => c.dot(axis))
        return [Math.min(...values), Math.max(...values)]
      }
      const [amin, amax] = project(a)
      const [bmin, bmax] = project(b)
      if (amax <= bmin || bmax <= amin) return false
    }
  }
  return true
}

function liftVisualGeometry(mesh: THREE.Mesh, normal: THREE.Vector3, height: number): void {
  const original = mesh.geometry
  const local = normal.clone().multiplyScalar(height)
    .applyQuaternion(mesh.quaternion.clone().invert()).divide(mesh.scale)
  const key = geometryCacheKey(original)
  const translate = (geometry: THREE.BufferGeometry) => geometry.clone().translate(local.x, local.y, local.z)
  if (key !== undefined) {
    const offsetKey = `surface-depth/${key}/${local.toArray().map(n => n.toFixed(8)).join(',')}`
    mesh.geometry = acquireGeometry(offsetKey, () => translate(original))
    releaseGeometry(key, original)
  } else {
    mesh.geometry = translate(original)
  }
}

/** Separate thin, overlapping static surface tops for every renderer and quality mode. */
export function separateOverlappingSurfaces(entities: ReadonlyArray<{ entity: Entity; mesh: THREE.Mesh }>): void {
  const surfaces: Surface[] = []
  for (const { entity, mesh } of entities) {
    const surface = surfaceFor(entity, mesh)
    if (surface) surfaces.push(surface)
  }
  // A broad base stays below a smaller overlay at the same authored height.
  surfaces.sort((a, b) => Math.round(a.distance / COPLANAR_TOLERANCE) - Math.round(b.distance / COPLANAR_TOLERANCE) ||
    Number(a.canLift) - Number(b.canLift) || b.area - a.area || a.id.localeCompare(b.id))
  const cells = new Map<string, Surface[]>()
  const large: Surface[] = []
  const effective = new Map<Surface, number>()
  for (const surface of surfaces) {
    const { min, max } = surface.bounds
    const x0 = Math.floor((min.x - COPLANAR_TOLERANCE) / CELL_SIZE), x1 = Math.floor((max.x + COPLANAR_TOLERANCE) / CELL_SIZE)
    const z0 = Math.floor((min.z - COPLANAR_TOLERANCE) / CELL_SIZE), z1 = Math.floor((max.z + COPLANAR_TOLERANCE) / CELL_SIZE)
    const isLarge = (x1 - x0 + 1) * (z1 - z0 + 1) > MAX_CELLS
    const keys: string[] = []
    const candidates = new Set(large)
    if (isLarge) {
      for (const prior of effective.keys()) candidates.add(prior)
    } else {
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const key = `${x},${z}`
        keys.push(key)
        for (const prior of cells.get(key) ?? []) candidates.add(prior)
      }
    }
    let height = surface.distance
    for (const prior of candidates) {
      const priorHeight = effective.get(prior)!
      if (surface.canLift && Math.abs(prior.distance - surface.distance) <= COPLANAR_TOLERANCE &&
          priorHeight + MIN_SURFACE_GAP > height && overlaps(surface, prior)) {
        height = priorHeight + MIN_SURFACE_GAP
      }
    }
    const lift = height - surface.distance
    if (lift > 0.00001) liftVisualGeometry(surface.mesh, surface.normal, lift)
    effective.set(surface, height)
    if (isLarge) large.push(surface)
    else for (const key of keys) {
      const cell = cells.get(key)
      if (cell) cell.push(surface)
      else cells.set(key, [surface])
    }
  }
}
