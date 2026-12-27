import * as THREE from 'three'
import { ParticleSystem, createSeededRandom, type ParticleColor } from './particleSystem'
import { createSmokeTexture } from './smokeTexture'

/**
 * Launch plume: two instanced particle systems plus one light and one glow mesh.
 *
 * The effect is entirely stateless about the vehicle. Every frame the caller hands in the current
 * thrust, origin, speed and flame length; `update` decides emission rates, particle lifetimes and
 * light intensity from that snapshot. It never reads a clock of its own, so a replay of the same
 * `update(dt, state)` sequence produces the same plume on every machine: all randomness comes from
 * one seeded PRNG owned by the instance.
 *
 * Two systems, because fire and smoke need opposite blending:
 * - flame: additive, short-lived, bright core cooling to dark red, travel length tied to `flameLength`.
 * - smoke: normal blending, large soft billboards with random rotation and growth, so overlapping
 *   puffs read as rolling cloud. It spreads sideways on the pad and leaves a world-space trail
 *   (particles are spawned at the current origin and never follow the vehicle) once airborne.
 */

export interface RocketPlumeState {
  /** 0 = cold, 1 = full thrust; drives flame length, brightness and emission rate. */
  thrust: number
  /** Vehicle base position in world space; the flame leaves from here, downward. */
  origin: readonly [number, number, number]
  /** Current upward speed of the vehicle in m/s; stretches the exhaust trail. */
  speed: number
  /** Flame length in metres at this instant. */
  flameLength: number
  /** True while the vehicle still stands on the pad (ground smoke spreads sideways). */
  grounded: boolean
  /** 0..1 intensity for the flickering light and engine core glow. */
  glow: number
}

export interface RocketPlumeOptions {
  scene: THREE.Scene
  /** World-space radius the light and ground smoke work in, metres. */
  scale?: number
}

const DEFAULT_SCALE = 6
const FLAME_CAPACITY = 800
const SMOKE_CAPACITY = 600
const RNG_SEED = 0x9e3f01

const FLAME_COLOR: ParticleColor = [1, 0.94, 0.76]
const FLAME_END_COLOR: ParticleColor = [0.42, 0.05, 0.02]
const FLASH_COLOR: ParticleColor = [1, 0.98, 0.9]
const FLASH_END_COLOR: ParticleColor = [1, 0.42, 0.06]
const GROUND_SMOKE_COLOR: ParticleColor = [0.68, 0.64, 0.6]
const GROUND_SMOKE_END_COLOR: ParticleColor = [0.42, 0.4, 0.4]
const TRAIL_SMOKE_COLOR: ParticleColor = [0.62, 0.6, 0.6]
const TRAIL_SMOKE_END_COLOR: ParticleColor = [0.38, 0.38, 0.4]

/**
 * 0..1 flicker factor for ignition lighting, deterministic in time and seed.
 *
 * Three incommensurate sines are summed with weights that add up to 1, so the result is bounded to
 * [0, 1] for every input and still reads as irregular on a frame timeline.
 */
export function flickerFactor(time: number, seed: number): number {
  const t = time * 9.4 + seed * 0.6180339887
  const wave =
    0.55 * Math.sin(t) + 0.3 * Math.sin(t * 2.31 + 1.7) + 0.15 * Math.sin(t * 5.07 + 4.2)
  return clamp01(0.5 + 0.5 * wave)
}

type MutableTuple = [number, number, number]

/**
 * Reusable spawn template. `ParticleSystem.spawn` copies values out immediately, so one mutable
 * object can serve every particle without allocating per spawn.
 */
interface SpawnScratch {
  position: MutableTuple
  velocity: MutableTuple
  life: number
  size: number
  endSize: number
  rotation: number
  spin: number
  color: MutableTuple
  endColor: MutableTuple
  opacity: number
  endOpacity: number
  gravity: number
  drag: number
}

export class RocketPlume {
  private readonly scale: number
  private readonly flame: ParticleSystem
  private readonly smoke: ParticleSystem
  private readonly light: THREE.PointLight
  private readonly core: THREE.Mesh
  private readonly coreGeometry: THREE.SphereGeometry
  private readonly coreMaterial: THREE.MeshBasicMaterial
  private readonly texture: THREE.CanvasTexture
  private readonly random: () => number
  private readonly spawnScratch: SpawnScratch

  private time: number
  private flameDebt: number
  private smokeDebt: number
  private flashDebt: number
  private disposed: boolean

  // Current frame snapshot for the emit helpers; plain numbers, so emitting allocates nothing.
  private originX: number
  private originY: number
  private originZ: number
  private thrust: number
  private glow: number
  private speed: number
  private flameLength: number
  private grounded: boolean

  constructor(options: RocketPlumeOptions) {
    const requestedScale = options.scale ?? DEFAULT_SCALE
    this.scale = Number.isFinite(requestedScale) && requestedScale > 0 ? requestedScale : DEFAULT_SCALE

    this.texture = createSmokeTexture()
    this.flame = new ParticleSystem({
      capacity: FLAME_CAPACITY,
      texture: this.texture,
      blending: THREE.AdditiveBlending,
    })
    this.smoke = new ParticleSystem({
      capacity: SMOKE_CAPACITY,
      texture: this.texture,
      blending: THREE.NormalBlending,
    })
    this.flame.object.renderOrder = 2
    this.smoke.object.renderOrder = 1

    this.random = createSeededRandom(RNG_SEED)
    this.spawnScratch = {
      position: [0, 0, 0],
      velocity: [0, 0, 0],
      life: 0,
      size: 0,
      endSize: 0,
      rotation: 0,
      spin: 0,
      color: [1, 1, 1],
      endColor: [1, 1, 1],
      opacity: 1,
      endOpacity: 1,
      gravity: 0,
      drag: 0,
    }

    this.coreGeometry = new THREE.SphereGeometry(1, 16, 12)
    this.coreMaterial = new THREE.MeshBasicMaterial({
      color: 0xffd2a1,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
    this.core = new THREE.Mesh(this.coreGeometry, this.coreMaterial)
    this.core.visible = false
    this.core.renderOrder = 3

    this.light = new THREE.PointLight(0xffb066, 0, this.scale * 10, 2)

    this.time = 0
    this.flameDebt = 0
    this.smokeDebt = 0
    this.flashDebt = 0
    this.disposed = false

    this.originX = 0
    this.originY = 0
    this.originZ = 0
    this.thrust = 0
    this.glow = 0
    this.speed = 0
    this.flameLength = 1
    this.grounded = true

    // Smoke first so the additive flame is composited over it.
    options.scene.add(this.smoke.object, this.flame.object, this.core, this.light)
  }

  update(dt: number, state: RocketPlumeState): void {
    if (this.disposed) return
    if (!Number.isFinite(dt) || dt <= 0) return

    this.time += dt
    this.thrust = clamp01(state.thrust)
    this.glow = clamp01(state.glow)
    this.originX = state.origin[0]
    this.originY = state.origin[1]
    this.originZ = state.origin[2]
    this.speed = Number.isFinite(state.speed) ? state.speed : 0
    this.flameLength = Number.isFinite(state.flameLength) ? Math.max(0.05, state.flameLength) : 1
    this.grounded = state.grounded

    this.updateLightAndCore()

    if (this.glow > 0.001 || this.thrust > 0.001) {
      this.emitIgnitionFlash(dt)
      this.emitFlame(dt)
      this.emitSmoke(dt)
    }

    this.flame.update(dt)
    this.smoke.update(dt)
  }

  /** Kill all particles and hide the light; the object stays in the scene. */
  reset(): void {
    if (this.disposed) return
    this.flame.clear()
    this.smoke.clear()
    this.light.intensity = 0
    this.core.visible = false
    this.time = 0
    this.flameDebt = 0
    this.smokeDebt = 0
    this.flashDebt = 0
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.flame.dispose()
    this.smoke.dispose()
    this.core.removeFromParent()
    this.light.removeFromParent()
    this.light.intensity = 0
    this.light.castShadow = false
    this.core.visible = false
    this.coreGeometry.dispose()
    this.coreMaterial.dispose()
    this.texture.dispose()
  }

  private updateLightAndCore(): void {
    const flicker = flickerFactor(this.time, RNG_SEED)
    const envelope = this.glow * (0.35 + 0.65 * this.thrust) * (0.65 + 0.35 * flicker)
    // PointLight intensity is in candela: scale² keeps the same look when the effect is scaled up.
    this.light.intensity = envelope * this.scale * this.scale * 0.6
    this.light.position.set(
      this.originX,
      this.originY - this.flameLength * 0.35,
      this.originZ,
    )

    const coreScale = this.scale * (0.09 + 0.15 * this.thrust) * (0.4 + 0.6 * this.glow)
    this.core.position.set(this.originX, this.originY, this.originZ)
    this.core.scale.set(coreScale, coreScale * (0.8 + 0.8 * this.thrust), coreScale)
    this.core.visible = this.glow > 0.001 || this.thrust > 0.001
  }

  /** Bright, wide, short-lived puffs under the pad while the engine spins up. */
  private emitIgnitionFlash(dt: number): void {
    const ramp = this.glow * Math.max(0, 1 - this.thrust / 0.45)
    if (ramp <= 0.001) return

    this.flashDebt = Math.min(12, this.flashDebt + 150 * ramp * dt)
    while (this.flashDebt >= 1) {
      this.flashDebt -= 1
      const angle = this.random() * Math.PI * 2
      const radius = this.scale * this.random() * 0.9
      const life = this.range(0.14, 0.34)
      const size = this.scale * this.range(0.22, 0.45)
      const spec = this.spawnScratch
      spec.position[0] = this.originX + Math.cos(angle) * radius
      spec.position[1] = this.originY - this.flameLength * 0.18 - this.random() * this.scale * 0.2
      spec.position[2] = this.originZ + Math.sin(angle) * radius
      spec.velocity[0] = Math.cos(angle) * this.range(2, 7)
      spec.velocity[1] = this.range(0.5, 2.5)
      spec.velocity[2] = Math.sin(angle) * this.range(2, 7)
      spec.life = life
      spec.size = size
      spec.endSize = size * 1.9
      spec.rotation = this.random() * Math.PI * 2
      spec.spin = this.range(-1, 1)
      setColor(spec.color, FLASH_COLOR)
      setColor(spec.endColor, FLASH_END_COLOR)
      spec.opacity = 0.9
      spec.endOpacity = 0
      spec.gravity = 0
      spec.drag = 2.4
      this.flame.spawn(spec)
    }
  }

  /** Downward flame column; particle travel distance is tied to `flameLength`. */
  private emitFlame(dt: number): void {
    if (this.thrust <= 0.001) return

    this.flameDebt = Math.min(30, this.flameDebt + (90 + 420 * this.thrust) * dt)
    const spread = this.flameLength * 0.13
    while (this.flameDebt >= 1) {
      this.flameDebt -= 1
      const angle = this.random() * Math.PI * 2
      const radius = spread * Math.sqrt(this.random())
      const life = this.range(0.2, 0.42)
      // Drag shortens the path; the overshoot factor keeps the visible column at flameLength.
      const travel = this.flameLength * this.range(1.05, 1.35)
      const size = this.flameLength * 0.16 + this.scale * 0.05
      const spec = this.spawnScratch
      spec.position[0] = this.originX + Math.cos(angle) * radius
      spec.position[1] = this.originY - this.random() * this.flameLength * 0.08
      spec.position[2] = this.originZ + Math.sin(angle) * radius
      spec.velocity[0] = Math.cos(angle) * this.range(0.5, 3.5) * (0.4 + this.thrust)
      spec.velocity[1] = -travel / life
      spec.velocity[2] = Math.sin(angle) * this.range(0.5, 3.5) * (0.4 + this.thrust)
      spec.life = life
      spec.size = size
      spec.endSize = size * 1.8
      spec.rotation = this.random() * Math.PI * 2
      spec.spin = this.range(-1.4, 1.4)
      setColor(spec.color, FLAME_COLOR)
      setColor(spec.endColor, FLAME_END_COLOR)
      spec.opacity = 0.55 + 0.4 * this.thrust
      spec.endOpacity = 0
      spec.gravity = 0
      spec.drag = 1.1
      this.flame.spawn(spec)
    }
  }

  /** Smoke either billows out across the pad or stays behind as the vehicle climbs. */
  private emitSmoke(dt: number): void {
    if (this.grounded) {
      this.emitGroundSmoke(dt)
      return
    }
    this.emitTrailSmoke(dt)
  }

  private emitGroundSmoke(dt: number): void {
    this.smokeDebt = Math.min(24, this.smokeDebt + (40 + 130 * this.thrust) * dt)
    while (this.smokeDebt >= 1) {
      this.smokeDebt -= 1
      const angle = this.random() * Math.PI * 2
      // Mostly sideways: the pad deflects the exhaust into a ground-hugging ring.
      const push = this.range(5, 13) * (0.35 + 0.65 * this.thrust)
      const startRadius = this.scale * this.range(0.08, 0.35)
      const size = this.scale * this.range(0.22, 0.42)
      const spec = this.spawnScratch
      spec.position[0] = this.originX + Math.cos(angle) * startRadius
      spec.position[1] =
        this.originY - this.flameLength * 0.2 + this.random() * this.scale * 0.35
      spec.position[2] = this.originZ + Math.sin(angle) * startRadius
      spec.velocity[0] = Math.cos(angle) * push
      spec.velocity[1] = this.range(0.4, 2.2)
      spec.velocity[2] = Math.sin(angle) * push
      spec.life = this.range(3, 5.5)
      spec.size = size
      spec.endSize = size * this.range(2.6, 3.8)
      spec.rotation = this.random() * Math.PI * 2
      spec.spin = this.range(-0.6, 0.6)
      setColor(spec.color, GROUND_SMOKE_COLOR)
      setColor(spec.endColor, GROUND_SMOKE_END_COLOR)
      spec.opacity = 0.45
      spec.endOpacity = 0
      // Slightly buoyant: ground smoke lifts into itself instead of settling into a flat sheet.
      spec.gravity = -1.4
      spec.drag = 0.55
      this.smoke.spawn(spec)
    }
  }

  private emitTrailSmoke(dt: number): void {
    this.smokeDebt = Math.min(20, this.smokeDebt + (30 + 95 * this.thrust) * dt)
    const jitter = this.scale * 0.09
    while (this.smokeDebt >= 1) {
      this.smokeDebt -= 1
      const angle = this.random() * Math.PI * 2
      const drift = this.range(0.4, 2.2)
      // A faster vehicle leaves a thinner, faster-stretched trail; the particles still stay put.
      const stretch = clamp01(this.speed / 120)
      const size = this.scale * (0.16 + 0.1 * stretch) * this.range(0.9, 1.35)
      const spec = this.spawnScratch
      spec.position[0] = this.originX + (this.random() - 0.5) * jitter
      spec.position[1] = this.originY + (this.random() - 0.5) * jitter
      spec.position[2] = this.originZ + (this.random() - 0.5) * jitter
      spec.velocity[0] = Math.cos(angle) * drift
      spec.velocity[1] = this.range(0.6, 2.4) + this.speed * 0.02
      spec.velocity[2] = Math.sin(angle) * drift
      spec.life = this.range(2.5, 5)
      spec.size = size
      spec.endSize = size * this.range(2.2, 3.4)
      spec.rotation = this.random() * Math.PI * 2
      spec.spin = this.range(-0.45, 0.45)
      setColor(spec.color, TRAIL_SMOKE_COLOR)
      setColor(spec.endColor, TRAIL_SMOKE_END_COLOR)
      spec.opacity = 0.34
      spec.endOpacity = 0
      spec.gravity = -0.5
      spec.drag = 0.4
      this.smoke.spawn(spec)
    }
  }

  private range(min: number, max: number): number {
    return min + (max - min) * this.random()
  }
}

function setColor(target: MutableTuple, source: ParticleColor): void {
  target[0] = source[0]
  target[1] = source[1]
  target[2] = source[2]
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}
