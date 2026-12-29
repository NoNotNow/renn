import { enforceGlobalCharacters, resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import {
  createContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  useMemo,
  type ChangeEvent,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
} from 'react'
import { createIndexedDbPersistence } from '@/persistence/indexedDb'
import type { RennWorld, Vec3, Rotation, CameraMode, EditorFreePose, ModelPreset } from '@/types/world'
import type { ProjectMeta } from '@/persistence/types'
import { sampleWorld } from '@/data/sampleWorld'
import SplashScreen from '@/components/SplashScreen'
import { uiLogger } from '@/utils/uiLogger'
import { sanitizeZipExportBasename } from '@/utils/assetExport'
import { collectReferencedAssetIds } from '@/utils/collectReferencedAssetIds'
import type { EditorSnapshot } from '@/editor/editorHistory'
import { useCameraState } from '@/hooks/useCameraState'
import { useEntityWorkHistory } from '@/hooks/useEntityWorkHistory'
import { useModelPresets } from '@/hooks/useModelPresets'
import { buildWorldToSave } from './getWorldToSave'
import {
  getShippedStageCodeIndex,
  resolveShippedStageCodeReferences,
} from '@/globalPipeline/browserStageCodeIndex'
import { applyStageCodeReferences } from '@/globalPipeline/stageCodeReference'
import {
  getLastProjectId,
  setLastProjectId,
  clearLastProjectId,
} from '@/persistence/lastProjectId'
import { usePersistedAssets } from '@/hooks/usePersistedAssets'
import { parseAgentDevBootstrapTarget } from '@/agent/agentDevBootstrapParams'
import { syncExampleWorldToDisk } from '@/agent/syncExampleWorldToDisk'
import { loadExampleWorldFromPublicBase } from '@/utils/loadExampleWorldFromPublicBase'
import {
  installAgentBuilderAuthoring,
  uninstallAgentBuilderAuthoring,
} from '@/agent/installAgentBuilderAuthoring'

const persistence = createIndexedDbPersistence()
const BASE_URL = import.meta.env.BASE_URL || '/'

/** Deep copy for reload baseline (document poses at last open/new/import). */
function cloneWorldDocument(world: RennWorld): RennWorld {
  return structuredClone(world)
}

interface CurrentProject {
  id: string | null
  name: string
  isDirty: boolean
  /** Example identity remains available in production even when repository sync is unavailable. */
  exampleWorldId?: string
  repositoryWorldId?: string
}

interface ProjectContextState {
  initialLoadPending: boolean
  currentProject: CurrentProject
  world: RennWorld
  assets: Map<string, Blob>
  entityWorkHistory: string[]
  projects: ProjectMeta[]
  version: number
  /** Increments when the entire document is replaced (new/load/import); use to reset undo. */
  documentEpoch: number
  cameraControl: 'free' | 'follow' | 'top' | 'front' | 'right'
  cameraTarget: string
  cameraMode: CameraMode
  cameraTargetVerticalAngle: number
  fluidOrbitSpeed: number
  fluidOrbitDirection: 1 | -1
  fluidOrbitHeight: number
  fluidOrbitDistance: number
  cameraTargetLag: number
  cameraPositionLag: number
  /** Live Builder free-fly pose for merge on save; synced from SceneView while navigating. */
  editorFreePoseRef: MutableRefObject<EditorFreePose | null>
  /** Global model presets (IndexedDB, shared across projects). */
  modelPresets: ModelPreset[]
}

interface ProjectContextActions {
  // Project operations
  newProject: () => void
  loadProject: (id: string, options?: { silent?: boolean }) => Promise<boolean>
  /** Restore last-open document and rebuild scene (saved → IndexedDB; example/unsaved → open baseline). */
  reloadWorld: () => Promise<boolean>
  saveProject: () => Promise<boolean>
  saveProjectAs: (name: string) => Promise<boolean>
  saveToProject: (id: string) => Promise<boolean>
  deleteProject: (id: string) => Promise<void>
  refreshProjects: () => void
  
  // World editing (marks dirty)
  updateWorld: (updater: (prev: RennWorld) => RennWorld) => void
  updateAssets: (updater: (prev: Map<string, Blob>) => Map<string, Blob>) => void
  /** Full scene reload (e.g. after undo/redo restores document). */
  bumpVersion: () => void
  /** Replace world + assets from snapshot, mark dirty; optionally bump scene version. */
  applyEditorSnapshot: (snapshot: EditorSnapshot, options?: { reloadScene?: boolean }) => void
  
  // State sync
  syncPosesFromScene: (poses: Map<string, { position: Vec3; rotation: Rotation; scale?: Vec3 }>) => void
  /** Updates only worldRef (no re-render). Use before save so save uses latest poses; flush state after save. */
  syncPosesToRefOnly: (poses: Map<string, { position: Vec3; rotation: Rotation; scale?: Vec3 }>) => void
  
  // Export/Import
  exportProject: () => void
  copyWorldToClipboard: () => void
  importProject: () => void
  onFileChange: (e: ChangeEvent<HTMLInputElement>) => void
  fileInputRef: RefObject<HTMLInputElement>
  
  // Example Worlds
  loadExampleWorld: (world: RennWorld, name: string, assets?: Map<string, Blob>, options?: { syncToRepository?: boolean }) => void
  
  // Play mode
  handlePlay: () => void
  
  // Camera state
  setCameraControl: (control: 'free' | 'follow' | 'top' | 'front' | 'right') => void
  setCameraTarget: (target: string) => void
  setCameraMode: (mode: CameraMode | ((prev: CameraMode) => CameraMode)) => void
  setCameraTargetVerticalAngle: (degrees: number) => void
  setFluidOrbitSpeed: (degreesPerSecond: number) => void
  setFluidOrbitDirection: (direction: 1 | -1) => void
  setFluidOrbitHeight: (height: number) => void
  setFluidOrbitDistance: (distance: number) => void
  setCameraTargetLag: (lag: number) => void
  setCameraPositionLag: (lag: number) => void

  refreshModelPresets: () => Promise<void>
  saveModelPreset: (preset: ModelPreset) => Promise<void>
  deleteModelPreset: (id: string) => Promise<void>
  applyModelPresetToEntities: (entityIds: string[], preset: ModelPreset) => void

  /** MRU entity ids for EntitySearchPicker (persisted per project). */
  entityWorkHistory: string[]
  recordEntityWorkHistory: (entityId: string) => void
}

type ProjectContextValue = ProjectContextState & ProjectContextActions

const ProjectContext = createContext<ProjectContextValue | null>(null)

export function ProjectProvider({ children }: { children: ReactNode }) {
  const [currentProject, setCurrentProject] = useState<CurrentProject>({
    id: null,
    name: 'Untitled',
    isDirty: false,
  })
  
  const [world, setWorld] = useState<RennWorld>(sampleWorld)
  // worldRef mirrors world state synchronously so save functions never read a stale closure value
  const worldRef = useRef<RennWorld>(sampleWorld)
  /** World document at last new/load/example/import — used by Project → Reload for unsaved sessions. */
  const worldReloadBaselineRef = useRef<RennWorld | null>(null)
  const captureWorldReloadBaseline = useCallback((w: RennWorld) => {
    worldReloadBaselineRef.current = cloneWorldDocument(w)
  }, [])
  const worldRevisionRef = useRef(0)
  const repositorySavePendingRef = useRef(false)
  const markProjectDirty = useCallback(() => {
    worldRevisionRef.current += 1
    setCurrentProject((prev) => ({ ...prev, isDirty: true }))
  }, [])
  const { assets, setAssets, updateAssets } = usePersistedAssets(persistence, markProjectDirty)
  const {
    entityWorkHistory,
    entityWorkHistoryRef,
    recordEntityWorkHistory,
    replaceFromLoaded: replaceEntityWorkHistoryFromLoaded,
    reset: resetEntityWorkHistory,
    pruneToValidEntities: pruneEntityWorkHistoryToValidEntities,
  } = useEntityWorkHistory({ onDirty: markProjectDirty })
  const [projects, setProjects] = useState<ProjectMeta[]>([])
  const [version, setVersion] = useState(0)
  const [documentEpoch, setDocumentEpoch] = useState(0)
  const [initialLoadPending, setInitialLoadPending] = useState(true)
  const editorFreePoseRef = useRef<EditorFreePose | null>(null)

  const {
    cameraState,
    cameraStateRef,
    setCameraControl,
    setCameraTarget,
    setCameraMode,
    setCameraTargetVerticalAngle,
    setFluidOrbitSpeed,
    setFluidOrbitDirection,
    setFluidOrbitHeight,
    setFluidOrbitDistance,
    setCameraTargetLag,
    setCameraPositionLag,
    resetFromWorld: resetCameraFromWorld,
  } = useCameraState(sampleWorld, 'ball')

  const fileInputRef = useRef<HTMLInputElement>(null)

  const refreshProjects = useCallback(() => {
    uiLogger.click('Builder', 'Refresh project list')
    persistence.listProjects().then(setProjects).catch(console.error)
  }, [])
  
  const newProject = useCallback(() => {
    uiLogger.click('Builder', 'New project')
    worldRevisionRef.current += 1
    worldRef.current = sampleWorld
    setWorld(sampleWorld)
    // Assets remain global - don't clear them when creating new project
    setCurrentProject({
      id: null,
      name: 'Untitled',
      isDirty: false,
    })
    editorFreePoseRef.current = null
    resetEntityWorkHistory()
    resetCameraFromWorld(sampleWorld)
    captureWorldReloadBaseline(sampleWorld)
    setVersion((v) => v + 1)
    setDocumentEpoch((e) => e + 1)
    clearLastProjectId()
  }, [resetCameraFromWorld, resetEntityWorkHistory, captureWorldReloadBaseline])
  
  const loadProject = useCallback(async (id: string, options?: { silent?: boolean }): Promise<boolean> => {
    try {
      uiLogger.select('Builder', 'Open project', { projectId: id })
      const { world: rawWorld, assets: loadedAssets, entityWorkHistory: loadedHistory } =
        await persistence.loadProject(id)
      // Reader tolerance: worlds saved with stage code references resolve against the shipped library
      // (embedded stage code — all legacy saves — loads unchanged, without a library fetch).
      const w = await resolveShippedStageCodeReferences(rawWorld)
      // Get project meta inline instead of depending on projects array
      const allProjects = await persistence.listProjects()
      const projectMeta = allProjects.find((p) => p.id === id)
      
      worldRevisionRef.current += 1
      worldRef.current = w
      setWorld(w)
      // Merge loaded project assets into global asset map so models/textures are available
      setAssets((prev) => {
        if (!loadedAssets || loadedAssets.size === 0) return prev
        const next = new Map(prev)
        for (const [assetId, blob] of loadedAssets) {
          next.set(assetId, blob)
        }
        return next
      })
      const validIds = new Set(w.entities.map((e) => e.id))
      replaceEntityWorkHistoryFromLoaded(loadedHistory, validIds)
      setCurrentProject({
        id,
        name: projectMeta?.name ?? `Project ${id}`,
        isDirty: false,
      })
      resetCameraFromWorld(w)
      editorFreePoseRef.current = w.world.camera?.editorFreePose ?? null
      captureWorldReloadBaseline(w)
      setVersion((v) => v + 1)
      setDocumentEpoch((e) => e + 1)
      setLastProjectId(id)
      return true
    } catch (err) {
      console.error('Failed to open project:', err)
      if (!options?.silent) {
        alert(`Failed to open project: ${err instanceof Error ? err.message : String(err)}`)
      }
      return false
    }
  }, [resetCameraFromWorld, replaceEntityWorkHistoryFromLoaded, setAssets, captureWorldReloadBaseline])

  const loadExampleWorld = useCallback((world: RennWorld, name: string, assets?: Map<string, Blob>, options?: { syncToRepository?: boolean }) => {
    world = resolveGlobalCharacters(world)
    uiLogger.select('Builder', 'Open example world', { worldName: name })
    worldRevisionRef.current += 1
    worldRef.current = world
    setWorld(world)
    resetCameraFromWorld(world)
    editorFreePoseRef.current = world.world.camera?.editorFreePose ?? null
    setAssets(assets ? new Map(assets) : new Map())
    resetEntityWorkHistory()
    setCurrentProject({
      id: null,
      name,
      isDirty: false,
      exampleWorldId: name,
      ...(import.meta.env.DEV && options?.syncToRepository ? { repositoryWorldId: name } : {}),
    })
    clearLastProjectId()
    captureWorldReloadBaseline(world)
    setVersion((v) => v + 1)
    setDocumentEpoch((e) => e + 1)
  }, [resetCameraFromWorld, resetEntityWorkHistory, setAssets, captureWorldReloadBaseline])

  const reloadWorld = useCallback(async (): Promise<boolean> => {
    uiLogger.click('Builder', 'Reload world')
    if (currentProject.isDirty && !confirm('Discard unsaved changes and reload the world?')) {
      return false
    }
    if (currentProject.repositoryWorldId) {
      try {
        const { world, assets } = await loadExampleWorldFromPublicBase(BASE_URL, currentProject.repositoryWorldId)
        loadExampleWorld(world, currentProject.repositoryWorldId, assets, { syncToRepository: true })
        return true
      } catch (err) {
        console.error('Failed to reload repository world:', err)
        alert(`Failed to reload repository world: ${err instanceof Error ? err.message : String(err)}`)
        return false
      }
    }
    if (currentProject.id) {
      return loadProject(currentProject.id)
    }
    const baseline = worldReloadBaselineRef.current
    if (!baseline) return false
    const w = cloneWorldDocument(baseline)
    worldRef.current = w
    setWorld(w)
    resetCameraFromWorld(w)
    editorFreePoseRef.current = w.world.camera?.editorFreePose ?? null
    resetEntityWorkHistory()
    setCurrentProject((prev) => ({ ...prev, isDirty: false }))
    setVersion((v) => v + 1)
    setDocumentEpoch((e) => e + 1)
    return true
  }, [
    currentProject.id,
    currentProject.isDirty,
    currentProject.repositoryWorldId,
    loadProject,
    loadExampleWorld,
    resetCameraFromWorld,
    resetEntityWorkHistory,
  ])

  // Load world on initialization: reopen last saved project when possible.
  useEffect(() => {
    let cancelled = false

    void (async () => {
      if (import.meta.env.DEV && typeof window !== 'undefined') {
        try {
          if (parseAgentDevBootstrapTarget(new URLSearchParams(window.location.search))) {
            if (!cancelled) setInitialLoadPending(false)
            return
          }
        } catch {
          // invalid query — fall through to normal init
        }
      }

      refreshProjects()

      const lastId = getLastProjectId()
      if (lastId) {
        const restored = await loadProject(lastId, { silent: true })
        if (restored) {
          if (!cancelled) setInitialLoadPending(false)
          return
        }
        clearLastProjectId()
      }

      if (!cancelled) {
        newProject()
        setInitialLoadPending(false)
      }
    })()

    return () => { cancelled = true }
  }, [refreshProjects, newProject, loadProject])

  /** World to persist: current worldRef with camera state (control, target, mode) merged in. */
  const getWorldToSave = useCallback(
    (): RennWorld =>
      buildWorldToSave(worldRef.current, cameraStateRef.current, editorFreePoseRef.current),
    [cameraStateRef],
  )

  /**
   * World to persist, with stage code that byte-matches a shipped library entry stored as a reference
   * (custom / modified stage code still embeds in full; loaders accept both forms).
   */
  const getWorldToSaveCompact = useCallback(async (): Promise<RennWorld> => {
    const index = await getShippedStageCodeIndex()
    return applyStageCodeReferences(getWorldToSave(), index)
  }, [getWorldToSave])

  const saveProject = useCallback(async (): Promise<boolean> => {
    const repositoryWorldId = currentProject.repositoryWorldId
    if (import.meta.env.DEV && repositoryWorldId) {
      if (repositorySavePendingRef.current) return false
      repositorySavePendingRef.current = true
      const revision = worldRevisionRef.current
      const worldToSave = getWorldToSave()
      try {
        const compact = applyStageCodeReferences(worldToSave, await getShippedStageCodeIndex())
        await syncExampleWorldToDisk(repositoryWorldId, compact, assets)
        if (worldRevisionRef.current === revision) {
          setCurrentProject((prev) => prev.repositoryWorldId === repositoryWorldId ? { ...prev, isDirty: false } : prev)
        }
        return true
      } catch (err) {
        console.error('Failed to save repository world:', err)
        alert(`Failed to save repository world: ${err instanceof Error ? err.message : String(err)}`)
        return false
      } finally {
        repositorySavePendingRef.current = false
      }
    }
    try {
      const id = currentProject.id ?? `proj_${Date.now()}`
      // Generate name dynamically to avoid dependency on projects.length
      const name = currentProject.name === 'Untitled'
        ? `World ${Date.now()}`
        : currentProject.name

      const assetsSize = assets.size
      let totalBlobBytes = 0
      for (const blob of assets.values()) {
        totalBlobBytes += blob?.size ?? 0
      }
      if (import.meta.env.DEV) console.log('[Save] Starting save', { projectId: id, projectName: name, assetsCount: assetsSize, totalBlobBytes })

      uiLogger.click('Builder', 'Save project', { projectId: id, projectName: name })
      await persistence.saveProject(id, name, {
        world: await getWorldToSaveCompact(),
        assets,
        entityWorkHistory: entityWorkHistoryRef.current,
      })

      setCurrentProject({
        id,
        name,
        isDirty: false,
      })
      setLastProjectId(id)
      refreshProjects()
      return true
    } catch (err) {
      const e = err as Error & { code?: number }
      console.error('Failed to save project:', err)
      console.error('[Save] Error details', {
        name: e?.name,
        message: e?.message,
        code: e?.code,
        stack: e?.stack,
        toString: err != null ? String(err) : undefined,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
      })
      alert('Failed to save project')
      return false
    }
  }, [currentProject, assets, refreshProjects, getWorldToSaveCompact, getWorldToSave, entityWorkHistoryRef])

  const saveToProject = useCallback(async (id: string): Promise<boolean> => {
    try {
      const allProjects = await persistence.listProjects()
      const meta = allProjects.find((p) => p.id === id)
      const name = meta?.name ?? `Project ${id}`
      uiLogger.click('Builder', 'Save to existing project', { projectId: id, projectName: name })
      await persistence.saveProject(id, name, {
        world: await getWorldToSaveCompact(),
        assets,
        entityWorkHistory: entityWorkHistoryRef.current,
      })
      setCurrentProject({ id, name, isDirty: false })
      setLastProjectId(id)
      refreshProjects()
      return true
    } catch (err) {
      console.error('Failed to save to project:', err)
      alert('Failed to save to project')
      return false
    }
  }, [assets, refreshProjects, getWorldToSaveCompact, entityWorkHistoryRef])

  const saveProjectAs = useCallback(async (name: string): Promise<boolean> => {
    try {
      const id = `proj_${Date.now()}`
      uiLogger.click('Builder', 'Save as new project', { projectId: id, projectName: name })
      await persistence.saveProject(id, name, {
        world: await getWorldToSaveCompact(),
        assets,
        entityWorkHistory: entityWorkHistoryRef.current,
      })
      
      setCurrentProject({
        id,
        name,
        isDirty: false,
      })
      setLastProjectId(id)
      refreshProjects()
      return true
    } catch (err) {
      console.error('Failed to save project:', err)
      alert('Failed to save project')
      return false
    }
  }, [assets, refreshProjects, getWorldToSaveCompact, entityWorkHistoryRef])

  const deleteProject = useCallback(async (id: string) => {
    if (!confirm('Delete this project?')) return
    
    try {
      uiLogger.delete('Builder', 'Delete project', { projectId: id })
      await persistence.deleteProject(id)
      
      if (currentProject.id === id) {
        newProject()
      }
      refreshProjects()
    } catch (err) {
      console.error('Failed to delete project:', err)
      alert('Failed to delete project')
    }
  }, [currentProject.id, newProject, refreshProjects])
  
  const bumpVersion = useCallback(() => {
    setVersion((v) => v + 1)
  }, [])

  const applyEditorSnapshot = useCallback((snapshot: EditorSnapshot, options?: { reloadScene?: boolean }) => {
    worldRef.current = snapshot.world
    setWorld(snapshot.world)
    setAssets(new Map(snapshot.assets))
    editorFreePoseRef.current = snapshot.world.world.camera?.editorFreePose ?? null
    markProjectDirty()
    if (options?.reloadScene !== false) {
      setVersion((v) => v + 1)
    }
  }, [setAssets, markProjectDirty])

  const updateWorld = useCallback((updater: (prev: RennWorld) => RennWorld) => {
    const next = enforceGlobalCharacters(worldRef.current, updater(worldRef.current))
    worldRef.current = next
    setWorld(next)
    const validIds = new Set(next.entities.map((e) => e.id))
    pruneEntityWorkHistoryToValidEntities(validIds)
    markProjectDirty()
  }, [pruneEntityWorkHistoryToValidEntities, markProjectDirty])

  const {
    modelPresets,
    refreshModelPresets,
    saveModelPreset,
    deleteModelPreset,
    applyModelPresetToEntities,
  } = useModelPresets(persistence, updateWorld)

  // Initial preset load runs after the project bootstrap to avoid blocking the splash screen.
  useEffect(() => {
    if (initialLoadPending) return
    refreshModelPresets().catch(console.error)
  }, [initialLoadPending, refreshModelPresets])

  
  const mergePosesIntoWorld = useCallback((poses: Map<string, { position: Vec3; rotation: Rotation; scale?: Vec3 }>): RennWorld => ({
    ...worldRef.current,
    entities: worldRef.current.entities.map((e) => {
      const pose = poses.get(e.id)
      if (!pose) return e
      return {
        ...e,
        position: pose.position,
        rotation: pose.rotation,
        ...(pose.scale !== undefined && !e.characterRef ? { scale: pose.scale } : {}),
      }
    }),
  }), [])

  const syncPosesToRefOnly = useCallback((poses: Map<string, { position: Vec3; rotation: Rotation; scale?: Vec3 }>) => {
    worldRef.current = mergePosesIntoWorld(poses)
  }, [mergePosesIntoWorld])

  const syncPosesFromScene = useCallback((poses: Map<string, { position: Vec3; rotation: Rotation; scale?: Vec3 }>) => {
    const merged = mergePosesIntoWorld(poses)
    worldRef.current = merged
    setWorld(merged)
  }, [mergePosesIntoWorld])
  
  const exportProject = useCallback(() => {
    const id = currentProject.id
    uiLogger.click('Builder', 'Export/Download project', { 
      projectId: id ?? 'unsaved', 
      format: id ? 'zip' : 'json' 
    })
    
    if (!id) {
      const blob = new Blob([JSON.stringify(world, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = 'world.json'
      a.click()
      return
    }
    
    persistence.exportProject(id).then((blob) => {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      const base = sanitizeZipExportBasename(currentProject.name, `world-${id}`)
      a.download = `${base}.zip`
      a.click()
    }).catch((err) => {
      console.error('Failed to export project:', err)
      alert('Failed to export project')
    })
  }, [currentProject.id, currentProject.name, world])
  
  const copyWorldToClipboard = useCallback(() => {
    uiLogger.click('Builder', 'Copy world to clipboard', { projectId: currentProject.id ?? 'unsaved' })
    const json = JSON.stringify(world, null, 2)
    navigator.clipboard.writeText(json).catch(() => {
      alert('Failed to copy to clipboard')
    })
  }, [world, currentProject.id])

  const importProject = useCallback(() => {
    uiLogger.click('Builder', 'Import/Upload project - open file dialog')
    fileInputRef.current?.click()
  }, [])
  
  const onFileChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    
    const isZip = file.name.toLowerCase().endsWith('.zip')
    uiLogger.upload('Builder', 'Import project file', { 
      fileName: file.name, 
      fileType: isZip ? 'zip' : 'json', 
      fileSize: file.size 
    })
    
    if (isZip) {
      persistence.importProject(file).then(({ id }) => {
        refreshProjects()
        void loadProject(id)
      }).catch((err) => {
        console.error('Failed to import project:', err)
        alert('Failed to import project')
      })
    } else {
      const reader = new FileReader()
      reader.onload = () => {
        try {
          const w = resolveGlobalCharacters(JSON.parse(reader.result as string) as RennWorld)
          worldRevisionRef.current += 1
          worldRef.current = w
          setWorld(w)
          resetCameraFromWorld(w)
          editorFreePoseRef.current = w.world.camera?.editorFreePose ?? null
          setAssets(new Map())
          resetEntityWorkHistory()
          captureWorldReloadBaseline(w)
          setCurrentProject({
            id: null,
            name: 'Untitled',
            isDirty: false,
          })
          clearLastProjectId()
          setVersion((v) => v + 1)
          setDocumentEpoch((e) => e + 1)
        } catch {
          alert('Invalid JSON')
        }
      }
      reader.readAsText(file)
    }
    e.target.value = ''
  }, [refreshProjects, loadProject, resetCameraFromWorld, resetEntityWorkHistory, setAssets, captureWorldReloadBaseline])
  
  const handlePlay = useCallback(() => {
    uiLogger.click('Builder', 'Play - navigate to play mode')
    const worldToPlay = getWorldToSave()
    const referenced = collectReferencedAssetIds({ ...worldToPlay, assets: {} })
    const playAssets = new Map([...assets].filter(([id]) => referenced.has(id)))
    const worldIdentity = {
      id: currentProject.id
        ? `project:${currentProject.id}`
        : currentProject.exampleWorldId ? `example:${currentProject.exampleWorldId}` : null,
      name: currentProject.name,
    }
    persistence
      .savePlaySessionWorld(worldToPlay, playAssets, worldIdentity)
      .then(() => {
        window.location.href = `${BASE_URL}play?session=1`
      })
      .catch((err) => {
        console.error('Failed to start play mode:', err)
        alert('Could not start play mode. Please try again.')
      })
  }, [getWorldToSave, assets, currentProject.id, currentProject.exampleWorldId, currentProject.name])
  
  // Memoize context value to prevent unnecessary re-renders
  const value: ProjectContextValue = useMemo(() => ({
    // State
    initialLoadPending,
    currentProject,
    world,
    assets,
    entityWorkHistory,
    projects,
    version,
    documentEpoch,
    cameraControl: cameraState.control,
    cameraTarget: cameraState.target,
    cameraMode: cameraState.mode,
    cameraTargetVerticalAngle: cameraState.targetVerticalAngle,
    fluidOrbitSpeed: cameraState.fluidOrbitSpeed,
    fluidOrbitDirection: cameraState.fluidOrbitDirection,
    fluidOrbitHeight: cameraState.fluidOrbitHeight,
    fluidOrbitDistance: cameraState.fluidOrbitDistance,
    cameraTargetLag: cameraState.cameraTargetLag,
    cameraPositionLag: cameraState.cameraPositionLag,
    editorFreePoseRef,
    modelPresets,
    
    // Actions
    newProject,
    loadProject,
    reloadWorld,
    saveProject,
    saveProjectAs,
    saveToProject,
    deleteProject,
    refreshProjects,
    updateWorld,
    updateAssets,
    bumpVersion,
    applyEditorSnapshot,
    syncPosesFromScene,
    syncPosesToRefOnly,
    exportProject,
    copyWorldToClipboard,
    importProject,
    onFileChange,
    fileInputRef,
    loadExampleWorld,
    handlePlay,
    setCameraControl,
    setCameraTarget,
    setCameraMode,
    setCameraTargetVerticalAngle,
    setFluidOrbitSpeed,
    setFluidOrbitDirection,
    setFluidOrbitHeight,
    setFluidOrbitDistance,
    setCameraTargetLag,
    setCameraPositionLag,
    refreshModelPresets,
    saveModelPreset,
    deleteModelPreset,
    applyModelPresetToEntities,
    recordEntityWorkHistory,
  }), [
    initialLoadPending,
    currentProject,
    world,
    assets,
    entityWorkHistory,
    projects,
    version,
    documentEpoch,
    cameraState.control,
    cameraState.target,
    cameraState.mode,
    cameraState.targetVerticalAngle,
    cameraState.fluidOrbitSpeed,
    cameraState.fluidOrbitDirection,
    cameraState.fluidOrbitHeight,
    cameraState.fluidOrbitDistance,
    cameraState.cameraTargetLag,
    cameraState.cameraPositionLag,
    editorFreePoseRef,
    modelPresets,
    newProject,
    loadProject,
    reloadWorld,
    saveProject,
    saveProjectAs,
    saveToProject,
    deleteProject,
    refreshProjects,
    updateWorld,
    updateAssets,
    bumpVersion,
    applyEditorSnapshot,
    syncPosesFromScene,
    syncPosesToRefOnly,
    exportProject,
    copyWorldToClipboard,
    importProject,
    onFileChange,
    fileInputRef,
    loadExampleWorld,
    handlePlay,
    setCameraControl,
    setCameraTarget,
    setCameraMode,
    setCameraTargetVerticalAngle,
    setFluidOrbitSpeed,
    setFluidOrbitDirection,
    setFluidOrbitHeight,
    setFluidOrbitDistance,
    setCameraTargetLag,
    setCameraPositionLag,
    refreshModelPresets,
    saveModelPreset,
    deleteModelPreset,
    applyModelPresetToEntities,
    recordEntityWorkHistory,
  ])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    installAgentBuilderAuthoring({
      persistence,
      loadExampleWorld,
      loadProject,
      saveProject,
      saveProjectAs,
      updateWorld,
      getCurrentProjectName: () => currentProject.name,
      getCurrentWorld: () => worldRef.current,
    })
    return () => uninstallAgentBuilderAuthoring()
  }, [loadExampleWorld, loadProject, saveProject, saveProjectAs, updateWorld, currentProject.name])
  
  return (
    <ProjectContext.Provider value={value}>
      {initialLoadPending ? <SplashScreen /> : children}
    </ProjectContext.Provider>
  )
}

export { ProjectContext }
