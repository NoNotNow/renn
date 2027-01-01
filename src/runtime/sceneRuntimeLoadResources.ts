import type { Scene } from 'three'
import type { LoadedEntity } from '@/loader/loadWorld'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { disposeMobileVisualGeometry } from '@/runtime/mobileVisualGeometry'
import { disposeMeshHierarchy } from '@/runtime/renderItemRegistryMeshSync'
import { disposeWorldLights } from '@/loader/worldLights'
import { setPerformanceLocalLights } from '@/runtime/performanceLocalLights'
import type { SceneRuntimeHandleBag } from './sceneRuntimeSession'

/** Disposes the resolver belonging to a load that lost its generation. */
export function disposeAssetResolverIfStaleLoadWorld(resolver: DisposableAssetResolver | null | undefined): void {
  resolver?.dispose()
}

/**
 * Release the references acquired by these entities. Other loads may still
 * own references to the same geometry or materials.
 */
export function disposeStaleLoadWorldEntities(entities: readonly LoadedEntity[]): void {
  for (const { mesh } of entities) disposeMeshHierarchy(mesh)
}

/** Release a load before its meshes have been adopted by a registry. */
export function disposeUnregisteredSceneRuntimeLoad(
  load: { entities: readonly LoadedEntity[]; assetResolver: DisposableAssetResolver | null },
  scene?: Scene | null,
  handles?: Pick<SceneRuntimeHandleBag, 'assetResolverRef' | 'entitiesRef'>,
): void {
  if (scene) {
    setPerformanceLocalLights(scene, false)
    disposeMobileVisualGeometry(scene)
    disposeWorldLights(scene)
  }
  disposeAssetResolverIfStaleLoadWorld(load.assetResolver)
  disposeStaleLoadWorldEntities(load.entities)
  if (handles?.assetResolverRef.current === load.assetResolver) handles.assetResolverRef.current = null
  if (handles?.entitiesRef.current === load.entities) handles.entitiesRef.current = []
}
