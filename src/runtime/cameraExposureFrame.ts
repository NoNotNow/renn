/**
 * Per-frame side of camera exposure: resolve the world setting, meter the light at the player, and
 * write the resulting exposure onto the renderer right before the main pass.
 *
 * Called from the session's `beforeWebGlRender` hook. The runtime state hangs off a `WeakMap` keyed
 * by the loaded scene, so a reload (new scene) starts settled-or-waking again without touching the
 * handle bag, and two scenes can never share adaptation state.
 */

import type * as THREE from 'three'
import type { CameraController } from '@/camera/cameraController'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { SimulationFramePort } from '@/runtime/renderItemRegistryPorts'
import {
  EXPOSURE_PROBE_INTERVAL_SECONDS,
  createExposureController,
  measureLocalLuminance,
  smoothSkyVisibility,
  type ExposureController,
} from '@/runtime/cameraExposure'
import {
  applyExposureToneMapping,
  writeRendererExposure,
  type SceneRenderer,
} from '@/runtime/sceneRenderer'
import {
  resolveExposureSettings,
  resolveWorldPointLights,
  resolveWorldSpotLights,
  type ExposureSettings,
  type ResolvedExposure,
  type ResolvedPointLight,
  type ResolvedSpotLight,
  type Vec3,
  type WorldSettings,
} from '@/types/world'

/** Eye height above the followed body centre: the meter samples roughly where the camera looks from. */
export const EXPOSURE_EYE_OFFSET = 1.5

interface ExposureRuntime {
  rawExposure: false | ExposureSettings | undefined
  settings: ResolvedExposure | null
  rawPoints: WorldSettings['pointLights']
  rawSpots: WorldSettings['spotLights']
  points: ResolvedPointLight[]
  spots: ResolvedSpotLight[]
  controller: ExposureController | null
  /** Raw result of the last sky probe: 1 = open sky, 0 = roof above. */
  probe: number
  /** Low-passed 0..1 sky visibility; `NaN` until the first probe. */
  visibility: number
  probeTimer: number
  applied: boolean
}

const runtimes = new WeakMap<THREE.Scene, ExposureRuntime>()

function runtimeFor(scene: THREE.Scene): ExposureRuntime {
  let runtime = runtimes.get(scene)
  if (!runtime) {
    runtime = {
      rawExposure: undefined,
      settings: null,
      rawPoints: undefined,
      rawSpots: undefined,
      points: [],
      spots: [],
      controller: null,
      probe: 1,
      visibility: Number.NaN,
      probeTimer: EXPOSURE_PROBE_INTERVAL_SECONDS,
      applied: false,
    }
    runtimes.set(scene, runtime)
  }
  return runtime
}

/** What the frame stats overlay / an end-to-end test can read back about the exposure. */
export interface CameraExposureState {
  exposure: number
  target: number
  /** 0 = under a ceiling, 1 = open sky above the player. */
  skyVisibility: number
}

export function readCameraExposureState(scene: THREE.Scene): CameraExposureState | null {
  const runtime = runtimes.get(scene)
  if (!runtime?.settings || !runtime.controller) return null
  return {
    exposure: runtime.controller.exposure,
    target: runtime.controller.target,
    skyVisibility: runtime.visibility,
  }
}

export interface ExposureFrameInput {
  scene: THREE.Scene
  renderer: SceneRenderer | null
  /** Display frame delta in seconds; the session passes the rAF delta, not the fixed physics step. */
  dt: number
  worldSettings: WorldSettings
  registry: SimulationFramePort | null
  physics: PhysicsWorld | null
  cameraCtrl: CameraController | null
  camera: THREE.Camera | null
  /** Whether the renderer includes point and spot lights. Defaults to true. */
  localLightsEnabled?: boolean
}

/**
 * Advance the exposure by one frame and write it to the renderer. A world without `exposure`
 * returns immediately after restoring the untouched renderer state, so it costs one reference
 * comparison per frame and looks exactly as it did before.
 */
export function stepCameraExposure(input: ExposureFrameInput): void {
  const { renderer, scene, worldSettings } = input
  if (!renderer) return
  const runtime = runtimeFor(scene)

  if (worldSettings.exposure !== runtime.rawExposure) {
    runtime.rawExposure = worldSettings.exposure
    runtime.settings = resolveExposureSettings(worldSettings.exposure)
    // A live edit keeps the current exposure; only a fresh scene plays the wake-up envelope.
    const previous = runtime.controller?.exposure
    runtime.controller = runtime.settings
      ? createExposureController(
          runtime.settings,
          previous !== undefined && Number.isFinite(previous) ? previous : undefined,
        )
      : null
    applyExposureToneMapping(renderer, runtime.settings)
    runtime.applied = true
  }

  const settings = runtime.settings
  const controller = runtime.controller
  if (!settings || !controller) {
    if (runtime.applied) {
      applyExposureToneMapping(renderer, null)
      runtime.applied = false
    }
    return
  }

  if (worldSettings.pointLights !== runtime.rawPoints) {
    runtime.rawPoints = worldSettings.pointLights
    runtime.points = resolveWorldPointLights(worldSettings.pointLights)
  }
  if (worldSettings.spotLights !== runtime.rawSpots) {
    runtime.rawSpots = worldSettings.spotLights
    runtime.spots = resolveWorldSpotLights(worldSettings.spotLights)
  }

  const position = resolveMeterPosition(input)
  if (!position) {
    writeRendererExposure(renderer, controller.exposure)
    return
  }

  runtime.probeTimer += Math.max(0, input.dt)
  if (runtime.probeTimer >= EXPOSURE_PROBE_INTERVAL_SECONDS) {
    runtime.probeTimer = 0
    runtime.probe = skyAboveOpen(input, position, settings.coverDistance)
  }
  runtime.visibility = Number.isFinite(runtime.visibility)
    ? smoothSkyVisibility(runtime.visibility, runtime.probe, input.dt)
    : runtime.probe

  const luminance = measureLocalLuminance(
    {
      ambient: ambientIrradiance(worldSettings),
      directional: directionalIrradiance(worldSettings),
      points: input.localLightsEnabled === false ? [] : runtime.points,
      spots: input.localLightsEnabled === false ? [] : runtime.spots,
    },
    position,
    runtime.visibility,
  )

  writeRendererExposure(renderer, controller.update(input.dt, luminance))
}

const ZERO: Vec3 = [0, 0, 0]

/** Ambient irradiance; the loader builds the light at intensity 1, so the colour is the irradiance. */
function ambientIrradiance(settings: WorldSettings): Vec3 {
  const color = settings.ambientLight
  return color ? [color[0], color[1], color[2]] : ZERO
}

/** The loader's directional defaults, so the meter agrees with the light the scene really has. */
function directionalIrradiance(settings: WorldSettings): Vec3 {
  const config = settings.directionalLight
  const color = config?.color ?? [1, 0.98, 0.9]
  const intensity = Number.isFinite(config?.intensity) ? (config?.intensity as number) : 1.2
  return [color[0] * intensity, color[1] * intensity, color[2] * intensity]
}

/** Player eye (followed body + {@link EXPOSURE_EYE_OFFSET}); the camera when nothing is followed. */
function resolveMeterPosition(input: ExposureFrameInput): Vec3 | null {
  const targetId = (input.cameraCtrl?.getConfig().target ?? '').trim()
  if (targetId && input.registry) {
    const body = input.registry.getPosition(targetId)
    if (body) return [body[0], body[1] + EXPOSURE_EYE_OFFSET, body[2]]
  }
  const camera = input.camera
  if (!camera) return null
  return [camera.position.x, camera.position.y, camera.position.z]
}

/** One ray straight up: a hit inside `coverDistance` means a roof, so the sun does not reach us. */
function skyAboveOpen(
  input: ExposureFrameInput,
  position: Vec3,
  coverDistance: number,
): number {
  const physics = input.physics
  if (!physics) return 1
  const exclude = (input.cameraCtrl?.getConfig().target ?? '').trim() || undefined
  const hit = physics.raycast(
    position[0],
    position[1],
    position[2],
    0,
    1,
    0,
    coverDistance,
    exclude,
  )
  return hit.hit ? 0 : 1
}
