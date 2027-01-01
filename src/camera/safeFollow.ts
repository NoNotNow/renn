import * as THREE from 'three'

interface ObstacleEntry {
  mesh: THREE.Mesh
  bounds: THREE.Box3
  matrix: THREE.Matrix4
  entityId: string
  dynamic: boolean
  query: number
  triangles?: Float32Array
  triangleBlocks?: THREE.Box3[]
}

const CELL_SIZE = 8
const MAX_INDEX_CELLS = 256
const TRIANGLES_PER_BLOCK = 32

/** Sphere sweeps against opaque world meshes. The sphere encloses the near plane. */
export class FollowObstacles {
  /** Outward surface normal at the nearest contact from the last sweep. */
  readonly contactNormal = new THREE.Vector3()
  private entries: ObstacleEntry[] = []
  private readonly cells = new Map<string, number[]>()
  private readonly globalEntries: number[] = []
  private readonly dynamicEntries: number[] = []
  private readonly queryBounds = new THREE.Box3()
  private readonly candidates: number[] = []
  private query = 0
  private initialized = false
  private readonly ray = new THREE.Ray()
  private readonly hit = new THREE.Vector3()
  private readonly triangle = new THREE.Triangle()
  private readonly a = new THREE.Vector3()
  private readonly b = new THREE.Vector3()
  private readonly c = new THREE.Vector3()
  private readonly normal = new THREE.Vector3()
  private readonly delta = new THREE.Vector3()
  private readonly point = new THREE.Vector3()
  private readonly closest = new THREE.Vector3()
  private readonly edge = new THREE.Vector3()
  private readonly rel = new THREE.Vector3()
  private readonly temp = new THREE.Vector3()
  private readonly expanded = new THREE.Box3()

  constructor(private readonly scene: THREE.Scene) {}

  /** Rebuild the spatial index after a change to the scene or camera mode. */
  invalidate(): void {
    this.initialized = false
    this.entries.length = this.globalEntries.length = this.dynamicEntries.length = 0
    this.cells.clear()
    this.query = 0
  }

  private prepare(): void {
    this.scene.updateMatrixWorld(true)
    // Batched entities hide their source meshes while the instances remain
    // visible. Their authored visibility is carried by the entity.
    this.scene.traverse(object => {
      if (!(object instanceof THREE.Mesh) || !object.geometry?.attributes.position) return
      let owner: THREE.Object3D | null = object
      let entity = object.userData.entity
      let entityId = object.userData.entityId as string | undefined
      let bodyType = object.userData.bodyType as string | undefined
      while (owner && owner !== this.scene) {
        entity ??= owner.userData.entity
        entityId ??= owner.userData.entityId
        bodyType ??= owner.userData.bodyType
        owner = owner.parent
      }
      bodyType ??= entity?.bodyType
      // World meshes carry an entity ID. Exclude editor gizmos and other
      // unowned scene helpers from camera collision.
      if (!entityId || entity?.visible === false || (!entity && !object.visible)) return
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      if (materials.every(material => material.transparent && material.opacity < 0.5)) return
      const geometry = object.geometry
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      if (!geometry.boundingBox) return
      const entry: ObstacleEntry = {
        mesh: object,
        bounds: geometry.boundingBox.clone().applyMatrix4(object.matrixWorld),
        matrix: object.matrixWorld.clone(),
        entityId: entityId ?? '',
        dynamic: bodyType === 'dynamic' || bodyType === 'kinematic',
        query: 0,
      }
      const index = this.entries.push(entry) - 1
      if (entry.dynamic) {
        this.dynamicEntries.push(index)
        return
      }
      const min = entry.bounds.min
      const max = entry.bounds.max
      const x0 = Math.floor(min.x / CELL_SIZE), x1 = Math.floor(max.x / CELL_SIZE)
      const y0 = Math.floor(min.y / CELL_SIZE), y1 = Math.floor(max.y / CELL_SIZE)
      const z0 = Math.floor(min.z / CELL_SIZE), z1 = Math.floor(max.z / CELL_SIZE)
      if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > MAX_INDEX_CELLS) {
        this.globalEntries.push(index)
        return
      }
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
        const key = `${x},${y},${z}`
        const cell = this.cells.get(key)
        if (cell) cell.push(index)
        else this.cells.set(key, [index])
      }
    })
    this.initialized = true
  }

  private trianglesFor(entry: ObstacleEntry): Float32Array {
    if (entry.triangles) return entry.triangles
    const geometry = entry.mesh.geometry
    const position = geometry.getAttribute('position')
    const index = geometry.getIndex()
    const count = index?.count ?? position.count
    const triangles = new Float32Array(Math.floor(count / 3) * 9)
    for (let i = 0; i < triangles.length / 3; i++) {
      this.temp.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(entry.matrix)
      this.temp.toArray(triangles, i * 3)
    }
    // Keep bounds for small runs of triangles so detailed scenery only needs
    // narrow-phase tests near the swept volume. Rebuilt with the world vertices
    // when a moving mesh changes transform.
    const blocks: THREE.Box3[] = []
    for (let start = 0; start < triangles.length; start += TRIANGLES_PER_BLOCK * 9) {
      const bounds = new THREE.Box3()
      const end = Math.min(triangles.length, start + TRIANGLES_PER_BLOCK * 9)
      for (let i = start; i < end; i += 3) bounds.expandByPoint(this.temp.fromArray(triangles, i))
      blocks.push(bounds)
    }
    entry.triangles = triangles
    entry.triangleBlocks = blocks
    return triangles
  }

  private collectCandidates(from: THREE.Vector3, to: THREE.Vector3, radius: number): void {
    this.query++
    this.candidates.length = 0
    const add = (index: number): void => {
      const entry = this.entries[index]
      if (entry.query === this.query) return
      entry.query = this.query
      this.candidates.push(index)
    }
    this.queryBounds.makeEmpty().expandByPoint(from).expandByPoint(to).expandByScalar(radius)
    const min = this.queryBounds.min, max = this.queryBounds.max
    const x0 = Math.floor(min.x / CELL_SIZE), x1 = Math.floor(max.x / CELL_SIZE)
    const y0 = Math.floor(min.y / CELL_SIZE), y1 = Math.floor(max.y / CELL_SIZE)
    const z0 = Math.floor(min.z / CELL_SIZE), z1 = Math.floor(max.z / CELL_SIZE)
    if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > 4096) {
      for (let i = 0; i < this.entries.length; i++) add(i)
      return
    }
    for (const index of this.globalEntries) add(index)
    for (const index of this.dynamicEntries) add(index)
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const cell = this.cells.get(`${x},${y},${z}`)
      if (cell) for (const index of cell) add(index)
    }
  }

  /** Distance to first contact along a swept sphere, or the full segment length. */
  sweep(from: THREE.Vector3, to: THREE.Vector3, radius: number, targetId: string): number {
    if (!this.initialized) this.prepare()
    this.delta.copy(to).sub(from)
    const length = this.delta.length()
    if (length < 1e-8) return 0
    this.delta.multiplyScalar(1 / length)
    this.ray.set(from, this.delta)
    let best = length
    this.contactNormal.set(0, 0, 0)
    this.collectCandidates(from, to, radius)
    for (const index of this.candidates) {
      const entry = this.entries[index]
      if (entry.entityId === targetId) continue
      // Dynamic meshes are kept current without rebuilding the static broad phase.
      if (entry.dynamic) {
        entry.mesh.updateWorldMatrix(true, false)
        if (!entry.matrix.equals(entry.mesh.matrixWorld)) {
          entry.matrix.copy(entry.mesh.matrixWorld)
          entry.bounds.copy(entry.mesh.geometry.boundingBox!).applyMatrix4(entry.matrix)
          entry.triangles = undefined
          entry.triangleBlocks = undefined
        }
      }
      this.expanded.copy(entry.bounds).expandByScalar(radius)
      if (!this.expanded.containsPoint(from)) {
        if (!this.ray.intersectBox(this.expanded, this.hit) || this.hit.distanceTo(from) > best) continue
      }
      const triangles = this.trianglesFor(entry)
      for (let i = 0; i < triangles.length; i += 9) {
        if (i % (TRIANGLES_PER_BLOCK * 9) === 0 && !entry.triangleBlocks![i / (TRIANGLES_PER_BLOCK * 9)].intersectsBox(this.queryBounds)) {
          i += (TRIANGLES_PER_BLOCK - 1) * 9
          continue
        }
        this.a.fromArray(triangles, i)
        this.b.fromArray(triangles, i + 3)
        this.c.fromArray(triangles, i + 6)
        this.triangle.set(this.a, this.b, this.c)
        this.triangle.closestPointToPoint(from, this.closest)
        if (this.closest.distanceToSquared(from) < radius * radius - 1e-8) {
          this.rel.copy(from).sub(this.closest).normalize()
          // A touching sphere may slide or move out of an overlap. Treating
          // every initial overlap as a new hit can pin the camera to a wall.
          if (this.rel.lengthSq() > 0 && this.delta.dot(this.rel) >= -1e-6) continue
          this.contactNormal.copy(this.rel)
          best = 0
          break
        }
        this.triangle.getNormal(this.normal)
        const denom = this.normal.dot(this.delta)
        const distance = this.normal.dot(this.rel.copy(from).sub(this.a))
        if (Math.abs(denom) > 1e-8) {
          for (const side of [-1, 1]) {
            const t = (side * radius - distance) / denom
            if (t < 0 || t >= best) continue
            this.point.copy(from).addScaledVector(this.delta, t).addScaledVector(this.normal, -side * radius)
            if (this.triangle.containsPoint(this.point)) {
              best = t
              this.contactNormal.copy(this.normal).multiplyScalar(side)
            }
          }
        }
        // The triangle edges are capsules. Their cylindrical sides and spherical
        // endpoints cover grazing contacts missed by a face-only raycast.
        for (const [start, end] of [[this.a, this.b], [this.b, this.c], [this.c, this.a]]) {
          this.edge.copy(end).sub(start)
          const edgeLengthSq = this.edge.lengthSq()
          if (edgeLengthSq > 1e-12) {
            this.rel.copy(from).sub(start)
            const u = this.rel.dot(this.edge) / edgeLengthSq
            const v = this.delta.dot(this.edge) / edgeLengthSq
            this.temp.copy(this.rel).addScaledVector(this.edge, -u)
            this.point.copy(this.delta).addScaledVector(this.edge, -v)
            const aa = this.point.lengthSq()
            const bb = this.temp.dot(this.point)
            const cc = this.temp.lengthSq() - radius * radius
            const disc = bb * bb - aa * cc
            if (aa > 1e-10 && disc >= 0) {
              const t = (-bb - Math.sqrt(disc)) / aa
              const along = u + t * v
              if (t >= 0 && t < best && along >= 0 && along <= 1) {
                best = t
                this.contactNormal.copy(from).addScaledVector(this.delta, t).sub(start).addScaledVector(this.edge, -along).normalize()
              }
            }
          }
          this.rel.copy(from).sub(start)
          const bb = this.rel.dot(this.delta)
          const disc = bb * bb - (this.rel.lengthSq() - radius * radius)
          if (disc >= 0) {
            const t = -bb - Math.sqrt(disc)
            if (t >= 0 && t < best) {
              best = t
              this.contactNormal.copy(from).addScaledVector(this.delta, t).sub(start).normalize()
            }
          }
        }
      }
      if (best === 0) break
    }
    return best
  }
}

/** Critically damped spring with an exact time step for a stationary goal. */
export function springVector(
  position: THREE.Vector3, velocity: THREE.Vector3, goal: THREE.Vector3, rate: number, dt: number,
): void {
  const decay = Math.exp(-rate * dt)
  for (const axis of ['x', 'y', 'z'] as const) {
    const displacement = position[axis] - goal[axis]
    const step = (velocity[axis] + rate * displacement) * dt
    position[axis] = goal[axis] + (displacement + step) * decay
    velocity[axis] = (velocity[axis] - rate * step) * decay
  }
}
