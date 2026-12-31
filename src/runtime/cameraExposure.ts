/**
 * Camera exposure: meter the light that reaches the player, then move `toneMappingExposure` toward
 * the value that would expose that light "correctly".
 *
 * Everything here is plain arithmetic on numbers already in the world document, so it runs on the
 * render path without touching the scene graph and is testable without a GPU:
 *
 * - {@link measureLocalLuminance} sums ambient, the directional light (visible only while the sky
 *   above is open) and every point/spot light, using the same distance and cone falloff three.js
 *   applies in its shaders, so the meter agrees with what the player sees.
 * - {@link resolveTargetExposure} turns that light level into an exposure via
 *   `referenceLuminance / luminance`, clamped to the world's range.
 * - {@link createExposureController} moves the exposure toward the target with an asymmetric time
 *   constant and plays the optional wake-up envelope.
 *
 * The settings themselves and their resolution live in `src/types/world.ts`.
 */

import type {
  ResolvedExposure,
  ResolvedPointLight,
  ResolvedSpotLight,
  Vec3,
} from '@/types/world'

/** Rec. 709 luminance weights: how bright a linear RGB triple reads. */
const LUMA_R = 0.2126
const LUMA_G = 0.7152
const LUMA_B = 0.0722

/** Seconds between upward sky probes. One physics ray, four times a second, is invisible in a profile. */
export const EXPOSURE_PROBE_INTERVAL_SECONDS = 0.25

/** Time constant for the sky-visibility low pass: a single lattice rib must not strobe the exposure. */
export const EXPOSURE_SKY_SMOOTHING_SECONDS = 0.25

/**
 * Largest frame delta the adaptation consumes. A tab switch or a debugger pause can hand over
 * seconds worth of `dt`; consuming it whole would snap the exposure instead of easing it.
 */
export const EXPOSURE_MAX_STEP_SECONDS = 0.25

/** The light set the meter sums. Missing sources are `[0, 0, 0]`. */
export interface ExposureMeterLights {
  /** Ambient irradiance, i.e. `ambientLight` (the loader builds it at intensity 1). */
  ambient: Vec3
  /** Directional irradiance, i.e. `directionalLight.color * intensity`. */
  directional: Vec3
  points: readonly ResolvedPointLight[]
  spots: readonly ResolvedSpotLight[]
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

/**
 * three.js `getDistanceAttenuation`: inverse power of the distance, times a soft cut-off at
 * `distance` (0 = no cut-off, the default for a point light).
 */
export function distanceAttenuation(distance: number, cutoff: number, decay: number): number {
  let falloff = 1 / Math.max(Math.pow(distance, decay), 0.01)
  if (cutoff > 0) {
    const t = clamp01(1 - Math.pow(distance / cutoff, 4))
    falloff *= t * t
  }
  return falloff
}

/** three.js `getSpotAttenuation`: smooth ramp between the cone edge and the penumbra start. */
export function spotAttenuation(coneCos: number, penumbraCos: number, angleCos: number): number {
  const t = clamp01((angleCos - coneCos) / (penumbraCos - coneCos))
  return t * t * (3 - 2 * t)
}

/**
 * Luminance of the light reaching `position`, in the world's own light units. `skyVisibility` 0..1
 * scales the directional light: 1 under open sky, 0 under a ceiling.
 */
export function measureLocalLuminance(
  lights: ExposureMeterLights,
  position: Vec3,
  skyVisibility: number,
): number {
  const [px, py, pz] = position
  const sky = clamp01(skyVisibility)
  let r = lights.ambient[0] + lights.directional[0] * sky
  let g = lights.ambient[1] + lights.directional[1] * sky
  let b = lights.ambient[2] + lights.directional[2] * sky

  for (const light of lights.points) {
    const dx = light.position[0] - px
    const dy = light.position[1] - py
    const dz = light.position[2] - pz
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
    const attenuation = distanceAttenuation(d, light.distance, light.decay) * light.intensity
    r += light.color[0] * attenuation
    g += light.color[1] * attenuation
    b += light.color[2] * attenuation
  }

  for (const spot of lights.spots) {
    const toPointX = px - spot.position[0]
    const toPointY = py - spot.position[1]
    const toPointZ = pz - spot.position[2]
    const d = Math.sqrt(toPointX * toPointX + toPointY * toPointY + toPointZ * toPointZ)
    if (d === 0) continue
    const axisX = spot.target[0] - spot.position[0]
    const axisY = spot.target[1] - spot.position[1]
    const axisZ = spot.target[2] - spot.position[2]
    const axisLength = Math.sqrt(axisX * axisX + axisY * axisY + axisZ * axisZ) || 1
    const angleCos =
      (toPointX * axisX + toPointY * axisY + toPointZ * axisZ) / (d * axisLength)
    const cone = spotAttenuation(
      Math.cos(spot.angle),
      Math.cos(spot.angle * (1 - spot.penumbra)),
      angleCos,
    )
    if (cone <= 0) continue
    const attenuation =
      distanceAttenuation(d, spot.distance, spot.decay) * spot.intensity * cone
    r += spot.color[0] * attenuation
    g += spot.color[1] * attenuation
    b += spot.color[2] * attenuation
  }

  return LUMA_R * r + LUMA_G * g + LUMA_B * b
}

/** Exposure that would expose `luminance` "correctly", clamped to the world's range. */
export function resolveTargetExposure(settings: ResolvedExposure, luminance: number): number {
  const safe = Math.max(luminance, 1e-4)
  const wanted = settings.referenceLuminance / safe
  if (!Number.isFinite(wanted)) return settings.maxExposure
  return Math.min(settings.maxExposure, Math.max(settings.minExposure, wanted))
}

/** Low-passed 0..1 sky visibility; `sample` is the raw probe result for this frame. */
export function smoothSkyVisibility(previous: number, sample: number, dt: number): number {
  const step = Math.max(0, Math.min(dt, EXPOSURE_MAX_STEP_SECONDS))
  const k = 1 - Math.exp(-step / EXPOSURE_SKY_SMOOTHING_SECONDS)
  return previous + (clamp01(sample) - previous) * k
}

export interface ExposureController {
  /** Value to write to `renderer.toneMappingExposure` for this frame. */
  readonly exposure: number
  /** The exposure the meter asks for; `exposure` chases it. */
  readonly target: number
  /** Advance one frame and return the exposure to render with. */
  update(dt: number, luminance: number): number
}

/**
 * Adaptation state. `startExposure` is given when the settings change mid-session: the exposure
 * continues from where it was and the wake-up envelope is skipped, because the world is already
 * running.
 */
export function createExposureController(
  settings: ResolvedExposure,
  startExposure?: number,
): ExposureController {
  const resumes = startExposure !== undefined && Number.isFinite(startExposure)
  let exposure = resumes ? (startExposure as number) : settings.wakeUp ? settings.wakeUp.from : NaN
  let target = exposure
  let elapsed = 0
  /** Last metered light level, for "did the scene just get brighter?" — not the exposure direction. */
  let lastLuminance = Number.NaN

  return {
    get exposure() {
      return exposure
    },
    get target() {
      return target
    },
    update(dt: number, luminance: number) {
      const step = Math.max(0, Math.min(dt, EXPOSURE_MAX_STEP_SECONDS))
      elapsed += step
      target = resolveTargetExposure(settings, luminance)
      const wakeUp = resumes ? null : settings.wakeUp
      if (wakeUp && elapsed < wakeUp.seconds) {
        const t = elapsed / wakeUp.seconds
        const eased = 1 - (1 - t) ** 3
        exposure = wakeUp.from + (target - wakeUp.from) * eased
        lastLuminance = luminance
        return exposure
      }
      if (!Number.isFinite(exposure)) exposure = target
      // A pupil closing on a bright scene is fast; settling into a dark one is slow. The rule
      // follows the *light*, not the exposure: stepping into the sun lowers the exposure and must
      // still take `adaptSeconds`, not the dark-adaptation constant.
      const sceneGotBrighter = !Number.isFinite(lastLuminance) || luminance > lastLuminance
      const seconds = sceneGotBrighter ? settings.adaptSeconds : settings.adaptToDarkSeconds
      lastLuminance = luminance
      exposure += (target - exposure) * (1 - Math.exp(-step / seconds))
      return exposure
    },
  }
}
