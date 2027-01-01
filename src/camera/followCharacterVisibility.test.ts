import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { FollowCharacterVisibility } from './followCharacterVisibility'

describe('follow character visibility', () => {
  it('uses view-local material copies near the lens and restores shared materials', () => {
    const scene = new THREE.Scene()
    const material = new THREE.MeshStandardMaterial()
    const runner = new THREE.Mesh(new THREE.BoxGeometry(), material)
    runner.name = 'runner'
    const other = new THREE.Mesh(new THREE.BoxGeometry(), material)
    scene.add(runner, other)
    const visibility = new FollowCharacterVisibility(scene)
    const target = new THREE.Vector3()
    visibility.update('runner', new THREE.Vector3(0, 0.65, 0.3), target)
    expect(runner.material).not.toBe(material)
    expect(other.material).toBe(material)
    expect(material.transparent).toBe(false)
    const copy = runner.material as THREE.Material
    const shader = {
      vertexShader: '#include <common>\n#include <project_vertex>',
      fragmentShader: '#include <common>\n#include <opaque_fragment>',
    }
    copy.onBeforeCompile(shader as never, {} as never)
    expect(shader.vertexShader).toContain('followViewPosition = mvPosition.xyz')
    expect(shader.fragmentShader).toContain('smoothstep(0.65, 1.70')
    const dispose = vi.spyOn(copy, 'dispose')
    visibility.update('runner', new THREE.Vector3(0, 0, 5), target)
    expect(runner.material).toBe(material)
    visibility.dispose()
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('restores the previous character when switching targets', () => {
    const scene = new THREE.Scene()
    const material = new THREE.MeshBasicMaterial()
    const first = new THREE.Mesh(new THREE.BoxGeometry(), material)
    const second = new THREE.Mesh(new THREE.BoxGeometry(), material)
    first.name = 'first'
    second.name = 'second'
    scene.add(first, second)
    const visibility = new FollowCharacterVisibility(scene)
    const position = new THREE.Vector3()
    visibility.update('first', position, position)
    visibility.update('second', position, position)
    expect(first.material).toBe(material)
    expect(second.material).not.toBe(material)
    visibility.dispose()
    expect(second.material).toBe(material)
  })

  it('uses local opacity when the renderer cannot run a fragment hook', () => {
    const scene = new THREE.Scene()
    const original = new THREE.MeshStandardMaterial({ opacity: 0.8 })
    const runner = new THREE.Mesh(new THREE.BoxGeometry(), original)
    runner.name = 'runner'
    scene.add(runner)
    const visibility = new FollowCharacterVisibility(scene)
    visibility.setFragmentFadeSupported(false)
    const target = new THREE.Vector3()
    visibility.update('runner', new THREE.Vector3(0, 0.95, 0), target)
    const copy = runner.material as THREE.Material
    expect(copy.opacity).toBe(0)
    expect(original.opacity).toBe(0.8)
    visibility.update('runner', new THREE.Vector3(0, 2.45, 0), target)
    expect(copy.opacity).toBeCloseTo(0.8)
    visibility.dispose()
    expect(runner.material).toBe(original)
  })
})
