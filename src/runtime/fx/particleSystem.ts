import * as THREE from 'three'

/**
 * One-draw-call billboard particles.
 *
 * Every live particle is one instance of a unit quad; the vertex shader turns the instance's world
 * position into a view-space centre and offsets it by the rotated quad corner, which is what makes
 * the quad face the camera without a per-frame CPU billboard pass. All buffers exist at construction
 * time, sized to `capacity`, so `spawn()` only writes into a free slot and `update()` only rewrites
 * values in place: neither allocates, and neither grows a buffer.
 *
 * Dead slots are represented by a zero-size instance. Zero-size collapses every triangle of that
 * instance to a point before rasterisation, so a dead particle costs vertex work and nothing else -
 * the same trick `instanceBatches` uses for culled entities. `clear()` and death both return the slot
 * to a free-list stack, so a recycled slot becomes visible again the moment it is respawned.
 *
 * The module owns no scene, no clock and no policy about what a particle means: the caller decides
 * emission rates, colours and lifetimes, exactly like a renderer reads entity poses.
 */

export type ParticleColor = readonly [number, number, number]

export interface ParticleSpec {
  position: readonly [number, number, number]
  velocity: readonly [number, number, number]
  /** Seconds of life. */
  life: number
  /** World-space size in metres at spawn and at death. */
  size: number
  endSize?: number
  rotation?: number // radians
  spin?: number // radians per second
  color?: ParticleColor
  endColor?: ParticleColor
  opacity?: number // 0..1, default 1
  endOpacity?: number
  gravity?: number // m/s^2 applied to velocity.y, default 0
  drag?: number // exponential damping per second, default 0
}

export interface ParticleSystemOptions {
  /** Hard cap; spawn() beyond it is dropped, never allocated. */
  capacity: number
  texture: THREE.Texture
  blending?: THREE.Blending // default THREE.NormalBlending
  depthWrite?: boolean // default false
  depthTest?: boolean // default true
}

const VERTEX_SHADER = `
attribute vec3 aPosition;
attribute float aSize;
attribute float aRotation;
attribute vec3 aColor;
attribute float aOpacity;

varying vec2 vUv;
varying vec3 vColor;
varying float vOpacity;

void main() {
  vUv = uv;
  vColor = aColor;
  vOpacity = aOpacity;

  // Billboard in view space: the instance supplies the centre, the unit quad supplies the corner.
  vec4 centre = modelViewMatrix * vec4(aPosition, 1.0);
  float s = sin(aRotation);
  float c = cos(aRotation);
  vec2 corner = position.xy;
  vec2 offset = vec2(corner.x * c - corner.y * s, corner.x * s + corner.y * c);
  centre.xy += offset * aSize;
  gl_Position = projectionMatrix * centre;
}
`

const FRAGMENT_SHADER = `
uniform sampler2D uTexture;

varying vec2 vUv;
varying vec3 vColor;
varying float vOpacity;

void main() {
  vec4 sprite = texture2D(uTexture, vUv);
  float alpha = vOpacity * sprite.a;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(vColor * sprite.rgb, alpha);
}
`

/**
 * mulberry32: 32-bit deterministic PRNG returning [0, 1). Exported for the launch effect and its
 * tests; the particle system itself is deterministic without it.
 */
export function createSeededRandom(seed: number): () => number {
  let state = (seed | 0) === 0 ? 0x9e3779b9 : seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export class ParticleSystem {
  /** Add to a scene once; never moves. */
  readonly object: THREE.Object3D

  private readonly capacity: number
  private readonly geometry: THREE.InstancedBufferGeometry
  private readonly material: THREE.ShaderMaterial

  // Instance attributes (uploaded) and their backing stores (written directly).
  private readonly positionAttribute: THREE.InstancedBufferAttribute
  private readonly sizeAttribute: THREE.InstancedBufferAttribute
  private readonly rotationAttribute: THREE.InstancedBufferAttribute
  private readonly colorAttribute: THREE.InstancedBufferAttribute
  private readonly opacityAttribute: THREE.InstancedBufferAttribute
  private readonly positions: Float32Array
  private readonly sizes: Float32Array
  private readonly rotations: Float32Array
  private readonly colors: Float32Array
  private readonly opacities: Float32Array

  // Simulation state, one row per slot.
  private readonly velocities: Float32Array
  private readonly startSizes: Float32Array
  private readonly endSizes: Float32Array
  private readonly startColors: Float32Array
  private readonly endColors: Float32Array
  private readonly startOpacities: Float32Array
  private readonly endOpacities: Float32Array
  private readonly spins: Float32Array
  private readonly lifetimes: Float32Array
  private readonly maxLifetimes: Float32Array
  private readonly gravities: Float32Array
  private readonly drags: Float32Array
  private readonly alive: Uint8Array
  private readonly freeSlots: Int32Array

  private freeCount: number
  private live: number
  private disposed: boolean

  constructor(options: ParticleSystemOptions) {
    const capacity = Math.max(1, Math.floor(Number.isFinite(options.capacity) ? options.capacity : 1))
    this.capacity = capacity
    this.disposed = false
    this.live = 0
    this.freeCount = capacity

    const plane = new THREE.PlaneGeometry(1, 1)
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.setIndex(plane.getIndex())
    geometry.setAttribute('position', plane.getAttribute('position'))
    geometry.setAttribute('uv', plane.getAttribute('uv'))
    geometry.instanceCount = capacity
    plane.dispose()

    this.positions = new Float32Array(capacity * 3)
    this.sizes = new Float32Array(capacity)
    this.rotations = new Float32Array(capacity)
    this.colors = new Float32Array(capacity * 3)
    this.opacities = new Float32Array(capacity)

    this.positionAttribute = new THREE.InstancedBufferAttribute(this.positions, 3)
    this.sizeAttribute = new THREE.InstancedBufferAttribute(this.sizes, 1)
    this.rotationAttribute = new THREE.InstancedBufferAttribute(this.rotations, 1)
    this.colorAttribute = new THREE.InstancedBufferAttribute(this.colors, 3)
    this.opacityAttribute = new THREE.InstancedBufferAttribute(this.opacities, 1)
    geometry.setAttribute('aPosition', this.positionAttribute)
    geometry.setAttribute('aSize', this.sizeAttribute)
    geometry.setAttribute('aRotation', this.rotationAttribute)
    geometry.setAttribute('aColor', this.colorAttribute)
    geometry.setAttribute('aOpacity', this.opacityAttribute)

    this.material = new THREE.ShaderMaterial({
      uniforms: { uTexture: { value: options.texture } },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      blending: options.blending ?? THREE.NormalBlending,
      depthWrite: options.depthWrite ?? false,
      depthTest: options.depthTest ?? true,
      toneMapped: false,
    })

    const mesh = new THREE.Mesh(geometry, this.material)
    // Particles live in world space and the system never moves, so a static bounding volume would
    // be either wrong or unusably large; the instance count is the bound that matters.
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.renderOrder = 1

    this.geometry = geometry
    this.object = mesh

    this.velocities = new Float32Array(capacity * 3)
    this.startSizes = new Float32Array(capacity)
    this.endSizes = new Float32Array(capacity)
    this.startColors = new Float32Array(capacity * 3)
    this.endColors = new Float32Array(capacity * 3)
    this.startOpacities = new Float32Array(capacity)
    this.endOpacities = new Float32Array(capacity)
    this.spins = new Float32Array(capacity)
    this.lifetimes = new Float32Array(capacity)
    this.maxLifetimes = new Float32Array(capacity)
    this.gravities = new Float32Array(capacity)
    this.drags = new Float32Array(capacity)
    this.alive = new Uint8Array(capacity)
    this.freeSlots = new Int32Array(capacity)

    // Slot 0 first, so a fresh system fills from the front and tests can read a predictable row.
    for (let slot = 0; slot < capacity; slot += 1) {
      this.freeSlots[slot] = capacity - 1 - slot
    }
  }

  /** Number of live particles. */
  get liveCount(): number {
    return this.live
  }

  /** Returns true when the particle was accepted. */
  spawn(spec: ParticleSpec): boolean {
    if (this.disposed) return false
    if (this.freeCount === 0) return false

    const slot = this.freeSlots[this.freeCount - 1]
    this.freeCount -= 1
    const i3 = slot * 3

    const life = Number.isFinite(spec.life) && spec.life > 0 ? spec.life : 0
    const size = Number.isFinite(spec.size) ? spec.size : 0
    const endSize =
      spec.endSize !== undefined && Number.isFinite(spec.endSize) ? spec.endSize : size
    const opacity = clamp01(spec.opacity ?? 1)
    const endOpacity = clamp01(spec.endOpacity ?? opacity)
    const color = spec.color ?? WHITE
    const endColor = spec.endColor ?? color
    const rotation = Number.isFinite(spec.rotation ?? 0) ? (spec.rotation as number) : 0

    this.positions[i3] = spec.position[0]
    this.positions[i3 + 1] = spec.position[1]
    this.positions[i3 + 2] = spec.position[2]
    this.velocities[i3] = spec.velocity[0]
    this.velocities[i3 + 1] = spec.velocity[1]
    this.velocities[i3 + 2] = spec.velocity[2]

    this.colors[i3] = color[0]
    this.colors[i3 + 1] = color[1]
    this.colors[i3 + 2] = color[2]
    this.startColors[i3] = color[0]
    this.startColors[i3 + 1] = color[1]
    this.startColors[i3 + 2] = color[2]
    this.endColors[i3] = endColor[0]
    this.endColors[i3 + 1] = endColor[1]
    this.endColors[i3 + 2] = endColor[2]

    this.sizes[slot] = size
    this.startSizes[slot] = size
    this.endSizes[slot] = endSize
    this.rotations[slot] = rotation
    this.spins[slot] = Number.isFinite(spec.spin ?? 0) ? (spec.spin as number) : 0
    this.opacities[slot] = opacity
    this.startOpacities[slot] = opacity
    this.endOpacities[slot] = endOpacity
    this.lifetimes[slot] = life
    this.maxLifetimes[slot] = life
    this.gravities[slot] = Number.isFinite(spec.gravity ?? 0) ? (spec.gravity as number) : 0
    this.drags[slot] = Math.max(0, Number.isFinite(spec.drag ?? 0) ? (spec.drag as number) : 0)

    this.alive[slot] = 1
    this.live += 1
    this.markDirty()
    return true
  }

  /** Advance every live particle; dead slots are recycled. */
  update(dt: number): void {
    if (this.disposed) return
    if (!Number.isFinite(dt) || dt <= 0) return

    const positions = this.positions
    const velocities = this.velocities
    const sizes = this.sizes
    const rotations = this.rotations
    const colors = this.colors
    const opacities = this.opacities
    let dirty = false

    for (let slot = 0; slot < this.capacity; slot += 1) {
      if (this.alive[slot] === 0) continue
      const i3 = slot * 3

      const life = this.lifetimes[slot] - dt
      if (life <= 0) {
        // Retire in place: zero size makes the instance degenerate, the slot goes back on the stack.
        this.alive[slot] = 0
        this.freeSlots[this.freeCount] = slot
        this.freeCount += 1
        this.live -= 1
        sizes[slot] = 0
        opacities[slot] = 0
        dirty = true
        continue
      }
      this.lifetimes[slot] = life

      const drag = this.drags[slot]
      const damp = drag > 0 ? Math.exp(-drag * dt) : 1
      const velocityX = velocities[i3] * damp
      const velocityY = velocities[i3 + 1] * damp + this.gravities[slot] * dt
      const velocityZ = velocities[i3 + 2] * damp
      velocities[i3] = velocityX
      velocities[i3 + 1] = velocityY
      velocities[i3 + 2] = velocityZ

      positions[i3] += velocityX * dt
      positions[i3 + 1] += velocityY * dt
      positions[i3 + 2] += velocityZ * dt

      const progress = 1 - life / this.maxLifetimes[slot]
      sizes[slot] = this.startSizes[slot] + (this.endSizes[slot] - this.startSizes[slot]) * progress
      rotations[slot] += this.spins[slot] * dt
      opacities[slot] =
        this.startOpacities[slot] + (this.endOpacities[slot] - this.startOpacities[slot]) * progress

      colors[i3] = this.startColors[i3] + (this.endColors[i3] - this.startColors[i3]) * progress
      colors[i3 + 1] =
        this.startColors[i3 + 1] + (this.endColors[i3 + 1] - this.startColors[i3 + 1]) * progress
      colors[i3 + 2] =
        this.startColors[i3 + 2] + (this.endColors[i3 + 2] - this.startColors[i3 + 2]) * progress
      dirty = true
    }

    if (dirty) this.markDirty()
  }

  /** Kill all particles without disposing GPU resources. */
  clear(): void {
    for (let slot = 0; slot < this.capacity; slot += 1) {
      this.alive[slot] = 0
      this.sizes[slot] = 0
      this.opacities[slot] = 0
      this.freeSlots[slot] = this.capacity - 1 - slot
    }
    this.freeCount = this.capacity
    this.live = 0
    this.markDirty()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.live = 0
    this.geometry.dispose()
    this.material.dispose()
    this.object.removeFromParent()
  }

  private markDirty(): void {
    this.positionAttribute.needsUpdate = true
    this.sizeAttribute.needsUpdate = true
    this.rotationAttribute.needsUpdate = true
    this.colorAttribute.needsUpdate = true
    this.opacityAttribute.needsUpdate = true
  }
}

const WHITE: ParticleColor = [1, 1, 1]

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}
