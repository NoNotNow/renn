import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { setPerformanceLocalLights } from '@/runtime/performanceLocalLights'

describe('performance mode local lighting', () => {
  it('excludes point and spot lights while keeping base lighting and authored properties', () => {
    const scene = new THREE.Scene()
    const ambient = new THREE.AmbientLight(0xffffff, 0.4)
    const sun = new THREE.DirectionalLight(0xffcc88, 3)
    const point = new THREE.PointLight(0x123456, 25, 12, 1)
    const spot = new THREE.SpotLight(0xabcdef, 18, 8, 0.4, 0.5, 2)
    spot.visible = false
    point.layers.enable(2)
    scene.add(ambient, sun, point, spot)
    const pointMask = point.layers.mask
    const spotMask = spot.layers.mask
    const camera = new THREE.PerspectiveCamera()

    setPerformanceLocalLights(scene, true)
    expect(point.layers.test(camera.layers)).toBe(false)
    expect(spot.layers.test(camera.layers)).toBe(false)
    expect(ambient.layers.test(camera.layers)).toBe(true)
    expect(sun.layers.test(camera.layers)).toBe(true)
    expect(point.intensity).toBe(25)
    expect(spot.visible).toBe(false)

    setPerformanceLocalLights(scene, false)
    expect(point.layers.mask).toBe(pointMask)
    expect(spot.layers.mask).toBe(spotMask)
    expect(spot.visible).toBe(false)
    expect(spot.intensity).toBe(18)
  })
  it('handles lights added and removed while performance mode is active', () => {
    const scene = new THREE.Scene()
    const group = new THREE.Group()
    const point = new THREE.PointLight(0xffffff, 10)
    const originalMask = point.layers.mask
    group.add(point)
    setPerformanceLocalLights(scene, true)
    scene.add(group)
    expect(point.layers.mask).toBe(0)
    scene.remove(group)
    expect(point.layers.mask).toBe(originalMask)
    scene.add(group)
    setPerformanceLocalLights(scene, false)
    expect(point.layers.mask).toBe(originalMask)
  })

})
