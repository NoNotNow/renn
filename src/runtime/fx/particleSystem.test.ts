import { describe, it, expect, vi } from 'vitest'
import * as THREE from 'three'
import {
  ParticleSystem,
  createSeededRandom,
  type ParticleSpec,
  type ParticleSystemOptions,
} from './particleSystem'

// -------------------------------------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------------------------------------

function meshOf(system: ParticleSystem): THREE.Mesh {
  return system.object as THREE.Mesh
}

function geometryOf(system: ParticleSystem): THREE.InstancedBufferGeometry {
  return meshOf(system).geometry as THREE.InstancedBufferGeometry
}

function attributeValues(system: ParticleSystem, name: string): Float32Array {
  return geometryOf(system).getAttribute(name).array as Float32Array
}

function sizeAt(system: ParticleSystem, slot: number): number {
  return attributeValues(system, 'aSize')[slot]
}

function opacityAt(system: ParticleSystem, slot: number): number {
  return attributeValues(system, 'aOpacity')[slot]
}

function spec(overrides: Partial<ParticleSpec> = {}): ParticleSpec {
  return {
    position: [0, 0, 0],
    velocity: [0, 0, 0],
    life: 1,
    size: 1,
    ...overrides,
  }
}

function makeSystem(capacity = 8, options: Partial<ParticleSystemOptions> = {}) {
  return new ParticleSystem({
    capacity,
    texture: new THREE.Texture(),
    ...options,
  })
}

/** Largest instance size currently written, i.e. "is anything visible". */
function largestSize(system: ParticleSystem): number {
  let largest = 0
  const sizes = attributeValues(system, 'aSize')
  for (let slot = 0; slot < sizes.length; slot += 1) {
    if (sizes[slot] > largest) largest = sizes[slot]
  }
  return largest
}

// -------------------------------------------------------------------------------------------------
// Structure
// -------------------------------------------------------------------------------------------------

describe('ParticleSystem structure', () => {
  it('is one instanced mesh with the capacity baked into every buffer', () => {
    const system = makeSystem(32)
    const mesh = meshOf(system)
    const geometry = geometryOf(system)

    expect(mesh).toBeInstanceOf(THREE.Mesh)
    expect(mesh.children).toHaveLength(0)
    expect(geometry).toBeInstanceOf(THREE.InstancedBufferGeometry)
    // Seeded from PlaneGeometry(1, 1): four corners, two triangles.
    expect(geometry.getAttribute('position').count).toBe(4)
    expect(geometry.getIndex()?.count).toBe(6)
    expect(geometry.instanceCount).toBe(32)
    for (const name of ['aPosition', 'aSize', 'aRotation', 'aColor', 'aOpacity']) {
      const attribute = geometry.getAttribute(name)
      expect(attribute).toBeInstanceOf(THREE.InstancedBufferAttribute)
      expect(attribute.count).toBe(32)
    }
    expect(geometry.getAttribute('aPosition').itemSize).toBe(3)
    expect(geometry.getAttribute('aColor').itemSize).toBe(3)
  })

  it('defaults to normal blending, no depth write, depth test on', () => {
    const system = makeSystem()
    const material = meshOf(system).material as THREE.ShaderMaterial

    expect(material).toBeInstanceOf(THREE.ShaderMaterial)
    expect(material.blending).toBe(THREE.NormalBlending)
    expect(material.depthWrite).toBe(false)
    expect(material.depthTest).toBe(true)
    expect(material.transparent).toBe(true)
  })

  it('honours blending and depth options for additive fire', () => {
    const texture = new THREE.Texture()
    const system = new ParticleSystem({
      capacity: 4,
      texture,
      blending: THREE.AdditiveBlending,
      depthWrite: true,
      depthTest: false,
    })
    const material = meshOf(system).material as THREE.ShaderMaterial

    expect(material.blending).toBe(THREE.AdditiveBlending)
    expect(material.depthWrite).toBe(true)
    expect(material.depthTest).toBe(false)
    expect(material.uniforms.uTexture.value).toBe(texture)
  })

  it('starts empty and invisible', () => {
    const system = makeSystem(4)

    expect(system.liveCount).toBe(0)
    expect(largestSize(system)).toBe(0)
  })
})

// -------------------------------------------------------------------------------------------------
// Capacity
// -------------------------------------------------------------------------------------------------

describe('ParticleSystem capacity', () => {
  it('accepts exactly capacity particles and drops the rest', () => {
    const system = makeSystem(3)

    expect(system.spawn(spec())).toBe(true)
    expect(system.spawn(spec())).toBe(true)
    expect(system.spawn(spec())).toBe(true)
    expect(system.spawn(spec())).toBe(false)

    expect(system.liveCount).toBe(3)
  })

  it('keeps the dropped spawn from moving the system state', () => {
    const system = makeSystem(1)
    system.spawn(spec({ size: 2 }))

    expect(system.spawn(spec({ position: [9, 9, 9], size: 50 }))).toBe(false)
    expect(system.liveCount).toBe(1)
    expect(attributeValues(system, 'aSize')[0]).toBe(2)
    expect(attributeValues(system, 'aPosition')[0]).toBe(0)
  })
})

// -------------------------------------------------------------------------------------------------
// Spawn / update
// -------------------------------------------------------------------------------------------------

describe('ParticleSystem spawn and update', () => {
  it('writes the spawned values into a visible instance', () => {
    const system = makeSystem(4)

    expect(
      system.spawn(
        spec({
          position: [1, 2, 3],
          size: 2.5,
          rotation: 0.5,
          color: [1, 0.5, 0.25],
          opacity: 0.75,
        }),
      ),
    ).toBe(true)

    expect(Array.from(attributeValues(system, 'aPosition').slice(0, 3))).toEqual([1, 2, 3])
    expect(sizeAt(system, 0)).toBe(2.5)
    expect(attributeValues(system, 'aRotation')[0]).toBe(0.5)
    expect(Array.from(attributeValues(system, 'aColor').slice(0, 3))).toEqual([1, 0.5, 0.25])
    expect(opacityAt(system, 0)).toBe(0.75)
  })

  it('integrates velocity, gravity and drag', () => {
    const system = makeSystem(4)
    system.spawn(spec({ velocity: [1, 0, 0], life: 4 }))
    system.update(0.5)
    expect(attributeValues(system, 'aPosition')[0]).toBeCloseTo(0.5, 6)

    const falling = makeSystem(4)
    falling.spawn(spec({ gravity: -2, life: 4 }))
    falling.update(1)
    expect(attributeValues(falling, 'aPosition')[1]).toBeCloseTo(-2, 6)

    const damped = makeSystem(4)
    damped.spawn(spec({ velocity: [1, 0, 0], drag: Math.LN2, life: 4 }))
    damped.update(1)
    expect(attributeValues(damped, 'aPosition')[0]).toBeCloseTo(0.5, 6)
  })

  it('interpolates size, colour, opacity and rotation over the lifetime', () => {
    const system = makeSystem(4)
    system.spawn(
      spec({
        life: 1,
        size: 2,
        endSize: 6,
        rotation: 0,
        spin: 1,
        color: [1, 0, 0],
        endColor: [0, 0, 1],
        opacity: 1,
        endOpacity: 0,
      }),
    )
    system.update(0.25)

    expect(sizeAt(system, 0)).toBeCloseTo(3, 6)
    expect(attributeValues(system, 'aRotation')[0]).toBeCloseTo(0.25, 6)
    expect(opacityAt(system, 0)).toBeCloseTo(0.75, 6)
    const colors = attributeValues(system, 'aColor')
    expect(colors[0]).toBeCloseTo(0.75, 6)
    expect(colors[2]).toBeCloseTo(0.25, 6)
  })

  it('retires particles after their life and returns to zero', () => {
    const system = makeSystem(4)
    system.spawn(spec({ life: 0.1 }))
    system.spawn(spec({ life: 0.2 }))
    expect(system.liveCount).toBe(2)

    system.update(0.15)
    expect(system.liveCount).toBe(1)
    expect(opacityAt(system, 0)).toBe(0)
    expect(sizeAt(system, 0)).toBe(0)

    system.update(0.15)
    expect(system.liveCount).toBe(0)
    expect(largestSize(system)).toBe(0)
  })

  it('makes a recycled slot visible again', () => {
    const system = makeSystem(2)
    system.spawn(spec({ life: 0.1, size: 3 }))
    system.update(0.2)
    expect(system.liveCount).toBe(0)
    expect(largestSize(system)).toBe(0)

    expect(system.spawn(spec({ life: 1, size: 4 }))).toBe(true)
    expect(system.liveCount).toBe(1)
    expect(largestSize(system)).toBe(4)
    // The slot that died is the one reused, so the visible instance is the same index.
    expect(sizeAt(system, 0)).toBe(4)
  })

  it('tolerates empty and non-positive steps', () => {
    const system = makeSystem(2)
    system.spawn(spec({ velocity: [1, 0, 0], life: 1 }))

    system.update(0)
    system.update(-1)
    system.update(Number.NaN)

    expect(system.liveCount).toBe(1)
    expect(attributeValues(system, 'aPosition')[0]).toBe(0)
  })

  it('never reallocates its buffers', () => {
    const system = makeSystem(4)
    const positions = attributeValues(system, 'aPosition')
    const sizes = attributeValues(system, 'aSize')
    const instanceCount = geometryOf(system).instanceCount

    for (let frame = 0; frame < 8; frame += 1) {
      system.spawn(spec({ life: 0.05, size: 1 }))
      system.update(0.05)
    }

    expect(attributeValues(system, 'aPosition')).toBe(positions)
    expect(attributeValues(system, 'aSize')).toBe(sizes)
    expect(geometryOf(system).instanceCount).toBe(instanceCount)
    expect(positions.length).toBe(12)
  })
})

// -------------------------------------------------------------------------------------------------
// clear / dispose
// -------------------------------------------------------------------------------------------------

describe('ParticleSystem clear and dispose', () => {
  it('clears every particle without touching the GPU resources', () => {
    const system = makeSystem(4)
    const material = meshOf(system).material as THREE.ShaderMaterial
    const disposeSpy = vi.spyOn(material, 'dispose')
    system.spawn(spec({ size: 2 }))
    system.spawn(spec({ size: 2 }))

    system.clear()

    expect(system.liveCount).toBe(0)
    expect(largestSize(system)).toBe(0)
    expect(opacityAt(system, 0)).toBe(0)
    expect(disposeSpy).not.toHaveBeenCalled()

    // The system still works after a clear.
    expect(system.spawn(spec({ size: 5 }))).toBe(true)
    expect(largestSize(system)).toBe(5)
  })

  it('disposes geometry and material and stays safe afterwards', () => {
    const system = makeSystem(4)
    const material = meshOf(system).material as THREE.ShaderMaterial
    const geometryDispose = vi.spyOn(geometryOf(system), 'dispose')
    const materialDispose = vi.spyOn(material, 'dispose')
    system.spawn(spec({ life: 1 }))

    system.dispose()
    system.dispose()

    expect(geometryDispose).toHaveBeenCalledTimes(1)
    expect(materialDispose).toHaveBeenCalledTimes(1)
    expect(system.liveCount).toBe(0)
    expect(() => system.update(0.016)).not.toThrow()
    expect(system.spawn(spec())).toBe(false)
  })

  it('detaches from its parent when disposed', () => {
    const scene = new THREE.Scene()
    const system = makeSystem(2)
    scene.add(system.object)
    expect(scene.children).toHaveLength(1)

    system.dispose()

    expect(scene.children).toHaveLength(0)
  })
})

// -------------------------------------------------------------------------------------------------
// Seeded randomness
// -------------------------------------------------------------------------------------------------

describe('createSeededRandom', () => {
  it('is deterministic per seed and stays in [0, 1)', () => {
    const a = createSeededRandom(7)
    const b = createSeededRandom(7)
    const c = createSeededRandom(8)
    const first: number[] = []
    const second: number[] = []

    for (let i = 0; i < 64; i += 1) {
      first.push(a())
      second.push(b())
      const value = c()
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
    }

    expect(first).toEqual(second)
    expect(new Set(first).size).toBeGreaterThan(32)
  })
})
