import type { RennWorld, ModelPreset } from '@/types/world'
import type { GlobalBehaviorLibrary } from '@/types/globalBehaviorLibrary'

export interface ProjectMeta {
  id: string
  name: string
  updatedAt: number
}

export interface LoadedProject {
  world: RennWorld
  assets: Map<string, Blob>
  /** MRU entity ids for EntitySearchPicker (not in world JSON). */
  entityWorkHistory?: string[]
}

/** Stable source identifier (when available) and display name of the world handed to Play. */
export interface PlayWorldIdentity {
  id: string | null
  name: string
  isDirty?: boolean
  repositoryWorldId?: string
}

export interface LoadedPlaySession extends LoadedProject {
  worldIdentity?: PlayWorldIdentity
}

export interface PersistenceAPI {
  listProjects(): Promise<ProjectMeta[]>
  loadProject(id: string): Promise<LoadedProject>
  saveProject(
    id: string,
    name: string,
    data: {
      world: RennWorld
      assets: Map<string, Blob>
      entityWorkHistory?: string[]
      /** Revision captured with the asset map before asynchronous save preparation. */
      assetWriteRevision?: number
    },
  ): Promise<void>
  deleteProject(id: string): Promise<void>
  exportProject(id: string): Promise<Blob>
  importProject(file: File): Promise<{ id: string }>
  /** Stash current world for `/play?session=1` (large worlds; not a substitute for Save). */
  savePlaySessionWorld(world: RennWorld, assets?: Map<string, Blob>, worldIdentity?: PlayWorldIdentity): Promise<void>
  loadPlaySessionWorld(): Promise<RennWorld | null>
  loadPlaySession(): Promise<LoadedPlaySession | null>
  // Global asset management
  saveAsset(assetId: string, blob: Blob, previewBlob?: Blob | null): Promise<void>
  deleteAsset(assetId: string): Promise<void>
  listAllAssets(): Promise<Array<{ assetId: string; type: string; size: number }>>
  loadAllAssets(): Promise<Map<string, Blob>>
  loadAssetPreview(assetId: string): Promise<Blob | null>
  /** Global 3D model / material / shape presets (not tied to a project). */
  listModelPresets(): Promise<ModelPreset[]>
  saveModelPreset(preset: ModelPreset): Promise<void>
  deleteModelPreset(id: string): Promise<void>
  /** Global Workspace library (IndexedDB, not exported with world zip). */
  loadGlobalBehaviorLibrary(): Promise<GlobalBehaviorLibrary>
  saveGlobalBehaviorLibrary(library: GlobalBehaviorLibrary): Promise<void>
}
