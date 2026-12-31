import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorldLights } from '@/loader/worldLights'
import { getSceneUserData } from '@/types/sceneUserData'
import { disposeMobileVisualGeometry } from './mobileVisualGeometry'
import { disposeMeshHierarchy } from './renderItemRegistryMeshSync'
import { disposeUnregisteredSceneRuntimeLoad } from './sceneRuntimeLoadResources'
import type { SceneRuntimeHandleBag } from './sceneRuntimeSession'

vi.mock('./mobileVisualGeometry', () => ({ disposeMobileVisualGeometry: vi.fn() }))
vi.mock('./renderItemRegistryMeshSync', () => ({ disposeMeshHierarchy: vi.fn() }))

/**
 * The scene a real `loadWorld` would hand back: ambient + directional plus one `world.pointLights`
 * and one `world.spotLights` entry (the spot's target is a separate scene node). The loader owns the
 * handle write (`loadWorld.ts:150-151`), so it is mirrored here.
 */
function litScene() {
  const scene = new THREE.Scene()
  scene.add(new THREE.AmbientLight(0xffffff, 1))
  scene.add(new THREE.DirectionalLight(0xffffff, 1))
  const extraLights = createWorldLights(scene, {
    pointLights: [{ position: [0, 6, -30], intensity: 40 }],
    spotLights: [{ position: [0, 12, -29], target: [0, 1.4, -32.3] }],
  })
  getSceneUserData(scene).worldLights = extraLights
  const [pointLight, spotLight] = extraLights
  return { scene, pointLight, spotLight, spotTarget: (spotLight as THREE.SpotLight).target }
}

describe('unregistered scene load disposal', () => {
  const events: string[] = []
  beforeEach(() => {
    events.length = 0
    vi.mocked(disposeMobileVisualGeometry).mockReset().mockImplementation(() => { events.push('mobile') })
    vi.mocked(disposeMeshHierarchy).mockReset().mockImplementation(() => { events.push('mesh') })
  })

  it('releases visuals, resolver and meshes before clearing matching references', () => {
    const resolver = { dispose: () => { events.push('resolver') } }
    const entities = [{ mesh: {} }]
    const handles = {
      assetResolverRef: { current: resolver }, entitiesRef: { current: entities },
    }
    disposeUnregisteredSceneRuntimeLoad(
      { entities, assetResolver: resolver } as never, litScene().scene, handles as unknown as SceneRuntimeHandleBag,
    )
    expect(events).toEqual(['mobile', 'resolver', 'mesh'])
    expect(handles.assetResolverRef.current).toBeNull()
    expect(handles.entitiesRef.current).toEqual([])
  })

  it('leaves references belonging to a newer load untouched', () => {
    const resolver = { dispose: () => { events.push('resolver') } }
    const entities = [{ mesh: {} }]
    const newerResolver = { dispose: vi.fn() }
    const newerEntities = [{ mesh: {} }]
    const handles = { assetResolverRef: { current: newerResolver }, entitiesRef: { current: newerEntities } }
    disposeUnregisteredSceneRuntimeLoad(
      { entities, assetResolver: resolver } as never, null, handles as unknown as SceneRuntimeHandleBag,
    )
    expect(events).toEqual(['resolver', 'mesh'])
    expect(handles.assetResolverRef.current).toBe(newerResolver)
    expect(handles.entitiesRef.current).toBe(newerEntities)
    expect(newerResolver.dispose).not.toHaveBeenCalled()
  })

  it('removes and disposes the scene world lights, and keeps ambient + directional', () => {
    const { scene, pointLight, spotLight, spotTarget } = litScene()
    const pointDispose = vi.spyOn(pointLight, 'dispose')
    const spotDispose = vi.spyOn(spotLight, 'dispose')
    expect(getSceneUserData(scene).worldLights).toEqual([pointLight, spotLight])
    expect(scene.children).toContain(spotTarget)

    disposeUnregisteredSceneRuntimeLoad({ entities: [], assetResolver: null }, scene)

    // The extras and the spot target go; the ambient + directional lights the loader made stay.
    expect(scene.children).not.toContain(pointLight)
    expect(scene.children).not.toContain(spotLight)
    expect(scene.children).not.toContain(spotTarget)
    expect(pointDispose).toHaveBeenCalledTimes(1)
    expect(spotDispose).toHaveBeenCalledTimes(1)
    const remaining = scene.children.filter((child) => (child as THREE.Light).isLight)
    expect(remaining).toHaveLength(2)
    // The handle is cleared, so a repeated release finds nothing to do.
    expect(getSceneUserData(scene).worldLights).toBeUndefined()
    disposeUnregisteredSceneRuntimeLoad({ entities: [], assetResolver: null }, scene)
    expect(pointDispose).toHaveBeenCalledTimes(1)
  })
})
