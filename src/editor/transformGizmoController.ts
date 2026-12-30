import * as THREE from 'three'
import { findEntityRootForPicking } from '@/utils/entityPicking'
import { applyGizmoScaleSensitivity } from '@/editor/gizmoScaleSensitivity'
import {
  activeBuilderTransformSubMode,
  createBuilderTransformControls,
  restoreCombinedTransformGizmoIfNeeded,
  setBuilderTransformMode,
} from '@/editor/rennTransformControls'
import type { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { SelectionPivotPort } from '@/runtime/renderItemRegistryPorts'
import type { Entity, Rotation, Shape, Vec3 } from '@/types/world'
import { quaternionToEuler } from '@/utils/rotationUtils'
import { stripVisualBase } from '@/utils/visualBaseQuaternion'
import { attachPreventCanvasCtrlClickContextMenu } from '@/input/preventCanvasCtrlClickContextMenu'
import { createViewportPaintStroke, type ViewportPaintOptions } from './viewportPaintStroke'
import { setNdcFromPointerEvent } from '@/utils/pointerNdc'

const _gizmoScratchQuat = new THREE.Quaternion()

/** Floor for each scale axis while dragging; matches rapierPhysics tolerances (~1e-4). */
export const GIZMO_MIN_AXIS_SCALE = 1e-4

export const BUILDER_SELECTION_PIVOT_NAME = '__builder_selection_pivot__'

/**
 * World-space centroid of selected entities that are unlocked and have a registry pose.
 * Matches the multi-select gizmo pivot (one entity → its position).
 */
export function averageUnlockedSelectionWorldPosition(
  reg: SelectionPivotPort | null,
  selectedIds: readonly string[],
  getEntity: (id: string) => Entity | undefined,
): Vec3 | null {
  if (!reg || selectedIds.length === 0) return null
  let sx = 0
  let sy = 0
  let sz = 0
  let n = 0
  for (const id of selectedIds) {
    const e = getEntity(id)
    if (!e || e.locked) continue
    const pos = reg.getPosition(id)
    if (!pos) continue
    sx += pos[0]
    sy += pos[1]
    sz += pos[2]
    n += 1
  }
  if (n === 0) return null
  return [sx / n, sy / n, sz / n]
}

export function clampGizmoScaleAxes(x: number, y: number, z: number): Vec3 {
  return [
    Math.max(GIZMO_MIN_AXIS_SCALE, x),
    Math.max(GIZMO_MIN_AXIS_SCALE, y),
    Math.max(GIZMO_MIN_AXIS_SCALE, z),
  ]
}

function logicalRotationFromMeshWorldQuaternion(mesh: THREE.Mesh, worldQuat: THREE.Quaternion): Rotation {
  return quaternionToEuler(stripVisualBase(worldQuat, mesh, _gizmoScratchQuat))
}

export const BUILDER_GIZMO_MODES = ['translate', 'rotate', 'scale', 'transform', 'paint', 'visualize'] as const
export type BuilderGizmoMode = (typeof BUILDER_GIZMO_MODES)[number]

export function isBuilderGizmoMode(value: unknown): value is BuilderGizmoMode {
  return typeof value === 'string' && (BUILDER_GIZMO_MODES as readonly string[]).includes(value)
}

/**
 * World-space width for the variable overlay bar group (scale of columns + bar height mapping).
 */
export const BUILDER_VARIABLE_OVERLAY_GROUP_WIDTH = 3

export {
  DEFAULT_TEXTURE_BRUSH_RGBA,
  DEFAULT_TEXTURE_BRUSH_RGB,
  TEXTURE_BRUSH_RADIUS_MAX,
  TEXTURE_BRUSH_RADIUS_MIN,
  TEXTURE_PAINT_RADIUS_PX,
  type TexturePaintStrokePayload,
} from './viewportPaintStroke'

export interface BuilderPoseCommit {
  position: Vec3
  rotation: Rotation
  scale: Vec3
  /** Present after scale gizmo bake or when syncing from registry; updates world document shape. */
  shape?: Shape
  modelScale?: Vec3
}

export interface BuilderPoseCommitEntry {
  entityId: string
  pose: BuilderPoseCommit
}

export interface InstallBuilderPickAndGizmoParams {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  domElement: HTMLElement
  getRegistry: () => RenderItemRegistry | null
  getEntity: (id: string) => Entity | undefined
  getSelectedIds: () => string[]
  getGizmoMode: () => BuilderGizmoMode
  onSelectEntity: (
    id: string | null,
    options?: { additive?: boolean; range?: boolean; orderedVisibleEntityIds?: readonly string[] },
  ) => void
  onPoseCommit: (commits: BuilderPoseCommitEntry[]) => void
  /** Set true while user drags a gizmo handle (for camera orbit gating). */
  setGizmoDragging: (dragging: boolean) => void
  /** When set, brush mode can paint albedo textures on the selected entity. */
  texturePaint?: ViewportPaintOptions
}

type MultiDragState = {
  pivotStartWorld: THREE.Matrix4
  meshStartWorld: Map<string, THREE.Matrix4>
  ids: string[]
}

/**
 * Installs TransformControls (translate / rotate / scale) and click-to-select on the canvas.
 * Selection listener is registered after the TransformControls connect() re-registration so
 * pointerdown on handles sets dragging before selection runs.
 */
export function installBuilderPickAndGizmo(
  p: InstallBuilderPickAndGizmoParams
): { dispose: () => void; syncAttach: () => void } {
  const controls = createBuilderTransformControls(p.camera, p.domElement)
  controls.setMode('translate')
  /** Align gizmo axes with the attached object (single selection only). */
  controls.setSpace('local')

  const helper = controls.getHelper()
  p.scene.add(helper)

  const pivot = new THREE.Group()
  pivot.name = BUILDER_SELECTION_PIVOT_NAME
  p.scene.add(pivot)

  const getEntityMeshes = (): THREE.Object3D[] =>
    p.scene.children.filter((o) => o.userData?.entityId != null && o.userData.entity?.visible !== false)

  const getGizmoTargetIds = (): string[] =>
    p.getSelectedIds().filter((id) => {
      const e = p.getEntity(id)
      return Boolean(e && !e.locked)
    })

  const ndc = new THREE.Vector2()
  const raycaster = new THREE.Raycaster()
  const deltaMat = new THREE.Matrix4()
  const invPivotStart = new THREE.Matrix4()
  const decompPos = new THREE.Vector3()
  const decompQuat = new THREE.Quaternion()
  const decompScale = new THREE.Vector3()

  let multiDragState: MultiDragState | null = null
  let scaleDragStart: Vec3 | null = null
  let scaleDragAxis: string | null = null

  const activeTransformSubMode = (): 'translate' | 'rotate' | 'scale' | null =>
    activeBuilderTransformSubMode(p.getGizmoMode(), controls.mode)

  const applyScaleSensitivityIfNeeded = (obj: THREE.Object3D): void => {
    if (activeTransformSubMode() !== 'scale' || !scaleDragStart) return
    const [sx, sy, sz] = applyGizmoScaleSensitivity(
      scaleDragAxis ?? controls.axis,
      scaleDragStart,
      [obj.scale.x, obj.scale.y, obj.scale.z],
    )
    obj.scale.set(sx, sy, sz)
  }

  const paintStroke = p.texturePaint && createViewportPaintStroke(p.domElement, p.texturePaint)

  const setNdcFromEvent = (e: PointerEvent): void => {
    setNdcFromPointerEvent(ndc, e, p.domElement)
  }

  const mirrorAttachedPoseToRegistry = (): void => {
    const obj = controls.object
    if (!(obj instanceof THREE.Mesh)) return
    const id = obj.name
    const reg = p.getRegistry()
    if (!id || !reg) return
    const item = reg.get(id)
    if (!item) return
    const mode = p.getGizmoMode()
    if (mode === 'paint' || mode === 'visualize') return
    if (activeTransformSubMode() === 'scale') {
      const [sx, sy, sz] = clampGizmoScaleAxes(obj.scale.x, obj.scale.y, obj.scale.z)
      if (sx !== obj.scale.x || sy !== obj.scale.y || sz !== obj.scale.z) {
        obj.scale.set(sx, sy, sz)
      }
      reg.patchScale(id, [sx, sy, sz])
    } else {
      reg.setPosition(id, [obj.position.x, obj.position.y, obj.position.z])
      reg.setRotation(id, item.getRotation())
    }
  }

  const applyMultiTransformToRegistry = (): void => {
    if (!multiDragState) return
    const reg = p.getRegistry()
    if (!reg) return
    pivot.updateMatrixWorld(true)
    const pCurr = pivot.matrixWorld
    invPivotStart.copy(multiDragState.pivotStartWorld).invert()
    deltaMat.copy(pCurr).multiply(invPivotStart)

    for (const id of multiDragState.ids) {
      const m0 = multiDragState.meshStartWorld.get(id)
      if (!m0) continue
      const m1 = new THREE.Matrix4().copy(deltaMat).multiply(m0)
      m1.decompose(decompPos, decompQuat, decompScale)
      const mesh = p.scene.getObjectByName(id)
      if (!(mesh instanceof THREE.Mesh)) continue
      reg.setPosition(id, [decompPos.x, decompPos.y, decompPos.z])
      reg.setRotation(id, logicalRotationFromMeshWorldQuaternion(mesh, decompQuat))
      const [sx, sy, sz] = clampGizmoScaleAxes(decompScale.x, decompScale.y, decompScale.z)
      reg.patchScale(id, [sx, sy, sz])
    }
  }

  const syncAttach = (): void => {
    const mode = p.getGizmoMode()
    if (mode === 'paint' || mode === 'visualize') {
      controls.detach()
      return
    }

    const targetIds = getGizmoTargetIds()
    if (targetIds.length === 0) {
      controls.detach()
      return
    }

    if (targetIds.length === 1) {
      const id = targetIds[0]!
      const obj = p.scene.getObjectByName(id)
      if (obj instanceof THREE.Mesh) {
        const gizmoMode = p.getGizmoMode()
        if (
          gizmoMode === 'translate' ||
          gizmoMode === 'rotate' ||
          gizmoMode === 'scale' ||
          gizmoMode === 'transform'
        ) {
          setBuilderTransformMode(controls, gizmoMode)
        }
        controls.setSpace('local')
        if (controls.object !== obj) {
          controls.attach(obj)
        }
      } else {
        controls.detach()
      }
      return
    }

    // Multi: pivot at average position, world-space gizmo
    const reg = p.getRegistry()
    if (!reg) {
      controls.detach()
      return
    }
    const center = averageUnlockedSelectionWorldPosition(reg, targetIds, p.getEntity)
    if (!center) {
      controls.detach()
      return
    }
    pivot.position.set(center[0], center[1], center[2])
    pivot.quaternion.identity()
    pivot.scale.set(1, 1, 1)
    pivot.updateMatrixWorld(true)

    const gizmoMode = p.getGizmoMode()
    if (
      gizmoMode === 'translate' ||
      gizmoMode === 'rotate' ||
      gizmoMode === 'scale' ||
      gizmoMode === 'transform'
    ) {
      setBuilderTransformMode(controls, gizmoMode)
    }
    controls.setSpace('world')
    if (controls.object !== pivot) {
      controls.attach(pivot)
    }
  }

  const onObjectChange = (): void => {
    const obj = controls.object
    if (obj) applyScaleSensitivityIfNeeded(obj)
    if (controls.object === pivot) {
      applyMultiTransformToRegistry()
      return
    }
    mirrorAttachedPoseToRegistry()
  }

  const onMouseDown = (): void => {
    p.setGizmoDragging(true)
    scaleDragStart = null
    scaleDragAxis = null
    const dragObj = controls.object
    if (activeTransformSubMode() === 'scale' && dragObj) {
      scaleDragStart = [dragObj.scale.x, dragObj.scale.y, dragObj.scale.z]
      scaleDragAxis = controls.axis
    }
    if (controls.object === pivot) {
      const reg = p.getRegistry()
      if (!reg) return
      const ids = getGizmoTargetIds()
      pivot.updateMatrixWorld(true)
      const pivotStartWorld = pivot.matrixWorld.clone()
      const meshStartWorld = new Map<string, THREE.Matrix4>()
      for (const id of ids) {
        const mesh = p.scene.getObjectByName(id)
        if (mesh instanceof THREE.Mesh) {
          mesh.updateMatrixWorld(true)
          meshStartWorld.set(id, mesh.matrixWorld.clone())
        }
      }
      multiDragState = { pivotStartWorld, meshStartWorld, ids }
    }
  }

  const onMouseUp = (): void => {
    p.setGizmoDragging(false)
    scaleDragStart = null
    scaleDragAxis = null
    const reg = p.getRegistry()
    if (!reg) return
    const transformSubMode = activeTransformSubMode()

    if (controls.object === pivot) {
      const ids = multiDragState?.ids ?? getGizmoTargetIds()
      const commits: BuilderPoseCommitEntry[] = []
      for (const id of ids) {
        if (transformSubMode === 'scale') {
          const baked = reg.applyGizmoScaleBake(id)
          if (!baked) {
            reg.commitScalePhysics(id)
          }
        }
        const item = reg.get(id)
        const pos = reg.getPosition(id)
        const rot = reg.getRotation(id)
        const scale = reg.getScale(id)
        if (pos && rot && scale && item) {
          commits.push({
            entityId: id,
            pose: {
              position: pos,
              rotation: rot,
              scale,
              shape: item.entity.shape,
              modelScale: item.entity.modelScale,
            },
          })
        }
      }
      if (commits.length > 0) {
        p.onPoseCommit(commits)
      }
      multiDragState = null
      restoreCombinedTransformGizmoIfNeeded(controls, p.getGizmoMode())
      return
    }

    const obj = controls.object
    if (!(obj instanceof THREE.Mesh)) return
    const id = obj.name
    if (!id || !reg) return
    const mode = p.getGizmoMode()
    if (mode === 'paint' || mode === 'visualize') return
    if (transformSubMode === 'scale') {
      const baked = reg.applyGizmoScaleBake(id)
      if (!baked) {
        reg.commitScalePhysics(id)
      }
    }
    const item = reg.get(id)
    const pos = reg.getPosition(id)
    const rot = reg.getRotation(id)
    const scale = reg.getScale(id)
    if (pos && rot && scale && item) {
      p.onPoseCommit([
        {
          entityId: id,
          pose: {
            position: pos,
            rotation: rot,
            scale,
            shape: item.entity.shape,
            modelScale: item.entity.modelScale,
          },
        },
      ])
    }
    restoreCombinedTransformGizmoIfNeeded(controls, p.getGizmoMode())
  }

  const onPaintPointerMove = (e: PointerEvent): void => {
    const entityId = paintStroke?.getEntityId(e.pointerId)
    if (!entityId) return
    setNdcFromEvent(e)
    p.scene.updateMatrixWorld(true)
    raycaster.setFromCamera(ndc, p.camera)
    const hit = raycaster.intersectObjects(getEntityMeshes(), true)[0]
    const root = hit?.object ? findEntityRootForPicking(hit.object) : null
    if (hit?.uv && root?.userData.entityId === entityId) {
      paintStroke?.move(e.pointerId, hit.uv)
    }
  }

  const onPaintPointerEnd = (e: PointerEvent): void => {
    paintStroke?.end(e.pointerId)
  }

  controls.addEventListener('objectChange', onObjectChange)
  controls.addEventListener('mouseDown', onMouseDown)
  controls.addEventListener('mouseUp', onMouseUp)

  // Re-registers the gizmo's canvas listeners last so they run before the selection listener added
  // below. Since three r175 `Controls.connect()` takes the DOM element (it disconnects the previous
  // one internally), which reproduces the r170 `connect()` re-registration order.
  controls.connect(p.domElement)

  const onSelectPointerDown = (e: PointerEvent): void => {
    if (e.button === 1) return
    if (e.pointerType === 'touch' && multiTouchCamera) return
    if (controls.dragging) return

    setNdcFromEvent(e)
    p.scene.updateMatrixWorld(true)
    raycaster.setFromCamera(ndc, p.camera)
    const hits = raycaster.intersectObjects(getEntityMeshes(), true)
    const hit = hits[0]
    const entityRoot = hit?.object ? findEntityRootForPicking(hit.object) : null

    const paintMode = p.getGizmoMode() === 'paint'

    if (paintMode && paintStroke) {
      const selected = p.getSelectedIds()
      if (
        selected.length === 1 &&
        entityRoot &&
        hit?.uv &&
        (entityRoot.userData.entityId as string) === selected[0]
      ) {
        const entityId = selected[0]
        paintStroke.start(
          e.pointerId,
          entityId,
          hit.uv,
          () => p.getEntity(entityId)?.material?.map,
          () => {
            const ids = p.getSelectedIds()
            return p.getGizmoMode() === 'paint' && ids.length === 1 && ids[0] === entityId
          },
        )
        return
      }
      if (!entityRoot) {
        return
      }
    } else if (!entityRoot) {
      p.onSelectEntity(null)
      return
    }

    const additive = e.shiftKey || e.metaKey || e.ctrlKey
    p.onSelectEntity(entityRoot.userData.entityId as string, { additive })
  }

  const disposePreventCtrlContextMenu = attachPreventCanvasCtrlClickContextMenu(p.domElement)

  // A second canvas finger belongs to camera navigation. TransformControls otherwise
  // starts a drag when either finger lands on a handle, blocking the camera gesture.
  const canvasTouches = new Set<number>()
  let multiTouchCamera = false
  let enabledBeforeMultiTouch = true
  let disposed = false
  const onTouchPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') return
    canvasTouches.add(e.pointerId)
    if (canvasTouches.size < 2) return
    if (!multiTouchCamera) enabledBeforeMultiTouch = controls.enabled
    multiTouchCamera = true
    controls.enabled = false
    if (controls.dragging) controls.pointerUp(null)
  }
  const onTouchPointerEnd = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch' || !canvasTouches.delete(e.pointerId) || canvasTouches.size > 0) return
    if (!multiTouchCamera) return
    multiTouchCamera = false
    // Drop TransformControls' temporary move listener after the captured event finishes.
    queueMicrotask(() => {
      if (disposed || canvasTouches.size > 0) return
      controls.disconnect()
      controls.connect(p.domElement)
      controls.enabled = enabledBeforeMultiTouch
    })
  }
  p.domElement.addEventListener('pointerdown', onTouchPointerDown, true)
  p.domElement.addEventListener('pointerup', onTouchPointerEnd, true)
  p.domElement.addEventListener('pointercancel', onTouchPointerEnd, true)
  window.addEventListener('pointerup', onTouchPointerEnd, true)
  window.addEventListener('pointercancel', onTouchPointerEnd, true)

  p.domElement.addEventListener('pointerdown', onSelectPointerDown)
  p.domElement.addEventListener('pointermove', onPaintPointerMove)
  p.domElement.addEventListener('pointerup', onPaintPointerEnd)
  p.domElement.addEventListener('pointercancel', onPaintPointerEnd)

  syncAttach()

  const dispose = (): void => {
    disposed = true
    disposePreventCtrlContextMenu()
    p.domElement.removeEventListener('pointerdown', onTouchPointerDown, true)
    p.domElement.removeEventListener('pointerup', onTouchPointerEnd, true)
    p.domElement.removeEventListener('pointercancel', onTouchPointerEnd, true)
    window.removeEventListener('pointerup', onTouchPointerEnd, true)
    window.removeEventListener('pointercancel', onTouchPointerEnd, true)
    paintStroke?.dispose()
    p.domElement.removeEventListener('pointermove', onPaintPointerMove)
    p.domElement.removeEventListener('pointerup', onPaintPointerEnd)
    p.domElement.removeEventListener('pointercancel', onPaintPointerEnd)
    p.domElement.removeEventListener('pointerdown', onSelectPointerDown)
    controls.removeEventListener('objectChange', onObjectChange)
    controls.removeEventListener('mouseDown', onMouseDown)
    controls.removeEventListener('mouseUp', onMouseUp)
    controls.dispose()
    p.scene.remove(helper)
    p.scene.remove(pivot)
    p.setGizmoDragging(false)
  }

  return { dispose, syncAttach }
}
