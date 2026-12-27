/**
 * HUD rear-view mirror: a second WebGL pass into a scissored rectangle at the top centre of the scene
 * canvas (`runSceneFrame` calls it right after the main pass).
 *
 * The chrome around the pane is DOM (`GameHud.tsx`); both sides call `resolveRearViewPaneRect` with the
 * scene size, so the frame sits exactly on the rendered pixels.
 *
 * The mirror camera sits *behind* the vehicle (`resolveRearViewEyeInto`), clear of its own shell, so the
 * pane shows the road behind instead of the inside of the car. It is a look-back camera, not an optical
 * mirror: a real mirror image needs a horizontally flipped projection, which inverts triangle winding in
 * Three.js. Traffic therefore appears left-of-screen when it is behind-right of the car, i.e. the view you
 * get by turning your head.
 */

import * as THREE from 'three'
import type { MutableRefObject } from 'react'
import type { Vec3 } from '@/types/world'
import { getRearViewSurface } from '@/runtime/rearViewSurface'
import {
  readShadowAutoUpdate,
  rendererViewportY,
  writeShadowAutoUpdate,
  type SceneRenderer,
} from '@/runtime/sceneRenderer'

/** Pane width as a fraction of the scene width. */
export const REAR_VIEW_WIDTH_FRAC = 0.32
/** Pane inset from the top of the scene, as a fraction of the scene height. */
export const REAR_VIEW_TOP_FRAC = 0.03
/** Pane aspect ratio (width / height); keeps the mirror wide and shallow. */
export const REAR_VIEW_ASPECT = 5.2
/** Frame thickness in CSS px — the pane sits inside it (the canvas is not painted here). */
export const REAR_VIEW_BEZEL_PX = 3
/** Wider than the drive camera so overtaking traffic stays in view. */
export const REAR_VIEW_FOV_DEG = 68
/** Downward tilt so the road directly behind the bumper is visible. */
export const REAR_VIEW_PITCH_DOWN_DEG = 5
/** Distance behind the body centre when the body size is unknown, metres. */
export const REAR_VIEW_BACK_FALLBACK_M = 2.5
/** Gap between the body's rear face and the mirror camera, metres. */
export const REAR_VIEW_BACK_CLEARANCE_M = 0.5
/** Lift above the body centre so the road behind reads at eye level, metres. */
export const REAR_VIEW_LIFT_M = 0.4
/** The mirror only needs nearby traffic and obstacles. */
export const REAR_VIEW_MAX_DISTANCE_M = 50

/** Below this the pane is not worth a pass (and too small to frame). */
const MIN_PANE_PX = 32
/** Look-at distance for the mirror camera; only the direction matters. */
const LOOK_AHEAD_M = 10
const MIN_FORWARD_LEN = 1e-6
/** Long vehicles (buses, trailers) must not push the camera into the next county. */
const MAX_BACK_M = 12

/** Axis-aligned rectangle in CSS px, top-left origin (the DOM convention). */
export interface RearViewPaneRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Pane rectangle inside a `sceneWidth` × `sceneHeight` scene box. Returns all-zero dimensions when the
 * scene is too small, which both callers treat as "no mirror".
 */
export function resolveRearViewPaneRect(sceneWidth: number, sceneHeight: number): RearViewPaneRect {
  const w = Math.max(0, sceneWidth)
  const h = Math.max(0, sceneHeight)
  if (w < MIN_PANE_PX || h < MIN_PANE_PX) return { x: 0, y: 0, width: 0, height: 0 }
  let width = Math.min(w, Math.max(MIN_PANE_PX, Math.round(w * REAR_VIEW_WIDTH_FRAC)))
  let height = Math.max(1, Math.round(width / REAR_VIEW_ASPECT))
  if (height > h) {
    // Very short scene box: cap the height and shrink the width to keep the aspect ratio.
    height = h
    width = Math.min(w, Math.max(1, Math.round(height * REAR_VIEW_ASPECT)))
  }
  const top = Math.min(Math.max(0, h - height), Math.round(h * REAR_VIEW_TOP_FRAC))
  return { x: Math.round((w - width) / 2), y: top, width, height }
}

/** Creates the reusable mirror camera with an independent, short draw range. */
export function ensureRearViewCamera(
  ref: MutableRefObject<THREE.PerspectiveCamera | null> | undefined,
  driveCamera: THREE.PerspectiveCamera,
): THREE.PerspectiveCamera | null {
  if (!ref) return null
  let cam = ref.current
  if (!cam) {
    cam = new THREE.PerspectiveCamera(REAR_VIEW_FOV_DEG, 1, driveCamera.near, Math.min(driveCamera.far, REAR_VIEW_MAX_DISTANCE_M))
    ref.current = cam
  }
  return cam
}

export interface RearViewEyeInput {
  /** World position of the mirrored body (its centre). */
  bodyCentre: Vec3
  /** World forward of that body; only X/Z are used (ground vehicles barely pitch/roll). */
  forward: Vec3
  /** Max edge of the body's world AABB in metres; 0/undefined when unknown. */
  bodySize?: number
}

/**
 * Mirror camera position: behind the vehicle and just clear of its rear face, lifted a little. This is
 * what keeps the pane from showing the inside of the car. Writes into `out`; returns false for a
 * degenerate forward vector.
 */
export function resolveRearViewEyeInto(input: RearViewEyeInput, out: Vec3): boolean {
  const { bodyCentre, forward } = input
  const len = Math.hypot(forward[0], forward[2])
  if (!(len > MIN_FORWARD_LEN)) return false
  const size = input.bodySize !== undefined && input.bodySize > 0 ? input.bodySize : 0
  const back =
    size > 0
      ? Math.min(MAX_BACK_M, size / 2 + REAR_VIEW_BACK_CLEARANCE_M)
      : REAR_VIEW_BACK_FALLBACK_M
  out[0] = bodyCentre[0] - (forward[0] / len) * back
  out[1] = bodyCentre[1] + REAR_VIEW_LIFT_M
  out[2] = bodyCentre[2] - (forward[2] / len) * back
  return true
}

export interface RearViewAimInput {
  camera: THREE.PerspectiveCamera
  /** Camera position, see {@link resolveRearViewEyeInto}. */
  eye: Vec3
  /** World forward of the mirrored body; Y is ignored (ground vehicles barely roll). */
  forward: Vec3
  /** Pane aspect ratio (width / height). */
  aspect: number
  fovDeg?: number
  pitchDownDeg?: number
}

/**
 * Places `camera` at `eye`, looking backwards along `forward` with a slight downward tilt.
 * Returns false for a degenerate forward vector (camera left untouched).
 */
export function aimRearViewCamera(input: RearViewAimInput): boolean {
  const { camera, eye, forward } = input
  const len = Math.hypot(forward[0], forward[2])
  if (!(len > MIN_FORWARD_LEN)) return false
  const dirX = -forward[0] / len
  const dirZ = -forward[2] / len
  const pitchRad = ((input.pitchDownDeg ?? REAR_VIEW_PITCH_DOWN_DEG) * Math.PI) / 180
  camera.position.set(eye[0], eye[1], eye[2])
  camera.up.set(0, 1, 0)
  camera.lookAt(
    eye[0] + dirX * LOOK_AHEAD_M,
    eye[1] - Math.tan(pitchRad) * LOOK_AHEAD_M,
    eye[2] + dirZ * LOOK_AHEAD_M,
  )
  camera.fov = input.fovDeg ?? REAR_VIEW_FOV_DEG
  camera.aspect = Number.isFinite(input.aspect) && input.aspect > 0 ? input.aspect : 1
  camera.updateProjectionMatrix()
  return true
}

export interface RearViewRenderInput {
  renderer: SceneRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  pane: RearViewPaneRect
}

/**
 * Draws `camera` into `pane` and restores the renderer viewport/scissor to the full canvas afterwards
 * (Three keeps the viewport across `render()` calls, so the next main pass would otherwise stay cropped).
 * Returns whether a pass was drawn.
 */
export function renderRearViewMirror(input: RearViewRenderInput): boolean {
  const { renderer, scene, camera, pane } = input
  const canvas = renderer.domElement
  if (!canvas || pane.width <= 0 || pane.height <= 0) return false
  const sceneWidth = canvas.clientWidth
  const sceneHeight = canvas.clientHeight
  // The pane rect uses the top-left DOM convention; WebGL measures the viewport/scissor from the
  // bottom of the drawing buffer, the WebGPU backend from the top (`rendererViewportY`).
  const viewportY = rendererViewportY(renderer, pane.y, pane.height, sceneHeight)
  // WebGL can reuse the main pass's shadow maps. WebGPU has no autoUpdate flag, so disable
  // shadows for its mirror pass to avoid a second shadow render.
  const shadowAutoUpdate = readShadowAutoUpdate(renderer)
  const shadowsEnabled = renderer.shadowMap.enabled
  const autoClear = renderer.autoClear
  if (shadowAutoUpdate !== null) writeShadowAutoUpdate(renderer, false)
  else renderer.shadowMap.enabled = false
  try {
    let surface: ReturnType<typeof getRearViewSurface> | null = null
    if (renderer.getRenderTarget && renderer.setRenderTarget) {
      surface = getRearViewSurface(renderer, pane.width, pane.height)
      const previousTarget = renderer.getRenderTarget()
      try {
        renderer.setRenderTarget(surface.target)
        renderer.render(scene, camera)
      } finally {
        // Both backends accept the target they returned. WebGL's type narrows it to WebGLRenderTarget.
        renderer.setRenderTarget(previousTarget as THREE.WebGLRenderTarget | null)
      }
    }
    renderer.setScissorTest(true)
    renderer.setViewport(pane.x, viewportY, pane.width, pane.height)
    renderer.setScissor(pane.x, viewportY, pane.width, pane.height)
    // WebGPU attachment clears ignore scissor rectangles. Keep the main canvas intact.
    if (autoClear !== undefined) renderer.autoClear = false
    if (surface) renderer.render(surface.scene, surface.camera)
    else renderer.render(scene, camera)
  } finally {
    renderer.setScissorTest(false)
    renderer.setViewport(0, 0, sceneWidth, sceneHeight)
    renderer.setScissor(0, 0, sceneWidth, sceneHeight)
    if (shadowAutoUpdate !== null) writeShadowAutoUpdate(renderer, shadowAutoUpdate)
    renderer.shadowMap.enabled = shadowsEnabled
    if (autoClear !== undefined) renderer.autoClear = autoClear
  }
  return true
}
