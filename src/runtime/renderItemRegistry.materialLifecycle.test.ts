import { afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import type { Entity, MaterialRef } from '@/types/world'
import * as primitive from '@/loader/createPrimitive'
import { materialCacheKey, materialRefCount, releaseAll } from '@/loader/sharedAssets'
import { RenderItemRegistry } from './renderItemRegistry'

const originalMaterialFromRef = primitive.materialFromRef

function deferredMaterialLoads() {
  const pending = new Map<string, () => void>()
  vi.spyOn(primitive, 'materialFromRef').mockImplementation(async (ref, resolver, options) => {
    await new Promise<void>(resolve => pending.set(JSON.stringify(ref), resolve))
    return originalMaterialFromRef(ref, resolver, options)
  })
  return (ref: MaterialRef) => {
    const resolve = pending.get(JSON.stringify(ref))
    expect(resolve).toBeDefined()
    resolve!()
  }
}

const red: MaterialRef = { color: [1, 0, 0] }
const green: MaterialRef = { color: [0, 1, 0] }
const blue: MaterialRef = { color: [0, 0, 1] }

async function loaded(id: string, material: MaterialRef) {
  const entity: Entity = { id, material, shape: { type: 'box', width: 1, height: 1, depth: 1 } }
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), await originalMaterialFromRef(material))
  return { entity, mesh }
}

function assertMaterial(mesh: THREE.Mesh, ref: MaterialRef) {
  expect((mesh.material as THREE.MeshStandardMaterial).color.toArray()).toEqual(ref.color)
  expect(mesh.userData.entity.material).toEqual(ref)
}

afterEach(() => {
  vi.restoreAllMocks()
  releaseAll()
})

describe('render item material lifecycle', () => {
  it('uses the latest side setting when it changes during a material load', async () => {
    const first = await loaded('first', red)
    const registry = RenderItemRegistry.create([first], null)
    const resolve = deferredMaterialLoads()
    try {
      const pending = registry.updateMaterial('first', { ...first.entity, material: green })
      registry.setModelTransform('first', { doubleSided: true })
      resolve(green)
      await vi.waitFor(() => expect(vi.mocked(primitive.materialFromRef)).toHaveBeenCalledTimes(2))
      resolve(green)
      await pending
      expect((first.mesh.material as THREE.Material).side).toBe(THREE.DoubleSide)
      expect(registry.get('first')!.entity.doubleSided).toBe(true)
    } finally { registry.clear() }
  })

  it('keeps the original model materials alive across multiple overrides and restores them', async () => {
    const original = new THREE.MeshStandardMaterial()
    const dispose = vi.spyOn(original, 'dispose')
    const child = new THREE.Mesh(new THREE.BoxGeometry(), original)
    const root = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ visible: false }))
    root.userData.usesModel = true
    root.userData.originalMaterialEntries = [{ mesh: child, material: original }]
    root.add(child)
    const entity: Entity = { id: 'model' }
    const registry = RenderItemRegistry.create([{ entity, mesh: root }], null)
    try {
      await registry.updateMaterial('model', { ...entity, material: green })
      await registry.updateMaterial('model', { ...entity, material: blue })
      await registry.updateMaterial('model', { ...entity, material: undefined })
      expect(child.material).toBe(original)
      expect(dispose).not.toHaveBeenCalled()
    } finally { registry.clear() }
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('keeps the newest material when earlier requests finish later and preserves unrelated shared owners', async () => {
    const first = await loaded('first', red)
    const second = await loaded('second', green)
    const registry = RenderItemRegistry.create([first, second], null)
    const sharedGreenKey = materialCacheKey(second.mesh.material)!
    const resolve = deferredMaterialLoads()
    try {
      const earlier = registry.updateMaterial('first', { ...first.entity, material: green })
      const latest = registry.updateMaterial('first', { ...first.entity, material: blue })
      resolve(blue)
      await latest
      resolve(green)
      await earlier
      assertMaterial(first.mesh, blue)
      expect(second.mesh.material.color.toArray()).toEqual(green.color)
      expect(materialRefCount(sharedGreenKey)).toBe(1)
    } finally { registry.clear() }
  })

  it.each(['remove', 'clear'] as const)('releases pending material after %s and leaves the replacement item intact', async action => {
    const first = await loaded('same', red)
    const replacement = await loaded('same', blue)
    const owner = await loaded('other', green)
    const sharedKey = materialCacheKey(owner.mesh.material)!
    const registry = RenderItemRegistry.create(action === 'remove' ? [first, owner] : [first], null)
    const resolve = deferredMaterialLoads()
    try {
      const pending = registry.updateMaterial('same', { ...first.entity, material: green })
      if (action === 'remove') registry.removeEntity('same')
      else registry.clear()
      registry.addLoadedEntity(replacement.entity, replacement.mesh)
      if (action === 'clear') registry.addLoadedEntity(owner.entity, owner.mesh)
      resolve(green)
      await pending
      expect(replacement.mesh.material.color.toArray()).toEqual(blue.color)
      expect(owner.mesh.material.color.toArray()).toEqual(green.color)
      expect(materialRefCount(sharedKey)).toBe(1)
    } finally { registry.clear() }
  })

  it('preserves newer entity metadata and pose while a material request is loading', async () => {
    const first = await loaded('first', red)
    const registry = RenderItemRegistry.create([first], null)
    const resolve = deferredMaterialLoads()
    try {
      const pending = registry.updateMaterial('first', { ...first.entity, material: green })
      registry.patchEntityAppearance('first', { ...first.entity, name: 'Renamed', visible: false })
      registry.setPosition('first', [4, 5, 6])
      resolve(green)
      await pending
      expect(registry.get('first')?.entity).toMatchObject({ name: 'Renamed', visible: false, position: [4, 5, 6], material: green })
      expect(first.mesh.userData.entity).toBe(registry.get('first')?.entity)
      expect(first.mesh.position.toArray()).toEqual([4, 5, 6])
      expect(first.mesh.visible).toBe(false)
      assertMaterial(first.mesh, green)
    } finally { registry.clear() }
  })

  it('allows independent asynchronous edits of different entities to complete in either order', async () => {
    const first = await loaded('first', red)
    const second = await loaded('second', red)
    const registry = RenderItemRegistry.create([first, second], null)
    const initialKey = materialCacheKey(first.mesh.material)!
    const resolve = deferredMaterialLoads()
    try {
      const a = registry.updateMaterial('first', { ...first.entity, material: green })
      const b = registry.updateMaterial('second', { ...second.entity, material: blue })
      resolve(blue)
      await b
      expect(materialRefCount(initialKey)).toBe(1)
      resolve(green)
      await a
      assertMaterial(first.mesh, green)
      assertMaterial(second.mesh, blue)
      expect(materialRefCount(initialKey)).toBe(0)
    } finally { registry.clear() }
  })
})
