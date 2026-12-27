import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import {
  MobileVisualGeometry,
  disposeMobileVisualGeometry,
  setMobileVisualGeometry,
} from '@/runtime/mobileVisualGeometry'
import { ensureMeshoptSimplifierReady } from '@/utils/meshSimplifier'

beforeAll(async () => { await ensureMeshoptSimplifierReady() })

function modelRoot(...meshes: THREE.Mesh[]): THREE.Group {
  const root = new THREE.Group()
  root.userData.usesModel = true
  root.userData.entity = { bodyType: 'static' }
  root.add(...meshes)
  return root
}

describe('mobile visual geometry', () => {
  it('restores on disable and ignores an enable that completes after disposal', async () => {
    const source = new THREE.PlaneGeometry(10, 10, 64, 64)
    const mesh = new THREE.Mesh(source, new THREE.MeshBasicMaterial())
    const scene = new THREE.Scene()
    scene.add(modelRoot(mesh))
    const visual = (await MobileVisualGeometry.create())!
    let finish!: (value: MobileVisualGeometry | null) => void
    const delayed = new Promise<MobileVisualGeometry | null>((resolve) => { finish = resolve })
    const create = vi.spyOn(MobileVisualGeometry, 'create').mockReturnValueOnce(delayed)
    try {
      const pending = setMobileVisualGeometry(scene, true)
      disposeMobileVisualGeometry(scene)
      finish(visual)
      await pending
      expect(mesh.geometry).toBe(source)
      await setMobileVisualGeometry(scene, true)
      expect(mesh.geometry).not.toBe(source)
      await setMobileVisualGeometry(scene, false)
      expect(mesh.geometry).toBe(source)
    } finally {
      create.mockRestore()
      disposeMobileVisualGeometry(scene)
    }
  })

  it('shares reduced indices, preserves attributes and restores original geometry', async () => {
    const visual = await MobileVisualGeometry.create()
    expect(visual).not.toBeNull()
    const source = new THREE.PlaneGeometry(10, 10, 64, 64)
    const material = new THREE.MeshBasicMaterial()
    const a = new THREE.Mesh(source, material)
    const b = new THREE.Mesh(source, material)
    const root = modelRoot(a, b)
    const originalDisposed = vi.fn()
    source.addEventListener('dispose', originalDisposed)
    expect(visual!.applyToModel(root)).toBe(2)
    const reduced = a.geometry
    expect(reduced).not.toBe(source)
    expect(b.geometry).toBe(reduced)
    expect(reduced.index!.count).toBeLessThan(source.index!.count)
    expect(reduced.getAttribute('uv')).toBe(source.getAttribute('uv'))
    expect(a.material).toBe(material)
    const disposed = vi.fn()
    reduced.addEventListener('dispose', disposed)
    visual!.restore()
    expect(a.geometry).toBe(source)
    expect(b.geometry).toBe(source)
    expect(disposed).toHaveBeenCalledOnce()
    expect(originalDisposed).not.toHaveBeenCalled()
    expect(source.getAttribute('position')).toBeDefined()
  })

  it('leaves dynamic, animated, collider-source and unsupported meshes unchanged', async () => {
    const visual = (await MobileVisualGeometry.create())!
    const source = new THREE.PlaneGeometry(10, 10, 64, 64)
    const material = new THREE.MeshBasicMaterial()
    const make = () => new THREE.Mesh(source, material)
    const dynamic = modelRoot(make())
    dynamic.userData.entity.bodyType = 'dynamic'
    const animated = modelRoot(make())
    animated.userData.hasModelMotion = true
    const collider = modelRoot(make())
    collider.userData.isTrimeshSource = true
    const multi = new THREE.Mesh(source, [material, material])
    const partialGeometry = source.clone()
    partialGeometry.setDrawRange(0, 30)
    const partial = new THREE.Mesh(partialGeometry, material)
    const groupedGeometry = source.clone()
    groupedGeometry.addGroup(0, 30, 0)
    const grouped = new THREE.Mesh(groupedGeometry, material)
    const morph = make()
    morph.morphTargetInfluences = [0]
    const scene = new THREE.Group()
    scene.add(dynamic, animated, collider, modelRoot(multi, partial, grouped, morph))
    expect(visual.applyToScene(scene)).toBe(0)
    expect(multi.geometry).toBe(source)
    expect(partial.geometry).toBe(partialGeometry)
    visual.restore()
  })

  it('does not overwrite geometry replaced by another editor operation', async () => {
    const visual = (await MobileVisualGeometry.create())!
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10, 64, 64), new THREE.MeshBasicMaterial())
    visual.applyToModel(modelRoot(mesh))
    const replacement = new THREE.BoxGeometry()
    mesh.geometry = replacement
    visual.restore()
    expect(mesh.geometry).toBe(replacement)
  })
})
