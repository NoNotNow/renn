/** Vec3: position, scale, or Euler (when used for display). */
export type Vec3 = [number, number, number]

/** Rotation: Euler angles in radians [x, y, z]. */
export type Rotation = [number, number, number]

/** @deprecated Use Rotation instead. Kept for backwards compatibility during migration. */
export type Quat = Rotation

/** Color: [r, g, b] or [r, g, b, a] 0–1. */
export type Color = [number, number, number] | [number, number, number, number]

export type CameraMode = 'firstPerson' | 'thirdPerson' | 'follow' | 'tracking' | 'fluid'

/** Fluid mode: +1 default orbit direction, −1 reverses. */
export type FluidOrbitDirection = 1 | -1

export const DEFAULT_FLUID_ORBIT_SPEED_DEG = 12
export const FLUID_ORBIT_SPEED_MIN_DEG = 1
export const FLUID_ORBIT_SPEED_MAX_DEG = 90
export const DEFAULT_FLUID_ORBIT_DIRECTION: FluidOrbitDirection = 1
export const DEFAULT_FLUID_ORBIT_HEIGHT = 2
export const FLUID_ORBIT_HEIGHT_MIN = 0
export const FLUID_ORBIT_HEIGHT_MAX = 50
export const DEFAULT_FLUID_ORBIT_DISTANCE = 10
export const FLUID_ORBIT_DISTANCE_MIN = 1
export const FLUID_ORBIT_DISTANCE_MAX = 150

/** Follow-camera lag sliders: 0 = instant, higher = slower catch-up. */
export const CAMERA_LAG_MIN = 0
export const CAMERA_LAG_MAX = 5000
export const DEFAULT_CAMERA_TARGET_LAG = 0
export const DEFAULT_CAMERA_POSITION_LAG = 0

/** UI order for camera mode dropdown and Digit0 / Numpad0 cycle in Builder; Digit1 / Numpad1 cycle active play avatar (see AvatarSession). */
export const CAMERA_MODE_CYCLE_ORDER: readonly CameraMode[] = [
  'follow',
  'thirdPerson',
  'tracking',
  'fluid',
  'firstPerson',
] as const

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  follow: 'Follow',
  thirdPerson: 'Third person',
  tracking: 'Tracking',
  fluid: 'Fluid',
  firstPerson: 'First person',
}

export function cycleCameraMode(current: CameraMode): CameraMode {
  const order = CAMERA_MODE_CYCLE_ORDER
  const i = order.indexOf(current)
  const next = (i === -1 ? 0 : i + 1) % order.length
  return order[next]!
}

export type CameraControl = 'free' | 'follow' | 'top' | 'front' | 'right'

/** Camera field of view: horizontal span (deg) shared by the editor viewport and every play mode. */
export const DEFAULT_HORIZONTAL_FOV_DEG = 90
export const HORIZONTAL_FOV_MIN_DEG = 20
export const HORIZONTAL_FOV_MAX_DEG = 360

/** Last Builder free-fly / edit-navigation pose for restore after reload or save. */
export interface EditorFreePose {
  position: Vec3
  /** THREE quaternion [x, y, z, w]. */
  quaternion: [number, number, number, number]
}

export interface AdaptiveFollowSettings {
  /** Critically damped camera response in inverse seconds. */
  smoothing?: number
  /** Seconds of filtered movement used to lead the look target. */
  lookAhead?: number
  /** Seconds to hold a shortened camera distance after an obstruction. */
  recoveryDelay?: number
  /** Height of the V-key overview above the followed target, in world units. */
  overviewHeight?: number
}

export interface CameraConfig {
  control?: CameraControl
  mode: CameraMode
  target: string
  distance?: number
  height?: number
  /** World-space offset applied to the follow camera focus point. */
  followTargetOffset?: Vec3
  /** Degrees; shifts look-at above/below target pivot so subject moves down/up in frame (positive → looks higher → subject lower). */
  targetVerticalAngle?: number
  /** Fluid mode: horizontal orbit speed in degrees per second. Default {@link DEFAULT_FLUID_ORBIT_SPEED_DEG}. */
  fluidOrbitSpeed?: number
  /** Fluid mode: orbit direction (+1 default, −1 reverses). */
  fluidOrbitDirection?: FluidOrbitDirection
  /** Fluid mode: camera height above target pivot (world units). Default {@link DEFAULT_FLUID_ORBIT_HEIGHT}. */
  fluidOrbitHeight?: number
  /** Fluid mode: orbit radius from target pivot (world units). Default {@link DEFAULT_FLUID_ORBIT_DISTANCE}. */
  fluidOrbitDistance?: number
  /** Follow modes: target pivot lag (0 = instant, higher = slower). Default {@link DEFAULT_CAMERA_TARGET_LAG}. */
  cameraTargetLag?: number
  /** Follow modes: camera position lag (0 = instant, higher = slower). Default {@link DEFAULT_CAMERA_POSITION_LAG}. */
  cameraPositionLag?: number
  /** Opt in to swept, visibility-aware third-person following. V toggles the overview in play. */
  safeFollow?: boolean
  /** Fade the followed character near the camera lens. Defaults to off. */
  fadeFollowCharacter?: boolean
  adaptiveFollow?: AdaptiveFollowSettings
  defaultPosition?: Vec3
  defaultRotation?: Rotation
  editorFreePose?: EditorFreePose
}

/**
 * Play session snapshot of follow / orbit / first-person camera for one avatar.
 * Used only in memory when switching avatars (not persisted to world JSON).
 */
export interface AvatarFocusSnapshot {
  control: CameraControl
  mode: CameraMode
  target: string
  distance?: number
  height?: number
  orbitYaw: number
  orbitPitch: number
  orbitDistance: number
  followTargetOffset?: Vec3
  /** Degrees; vertical framing vs target pivot (−45…45). */
  targetVerticalAngle?: number
}

/**
 * Persisted preferred camera for an avatar (subset of {@link CameraConfig} plus orbit saved from the live view).
 */
export interface EntityPreferredCamera extends Partial<CameraConfig> {
  orbitYaw?: number
  orbitPitch?: number
  orbitDistance?: number
}

/** Optional: entity can be selected as play avatar (+ / − cycle, scripts). */
export interface EntityAvatarConfig {
  /** Default true when `avatar` is present. Set false to omit from the avatar roster. */
  enabled?: boolean
  /** First-time focus defaults when no session snapshot exists for this entity. */
  preferredCamera?: EntityPreferredCamera
}

export interface DirectionalLightConfig {
  direction?: Vec3
  color?: Color
  intensity?: number
  /**
   * Radius in world units around the viewer that the directional shadow map covers. Coverage follows
   * the camera and never grows with the world, so texel density stays predictable: half-extent is
   * `shadowDistance * 1.1` (see `shadowCameraExtentForDistance`). Casters beyond
   * `shadowDistance * 1.2` stop casting (`shouldCastShadowAtDistance`).
   *
   * Omitted: 70 world units — `recommendedShadowDistance(null)` for a 1024² map at ~15 cm texels.
   * Clamped to 1–500 by `resolveShadowDistance`.
   */
  shadowDistance?: number
  /**
   * Shadow map edge length in texels. Must be a power of two; omitted: 1024.
   * `resolveShadowMapSize` rounds to the nearest power of two and clamps to 256–4096 (three.js
   * additionally clamps to the GPU's `maxTextureSize`).
   */
  shadowMapSize?: number
}

/**
 * Static world-space point light (`THREE.PointLight`). Extra light on top of
 * `ambientLight` / `directionalLight`, mainly for enclosed interiors. Never casts shadows —
 * adding one costs one more per-fragment light loop, not a shadow map.
 */
export interface PointLightConfig {
  position: Vec3
  color?: Color
  /** Luminous intensity multiplier. Omitted: 1. */
  intensity?: number
  /** Range in world units where the light reaches zero. Omitted: 0 = no cutoff (three.js). */
  distance?: number
  /** Falloff exponent over distance. Omitted: 2 (physical inverse-square). */
  decay?: number
}

/**
 * Static world-space spot light (`THREE.SpotLight`): a point light limited to a cone. Same defaults
 * as {@link PointLightConfig}. Never casts shadows.
 */
export interface SpotLightConfig extends PointLightConfig {
  /** World point the cone is aimed at. Omitted: straight down from `position`. */
  target?: Vec3
  /** Cone half-angle in radians (three.js). Omitted: `Math.PI / 3`. Clamped to `Math.PI / 2`. */
  angle?: number
  /** Soft edge fraction of the cone, 0–1. Omitted: 0 (hard edge). */
  penumbra?: number
}

/** A point light after defaulting and clamping; all fields are the final three.js values. */
export interface ResolvedPointLight {
  position: Vec3
  color: Vec3
  intensity: number
  distance: number
  decay: number
}

/** A spot light after defaulting and clamping; `target` defaults to straight down from `position`. */
export interface ResolvedSpotLight extends ResolvedPointLight {
  target: Vec3
  angle: number
  penumbra: number
}

/** `THREE.PointLight` defaults when a world omits the fields. */
export const DEFAULT_POINT_LIGHT = { color: [1, 1, 1], intensity: 1, distance: 0, decay: 2 } as const

/** `THREE.SpotLight` cone defaults when a world omits `angle` / `penumbra`. */
export const DEFAULT_SPOT_LIGHT = { angle: Math.PI / 3, penumbra: 0 } as const

/** Rapier-style sleep tuning: negative linearThreshold or angularThreshold disables that velocity check. */
export interface WorldSleepingSettings {
  linearThreshold: number
  angularThreshold: number
  timeUntilSleep: number
}

/** Defaults aligned with Rapier docs (~normalized linear 0.4, angular 0.5 rad/s, 2s). */
export const RECOMMENDED_SLEEPING_SETTINGS: WorldSleepingSettings = {
  linearThreshold: 0.4,
  angularThreshold: 0.5,
  timeUntilSleep: 2.0,
}

/**
 * Hide-entity culling: a hard distance cap, a projected-size rule and optional physics/script sleep.
 *
 * Size-rule precedence (resolved by {@link resolveDistanceCullingSettings}; the pass never reads the
 * ratio of its own accord):
 * 1. World states `minScreenPixels` → that many CSS pixels is the threshold. `0` disables the size
 *    rule, leaving only the hard cap.
 * 2. World states only `minSizeDistanceRatio` → the legacy ratio is converted to pixels per frame
 *    with `minPixelsForLegacyRatio(ratio, viewportHeightPx, fovRadians)`, so worlds authored against
 *    the ratio keep the cut-off they were tuned for.
 * 3. Neither → {@link DEFAULT_MIN_SCREEN_PIXELS}.
 *
 * `minSizeDistanceRatio` is optional and deprecated: only worlds that already state it keep the
 * legacy cut-off, and {@link DEFAULT_DISTANCE_CULLING} deliberately does not state it, so anything
 * built from the defaults runs the pixel rule rather than the historical 0.02 ratio.
 */
export interface DistanceCullingSettings {
  maxDistance: number
  /**
   * Deprecated legacy `worldSize / distance` ratio. Honoured only when the world states it and omits
   * `minScreenPixels`; see the precedence list above. New worlds should not write it.
   */
  minSizeDistanceRatio?: number
  /** When true, freeze Rapier bodies and skip scripts for culled entities. */
  sleepCulled?: boolean
  /**
   * Objects whose bounding sphere projects to at least this many CSS pixels stay visible.
   * Default {@link DEFAULT_MIN_SCREEN_PIXELS} (2). `0` disables the size rule.
   */
  minScreenPixels?: number
  /**
   * Hysteresis band around the pixel threshold, as a fraction of it (0–1). A culled object is kept
   * hidden until it grows past `minScreenPixels * (1 + fraction)`, a visible one until it shrinks
   * below `minScreenPixels * (1 - fraction)`, so objects on the boundary do not flicker.
   * Default {@link DEFAULT_HYSTERESIS_FRACTION} (0.2). `0` disables hysteresis.
   */
  hysteresisFraction?: number
}

/** Engine default projected-size threshold: objects larger than 2 CSS pixels stay visible. */
export const DEFAULT_MIN_SCREEN_PIXELS = 2

/** Engine default hysteresis band (fraction of the pixel threshold); 0 would flicker. */
export const DEFAULT_HYSTERESIS_FRACTION = 0.2

/**
 * Engine defaults when `distanceCulling` is omitted.
 *
 * States no `minSizeDistanceRatio` on purpose: spreading these defaults must not opt a world into the
 * deprecated ratio, so the {@link DEFAULT_MIN_SCREEN_PIXELS} pixel rule applies (see
 * {@link DistanceCullingSettings}).
 */
export const DEFAULT_DISTANCE_CULLING: DistanceCullingSettings = {
  maxDistance: 2000,
}

/**
 * World settings after defaulting, clamping and size-rule precedence.
 *
 * `minScreenPixels` is either an absolute pixel threshold or `null`, in which case
 * `legacyMinSizeDistanceRatio` has to be converted with the frame's viewport height and main-camera
 * vertical FOV (the conversion is view dependent, the world settings are not).
 */
export interface ResolvedDistanceCullingSettings {
  maxDistance: number
  /** Freeze bodies and skip scripts for culled entities (`sleepCulled`). */
  sleepCulled: boolean
  /** Absolute pixel threshold, or `null` when it still has to be derived from the legacy ratio. */
  minScreenPixels: number | null
  /** Legacy ratio the world authored; `null` unless rule 2 above applies. */
  legacyMinSizeDistanceRatio: number | null
  /** Hysteresis band as a fraction of the pixel threshold (0–1); 0 disables it. */
  hysteresisFraction: number
}

function hasOwn(source: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(source, key)
}

function clampFraction(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_HYSTERESIS_FRACTION
  return Math.min(1, Math.max(0, value))
}

function clampPixels(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MIN_SCREEN_PIXELS
  return Math.max(0, value)
}

/**
 * `undefined` → engine defaults (culling on). `false` → off.
 *
 * Pass `out` to fill a per-frame scratch object instead of allocating; the returned object is then
 * the same instance on every call that resolves to a non-null result.
 */
export function resolveDistanceCullingSettings(
  raw: false | DistanceCullingSettings | undefined,
  out?: ResolvedDistanceCullingSettings,
): ResolvedDistanceCullingSettings | null {
  if (raw === false) return null
  const authored: DistanceCullingSettings | null = raw ?? null
  const target: ResolvedDistanceCullingSettings = out ?? {
    maxDistance: 0,
    sleepCulled: false,
    minScreenPixels: null,
    legacyMinSizeDistanceRatio: null,
    hysteresisFraction: 0,
  }

  const maxDistance = authored && Number.isFinite(authored.maxDistance)
    ? Math.max(0, authored.maxDistance)
    : DEFAULT_DISTANCE_CULLING.maxDistance
  target.maxDistance = maxDistance
  target.sleepCulled = authored?.sleepCulled === true
  target.hysteresisFraction = clampFraction(
    authored && Number.isFinite(authored.hysteresisFraction)
      ? (authored.hysteresisFraction as number)
      : DEFAULT_HYSTERESIS_FRACTION,
  )

  // Precedence: explicit pixels > authored legacy ratio > engine pixel default. "Authored" means the
  // document states the field, so a world that still carries `minSizeDistanceRatio` keeps the legacy
  // cut-off it was tuned for, while the defaults (which omit it) resolve to the pixel rule.
  if (authored && hasOwn(authored, 'minScreenPixels') && authored.minScreenPixels != null) {
    target.minScreenPixels = clampPixels(authored.minScreenPixels)
    target.legacyMinSizeDistanceRatio = null
  } else if (
    authored &&
    hasOwn(authored, 'minSizeDistanceRatio') &&
    Number.isFinite(authored.minSizeDistanceRatio) &&
    (authored.minSizeDistanceRatio as number) > 0
  ) {
    target.minScreenPixels = null
    target.legacyMinSizeDistanceRatio = authored.minSizeDistanceRatio as number
  } else {
    target.minScreenPixels = DEFAULT_MIN_SCREEN_PIXELS
    target.legacyMinSizeDistanceRatio = null
  }
  return target
}

/** Linear distance fog (`THREE.Fog`); color defaults to sky color when omitted. */
export interface FogSettings {
  color?: Color
  /** World units where fog begins. Default 10. */
  near?: number
  /** World units where fog is fully opaque. Default 200. */
  far?: number
}

export const DEFAULT_FOG: Required<FogSettings> = {
  color: [0.4, 0.6, 0.9],
  near: 10,
  far: 200,
}

/**
 * `undefined` or `false` → off. Object is merged over defaults; color falls back to `skyColor`.
 */
export function resolveFogSettings(
  raw: false | FogSettings | undefined,
  skyColor?: Color,
): FogSettings | null {
  if (raw === false || raw == null) return null
  const color =
    (raw.color?.slice(0, 3) as Vec3 | undefined) ??
    (skyColor?.slice(0, 3) as Vec3 | undefined) ??
    DEFAULT_FOG.color
  let near = raw.near ?? DEFAULT_FOG.near
  let far = raw.far ?? DEFAULT_FOG.far
  if (!Number.isFinite(near)) near = DEFAULT_FOG.near
  if (!Number.isFinite(far)) far = DEFAULT_FOG.far
  near = Math.max(0, near)
  far = Math.max(near + 0.01, far)
  return { color, near, far }
}

/** Tone-mapping curve while exposure adaptation is on. `linear` is identity at exposure 1. */
export type ExposureToneMapping = 'linear' | 'aces' | 'agx' | 'neutral'

/** The dark frame a world opens on; the exposure then opens up to the metered value. */
export interface ExposureWakeUp {
  /** Exposure written on the first frame. Default {@link DEFAULT_EXPOSURE_WAKE_UP_FROM}. */
  from?: number
  /** Seconds until the metered exposure is reached. Default {@link DEFAULT_EXPOSURE_WAKE_UP_SECONDS}. */
  seconds?: number
}

/**
 * Opt-in camera exposure (eye adaptation), approximating how a camera or an eye re-exposes when the
 * player walks from a lit nave into the sun and back.
 *
 * The runtime meters the light that actually reaches the player — ambient, the directional light
 * while the sky above is open (one physics ray upward), and every point/spot light with the same
 * distance and cone falloff three.js uses — then drives `renderer.toneMappingExposure` toward
 * `referenceLuminance / measured`, clamped to [`minExposure`, `maxExposure`]. Adaptation is
 * asymmetric on purpose: brighter scenes are matched quickly, darkness slowly.
 *
 * Omitted or `false` → off. Then the renderer keeps `NoToneMapping` and every world looks exactly
 * as it did before this setting existed.
 */
export interface ExposureSettings {
  /**
   * Local light level that maps to exposure 1. Calibration for the world's own light intensities:
   * raise it to sit brighter, lower it to sit darker. Default
   * {@link DEFAULT_EXPOSURE_REFERENCE_LUMINANCE}.
   */
  referenceLuminance?: number
  /** Floor of the exposure range, i.e. how dark a very bright place may be rendered. Default 0.45. */
  minExposure?: number
  /** Ceiling of the exposure range, i.e. how far a dark room may be lifted. Default 2.4. */
  maxExposure?: number
  /** Seconds to adapt when the scene gets brighter (fast, like a pupil closing). Default 1.2. */
  adaptSeconds?: number
  /** Seconds to adapt when the scene gets darker (slow, like dark adaptation). Default 3. */
  adaptToDarkSeconds?: number
  /**
   * How far above the player a solid ceiling still counts as "covered", in metres. One ray is cast
   * upward every {@link EXPOSURE_PROBE_INTERVAL_SECONDS}; a hit inside this distance hides the
   * directional light from the meter. Default 40 (a 25 m cathedral vault fits).
   */
  coverDistance?: number
  /** Tone-mapping curve. Default `'linear'`, which is the identity curve at exposure 1. */
  toneMapping?: ExposureToneMapping
  /** Open the world from a dark frame. Omitted → no wake-up, exposure starts already settled. */
  wakeUp?: false | ExposureWakeUp
}

export const DEFAULT_EXPOSURE_REFERENCE_LUMINANCE = 1.6
export const DEFAULT_EXPOSURE_MIN = 0.45
export const DEFAULT_EXPOSURE_MAX = 2.4
export const DEFAULT_EXPOSURE_ADAPT_SECONDS = 1.2
export const DEFAULT_EXPOSURE_ADAPT_TO_DARK_SECONDS = 3
export const DEFAULT_EXPOSURE_COVER_DISTANCE = 40
export const DEFAULT_EXPOSURE_WAKE_UP_FROM = 0.1
export const DEFAULT_EXPOSURE_WAKE_UP_SECONDS = 3

/** Fully resolved exposure settings; every field is present and clamped to a usable range. */
export interface ResolvedExposure {
  referenceLuminance: number
  minExposure: number
  maxExposure: number
  adaptSeconds: number
  adaptToDarkSeconds: number
  coverDistance: number
  toneMapping: ExposureToneMapping
  wakeUp: { from: number; seconds: number } | null
}

/**
 * `undefined` or `false` → `null` (exposure adaptation off, no tone mapping change). Otherwise the
 * object is merged over the defaults and clamped; an unusable number falls back to its default
 * rather than producing a black or a blown-out canvas.
 */
export function resolveExposureSettings(
  raw: false | ExposureSettings | undefined,
): ResolvedExposure | null {
  if (raw === false || raw == null) return null

  const minExposure = Math.max(0.01, finiteOr(raw.minExposure, DEFAULT_EXPOSURE_MIN))
  const maxExposure = Math.max(minExposure, finiteOr(raw.maxExposure, DEFAULT_EXPOSURE_MAX))
  const wakeUpRaw = raw.wakeUp
  const wakeUp =
    wakeUpRaw === false || wakeUpRaw == null
      ? null
      : {
          from: Math.max(0, finiteOr(wakeUpRaw.from, DEFAULT_EXPOSURE_WAKE_UP_FROM)),
          seconds: Math.max(0, finiteOr(wakeUpRaw.seconds, DEFAULT_EXPOSURE_WAKE_UP_SECONDS)),
        }

  return {
    referenceLuminance: Math.max(
      1e-4,
      finiteOr(raw.referenceLuminance, DEFAULT_EXPOSURE_REFERENCE_LUMINANCE),
    ),
    minExposure,
    maxExposure,
    adaptSeconds: Math.max(0.05, finiteOr(raw.adaptSeconds, DEFAULT_EXPOSURE_ADAPT_SECONDS)),
    adaptToDarkSeconds: Math.max(
      0.05,
      finiteOr(raw.adaptToDarkSeconds, DEFAULT_EXPOSURE_ADAPT_TO_DARK_SECONDS),
    ),
    coverDistance: Math.max(0.5, finiteOr(raw.coverDistance, DEFAULT_EXPOSURE_COVER_DISTANCE)),
    toneMapping: resolveExposureToneMapping(raw.toneMapping),
    // A zero-length wake-up would be a single dark frame; treat it as switched off.
    wakeUp: wakeUp && wakeUp.seconds > 0 ? wakeUp : null,
  }
}

function resolveExposureToneMapping(raw: ExposureToneMapping | undefined): ExposureToneMapping {
  return raw === 'aces' || raw === 'agx' || raw === 'neutral' || raw === 'linear' ? raw : 'linear'
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback
}

function resolveLightColor(raw: Color | undefined): Vec3 {
  const [r, g, b] = raw ?? DEFAULT_POINT_LIGHT.color
  return [finiteOr(r, 1), finiteOr(g, 1), finiteOr(b, 1)]
}

function resolveLightPosition(raw: Vec3 | undefined): Vec3 | null {
  if (!Array.isArray(raw) || raw.length < 3) return null
  const [x, y, z] = raw
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null
  return [x, y, z]
}

/**
 * Normalise `world.pointLights` into the final three.js values; entries without a usable
 * `position` are dropped (a light at the origin is never what a world meant). Omitted or empty
 * input yields `[]`, so a world without the field creates no extra light.
 */
export function resolveWorldPointLights(raw: PointLightConfig[] | undefined): ResolvedPointLight[] {
  if (!Array.isArray(raw)) return []
  const lights: ResolvedPointLight[] = []
  for (const entry of raw) {
    const position = resolveLightPosition(entry?.position)
    if (!position) continue
    lights.push({
      position,
      color: resolveLightColor(entry.color),
      intensity: Math.max(0, finiteOr(entry.intensity, DEFAULT_POINT_LIGHT.intensity)),
      distance: Math.max(0, finiteOr(entry.distance, DEFAULT_POINT_LIGHT.distance)),
      decay: Math.max(0, finiteOr(entry.decay, DEFAULT_POINT_LIGHT.decay)),
    })
  }
  return lights
}

/**
 * Normalise `world.spotLights` like {@link resolveWorldPointLights}, aiming at `target` when given
 * and straight down from the light otherwise. Clamped: `angle` in (0, PI/2], `penumbra` 0–1.
 */
export function resolveWorldSpotLights(raw: SpotLightConfig[] | undefined): ResolvedSpotLight[] {
  if (!Array.isArray(raw)) return []
  const lights: ResolvedSpotLight[] = []
  for (const entry of raw) {
    const position = resolveLightPosition(entry?.position)
    if (!position) continue
    const target = resolveLightPosition(entry.target) ?? [position[0], position[1] - 1, position[2]]
    lights.push({
      position,
      target,
      color: resolveLightColor(entry.color),
      intensity: Math.max(0, finiteOr(entry.intensity, DEFAULT_POINT_LIGHT.intensity)),
      distance: Math.max(0, finiteOr(entry.distance, DEFAULT_POINT_LIGHT.distance)),
      decay: Math.max(0, finiteOr(entry.decay, DEFAULT_POINT_LIGHT.decay)),
      angle: Math.min(Math.PI / 2, Math.max(1e-4, finiteOr(entry.angle, DEFAULT_SPOT_LIGHT.angle))),
      penumbra: Math.min(1, Math.max(0, finiteOr(entry.penumbra, DEFAULT_SPOT_LIGHT.penumbra))),
    })
  }
  return lights
}

/** Fixed-step bounds: 15 Hz … 240 Hz (seconds per step). */
export const SIMULATION_FIXED_DT_MIN = 1 / 240
export const SIMULATION_FIXED_DT_MAX = 1 / 15

export const SIMULATION_MAX_STEPS_MIN = 1
export const SIMULATION_MAX_STEPS_MAX = 10

export const SIMULATION_TIME_SCALE_MIN = 0.1
export const SIMULATION_TIME_SCALE_MAX = 5

/** Semi-fixed timestep tuning; see `resolveSimulationSettings` and SceneView accumulator. */
export interface SimulationSettings {
  /** Simulation step in seconds. Default 1/60. Clamped to {@link SIMULATION_FIXED_DT_MIN}…{@link SIMULATION_FIXED_DT_MAX}. */
  fixedDt?: number
  /** Max physics/transformer steps per render frame (spiral-of-death guard). Default 4. Clamped 1…10. */
  maxStepsPerFrame?: number
  /** Simulation speed multiplier. 1 = real time, 2 = double speed, 0.5 = half speed. Default 1. Clamped 0.1…5. */
  timeScale?: number
}

export const DEFAULT_SIMULATION: Required<SimulationSettings> = {
  fixedDt: 1 / 60,
  maxStepsPerFrame: 4,
  timeScale: 1,
}

export function resolveSimulationSettings(raw?: SimulationSettings): Required<SimulationSettings> {
  const fixedDt = raw?.fixedDt ?? DEFAULT_SIMULATION.fixedDt
  const maxStepsPerFrame = raw?.maxStepsPerFrame ?? DEFAULT_SIMULATION.maxStepsPerFrame
  const timeScale = raw?.timeScale ?? DEFAULT_SIMULATION.timeScale
  return {
    fixedDt: Math.min(SIMULATION_FIXED_DT_MAX, Math.max(SIMULATION_FIXED_DT_MIN, fixedDt)),
    maxStepsPerFrame: Math.min(
      SIMULATION_MAX_STEPS_MAX,
      Math.max(SIMULATION_MAX_STEPS_MIN, Math.floor(maxStepsPerFrame)),
    ),
    timeScale: Math.min(SIMULATION_TIME_SCALE_MAX, Math.max(SIMULATION_TIME_SCALE_MIN, timeScale)),
  }
}

/**
 * GPU backend choice for a world. `'auto'` means "WebGPU when the browser exposes a GPU adapter,
 * otherwise WebGL". The bare backend names (`'webgl' | 'webgpu'`) are the resolved form
 * (`RenderBackend` in `@/runtime/sceneRenderer`).
 */
export type RenderBackendSetting = 'webgl' | 'webgpu' | 'auto'

/** WebGL is the default until the WebGPU paths are benchmarked (`plan-webgpu-meshlet.md`). */
export const DEFAULT_RENDER_BACKEND: RenderBackendSetting = 'webgl'

/** Meshlet pipeline is on by default, but only ever used when the backend resolves to WebGPU. */
export const DEFAULT_MESHLET_PIPELINE = true

export interface WorldSettings {
  gravity?: Vec3
  wind?: Vec3
  /** Optional custom sleep timer applied in PhysicsWorld when set. */
  sleeping?: WorldSleepingSettings
  /**
   * Omitted = enabled with {@link DEFAULT_DISTANCE_CULLING} and the
   * {@link DEFAULT_MIN_SCREEN_PIXELS} projected-size rule. `false` = disabled.
   * Legacy `radius` / `minSize` are migrated to `maxDistance` / `minSizeDistanceRatio`.
   */
  distanceCulling?: false | DistanceCullingSettings
  sound?: SoundSettings
  ambientLight?: Color
  directionalLight?: DirectionalLightConfig
  /**
   * Extra static point lights in world space, added on top of `ambientLight` / `directionalLight`.
   * Omitted or empty: no extra light is created, so the scene looks exactly as before. No shadows.
   * Engine budget: at most 32 entries (`maxItems` in `world-schema.json`); each one is another
   * per-fragment light loop in every lit material, so a longer list is rejected, never truncated.
   */
  pointLights?: PointLightConfig[]
  /**
   * Extra static spot lights (aimed cones), same semantics as {@link pointLights}. Omitted or
   * empty: nothing is created. No shadows. Engine budget: at most 32 entries (`maxItems` in
   * `world-schema.json`); a longer list is rejected, never truncated.
   */
  spotLights?: SpotLightConfig[]
  skyColor?: Color
  skybox?: string
  /** Linear distance fog. Omitted or `false` = disabled. */
  fog?: false | FogSettings
  /**
   * Camera exposure (eye adaptation): re-exposes when the player enters a room or steps into the
   * open. Omitted or `false` = off, which keeps the renderer on `NoToneMapping`. See
   * {@link ExposureSettings}.
   */
  exposure?: false | ExposureSettings
  camera?: CameraConfig
  /** Horizontal camera FOV in degrees ({@link HORIZONTAL_FOV_MIN_DEG}–{@link HORIZONTAL_FOV_MAX_DEG}). Omitted → {@link DEFAULT_HORIZONTAL_FOV_DEG}. */
  fovDegrees?: number
  /** Semi-fixed timestep (accumulator); omit for {@link DEFAULT_SIMULATION}. */
  simulation?: SimulationSettings
  /** When true, show last-frame ms / fps overlay on the scene canvas. */
  showFrameStats?: boolean
  /** Builder sim: always draw `api.visualizeLine` for this entity (without Visualize gizmo). */
  debugTargetLineEntityId?: string
  /**
   * When not `false`, the renderer uses a logarithmic depth buffer (less z-fighting where meshes
   * intersect, especially from far away). Honoured by `WebGLRenderer` and by the standard
   * `WebGPURenderer` path; **ignored** on the meshlet path, which needs `reversedDepthBuffer` instead
   * (see `agent-context/plan-webgpu-meshlet.md`).
   * Omitted or `true`: enabled. `false`: disabled (linear depth only).
   */
  logarithmicDepthBuffer?: boolean
  /**
   * Which GPU backend to build for.
   * - `'webgl'` / omitted → `WebGLRenderer` (default; unchanged behaviour)
   * - `'webgpu'` → `WebGPURenderer`, silently falls back to WebGL when the browser has no adapter
   * - `'auto'` → WebGPU when an adapter is available, otherwise WebGL
   */
  renderBackend?: RenderBackendSetting
  /**
   * Attach the official `MeshletDrawingPipeline` (cluster LOD + GPU culling) when the backend
   * resolves to WebGPU. Omitted or `true`: enabled. Only meaningful on the WebGPU backend — the
   * WebGL path and the standard WebGPU path ignore it.
   */
  meshletPipeline?: boolean
  /**
   * Passed to `THREE.VideoTexture.anisotropy` for material video maps (1–16; GPU may clamp). Higher values improve grazing-angle filtering.
   * Omitted: {@link DEFAULT_VIDEO_TEXTURE_MAX_ANISOTROPY}.
   */
  videoTextureMaxAnisotropy?: number
  /**
   * WebGL canvas pixel ratio relative to `window.devicePixelRatio`.
   * - `'low'` → 1× (sharpest perf win on HiDPI)
   * - `'medium'` / omitted → min(dpr, 1.5) (default)
   * - `'high'` → min(dpr, 2)
   */
  renderPixelRatio?: 'low' | 'medium' | 'high'
  /**
   * When not `false`, directional-light shadow maps are enabled on the renderer.
   * Omitted or `true`: enabled. `false`: disabled (saves GPU).
   */
  shadowsEnabled?: boolean
}

/** Default `VideoTexture.anisotropy` when `videoTextureMaxAnisotropy` is omitted. */
export const DEFAULT_VIDEO_TEXTURE_MAX_ANISOTROPY = 16

/**
 * Resolve the actual pixel ratio for `WebGLRenderer.setPixelRatio`.
 * `dpr` defaults to `window.devicePixelRatio` when called in-browser.
 */
export function resolvedPixelRatio(
  settings?: Pick<WorldSettings, 'renderPixelRatio'>,
  dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1,
): number {
  switch (settings?.renderPixelRatio) {
    case 'low':
      return 1
    case 'high':
      return Math.min(dpr, 2)
    default:
      return Math.min(dpr, 1.5)
  }
}

/** `false` disables logarithmic depth; omitted or `true` enables (default). */
export function resolvedLogarithmicDepthBuffer(
  settings?: Pick<WorldSettings, 'logarithmicDepthBuffer'>,
): boolean {
  return settings?.logarithmicDepthBuffer !== false
}

/** `false` disables shadow maps; omitted or `true` enables (default). */
export function resolvedShadowsEnabled(settings?: Pick<WorldSettings, 'shadowsEnabled'>): boolean {
  return settings?.shadowsEnabled !== false
}

/** Omitted defaults to `'webgl'` — WebGL stays the default backend until WebGPU is benchmarked. */
export function resolvedRenderBackend(
  settings?: Pick<WorldSettings, 'renderBackend'>,
): RenderBackendSetting {
  const raw = settings?.renderBackend
  return raw === 'webgpu' || raw === 'auto' ? raw : DEFAULT_RENDER_BACKEND
}

/**
 * `false` disables the meshlet pipeline; omitted or `true` enables it (default).
 *
 * The flag only matters when the backend resolves to WebGPU; it is ignored on WebGL.
 */
export function resolvedMeshletPipeline(
  settings?: Pick<WorldSettings, 'meshletPipeline'>,
): boolean {
  return settings?.meshletPipeline !== false
}

/** Clamp to 1–16 for Three.js `VideoTexture.anisotropy`. */
export function clampVideoTextureMaxAnisotropy(raw: number | undefined): number {
  if (raw === undefined) return DEFAULT_VIDEO_TEXTURE_MAX_ANISOTROPY
  if (!Number.isFinite(raw)) return DEFAULT_VIDEO_TEXTURE_MAX_ANISOTROPY
  const n = Math.round(raw)
  return Math.min(16, Math.max(1, n))
}

export interface SoundSettings {
  assetId?: string
  volume?: number
  loop?: boolean
  autoplay?: boolean
}

export interface AssetRef {
  path?: string
  type?: 'texture' | 'model' | 'cubeTexture' | 'audio' | 'video'
}

/** Mesh decimation backend; `meshoptimizer` tunes flags/error, `simplifyModifier` is the count-driven, UV-weighted variant (both meshoptimizer based since three r188). */
export type SimplificationAlgorithm = 'meshoptimizer' | 'simplifyModifier'

export interface TrimeshSimplificationConfig {
  enabled?: boolean  // Whether to enable simplification
  maxTriangles?: number  // Maximum triangles (e.g., 5000)
  targetReduction?: number  // Alternative: percentage to reduce (0.0-1.0, e.g., 0.5 = 50% reduction)
  /** Default `meshoptimizer`. */
  algorithm?: SimplificationAlgorithm
  /**
   * Meshoptimizer relative error vs mesh extent; default 0.01 (≈1%). Not multiplied by `getScale()`.
   * Larger values allow more aggressive decimation; schema minimum 0.0001, no maximum.
   */
  maxError?: number
}

export type Shape =
  | { type: 'box'; width: number; height: number; depth: number }
  | { type: 'sphere'; radius: number }
  | { type: 'cylinder'; radius: number; height: number }
  | { type: 'capsule'; radius: number; height: number }
  | { type: 'cone'; radius: number; height: number }
  | { type: 'pyramid'; baseSize: number; height: number }
  | { type: 'plane'; normal?: Vec3 }
  | { type: 'trimesh'; model: string; simplification?: TrimeshSimplificationConfig }

export interface MaterialRef {
  color?: Color
  map?: string
  roughness?: number
  metalness?: number
  /** Opacity 0–1; default 1 (fully opaque). When below 1, renderer uses transparent blending. */
  opacity?: number
  // Advanced texture properties
  mapRepeat?: Vec3  // [x, y] UV repeat
  mapWrapS?: 'repeat' | 'clampToEdge' | 'mirroredRepeat'
  mapWrapT?: 'repeat' | 'clampToEdge' | 'mirroredRepeat'
  mapRotation?: number  // rotation in radians
  mapOffset?: Vec3  // [x, y] UV offset
}

/** Event types for entity scripts. Each script declares one event. */
export type ScriptEvent = 'onSpawn' | 'onUpdate' | 'onCollision' | 'onTimer'

/** Script definition: event-bound at data level. onTimer requires interval (seconds). */
export type ScriptDef =
  | { event: 'onSpawn' | 'onUpdate' | 'onCollision'; source: string }
  | { event: 'onTimer'; interval: number; source: string }

/**
 * Legacy entity scripts format (event → script ID). Used only for migration from old world JSON.
 * @internal
 */
export interface EntityScriptsLegacy {
  onSpawn?: string
  onUpdate?: string
  onCollision?: string
  [key: string]: string | undefined
}

export interface VehicleSuspensionSettings {
  scale?: number
  stiffness?: number
  compression?: number
  rebound?: number
  travel?: number
  grip?: number
  rollingResistance?: number
}

/**
 * Extra collider attached to the entity body that follows a named model node every frame,
 * so a swinging or raised part (crane arm, bucket, tail) is confined by physics instead of
 * passing through other entities. `shape` dimensions are body units (metres) and ignore
 * `Entity.scale`; `offset` and `rotation` are relative to the node.
 */
export interface ModelColliderSpec {
  /** Model node the collider follows, e.g. `Arm`. */
  nodeName: string
  /** Primitive shape in body units. Sizing follows the node's animated pose, not the entity scale. */
  shape: Shape
  /** Offset from the node origin in the node's frame, body units. */
  offset?: Vec3
  /** Euler rotation relative to the node, radians. */
  rotation?: Rotation
}

/** A box in a static body's local frame. Dimensions and position are in metres. */
export interface CompoundBox {
  position: Vec3
  /** Euler angles in radians relative to the body. */
  rotation?: Rotation
  width: number
  height: number
  depth: number
}

export interface Entity {
  id: string
  /** Reference to a shared character definition. */
  characterRef?: string
  /** A complete project-local copy of the shared character fields. */
  sharedCharacterSnapshot?: boolean
  name?: string
  /** Optional fixed landmark label shown on the Game Hub map. */
  mapLabel?: string
  bodyType?: 'static' | 'dynamic' | 'kinematic'
  /** Opt in on a kinematic body to collision-aware movement using its shape collider. */
  characterController?: import('@/physics/characterController').CharacterControllerSettings & {
    /** Multiplier for world gravity. Zero disables gravity. Defaults to 1. */
    gravityScale?: number
    /** Opt in to jump, climb and crouch controls. */
    verticalMotion?: import('@/physics/characterController').CharacterVerticalMotionSettings
  }
  /** Collision-aware movement for a kinematic vehicle. Dynamic vehicles keep their physics. */
  kinematicVehicleController?: import('@/physics/characterController').CharacterControllerSettings & {
    gravityScale?: number
    /** Maximum yaw change in radians per second. Defaults to PI/2. */
    maxTurnRate?: number
  }
  shape?: Shape
  /** Set false for visual-only entities. Defaults to true. The body and visual remain available. */
  colliderEnabled?: boolean
  /** Replaces the shape collider with local boxes. Static bodies with unit scale only.
   * The visual shape remains independent. Parent rotation and position are supported. */
  compoundBoxes?: CompoundBox[]
  /** Extra colliders that follow named model nodes (see {@link ModelColliderSpec}). */
  modelColliders?: ModelColliderSpec[]
  /** Optional Rapier membership and filter bit masks (16 bits each). */
  collisionGroups?: import('@/physics/collisionGroups').CollisionGroups
  /** Trigger collider that reports overlaps without blocking movement. */
  colliderSensor?: boolean
  /** Static, upright box sensor climbable from its +Z side. */
  ladder?: boolean
  /** Optional rung measurements and deliberate deck transitions for a ladder sensor. */
  ladderGeometry?: { spacing: number; firstRungOffset: number; transitions?: boolean }
  /** Set false to hide the visual while retaining physics. Defaults to true. */
  visible?: boolean
  position?: Vec3
  rotation?: Rotation
  scale?: Vec3
  model?: string
  /** Position [x,y,z] offset applied to the 3D model/trimesh only (relative to item). */
  modelPosition?: Vec3
  /** Euler [x,y,z] radians applied to the 3D model/trimesh only (relative to item). */
  modelRotation?: Rotation
  /** Scale [x,y,z] applied to the 3D model/trimesh only (relative to item). */
  modelScale?: Vec3
  /**
   * When true and entity uses a visual model on a primitive shape, render an edge
   * overlay of the physics primitive (not GLTF triangles). Ignored for trimesh.
   */
  showShapeWireframe?: boolean
  /**
   * Mesh decimation for the **visual** GLTF when `model` is set on a non-trimesh shape.
   * Collision stays the primitive; only rendering is reduced. Trimesh bodies use `shape.simplification` instead.
   */
  modelSimplification?: TrimeshSimplificationConfig
  /** When true, drawable GLTF materials use THREE.DoubleSide. When omitted/false, sides match file defaults via stored clones (or FrontSide under material override). */
  doubleSided?: boolean
  material?: MaterialRef
  mass?: number
  restitution?: number
  friction?: number
  linearDamping?: number
  angularDamping?: number
  /** Use four ray-cast wheels and suspension on a dynamic body. */
  vehicleSuspension?: boolean
  vehicleSuspensionSettings?: VehicleSuspensionSettings
  /** Script IDs from world.scripts. Each script declares its own event type. */
  scripts?: string[]
  locked?: boolean
  /** Transformer IDs referencing world.transformers registry. See migrateEntityTransformersToRegistry. */
  transformers?: string[]
  /**
   * Ordered pipe instances (**pipe stack**). `transformers` is the flattened stage-id
   * cache for runtime — updated on pipe assign/edit, not traversed per frame.
   */
  transformerPipeStack?: import('./transformer').TransformerPipeBinding[]
  /**
   * @deprecated Migrated to `transformerPipeStack` on load. Single-entry equivalent.
   * @see migrateTransformerPipeToStack
   */
  transformerPipe?: string
  /** When set, entity may be the play avatar (input + camera); see EntityAvatarConfig. */
  avatar?: EntityAvatarConfig
}

/**
 * Global (cross-project) preset: visual model + material + shape + entity scale.
 * Stored in IndexedDB `modelPresets` store, not in RennWorld.
 */
export interface ModelPreset {
  id: string
  name: string
  createdAt: number
  model?: string
  modelPosition?: Vec3
  modelRotation?: Rotation
  modelScale?: Vec3
  modelSimplification?: TrimeshSimplificationConfig
  doubleSided?: boolean
  material?: MaterialRef
  shape?: Shape
  scale?: Vec3
}

/**
 * Phase B placeholder. The rigging feature (joints between members) is described in
 * `agent-context/feature-rigging-roadmap.md`. Phase A reads/writes the field opaquely so
 * older worlds round-trip cleanly once Phase B lands.
 */
export interface RigConfig {
  joints?: unknown[]
}

/**
 * Organizational grouping of entities (and optionally nested sub-groups). Phase A is
 * purely visual — no runtime effect, no transform inheritance. See
 * `agent-context/feature-groups.md`.
 */
export interface EntityGroup {
  id: string
  name?: string
  /** Ordered list of member IDs (entity IDs and/or sub-group IDs). */
  memberIds: string[]
  /** Phase B: when set, the group is treated as a rig with joints. */
  rig?: RigConfig
  /** UI state: collapsed in the explorer tree. */
  collapsed?: boolean
}

export interface RennWorld {
  version: string
  world: WorldSettings
  entities: Entity[]
  assets?: Record<string, AssetRef>
  scripts?: Record<string, ScriptDef>
  /** World-level transformer registry. entity.transformers holds IDs into this map. */
  transformers?: Record<string, import('./transformer').TransformerDef>
  /** Named reusable transformer pipelines. */
  transformerPipes?: Record<string, import('./transformer').TransformerPipe>
  /** Optional explorer organization. Members may be entity IDs or sub-group IDs. */
  groups?: EntityGroup[]
}

export const DEFAULT_GRAVITY: Vec3 = [0, -9.81, 0]
export const DEFAULT_POSITION: Vec3 = [0, 0, 0]
export const DEFAULT_ROTATION: Rotation = [0, 0, 0]
export const DEFAULT_SCALE: Vec3 = [1, 1, 1]

/**
 * Complete entity pose (position and rotation)
 */
export type EntityPose = { position: Vec3; rotation: Rotation }

/**
 * Partial entity pose (either position or rotation, or both)
 */
export type PartialEntityPose = { position?: Vec3; rotation?: Rotation }
