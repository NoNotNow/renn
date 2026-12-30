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
import { captureAssetWriteRevision } from '@/persistence/assetWriteRevision'
import type { RennWorld, Vec3, Rotation, CameraMode, EditorFreePose, ModelPreset } from '@/types/world'
import type { ProjectMeta } from '@/persistence/types'
import { sampleWorld } from '@/data/sampleWorld'
import SplashScreen from '@/components/SplashScreen'
import { uiLogger } from '@/utils/uiLogger'
import { sanitizeZipExportBasename } from '@/utils/assetExport'
import { generateProjectId } from '@/utils/idGenerator'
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
  setLastProjectId,
  clearLastProjectId,
  forgetRecentProject,
  recordRecentExample,
} from '@/persistence/lastProjectId'
import { usePersistedAssets } from '@/hooks/usePersistedAssets'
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

/** Source-specific policies for replacing the entire open document. */
type DocumentSource =
  | { kind: 'new' | 'json' | 'baseline' }
  | { kind: 'loaded'; id: string; name: string; assets: Map<string, Blob>; history?: string[] }
  | { kind: 'example'; name: string; assets?: Map<string, Blob>; syncToRepository?: boolean }
  | { kind: 'session'; project: CurrentProject; assets: Map<string, Blob> }

type DocumentOpenRequest = { id: number; revision: number }

type SaveDestination =
  | { kind: 'current' | 'new'; id: string; name: string }
  | { kind: 'existing'; id: string }
  | { kind: 'repository'; id: string }

interface ProjectContextState {
  initialLoadPending: boolean
  currentProject: CurrentProject
  world: RennWorld
  assets: Map<string, Blob>
  entityWorkHistory: string[]
  projects: ProjectMeta[]
  projectsLoading: boolean
  projectListError: boolean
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
  resumePlaySession: () => Promise<boolean>
  /** Restore last-open document and rebuild scene (saved → IndexedDB; example/unsaved → open baseline). */
  reloadWorld: () => Promise<boolean>
  saveProject: () => Promise<boolean>
  saveProjectAs: (name: string) => Promise<boolean>
  saveToProject: (id: string) => Promise<boolean>
  deleteProject: (id: string) => Promise<void>
  refreshProjects: () => void
  
  // World editing (marks dirty)
  updateWorld: (updater: (prev: RennWorld) => RennWorld) => void
  /** Read the latest document, including writes made before the next React render. */
  getCurrentWorld: () => RennWorld
  updateAssets: (updater: (prev: Map<string, Blob>) => Map<string, Blob>) => void
  /** Full scene reload (e.g. after undo/redo restores document). */
  bumpVersion: () => void
  /** Replace world + assets from snapshot, mark dirty; optionally bump scene version. */
  applyEditorSnapshot: (snapshot: EditorSnapshot, options?: { reloadScene?: boolean }) => void
  
  // State sync
  syncPosesFromScene: (poses: Map<string, { position: Vec3; rotation: Rotation; scale?: Vec3 }>) => void
  
  // Export/Import
  exportProject: () => void
  copyWorldToClipboard: () => void
  importProject: () => void
  onFileChange: (e: ChangeEvent<HTMLInputElement>) => void
  fileInputRef: RefObject<HTMLInputElement>
  
  // Example Worlds
  loadExampleWorld: (world: RennWorld, name: string, assets?: Map<string, Blob>, options?: { syncToRepository?: boolean; recordRecent?: boolean }) => void
  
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
  const [currentProject, setCurrentProjectState] = useState<CurrentProject>({
    id: null,
    name: 'Untitled',
    isDirty: false,
  })
  
  const currentProjectRef = useRef(currentProject)
  const setCurrentProject = useCallback((next: CurrentProject | ((prev: CurrentProject) => CurrentProject)) => {
    currentProjectRef.current = typeof next === 'function' ? next(currentProjectRef.current) : next
    setCurrentProjectState(currentProjectRef.current)
  }, [])

  const [world, setWorld] = useState<RennWorld>(sampleWorld)
  // worldRef mirrors world state synchronously so save functions never read a stale closure value
  const worldRef = useRef<RennWorld>(sampleWorld)
  const getCurrentWorld = useCallback(() => worldRef.current, [])
  /** World document at last new/load/example/import — used by Project → Reload for unsaved sessions. */
  const worldReloadBaselineRef = useRef<RennWorld | null>(null)
  const captureWorldReloadBaseline = useCallback((w: RennWorld) => {
    worldReloadBaselineRef.current = cloneWorldDocument(w)
  }, [])
  const worldRevisionRef = useRef(0)
  const documentEpochRef = useRef(0)
  // Opening a document can span several awaits. Only the latest open request
  // may replace the document, including when a new/example document is opened.
  const documentOpenRequestRef = useRef(0)
  const saveRequestIdRef = useRef(0)
  const saveTailRef = useRef<Promise<unknown>>(Promise.resolve())
  const repositorySavePendingRef = useRef(false)
  const beginDocumentOpen = useCallback((): DocumentOpenRequest => ({
    id: ++documentOpenRequestRef.current,
    revision: worldRevisionRef.current,
  }), [])
  const isCurrentDocumentOpen = useCallback((request: DocumentOpenRequest) =>
    request.id === documentOpenRequestRef.current && request.revision === worldRevisionRef.current, [])
  const canCompleteDocumentOpen = useCallback((request: DocumentOpenRequest, silent = false) => {
    if (isCurrentDocumentOpen(request)) return true
    if (!silent && request.id === documentOpenRequestRef.current) {
      alert('The current world changed while opening. Open it again to discard the changes.')
    }
    return false
  }, [isCurrentDocumentOpen])
  const markProjectDirty = useCallback(() => {
    worldRevisionRef.current += 1
    setCurrentProject((prev) => ({ ...prev, isDirty: true }))
  }, [setCurrentProject])
  const { assets, assetsRef, setAssets, updateAssets } = usePersistedAssets(persistence, markProjectDirty)
  const {
    entityWorkHistory,
    entityWorkHistoryRef,
    recordEntityWorkHistory,
    replaceFromLoaded: replaceEntityWorkHistoryFromLoaded,
    reset: resetEntityWorkHistory,
    pruneToValidEntities: pruneEntityWorkHistoryToValidEntities,
  } = useEntityWorkHistory({ onDirty: markProjectDirty })
  const [projects, setProjects] = useState<ProjectMeta[]>([])
  const [projectsLoading, setProjectsLoading] = useState(true)
  const [projectListError, setProjectListError] = useState(false)
  const projectListRequestRef = useRef(0)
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

  const refreshProjects = useCallback(async () => {
    uiLogger.click('Builder', 'Refresh project list')
    const request = ++projectListRequestRef.current
    setProjectsLoading(true)
    try {
      const list = await persistence.listProjects()
      if (request === projectListRequestRef.current) {
        setProjects(list)
        setProjectListError(false)
      }
    } catch (error) {
      console.error('Failed to list projects:', error)
      if (request === projectListRequestRef.current) setProjectListError(true)
    } finally {
      if (request === projectListRequestRef.current) setProjectsLoading(false)
    }
  }, [])
  
  const replaceDocument = useCallback((w: RennWorld, source: DocumentSource) => {
    documentOpenRequestRef.current += 1
    documentEpochRef.current += 1
    worldRevisionRef.current += 1
    worldRef.current = w
    setWorld(w)
    resetCameraFromWorld(w)
    editorFreePoseRef.current = source.kind === 'new' ? null : w.world.camera?.editorFreePose ?? null

    switch (source.kind) {
      case 'loaded':
        // Loaded project assets join the existing global asset map.
        setAssets((prev) => {
          if (!source.assets || source.assets.size === 0) return prev
          const next = new Map(prev)
          for (const [assetId, blob] of source.assets) {
            next.set(assetId, blob)
          }
          return next
        })
        replaceEntityWorkHistoryFromLoaded(source.history, new Set(w.entities.map((e) => e.id)))
        setCurrentProject({ id: source.id, name: source.name, isDirty: false })
        break
      case 'example':
        setAssets(new Map(source.assets))
        resetEntityWorkHistory()
        setCurrentProject({
          id: null,
          name: source.name,
          isDirty: false,
          exampleWorldId: source.name,
          ...(import.meta.env.DEV && source.syncToRepository ? { repositoryWorldId: source.name } : {}),
        })
        break
      case 'session':
        setAssets((prev) => new Map([...prev, ...source.assets]))
        resetEntityWorkHistory()
        setCurrentProject(source.project)
        break
      case 'json':
      case 'new':
        // Only JSON import clears the assets; a new project preserves them.
        if (source.kind === 'json') setAssets(new Map())
        resetEntityWorkHistory()
        setCurrentProject({ id: null, name: 'Untitled', isDirty: false })
        break
      case 'baseline':
        resetEntityWorkHistory()
        setCurrentProject((prev) => ({ ...prev, isDirty: false }))
        break
    }

    if (source.kind !== 'baseline') captureWorldReloadBaseline(w)
    setVersion((v) => v + 1)
    setDocumentEpoch(documentEpochRef.current)
    if (source.kind === 'loaded') setLastProjectId(source.id)
    else if (source.kind === 'session' && source.project.id) setLastProjectId(source.project.id)
    else if (source.kind !== 'baseline') clearLastProjectId()
  }, [resetCameraFromWorld, setAssets, replaceEntityWorkHistoryFromLoaded, resetEntityWorkHistory, captureWorldReloadBaseline, setCurrentProject])

  const newProject = useCallback(() => {
    uiLogger.click('Builder', 'New project')
    replaceDocument(sampleWorld, { kind: 'new' })
  }, [replaceDocument])

  const loadProjectForRequest = useCallback(async (
    id: string, request: DocumentOpenRequest, options?: { silent?: boolean },
  ): Promise<boolean> => {
    try {
      uiLogger.select('Builder', 'Open project', { projectId: id })
      const { world: rawWorld, assets: loadedAssets, entityWorkHistory: loadedHistory } =
        await persistence.loadProject(id)
      if (!canCompleteDocumentOpen(request, options?.silent)) return false
      // Reader tolerance: worlds saved with stage code references resolve against the shipped library
      // (embedded stage code — all legacy saves — loads unchanged, without a library fetch).
      const w = await resolveShippedStageCodeReferences(rawWorld)
      if (!canCompleteDocumentOpen(request, options?.silent)) return false
      // Get project meta inline instead of depending on projects array
      const allProjects = await persistence.listProjects()
      if (!canCompleteDocumentOpen(request, options?.silent)) return false
      const projectMeta = allProjects.find((p) => p.id === id)
      
      replaceDocument(w, {
        kind: 'loaded',
        id,
        name: projectMeta?.name ?? `Project ${id}`,
        assets: loadedAssets,
        history: loadedHistory,
      })
      return true
    } catch (err) {
      if (!isCurrentDocumentOpen(request)) return false
      console.error('Failed to open project:', err)
      if (!options?.silent) {
        alert(`Failed to open project: ${err instanceof Error ? err.message : String(err)}`)
      }
      return false
    }
  }, [replaceDocument, canCompleteDocumentOpen, isCurrentDocumentOpen])

  const loadProject = useCallback((id: string, options?: { silent?: boolean }): Promise<boolean> => {
    const request = beginDocumentOpen()
    return loadProjectForRequest(id, request, options)
  }, [beginDocumentOpen, loadProjectForRequest])

  /** Restore the document handed to Play when the user explicitly returns to Builder. */
  const resumePlaySession = useCallback(async (): Promise<boolean> => {
    const request = beginDocumentOpen()
    try {
      const session = await persistence.loadPlaySession()
      if (!session || !canCompleteDocumentOpen(request, true)) return false
      const world = await resolveShippedStageCodeReferences(session.world)
      if (!canCompleteDocumentOpen(request, true)) return false
      const identity = session.worldIdentity
      const id = identity?.id
      const projectId = id?.startsWith('project:') ? id.slice('project:'.length) : null
      const exampleWorldId = id?.startsWith('example:') ? id.slice('example:'.length) : undefined
      replaceDocument(world, {
        kind: 'session',
        assets: session.assets,
        project: {
          id: projectId,
          name: identity?.name ?? 'Untitled',
          isDirty: identity?.isDirty ?? false,
          ...(exampleWorldId ? { exampleWorldId } : {}),
          ...(import.meta.env.DEV && identity?.repositoryWorldId ? { repositoryWorldId: identity.repositoryWorldId } : {}),
        },
      })
      if (exampleWorldId) recordRecentExample(exampleWorldId)
      return true
    } catch (error) {
      console.error('Failed to resume play session:', error)
      return false
    }
  }, [beginDocumentOpen, canCompleteDocumentOpen, replaceDocument])

  const loadExampleWorld = useCallback((world: RennWorld, name: string, assets?: Map<string, Blob>, options?: { syncToRepository?: boolean; recordRecent?: boolean }) => {
    world = resolveGlobalCharacters(world)
    uiLogger.select('Builder', 'Open example world', { worldName: name })
    replaceDocument(world, { kind: 'example', name, assets, syncToRepository: options?.syncToRepository })
    if (options?.recordRecent !== false) recordRecentExample(name)
  }, [replaceDocument])

  const reloadWorld = useCallback(async (): Promise<boolean> => {
    uiLogger.click('Builder', 'Reload world')
    if (currentProject.isDirty && !confirm('Discard unsaved changes and reload the world?')) {
      return false
    }
    if (currentProject.repositoryWorldId) {
      const request = beginDocumentOpen()
      try {
        const { world, assets } = await loadExampleWorldFromPublicBase(BASE_URL, currentProject.repositoryWorldId)
        if (!canCompleteDocumentOpen(request)) return false
        loadExampleWorld(world, currentProject.repositoryWorldId, assets, { syncToRepository: true })
        return true
      } catch (err) {
        if (!isCurrentDocumentOpen(request)) return false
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
    replaceDocument(cloneWorldDocument(baseline), { kind: 'baseline' })
    return true
  }, [
    currentProject.id,
    currentProject.isDirty,
    currentProject.repositoryWorldId,
    loadProject,
    loadExampleWorld,
    replaceDocument,
    beginDocumentOpen,
    canCompleteDocumentOpen,
    isCurrentDocumentOpen,
  ])

  // The start page offers saved projects explicitly. Do not open or create one here.
  useEffect(() => {
    void refreshProjects()
    setInitialLoadPending(false)
  }, [refreshProjects])

  /** World to persist: current worldRef with camera state (control, target, mode) merged in. */
  const getWorldToSave = useCallback(
    (): RennWorld =>
      buildWorldToSave(worldRef.current, cameraStateRef.current, editorFreePoseRef.current),
    [cameraStateRef],
  )

  /** Capture all mutable save inputs before looking up the destination or compacting stage code. */
  const saveRequest = useCallback(async (destination: SaveDestination): Promise<boolean> => {
    if (destination.kind === 'repository') {
      if (repositorySavePendingRef.current) return false
      repositorySavePendingRef.current = true
    }

    const document = documentEpochRef.current
    const revision = worldRevisionRef.current
    const cameraAtSave = cameraStateRef.current
    const requestId = ++saveRequestIdRef.current
    const errorMessage = destination.kind === 'existing' ? 'Failed to save to project' : 'Failed to save project'
    try {
      const worldToSave = cloneWorldDocument(getWorldToSave())
      const assetsToSave = new Map(assetsRef.current)
      const assetWriteRevision = captureAssetWriteRevision()
      const historyToSave = [...entityWorkHistoryRef.current]
      const isCurrentRequest = () => documentEpochRef.current === document && saveRequestIdRef.current === requestId
      const isSnapshotCurrent = () => worldRevisionRef.current === revision && cameraStateRef.current === cameraAtSave

      // Preserve issuance order even if destinations require different asynchronous lookups.
      const save = saveTailRef.current.then(async () => {
        const { id } = destination
        const compact = applyStageCodeReferences(worldToSave, await getShippedStageCodeIndex())
        if (destination.kind === 'repository') {
          await syncExampleWorldToDisk(id, compact, assetsToSave)
          if (isCurrentRequest()) {
            setCurrentProject((prev) => ({ ...prev, isDirty: !isSnapshotCurrent() }))
          }
          return
        }

        let name: string
        if (destination.kind === 'existing') {
          const allProjects = await persistence.listProjects()
          name = allProjects.find((p) => p.id === id)?.name ?? `Project ${id}`
        } else {
          name = destination.name
        }
        if (destination.kind === 'current' && import.meta.env.DEV) {
          let totalBlobBytes = 0
          for (const blob of assetsToSave.values()) totalBlobBytes += blob?.size ?? 0
          console.log('[Save] Starting save', { projectId: id, projectName: name, assetsCount: assetsToSave.size, totalBlobBytes })
        }
        const action = destination.kind === 'existing' ? 'Save to existing project'
          : destination.kind === 'new' ? 'Save as new project' : 'Save project'
        uiLogger.click('Builder', action, { projectId: id, projectName: name })
        await persistence.saveProject(id, name, {
          world: compact,
          assets: assetsToSave,
          assetWriteRevision,
          entityWorkHistory: historyToSave,
        })
        if (isCurrentRequest()) {
          setCurrentProject({ id, name, isDirty: !isSnapshotCurrent() })
          setLastProjectId(id)
        }
        refreshProjects()
      })
      saveTailRef.current = save.catch(() => {})
      await save
      return true
    } catch (err) {
      if (destination.kind === 'repository') {
        console.error('Failed to save repository world:', err)
        alert(`Failed to save repository world: ${err instanceof Error ? err.message : String(err)}`)
      } else {
        console.error(`${errorMessage}:`, err)
        if (destination.kind === 'current') {
          const e = err as Error & { code?: number }
          console.error('[Save] Error details', {
            name: e?.name,
            message: e?.message,
            code: e?.code,
            stack: e?.stack,
            toString: err != null ? String(err) : undefined,
            userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
          })
        }
        alert(errorMessage)
      }
      return false
    } finally {
      if (destination.kind === 'repository') repositorySavePendingRef.current = false
    }
  }, [assetsRef, cameraStateRef, entityWorkHistoryRef, getWorldToSave, refreshProjects, setCurrentProject])

  const saveProject = useCallback((): Promise<boolean> => {
    const project = currentProjectRef.current
    if (import.meta.env.DEV && project.repositoryWorldId) {
      return saveRequest({ kind: 'repository', id: project.repositoryWorldId })
    }
    const now = Date.now()
    return saveRequest({
      kind: 'current',
      id: project.id ?? generateProjectId(),
      name: project.name === 'Untitled' ? `World ${now}` : project.name,
    })
  }, [saveRequest])

  const saveToProject = useCallback((id: string): Promise<boolean> =>
    saveRequest({ kind: 'existing', id }), [saveRequest])

  const saveProjectAs = useCallback((name: string): Promise<boolean> =>
    saveRequest({ kind: 'new', id: generateProjectId(), name }), [saveRequest])

  const deleteProject = useCallback(async (id: string) => {
    if (!confirm('Delete this project?')) return
    
    try {
      uiLogger.delete('Builder', 'Delete project', { projectId: id })
      await persistence.deleteProject(id)
      forgetRecentProject(id)
      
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
    const request = beginDocumentOpen()
    
    const isZip = file.name.toLowerCase().endsWith('.zip')
    uiLogger.upload('Builder', 'Import project file', { 
      fileName: file.name, 
      fileType: isZip ? 'zip' : 'json', 
      fileSize: file.size 
    })
    
    if (isZip) {
      persistence.importProject(file).then(({ id }) => {
        refreshProjects()
        if (canCompleteDocumentOpen(request)) void loadProjectForRequest(id, request)
      }).catch((err) => {
        if (!isCurrentDocumentOpen(request)) return
        console.error('Failed to import project:', err)
        alert('Failed to import project')
      })
    } else {
      const reader = new FileReader()
      reader.onload = () => {
        if (!canCompleteDocumentOpen(request)) return
        try {
          const w = resolveGlobalCharacters(JSON.parse(reader.result as string) as RennWorld)
          replaceDocument(w, { kind: 'json' })
        } catch {
          alert('Invalid JSON')
        }
      }
      reader.readAsText(file)
    }
    e.target.value = ''
  }, [refreshProjects, loadProjectForRequest, replaceDocument, beginDocumentOpen, canCompleteDocumentOpen, isCurrentDocumentOpen])
  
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
      ...(currentProject.isDirty ? { isDirty: true } : {}),
      ...(currentProject.repositoryWorldId ? { repositoryWorldId: currentProject.repositoryWorldId } : {}),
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
  }, [getWorldToSave, assets, currentProject.id, currentProject.exampleWorldId, currentProject.name, currentProject.isDirty, currentProject.repositoryWorldId])
  
  // Memoize context value to prevent unnecessary re-renders
  const value: ProjectContextValue = useMemo(() => ({
    // State
    initialLoadPending,
    currentProject,
    world,
    assets,
    entityWorkHistory,
    projects,
    projectsLoading,
    projectListError,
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
    resumePlaySession,
    reloadWorld,
    saveProject,
    saveProjectAs,
    saveToProject,
    deleteProject,
    refreshProjects,
    updateWorld,
    getCurrentWorld,
    updateAssets,
    bumpVersion,
    applyEditorSnapshot,
    syncPosesFromScene,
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
    projectsLoading,
    projectListError,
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
    resumePlaySession,
    reloadWorld,
    saveProject,
    saveProjectAs,
    saveToProject,
    deleteProject,
    refreshProjects,
    updateWorld,
    getCurrentWorld,
    updateAssets,
    bumpVersion,
    applyEditorSnapshot,
    syncPosesFromScene,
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
