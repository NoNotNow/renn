import type * as THREE from 'three'
import type { MutableRefObject } from 'react'
import type { Vec3 } from '@/types/world'
import type { CameraController } from '@/camera/cameraController'
import type { SimulationFramePort } from '@/runtime/renderItemRegistryPorts'
import type { SceneFrameLoopInputs } from '@/runtime/sceneFrameLoop'
import type { SceneFrameTiming } from '@/runtime/frameTiming'
import type { RenderStats } from '@/runtime/renderStats'
import { syncDirectionalLightShadowFocusToCamera } from '@/utils/shadowBounds'
import {
  aimRearViewCamera,
  ensureRearViewCamera,
  renderRearViewMirror,
  resolveRearViewEyeInto,
  resolveRearViewPaneRect,
} from '@/runtime/rearViewMirror'
import {
  rendererDrawCalls,
  rendererGeometryCount,
  rendererTriangles,
  resetRendererInfo,
  type SceneRenderer,
} from '@/runtime/sceneRenderer'

const rearViewEyeScratch: Vec3 = [0, 0, 0]
const rearViewFwdScratch: Vec3 = [0, 0, 0]

type RenderPassInput = Pick<SceneFrameLoopInputs,
  | 'beforeWebGlRender'
  | 'afterCanvasRender'
  | 'css2dRenderer'
  | 'effects'
  | 'showGameHud'
  | 'showRearViewMirror'
  | 'rearViewCameraRef'
  | 'cameraCtrlRef'
  | 'registryRef'
>

/** What the HUD rear-view mirror looks at: a world position plus the heading it belongs to. */
interface RearViewPose {
  eye: Vec3
  forward: Vec3
}

/**
 * Mirror target: the followed body (the HUD camera `target`, i.e. the player car) — the camera goes
 * *behind* it (see `resolveRearViewEyeInto`) so the pane shows the road instead of the inside of the car.
 * Without a target the drive camera itself is mirrored, so a free/orbit play camera still gets a view of
 * what is behind it.
 */
function resolveRearViewPose(
  cameraCtrlRef: MutableRefObject<CameraController | null>,
  registryRef: MutableRefObject<SimulationFramePort | null>,
  camera: THREE.PerspectiveCamera,
): RearViewPose | null {
  const targetId = (cameraCtrlRef.current?.getConfig().target ?? '').trim()
  const registry = registryRef.current
  if (targetId && registry) {
    const bodyCentre = registry.getPosition(targetId)
    if (
      bodyCentre &&
      registry.getForwardVectorInto(targetId, rearViewFwdScratch) &&
      resolveRearViewEyeInto(
        { bodyCentre, forward: rearViewFwdScratch, bodySize: registry.getWorldSize(targetId) },
        rearViewEyeScratch,
      )
    ) {
      return { eye: rearViewEyeScratch, forward: rearViewFwdScratch }
    }
  }
  // Camera looks down its local −Z; the third column of the world matrix is that axis.
  const m = camera.matrixWorld.elements
  const fx = -m[8]
  const fy = -m[9]
  const fz = -m[10]
  if (!(fx !== 0 || fy !== 0 || fz !== 0)) return null
  rearViewFwdScratch[0] = fx
  rearViewFwdScratch[1] = fy
  rearViewFwdScratch[2] = fz
  const p = camera.position
  rearViewEyeScratch[0] = p.x
  rearViewEyeScratch[1] = p.y
  rearViewEyeScratch[2] = p.z
  return { eye: rearViewEyeScratch, forward: rearViewFwdScratch }
}

/**
 * Draw the main canvas, optional mirror and labels in order. The caller owns skip/cancellation
 * checks. `displayDt` is the frame delta handed to `beforeWebGlRender` for presentation effects.
 */
export function renderSceneFramePasses(
  input: RenderPassInput,
  rend: SceneRenderer,
  loadedScene: THREE.Scene,
  cam: THREE.PerspectiveCamera,
  timing: SceneFrameTiming | null,
  renderStats: RenderStats | null,
  record: boolean,
  displayDt = 0,
): void {
  const effects = input.effects
  input.beforeWebGlRender?.(displayDt)
  syncDirectionalLightShadowFocusToCamera(loadedScene, cam)
  // `info.autoReset` is off (see `SceneView`), so each pass is read as a delta: reset, render, read.
  // `resetRendererInfo` and the two counter reads go through `sceneRenderer.ts`, which knows the
  // WebGL/WebGPU `info` field differences. No allocation and no extra per-frame work here.
  resetRendererInfo(rend)
  // Wall clock of the main pass *including* the shadow map, which three.js draws inside `render()`.
  const mainStart = record ? performance.now() : 0
  // `MeshletDrawingPipeline` eligibility, as this call is the only place the main pass is issued:
  // - no renderer clipping planes and no `localClippingEnabled` (Renn sets neither anywhere),
  // - no custom render-object function (`setRenderObjectFunction` is never called),
  // - `cam` is the scene's `PerspectiveCamera` (meshlet drawing needs a perspective camera),
  // - no cube/3D render targets and no `ArrayCamera` (the frame path renders to the canvas only).
  // The rear-view mirror below is a second perspective pass into a scissored canvas region, which
  // is eligible but not free — see the benchmark plan in `agent-context/plan-webgpu-meshlet.md`.
  // Effects may displace the camera for this pass only; `endRender` restores it immediately so the
  // shake never leaks into the mirror pass, the CSS2D labels or the next frame's camera update.
  if (effects) effects.beginRender(cam)
  let renderedCamera: THREE.PerspectiveCamera | null
  try {
    rend.render(loadedScene, cam)
    renderedCamera = input.afterCanvasRender ? cam.clone() : null
  } finally {
    if (effects) effects.endRender(cam)
  }
  if (timing) {
    // Read straight after the main pass, before the mirror pass resets `info.render`, so
    // `renderCalls` / `renderTriangles` keep meaning "main pass" for existing consumers.
    timing.renderCalls = rendererDrawCalls(rend)
    timing.renderTriangles = rendererTriangles(rend)
  }
  if (renderStats) {
    renderStats.mainRenderMs = record ? performance.now() - mainStart : 0
    renderStats.drawCalls = rendererDrawCalls(rend)
    renderStats.triangles = rendererTriangles(rend)
  }

  // HUD rear-view mirror: second pass into the pane rect, after the main pass filled the canvas.
  // `resolveRearViewPose` reads the camera world matrix, which the render above just refreshed.
  if (input.showGameHud && input.showRearViewMirror !== false) {
    const rearCam = ensureRearViewCamera(input.rearViewCameraRef, cam)
    const pane = resolveRearViewPaneRect(
      rend.domElement?.clientWidth ?? 0,
      rend.domElement?.clientHeight ?? 0,
    )
    const pose = rearCam && pane.width > 0 ? resolveRearViewPose(input.cameraCtrlRef, input.registryRef, cam) : null
    if (
      rearCam &&
      pose &&
      aimRearViewCamera({
        camera: rearCam,
        eye: pose.eye,
        forward: pose.forward,
        aspect: pane.width / pane.height,
      })
    ) {
      resetRendererInfo(rend)
      const rearStart = record ? performance.now() : 0
      const drew = renderRearViewMirror({ renderer: rend, scene: loadedScene, camera: rearCam, pane })
      if (renderStats) {
        renderStats.rearViewDrawCalls = drew ? rendererDrawCalls(rend) : 0
        renderStats.rearViewRenderMs = drew && record ? performance.now() - rearStart : 0
      }
    }
  }

  if (renderedCamera) input.afterCanvasRender?.(rend.domElement, renderedCamera)
  input.css2dRenderer?.render(loadedScene, cam)
  if (timing) {
    timing.geometries = rendererGeometryCount(rend)
  }
}
