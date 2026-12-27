import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { RocketPlume, flickerFactor, type RocketPlumeState } from './rocketPlume'

// -------------------------------------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------------------------------------

function instancedMeshes(scene: THREE.Scene): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = []
  scene.traverse((child) => {
    if (child instanceof THREE.Mesh && child.geometry instanceof THREE.InstancedBufferGeometry) {
      meshes.push(child)
    }
  })
  return meshes
}

function sizesOf(mesh: THREE.Mesh): Float32Array {
  return mesh.geometry.getAttribute('aSize').array as Float32Array
}

function positionsOf(mesh: THREE.Mesh): Float32Array {
  return mesh.geometry.getAttribute('aPosition').array as Float32Array
}

function materialOf(mesh: THREE.Mesh): THREE.ShaderMaterial {
  return mesh.material as THREE.ShaderMaterial
}

/** The additive system is the flame; the normal-blended one is the smoke. */
function flameMesh(scene: THREE.Scene): THREE.Mesh {
  const mesh = instancedMeshes(scene).find(
    (candidate) => materialOf(candidate).blending === THREE.AdditiveBlending,
  )
  if (!mesh) throw new Error('expected an additive flame system in the scene')
  return mesh
}

function smokeMesh(scene: THREE.Scene): THREE.Mesh {
  const mesh = instancedMeshes(scene).find(
    (candidate) => materialOf(candidate).blending === THREE.NormalBlending,
  )
  if (!mesh) throw new Error('expected a normal-blended smoke system in the scene')
  return mesh
}

function pointLights(scene: THREE.Scene): THREE.PointLight[] {
  const lights: THREE.PointLight[] = []
  scene.traverse((child) => {
    if (child instanceof THREE.PointLight) lights.push(child)
  })
  return lights
}

function visibleCount(scene: THREE.Scene): number {
  let count = 0
  for (const mesh of instancedMeshes(scene)) {
    const sizes = sizesOf(mesh)
    for (let slot = 0; slot < sizes.length; slot += 1) {
      if (sizes[slot] > 0) count += 1
    }
  }
  return count
}

function visibleIn(mesh: THREE.Mesh): number {
  const sizes = sizesOf(mesh)
  let count = 0
  for (let slot = 0; slot < sizes.length; slot += 1) {
    if (sizes[slot] > 0) count += 1
  }
  return count
}

function state(overrides: Partial<RocketPlumeState> = {}): RocketPlumeState {
  return {
    thrust: 1,
    origin: [0, 0, 0],
    speed: 0,
    flameLength: 6,
    grounded: true,
    glow: 1,
    ...overrides,
  }
}

function settle(plume: RocketPlume, frames: number, overrides: Partial<RocketPlumeState> = {}) {
  const snapshot = state(overrides)
  for (let frame = 0; frame < frames; frame += 1) plume.update(1 / 60, snapshot)
}

function positionsCopy(scene: THREE.Scene): number[] {
  const values: number[] = []
  for (const mesh of instancedMeshes(scene)) values.push(...Array.from(positionsOf(mesh)))
  return values
}

// -------------------------------------------------------------------------------------------------
// flickerFactor
// -------------------------------------------------------------------------------------------------

describe('flickerFactor', () => {
  it('stays inside [0, 1] for every time and seed', () => {
    for (const seed of [0, 1, 7, 1234, 98765]) {
      for (let time = -3; time <= 12; time += 0.05) {
        const value = flickerFactor(time, seed)
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(1)
      }
    }
  })

  it('is deterministic in time and seed', () => {
    expect(flickerFactor(1.234, 42)).toBe(flickerFactor(1.234, 42))
    expect(flickerFactor(0, 0)).toBe(flickerFactor(0, 0))
  })

  it('flickers instead of sitting at a constant', () => {
    const values = new Set<number>()
    for (let time = 0; time < 3; time += 0.02) values.add(flickerFactor(time, 11))
    expect(values.size).toBeGreaterThan(20)

    const atSameTime = new Set([flickerFactor(1.5, 1), flickerFactor(1.5, 2), flickerFactor(1.5, 3)])
    expect(atSameTime.size).toBe(3)
  })
})

// -------------------------------------------------------------------------------------------------
// Scene wiring
// -------------------------------------------------------------------------------------------------

describe('RocketPlume scene wiring', () => {
  it('adds its two particle systems and the light to the scene', () => {
    const scene = new THREE.Scene()
    const plume = new RocketPlume({ scene })

    const meshes = instancedMeshes(scene)
    expect(meshes).toHaveLength(2)
    expect(flameMesh(scene)).toBeDefined()
    expect(smokeMesh(scene)).toBeDefined()

    // The hot centre is made of particles: nothing in the plume may draw a hard silhouette,
    // which is what an additive emitter mesh used to do (a bright disc with a sharp edge).
    const hardEdged = scene.children.filter(
      (child) => child instanceof THREE.Mesh && child.geometry instanceof THREE.SphereGeometry,
    )
    expect(hardEdged).toHaveLength(0)

    const lights = pointLights(scene)
    expect(lights).toHaveLength(1)
    expect(lights[0].intensity).toBe(0)

    plume.dispose()
  })

  it('draws both systems over the world instead of being clipped by it', () => {
    const scene = new THREE.Scene()
    const plume = new RocketPlume({ scene })
    for (const mesh of instancedMeshes(scene)) {
      const material = materialOf(mesh)
      // Camera-facing billboards half behind the pad would be clipped into hard straight edges.
      expect(material.depthTest).toBe(false)
      expect(material.depthWrite).toBe(false)
      expect(mesh.renderOrder).toBeGreaterThanOrEqual(1000)
    }
    const [smoke, flame] = instancedMeshes(scene)
    expect(smoke.renderOrder).toBeLessThan(flame.renderOrder)
    plume.dispose()
  })

  it('uses two systems that share one sprite texture', () => {
    const scene = new THREE.Scene()
    const plume = new RocketPlume({ scene })
    const [first, second] = instancedMeshes(scene)

    expect(materialOf(first).uniforms.uTexture.value).toBe(materialOf(second).uniforms.uTexture.value)
    plume.dispose()
  })
})

// -------------------------------------------------------------------------------------------------
// Emission
// -------------------------------------------------------------------------------------------------

describe('RocketPlume emission', () => {
  it('emits flame and smoke once the engine lights', () => {
    const scene = new THREE.Scene()
    const plume = new RocketPlume({ scene })

    settle(plume, 12)

    expect(visibleIn(flameMesh(scene))).toBeGreaterThan(0)
    expect(visibleIn(smokeMesh(scene))).toBeGreaterThan(0)
    plume.dispose()
  })

  it('stays dark at zero thrust and zero glow', () => {
    const scene = new THREE.Scene()
    const plume = new RocketPlume({ scene })

    settle(plume, 20, { thrust: 0, glow: 0 })

    expect(visibleCount(scene)).toBe(0)
    expect(pointLights(scene)[0].intensity).toBe(0)
    plume.dispose()
  })

  it('drives the point light from glow', () => {
    const scene = new THREE.Scene()
    const plume = new RocketPlume({ scene })

    settle(plume, 10)
    const lit = pointLights(scene)[0]
    expect(lit.intensity).toBeGreaterThan(0)
    expect(lit.position.y).toBeLessThan(0)

    plume.update(1 / 60, state({ glow: 0 }))
    expect(lit.intensity).toBe(0)
    plume.dispose()
  })

  it('reaches further down as flameLength grows', () => {
    const shortScene = new THREE.Scene()
    const shortPlume = new RocketPlume({ scene: shortScene })
    const longScene = new THREE.Scene()
    const longPlume = new RocketPlume({ scene: longScene })

    shortPlume.update(1 / 60, state({ flameLength: 2 }))
    longPlume.update(1 / 60, state({ flameLength: 10 }))

    const deepest = (scene: THREE.Scene): number => {
      const positions = positionsOf(flameMesh(scene))
      const sizes = sizesOf(flameMesh(scene))
      let min = 0
      for (let slot = 0; slot < sizes.length; slot += 1) {
        if (sizes[slot] > 0 && positions[slot * 3 + 1] < min) min = positions[slot * 3 + 1]
      }
      return min
    }

    expect(deepest(longScene)).toBeLessThan(deepest(shortScene))
    shortPlume.dispose()
    longPlume.dispose()
  })

  it('spreads ground smoke sideways while grounded', () => {
    const scene = new THREE.Scene()
    const plume = new RocketPlume({ scene })

    settle(plume, 90, { grounded: true, flameLength: 4 })

    const positions = positionsOf(smokeMesh(scene))
    const sizes = sizesOf(smokeMesh(scene))
    let furthest = 0
    for (let slot = 0; slot < sizes.length; slot += 1) {
      if (sizes[slot] <= 0) continue
      const x = positions[slot * 3]
      const z = positions[slot * 3 + 2]
      furthest = Math.max(furthest, Math.hypot(x, z))
    }

    expect(furthest).toBeGreaterThan(2)
    plume.dispose()
  })

  it('leaves a world-space trail behind a climbing vehicle', () => {
    const scene = new THREE.Scene()
    const plume = new RocketPlume({ scene })

    let altitude = 0
    for (let frame = 0; frame < 90; frame += 1) {
      altitude += 1.5
      plume.update(
        1 / 60,
        state({ grounded: false, thrust: 1, origin: [0, altitude, 0], speed: 60, flameLength: 8 }),
      )
    }

    const positions = positionsOf(smokeMesh(scene))
    const sizes = sizesOf(smokeMesh(scene))
    let lowest = Infinity
    for (let slot = 0; slot < sizes.length; slot += 1) {
      if (sizes[slot] > 0) lowest = Math.min(lowest, positions[slot * 3 + 1])
    }

    // Trail particles were emitted at earlier origins and must not follow the vehicle upward.
    expect(lowest).toBeLessThan(altitude - 10)
    plume.dispose()
  })

  it('is reproducible: the same frame sequence yields identical particles', () => {
    const sceneA = new THREE.Scene()
    const sceneB = new THREE.Scene()
    const plumeA = new RocketPlume({ scene: sceneA })
    const plumeB = new RocketPlume({ scene: sceneB })

    for (let frame = 0; frame < 40; frame += 1) {
      const snapshot = state({
        thrust: 0.3 + frame / 80,
        glow: 0.5 + frame / 100,
        origin: [0, frame * 0.2, 0],
        grounded: frame < 20,
        speed: frame * 2,
      })
      plumeA.update(1 / 60, snapshot)
      plumeB.update(1 / 60, snapshot)
    }

    expect(positionsCopy(sceneA)).toEqual(positionsCopy(sceneB))
    plumeA.dispose()
    plumeB.dispose()
  })
})

// -------------------------------------------------------------------------------------------------
// reset / dispose
// -------------------------------------------------------------------------------------------------

describe('RocketPlume reset and dispose', () => {
  it('drops to zero live particles and dark light after reset', () => {
    const scene = new THREE.Scene()
    const plume = new RocketPlume({ scene })
    settle(plume, 30)
    expect(visibleCount(scene)).toBeGreaterThan(0)

    plume.reset()

    expect(visibleCount(scene)).toBe(0)
    expect(pointLights(scene)[0].intensity).toBe(0)
    // The objects stay in the scene, ready for the next ignition.
    expect(instancedMeshes(scene)).toHaveLength(2)
    expect(pointLights(scene)).toHaveLength(1)

    settle(plume, 12)
    expect(visibleCount(scene)).toBeGreaterThan(0)
    plume.dispose()
  })

  it('removes its objects and swallows updates after dispose', () => {
    const scene = new THREE.Scene()
    const plume = new RocketPlume({ scene })
    settle(plume, 10)

    plume.dispose()

    expect(scene.children).toHaveLength(0)
    expect(() => plume.update(1 / 60, state())).not.toThrow()
    expect(() => plume.reset()).not.toThrow()
    expect(() => plume.dispose()).not.toThrow()
    plume.update(1 / 60, state())
    expect(pointLights(scene)).toHaveLength(0)
  })
})
