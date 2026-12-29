import { beforeEach, describe, expect, it, vi } from 'vitest'
import { disposeMobileVisualGeometry } from './mobileVisualGeometry'
import { disposeMeshHierarchy } from './renderItemRegistryMeshSync'
import { disposeUnregisteredSceneRuntimeLoad } from './sceneRuntimeLoadResources'
import type { SceneRuntimeHandleBag } from './sceneRuntimeSession'

vi.mock('./mobileVisualGeometry', () => ({ disposeMobileVisualGeometry: vi.fn() }))
vi.mock('./renderItemRegistryMeshSync', () => ({ disposeMeshHierarchy: vi.fn() }))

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
      { entities, assetResolver: resolver } as never, {} as never, handles as unknown as SceneRuntimeHandleBag,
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
})
