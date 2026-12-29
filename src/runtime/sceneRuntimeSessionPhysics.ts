import type { LoadedEntity } from '@/loader/loadWorld'
import { DEFAULT_GRAVITY, type RennWorld } from '@/types/world'
import { getRawInputSnapshot } from '@/input/rawInput'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { restoreInitialPosesIntoRegistry } from '@/runtime/restoreInitialPoses'
import {
  isStaleSceneRuntimeLoadGeneration,
  type SceneRuntimeCancellation,
} from '@/runtime/sceneRuntimeSessionLoad'
import type {
  SceneRuntimeHandleBag,
  SceneRuntimeHostCallbacks,
  SceneRuntimeRuntimeDeps,
  SceneRuntimeSessionConfig,
} from './sceneRuntimeSession'

/** Mirrors post-load registry attach guard (`!cancelled && effectId` match). */
export function canApplySceneRuntimeRegistryGeneration(
  cancelled: SceneRuntimeCancellation,
  effectIdRef: SceneRuntimeHandleBag['effectIdRef'],
  currentEffectId: number,
): boolean {
  return !isStaleSceneRuntimeLoadGeneration(cancelled, effectIdRef, currentEffectId)
}

export interface SceneRuntimePhysicsRegistryContext {
  config: SceneRuntimeSessionConfig
  host: SceneRuntimeHostCallbacks
  handles: SceneRuntimeHandleBag
  deps: SceneRuntimeRuntimeDeps
  cancelled: SceneRuntimeCancellation
  currentEffectId: number
  loadedWorld: RennWorld
  entities: LoadedEntity[]
  controlledEntityIdRef?: { current: string | null }
  installPickGizmoIfBuilder: () => void
  onPhysicsAdopted?: (physics: NonNullable<SceneRuntimeHandleBag['physicsRef']['current']>) => void
  onRegistryAdopted?: (registry: RenderItemRegistry) => void
  onRegistryReady?: () => void
  onRegistryError?: (error: unknown) => void
}

/**
 * Physics async bootstrap (when `runPhysics`) or sync registry-only path.
 * Generation guards match pre-extract SceneView effect (`cancelled` + `effectIdRef`).
 */
export function runSceneRuntimePhysicsAndRegistry(ctx: SceneRuntimePhysicsRegistryContext): void {
  const {
    config,
    host,
    handles,
    deps,
    cancelled,
    currentEffectId,
    loadedWorld,
    entities,
    controlledEntityIdRef,
    installPickGizmoIfBuilder,
  } = ctx

  const reportRestoreError = (error: unknown): void => {
    if (canApplySceneRuntimeRegistryGeneration(cancelled, handles.effectIdRef, currentEffectId)) ctx.onRegistryError?.(error)
  }

  const applyRegistryIfActive = (registry: ReturnType<typeof RenderItemRegistry.create>): void => {
    if (canApplySceneRuntimeRegistryGeneration(cancelled, handles.effectIdRef, currentEffectId)) {
      handles.registryRef.current = registry
      ctx.onRegistryAdopted?.(registry)
      restoreInitialPosesIntoRegistry(registry, config.initialPosesRef, config.onPosesRestored)
      if (config.gameTesterRestore) {
        void registry.waitForTransformerInitialization().then(() => {
          if (canApplySceneRuntimeRegistryGeneration(cancelled, handles.effectIdRef, currentEffectId)) ctx.onRegistryReady?.()
        }).catch(reportRestoreError)
      } else ctx.onRegistryReady?.()
      if (canApplySceneRuntimeRegistryGeneration(cancelled, handles.effectIdRef, currentEffectId)) {
        installPickGizmoIfBuilder()
        host.setRegistryEpoch((n) => n + 1)
      }
    }
  }

  const rawInputGetter = () => getRawInputSnapshot(handles.rawKeyboardRef, handles.rawWheelRef)

  if (config.runPhysics) {
    const physicsSetup = deps.importRapierPhysics().then((mod) => {
      if (isStaleSceneRuntimeLoadGeneration(cancelled, handles.effectIdRef, currentEffectId)) return
      return mod.createPhysicsWorld(loadedWorld, entities).then((pw) => {
        // Check if this effect is still active
        if (isStaleSceneRuntimeLoadGeneration(cancelled, handles.effectIdRef, currentEffectId)) {
          pw.dispose()
          return
        }
        // The document can change while Rapier initializes, before the live
        // gravity effect has a physics world to update.
        pw.setGravity(handles.worldRef.current.world.gravity ?? DEFAULT_GRAVITY)
        handles.physicsRef.current = pw
        ctx.onPhysicsAdopted?.(pw)
        const registry = RenderItemRegistry.create(
          entities,
          pw,
          rawInputGetter,
          controlledEntityIdRef,
          loadedWorld.transformers,
          loadedWorld.transformerPipes,
        )
        applyRegistryIfActive(registry)
      })
    })
    void physicsSetup.catch(reportRestoreError)
  } else {
    try {
      const registry = RenderItemRegistry.create(
        entities,
        null,
        rawInputGetter,
        controlledEntityIdRef,
        loadedWorld.transformers,
        loadedWorld.transformerPipes,
      )
      applyRegistryIfActive(registry)
    } catch (error) {
      reportRestoreError(error)
    }
  }
}
