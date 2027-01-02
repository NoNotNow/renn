import * as THREE from 'three'
import type { AvatarFocusSnapshot, CameraConfig, CameraControl, Vec3 } from '@/types/world'
import { DEFAULT_FREE_FLY_KEYS, type FreeFlyKeys } from '@/types/camera'
import { GameplayOrbit, ORBIT_SENSITIVITY } from './gameplayOrbit'
import { FollowObstacles, springVector } from './safeFollow'
import { FollowCharacterVisibility } from './followCharacterVisibility'
import { FollowRecovery } from './followRecovery'
import { adaptiveFollowSettings } from './adaptiveFollowSettings'

export {
  FIRST_PERSON_DOLLY_SEAT,
  FIRST_PERSON_DOLLY_MIN,
  FIRST_PERSON_DOLLY_MAX,
  FIRST_PERSON_DOLLY_PER_DISTANCE_DELTA,
  FIRST_PERSON_DOLLY_PER_LOG_ZOOM,
} from './gameplayOrbit'

const FREE_FLY_MOVE_SPEED = 8
const FREE_FLY_SPRINT_MULTIPLIER = 2
/** Translation speed multiplier while move keys held; grows without a hard cap (safety clamp only). */
const FREE_FLY_MOVE_BOOST_START = 1
const FREE_FLY_TRANSLATION_BOOST_ACCEL = 2.2
const FREE_FLY_TRANSLATION_BOOST_DECAY = 7
const FREE_FLY_MOVE_BOOST_SAFETY_MAX = 5000
/** Capped look: max yaw/pitch rate (rad/s) when arrow ramp is saturated. */
const FREE_FLY_LOOK_YAW_MAX = 0.48
const FREE_FLY_LOOK_PITCH_MAX = 0.48
/** Arrow ramp 0..1 rise/fall per second (steering only). */
const FREE_FLY_LOOK_RAMP_UP = 1.6
const FREE_FLY_LOOK_RAMP_DOWN = 2.8
/** Exponential smoothing for move velocity (higher = snappier). */
const FREE_FLY_MOVE_SMOOTH = 14
/** Smoothing for yaw/pitch rates toward ramp-limited targets. */
const FREE_FLY_LOOK_SMOOTH = 16
/** `worldUp × forward` nearly zero when looking straight up/down — use projected stable right. */
const FREE_FLY_POLE_EPS_SQ = 1e-6
const VIEW_PRESET_DISTANCE = 15
/** Edit-navigation dolly floor (Builder): keeps the camera out of the geometry it orbits. */
const ORBIT_DISTANCE_MIN = 1
/** View-ray focus distance when edit-navigation orbit has no entity pivot. */
const EDIT_NAV_FOCUS_FALLBACK_DISTANCE = 12
/** Min polar angle from +Y (rad) to avoid gimbal flip when orbiting in edit mode. */
const EDIT_NAV_POLAR_EPS = 0.08

/** Maps lag slider 1–5000 to catch-up rate (higher lag → slower / heavier). */
const CAMERA_LAG_RESPONSE_SCALE = 800
const FOLLOW_PREDICTION_SECONDS = [0.2, 0.45, 0.8] as const
const FOLLOW_ALTERNATE_ANGLES = [Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, Math.PI] as const

const FIRST_PERSON_EYE_HEIGHT = 1.6
const IDENTITY_QUATERNION = new THREE.Quaternion()

export interface CameraControllerOptions {
  camera: THREE.PerspectiveCamera
  scene: THREE.Scene
  /** Initial camera settings supplied by the caller, when different from the World. */
  cameraConfig?: CameraConfig
  getEntityPosition: (entityId: string) => THREE.Vector3 | null
  getEntityQuaternion?: (entityId: string) => THREE.Quaternion | null
  getEntityTraversal?: (entityId: string) => boolean
}

export class CameraController {
  private camera: THREE.PerspectiveCamera
  private getEntityPosition: (entityId: string) => THREE.Vector3 | null
  private getEntityQuaternion: (entityId: string) => THREE.Quaternion | null
  private getEntityTraversal: (entityId: string) => boolean
  private readonly orbit: GameplayOrbit
  private adaptiveSettings = adaptiveFollowSettings()
  private readonly followObstacles: FollowObstacles
  private readonly characterVisibility: FollowCharacterVisibility
  private readonly followRecovery: FollowRecovery
  private readonly safePosition = new THREE.Vector3()
  private readonly safeVelocity = new THREE.Vector3()
  private readonly safeGoal = new THREE.Vector3()
  private readonly safePivot = new THREE.Vector3()
  private readonly safePrevious = new THREE.Vector3()
  private readonly safePreviousRotation = new THREE.Quaternion()
  private readonly safeRotationDelta = new THREE.Quaternion()
  private readonly followRotation = new THREE.Quaternion()
  private readonly safeCarriedPosition = new THREE.Vector3()
  private readonly safeHeldOffset = new THREE.Vector3()
  private readonly safePlayerTranslation = new THREE.Vector3()
  private safeWallContact = false
  private readonly safeIntent = new THREE.Vector3()
  private readonly safeLook = new THREE.Vector3()
  private readonly safeDirection = new THREE.Vector3()
  private readonly safeTravel = new THREE.Vector3()
  private readonly safeSlide = new THREE.Vector3()
  private readonly safeSlideEnd = new THREE.Vector3()
  private readonly safeFuturePivot = new THREE.Vector3()
  private readonly safeFutureGoal = new THREE.Vector3()
  private readonly safeAlternate = new THREE.Vector3()
  private readonly safeCandidate = new THREE.Vector3()
  private readonly safeCandidateOffset = new THREE.Vector3()
  private readonly safeGoalOffset = new THREE.Vector3()
  private readonly safeGoalOffsetVelocity = new THREE.Vector3()
  private readonly safeGoalOffsetTarget = new THREE.Vector3()
  private readonly safeUp = new THREE.Vector3(0, 1, 0)
  private safeAlternateIndex = -1
  private safeRecoveryBlend = 0
  private readonly safeOverviewAnchor = new THREE.Vector3()
  private readonly safeOverviewOrigin = new THREE.Vector3()
  private readonly safeOverviewCandidate = new THREE.Vector3()
  private safeOverviewAnchorValid = false
  private safeOverviewBlockedTime = 0
  private safeTargetId: string | null = null
  private safeInitialized = false
  private safeViewHeld = false
  private safeSeekingView = false
  private safeViewSearchIndex = 0
  private safeViewBlockedTime = 0
  private safeViewClearTime = 0
  private safeJumpClearTime = 0
  private safeAligning = false
  private safeAdjustmentStart = false
  private safeManualAdjustment = false
  private safeManualIdle = 0
  private safeOverview = false
  private safeHold = 0
  private safeLimit = Infinity
  private safeObstruction = false
  private safeVisibility = true
  private get config(): CameraConfig { return this.orbit.config }
  private currentTarget = new THREE.Vector3()
  private currentOffset = new THREE.Vector3()
  private readonly desiredCameraPosition = new THREE.Vector3()
  private freeFlyKeys: FreeFlyKeys = { ...DEFAULT_FREE_FLY_KEYS }
  private readonly forward = new THREE.Vector3()
  private readonly right = new THREE.Vector3()
  private readonly up = new THREE.Vector3(0, 1, 0)
  /** When true, `update()` runs free-fly only (Builder edit-navigation mode), ignoring `config.control`. */
  private forceFreeFlyNavigation = false
  /** Per-frame wheel/drag pixels for edit-navigation orbit (not mixed with follow-mode `orbitYaw`/`orbitPitch`). */
  private editNavOrbitPixelDx = 0
  private editNavOrbitPixelDy = 0
  /** Per-frame zoom delta (same units as `setOrbitDistanceDelta` for non–first-person). */
  private editNavZoomDelta = 0
  /** Per-frame multiplicative zoom (ln of the distance ratio) for edit navigation. */
  private editNavZoomLog = 0
  private readonly editNavPivotScratch = new THREE.Vector3()
  private readonly editNavOffsetScratch = new THREE.Vector3()
  /** Virtual focus distance for dollying a free camera without a target. */
  private freeFlyFocusDistance = EDIT_NAV_FOCUS_FALLBACK_DISTANCE
  /** When set, edit-navigation orbit/zoom uses this world point instead of camera target / view focus. */
  private readonly editNavSelectionPivot = new THREE.Vector3()
  private editNavUseSelectionPivot = false
  private readonly followLookAtScratch = new THREE.Vector3()
  private readonly focusOffset = new THREE.Vector3()
  private readonly offsetForward = new THREE.Vector3()
  private readonly offsetRotation = new THREE.Quaternion()
  private readonly lookYawQuaternion = new THREE.Quaternion()
  private readonly lookPitchQuaternion = new THREE.Quaternion()
  private readonly localRight = new THREE.Vector3(1, 0, 0)
  private followLookYaw = 0
  private traversalTargetId: string | null = null
  private traversalTargetY = 0
  private vehicleShot: { position: THREE.Vector3; target: THREE.Vector3; weight: number } | null = null
  private vehicleShotRecent = 0
  private readonly cameraBlendPosition = new THREE.Vector3()
  private readonly cameraBlendRotation = new THREE.Quaternion()
  private cameraBlendTime = 0
  private readonly freeFlyMoveVel = new THREE.Vector3()
  private freeFlyYawRate = 0
  private freeFlyPitchRate = 0
  private readonly freeFlyTargetMove = new THREE.Vector3()
  private readonly freeFlyWorldUp = new THREE.Vector3(0, 1, 0)
  /** Last valid horizontal right for free-fly pitch when `up × forward` is degenerate. */
  private readonly freeFlyStableRight = new THREE.Vector3(1, 0, 0)
  /** World-space angular velocity (rad/s) for free-fly look: up * (-yawRate) + right * (-pitchRate). */
  private readonly freeFlyOmega = new THREE.Vector3()
  /** Tangent increment `omega × forward * dt` before normalizing forward. */
  private readonly freeFlyLookTangent = new THREE.Vector3()
  private readonly freeFlyIntent = new THREE.Vector3()
  /** Unbounded translation boost while move keys held; decays to FREE_FLY_MOVE_BOOST_START when idle. */
  private freeFlyMoveBoost = FREE_FLY_MOVE_BOOST_START
  /** 0..1 ramp for capped arrow look rate. */
  private freeFlyLookRamp = 0

  constructor(options: CameraControllerOptions) {
    this.camera = options.camera
    this.followObstacles = new FollowObstacles(options.scene)
    this.followRecovery = new FollowRecovery(this.followObstacles)
    this.characterVisibility = new FollowCharacterVisibility(options.scene)
    this.getEntityPosition = options.getEntityPosition
    this.getEntityQuaternion = options.getEntityQuaternion ?? (() => null)
    this.getEntityTraversal = options.getEntityTraversal ?? (() => false)
    // Avatar focus can mutate the orbit config. Keep a supplied configuration
    // independent of the caller's document or React state.
    const cam = (options.cameraConfig ? { ...options.cameraConfig } : undefined) ?? (options.scene.userData.camera as CameraConfig) ?? {
      control: 'free' as CameraControl,
      mode: 'follow',
      target: '',
      distance: 10,
      height: 2,
    }
    this.adaptiveSettings = adaptiveFollowSettings(cam.adaptiveFollow)
    this.orbit = new GameplayOrbit(cam)
    this.applyPresetIfControl()
  }

  private applyPresetIfControl(): void {
    const c = this.config.control
    if (c === 'top' || c === 'front' || c === 'right') this.setViewPreset(c)
  }

  setConfig(config: CameraConfig): void {
    if (config.target !== this.config.target || config.safeFollow !== this.config.safeFollow ||
      config.control !== this.config.control || config.mode !== this.config.mode) {
      this.resetSafeFollow()
      this.safeOverview = false
      this.followObstacles.invalidate()
    }
    const settings = adaptiveFollowSettings(config.adaptiveFollow)
    if (settings.overviewHeight !== this.adaptiveSettings.overviewHeight) this.safeOverviewAnchorValid = false
    this.adaptiveSettings = settings
    this.orbit.setConfig(config)
    this.applyPresetIfControl()
  }

  /**
   * Accumulate mouse drag deltas (pixels) into orbit yaw/pitch angles.
   * Call each frame with the delta since last frame; pass 0,0 when no drag.
   */
  setOrbitDelta(dx: number, dy: number): void {
    if (!Number.isFinite(dx)) dx = 0
    if (!Number.isFinite(dy)) dy = 0
    if (this.forceFreeFlyNavigation) {
      this.editNavOrbitPixelDx += dx
      this.editNavOrbitPixelDy += dy
      return
    }
    if (dx !== 0 || dy !== 0) this.requestSafeManualAdjustment()
    this.orbit.drag(dx, dy)
  }

  /** Adjust the orbit distance (zoom). delta > 0 = zoom out, delta < 0 = zoom in. */
  setOrbitDistanceDelta(delta: number): void {
    if (this.forceFreeFlyNavigation && this.config.mode !== 'firstPerson') {
      this.editNavZoomDelta += delta
      return
    }
    if (delta !== 0 && Number.isFinite(delta)) this.requestSafeManualAdjustment()
    this.orbit.zoomByDistance(delta)
  }

  /**
   * Multiplicative zoom: the camera distance is scaled by `exp(logDelta)` (> 0 zoom out, < 0 zoom in), so each wheel step
   * changes the view by the same percentage whether the camera is 1 m or 100 m away. First person dollies along the car
   * instead (toward the nose, then trailing behind).
   * Prefer this over `setOrbitDistanceDelta` for input devices (mouse wheel, pinch).
   */
  zoomByLog(logDelta: number): void {
    if (logDelta === 0 || !Number.isFinite(logDelta)) return
    if (this.forceFreeFlyNavigation) {
      this.editNavZoomLog += logDelta
      return
    }
    if (!this.forceFreeFlyNavigation && ['free', 'top', 'front', 'right'].includes(this.config.control ?? 'free')) {
      const nextDistance = THREE.MathUtils.clamp(this.freeFlyFocusDistance * Math.exp(logDelta), 0.1, 10000)
      this.camera.getWorldDirection(this.forward)
      this.camera.position.addScaledVector(this.forward, this.freeFlyFocusDistance - nextDistance)
      this.freeFlyFocusDistance = nextDistance
      return
    }
    this.requestSafeManualAdjustment()
    this.orbit.zoomByLog(logDelta)
  }

  getConfig(): CameraConfig {
    return this.config
  }

  /** V in play toggles an anchored, elevated overview. */
  toggleSafeFollowOverview(): boolean {
    if (!this.config.safeFollow || this.config.control !== 'follow' || this.config.mode !== 'thirdPerson') return false
    this.safeOverview = !this.safeOverview
    this.safeViewHeld = false
    this.safeWallContact = false
    this.safeSeekingView = false
    this.safeViewSearchIndex = 0
    this.safeViewBlockedTime = 0
    this.safeViewClearTime = 0
    this.safeJumpClearTime = 0
    this.safeAligning = false
    this.safeAdjustmentStart = !this.safeOverview
    this.safeManualAdjustment = !this.safeOverview
    this.safeManualIdle = 0
    this.safeOverviewAnchorValid = false
    this.safeOverviewBlockedTime = 0
    this.safeAlternateIndex = -1
    this.followRecovery.reset()
    this.safeRecoveryBlend = 0
    this.safeLimit = Infinity
    this.safeHold = 0
    return true
  }

  getSafeFollowDiagnostics(): { obstruction: boolean; visibility: boolean; overview: boolean } {
    return { obstruction: this.safeObstruction, visibility: this.safeVisibility, overview: this.safeOverview }
  }

  private resetSafeFollow(): void {
    this.followRecovery.reset()
    this.safeInitialized = false
    this.safeViewHeld = false
    this.safeWallContact = false
    this.safeSeekingView = false
    this.safeViewSearchIndex = 0
    this.safeViewBlockedTime = 0
    this.safeViewClearTime = 0
    this.safeJumpClearTime = 0
    this.safeAligning = false
    this.safeAdjustmentStart = false
    this.safeManualAdjustment = false
    this.safeManualIdle = 0
    this.safeTargetId = null
    this.safeVelocity.set(0, 0, 0)
    this.safeGoalOffsetVelocity.set(0, 0, 0)
    this.safeIntent.set(0, 0, 0)
    this.safeHold = 0
    this.safeLimit = Infinity
    this.safeObstruction = false
    this.safeVisibility = true
    this.safeOverviewAnchorValid = false
    this.safeOverviewBlockedTime = 0
    this.safeAlternateIndex = -1
  }

  private requestSafeManualAdjustment(): void {
    if (!this.config.safeFollow || this.config.control !== 'follow' ||
      this.config.mode !== 'thirdPerson' || this.safeOverview) return
    if (this.safeViewHeld) this.safeAdjustmentStart = true
    this.safeViewHeld = false
    this.safeWallContact = false
    this.safeSeekingView = false
    this.safeViewBlockedTime = 0
    this.safeViewClearTime = 0
    this.safeJumpClearTime = 0
    this.safeAligning = false
    this.safeManualAdjustment = true
    this.safeManualIdle = 0
    this.followRecovery.reset()
  }

  setFreeFlyInput(keys: Partial<FreeFlyKeys>): void {
    if (keys.w !== undefined) this.freeFlyKeys.w = keys.w
    if (keys.a !== undefined) this.freeFlyKeys.a = keys.a
    if (keys.s !== undefined) this.freeFlyKeys.s = keys.s
    if (keys.d !== undefined) this.freeFlyKeys.d = keys.d
    if (keys.shift !== undefined) this.freeFlyKeys.shift = keys.shift
    if (keys.alt !== undefined) this.freeFlyKeys.alt = keys.alt
    if (keys.arrowLeft !== undefined) this.freeFlyKeys.arrowLeft = keys.arrowLeft
    if (keys.arrowRight !== undefined) this.freeFlyKeys.arrowRight = keys.arrowRight
    if (keys.arrowUp !== undefined) this.freeFlyKeys.arrowUp = keys.arrowUp
    if (keys.arrowDown !== undefined) this.freeFlyKeys.arrowDown = keys.arrowDown
  }

  /** Reset free-fly dynamics after snapping position/quaternion from outside. */
  resetFreeFlySmoothing(): void {
    this.freeFlyMoveVel.set(0, 0, 0)
    this.freeFlyYawRate = 0
    this.freeFlyPitchRate = 0
    this.freeFlyMoveBoost = FREE_FLY_MOVE_BOOST_START
    this.freeFlyLookRamp = 0
    this.freeFlyStableRight.set(1, 0, 0)
  }

  setForceFreeFlyNavigation(enabled: boolean): void {
    this.forceFreeFlyNavigation = enabled
  }

  /**
   * Builder edit navigation: orbit around the selection centroid (or null to use camera target / focus ahead).
   * Call each frame while edit navigation is active.
   */
  setEditNavigationOrbitPivot(world: { x: number; y: number; z: number } | null): void {
    if (world === null) {
      this.editNavUseSelectionPivot = false
      return
    }
    this.editNavSelectionPivot.set(world.x, world.y, world.z)
    this.editNavUseSelectionPivot = true
  }

  setViewPreset(preset: 'top' | 'front' | 'right'): void {
    this.freeFlyFocusDistance = preset === 'top' ? VIEW_PRESET_DISTANCE : Math.hypot(VIEW_PRESET_DISTANCE, 3)
    const origin = new THREE.Vector3(0, 0, 0)
    switch (preset) {
      case 'top':
        this.camera.position.set(0, VIEW_PRESET_DISTANCE, 0)
        this.camera.up.set(0, 0, -1)
        this.camera.lookAt(origin)
        break
      case 'front':
        this.camera.position.set(0, 3, VIEW_PRESET_DISTANCE)
        this.camera.up.set(0, 1, 0)
        this.camera.lookAt(origin)
        break
      case 'right':
        this.camera.position.set(VIEW_PRESET_DISTANCE, 3, 0)
        this.camera.up.set(0, 1, 0)
        this.camera.lookAt(origin)
        break
    }
    this.resetFreeFlySmoothing()
  }

  /** Supply a world-space cinematic framing target during a vehicle transition. */
  setVehicleShot(position: THREE.Vector3, target: THREE.Vector3, weight: number): void {
    this.vehicleShot = weight > 0 ? { position: position.clone(), target: target.clone(), weight } : null
    if (weight > 0) this.vehicleShotRecent = 1
  }

  update(dt: number): void {
    this.updateBase(dt)
    const config = this.config
    const target = !this.forceFreeFlyNavigation && config.fadeFollowCharacter === true && config.control === 'follow' &&
      config.mode === 'thirdPerson' && config.target ? this.getEntityPosition(config.target) : null
    if (target) this.characterVisibility.update(config.target, this.camera.position, target)
    else this.characterVisibility.restore()
    if (this.forceFreeFlyNavigation) return
    this.vehicleShotRecent = Math.max(0, this.vehicleShotRecent - dt)
    if (this.vehicleShot) {
      const { position, target, weight } = this.vehicleShot
      const normalRotation = this.camera.quaternion.clone()
      this.camera.position.lerp(position, weight)
      const normalPosition = this.desiredCameraPosition.copy(this.camera.position)
      this.camera.lookAt(target)
      this.camera.quaternion.slerp(normalRotation, 1 - weight)
      this.camera.position.copy(normalPosition)
    }
    if (this.cameraBlendTime > 0) {
      this.cameraBlendTime = Math.max(0, this.cameraBlendTime - dt)
      const t = THREE.MathUtils.smoothstep(1 - this.cameraBlendTime / .65, 0, 1)
      this.camera.position.lerp(this.cameraBlendPosition, 1 - t)
      this.camera.quaternion.slerp(this.cameraBlendRotation, 1 - t)
    }
  }

  /** Restore view-local materials when the scene is released. */
  dispose(): void {
    this.characterVisibility.dispose()
  }

  setCharacterFragmentFadeSupported(supported: boolean): void {
    this.characterVisibility.setFragmentFadeSupported(supported)
  }

  private updateBase(dt: number): void {
    if (this.forceFreeFlyNavigation) {
      this.updateFreeFly(dt)
      this.applyEditNavigationOrbitZoom()
      return
    }
    const control: CameraControl = this.config.control ?? 'free'
    if (control === 'free') {
      this.updateFreeFly(dt)
      return
    }
    if (control === 'top' || control === 'front' || control === 'right') return

    const targetId = this.config.target
    if (!targetId) return

    const pos = this.getEntityPosition(targetId)
    if (!pos) return

    this.updateSmoothedFollowTarget(pos, dt)
    this.orbit.clampPitch()
    if (this.config.mode === 'firstPerson') {
      const entityQ = this.getEntityQuaternion(targetId) ?? IDENTITY_QUATERNION
      this.desiredCameraPosition.copy(this.currentTarget)
      this.desiredCameraPosition.y += FIRST_PERSON_EYE_HEIGHT
      this.forward.set(0, 0, -1).applyQuaternion(entityQ).normalize()
      this.desiredCameraPosition.addScaledVector(this.forward, -this.orbit.firstPersonDolly)
      this.applySmoothedCameraPosition(this.desiredCameraPosition, dt)
      this.orbit.firstPersonLook(entityQ, this.camera.quaternion)
      if (this.readFollowTargetOffset()) {
        // First person has a direction rather than a nearby orbit pivot. Aim at
        // a point ten units along that direction, shifted in world space.
        this.offsetForward.set(0, 0, -1).applyQuaternion(this.camera.quaternion)
        this.forward.copy(this.offsetForward).multiplyScalar(10).add(this.focusOffset)
        if (this.forward.lengthSq() > 1e-10) {
          this.offsetRotation.setFromUnitVectors(this.offsetForward, this.forward.normalize())
          this.camera.quaternion.premultiply(this.offsetRotation).normalize()
        }
      }
      this.camera.up.set(0, 1, 0)
      return
    }

    const targetRotation = this.orbit.isEntityRelative ? this.getEntityQuaternion(targetId) : null
    this.followRotation.identity()
    this.orbit.writeOffset(dt, this.currentOffset)
    if (targetRotation) {
      if (this.getEntityTraversal(targetId)) {
        const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(targetRotation)
        forward.y = 0
        if (forward.lengthSq() > 1e-10) {
          const yaw = Math.atan2(-forward.x, -forward.z)
          this.followRotation.setFromAxisAngle(this.up, yaw)
          this.currentOffset.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
        }
      } else {
        this.followRotation.copy(targetRotation)
        this.currentOffset.applyQuaternion(targetRotation)
      }
    }
    if (this.config.safeFollow && control === 'follow' && this.config.mode === 'thirdPerson') {
      this.placeSafeFollowCamera(pos, this.currentOffset, targetId, dt)
    } else {
      this.placeOrbitFollowCamera(this.currentOffset, dt)
    }
  }

  private placeSafeFollowCamera(pos: THREE.Vector3, offset: THREE.Vector3, targetId: string, dt: number): void {
    const settings = this.adaptiveSettings
    const step = Math.min(Math.max(dt, 0), 0.1)
    const first = !this.safeInitialized || this.safeTargetId !== targetId ||
      this.safePrevious.distanceToSquared(pos) > 25
    if (first) {
      this.resetSafeFollow()
      this.safeTargetId = targetId
      this.safePrevious.copy(pos)
      this.safeLook.copy(pos)
      this.safeInitialized = true
    }
    if (step > 0) {
      this.safeDirection.copy(pos).sub(this.safePrevious).multiplyScalar(1 / step)
      this.safeDirection.clampLength(0, 8)
      this.safeIntent.lerp(this.safeDirection, 1 - Math.exp(-step * 8))
    }
    // Keep the pivot and look target in the current player frame.
    this.safePivot.copy(pos)
    this.safePivot.y += 0.35
    this.safeLook.copy(pos)
    this.safeLook.y += 0.25
    // Carry the camera and its offset with the player before smoothing only
    // changes to the framing. The actual movement is swept below.
    this.safeCarriedPosition.copy(this.camera.position)
    this.safePlayerTranslation.copy(pos).sub(this.safePrevious)
    if (!first && !this.safeOverview) {
      this.safeRotationDelta.copy(this.safePreviousRotation).invert().premultiply(this.followRotation)
      this.safeCarriedPosition.sub(this.safePrevious).applyQuaternion(this.safeRotationDelta).add(pos)
      this.safeGoalOffset.applyQuaternion(this.safeRotationDelta)
      this.safeGoalOffsetVelocity.applyQuaternion(this.safeRotationDelta)
      this.safeVelocity.applyQuaternion(this.safeRotationDelta)
      if (this.safeViewHeld) this.safeHeldOffset.applyQuaternion(this.safeRotationDelta)
    }
    this.safePreviousRotation.copy(this.followRotation)
    this.safePrevious.copy(pos)

    const halfHeight = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.near
    const radius = Math.max(0.08, Math.hypot(this.camera.near, halfHeight, halfHeight * this.camera.aspect) + 0.025)
    if (!first && !this.safeOverview && !this.safeManualAdjustment && this.tryJumpToAlignedView(pos, offset, radius, targetId, step)) {
      return
    }
    if (this.safeViewHeld && !this.safeOverview && !first) {
      this.constrainHeldFollowPosition(pos, radius, targetId, step)
      const sight = this.safePivot.distanceTo(this.safeCarriedPosition)
      const visible = this.followObstacles.sweep(this.safePivot, this.safeCarriedPosition, 0.035, targetId) >= sight - 0.001
      this.safeViewBlockedTime = visible ? 0 : this.safeViewBlockedTime + step
      // Brief occlusion at an edge should not make the camera change sides.
      if (this.safeViewBlockedTime < 0.05) {
        if (this.safeWallContact) {
          this.safeViewClearTime = 0
          this.safeAligning = false
        } else {
          this.updateAlignedFollowView(offset, radius, targetId, step, visible)
          this.safeHeldOffset.copy(this.safeCarriedPosition).sub(pos)
        }
        this.camera.position.copy(this.safeCarriedPosition)
        this.safePosition.copy(this.camera.position)
        this.safeObstruction = !visible
        this.safeVisibility = visible
        this.followRecovery.observe(this.safePivot, this.camera.position)
        this.lookAtFollowTarget(this.safeLook)
        return
      }
      this.safeViewHeld = false
      this.safeSeekingView = true
      this.safeViewSearchIndex = 0
      this.safeAligning = false
      this.safeViewClearTime = 0
      this.safeAdjustmentStart = true
      this.safeViewBlockedTime = 0
    }
    if (this.safeAdjustmentStart) {
      this.safeGoalOffset.copy(this.safeCarriedPosition).sub(this.safePivot)
      this.safeGoalOffsetVelocity.set(0, 0, 0)
      this.safeVelocity.set(0, 0, 0)
      this.safeLimit = Infinity
      this.safeHold = 0
      this.safeAdjustmentStart = false
    }
    if (this.safeSeekingView && !this.safeOverview && this.findVisibleFollowPosition(radius, targetId)) {
      this.safeTravel.copy(this.safeAlternate).sub(this.camera.position)
      const distance = this.safeTravel.length()
      const fraction = distance > 1e-6 ? Math.min(1, 18 * step / distance) : 1
      this.camera.position.addScaledVector(this.safeTravel, fraction)
      this.safePosition.copy(this.camera.position)
      const sight = this.safePivot.distanceTo(this.camera.position)
      this.safeVisibility = this.followObstacles.sweep(this.safePivot, this.camera.position, 0.035, targetId) >= sight - 0.001
      this.safeObstruction = !this.safeVisibility
      this.followRecovery.observe(this.safePivot, this.camera.position)
      this.lookAtFollowTarget(this.safeLook)
      if (this.safeVisibility && this.followObstacles.sweep(this.safePivot, this.camera.position, radius * 2, targetId) >= sight - 0.001) {
        this.safeViewHeld = true
        this.safeSeekingView = false
        this.safeWallContact = false
        this.safeHeldOffset.copy(this.camera.position).sub(pos)
        this.followRecovery.reset()
        this.followRecovery.observe(this.safePivot, this.camera.position)
      }
      return
    }
    if (this.safeOverview) {
      const anchorDistance = this.safePivot.distanceTo(this.safeOverviewAnchor)
      const anchorBlocked = this.safeOverviewAnchorValid &&
        this.followObstacles.sweep(this.safePivot, this.safeOverviewAnchor, radius, targetId) < anchorDistance - 0.001
      this.safeOverviewBlockedTime = anchorBlocked ? this.safeOverviewBlockedTime + step : 0
      if (!this.safeOverviewAnchorValid || anchorDistance > 30 ||
        (anchorDistance < 5 && pos.distanceTo(this.safeOverviewOrigin) > 3) || this.safeOverviewBlockedTime > 0.35) {
        this.setOverviewAnchor(pos, targetId, radius)
        this.safeOverviewBlockedTime = 0
      }
      this.safeGoal.copy(this.safeOverviewAnchor)
    } else {
      this.safeGoal.copy(pos).add(offset).addScaledVector(this.safeIntent, 0.04)
    }
    this.safeDirection.copy(this.safeGoal).sub(this.safePivot)
    const desiredDistance = this.safeDirection.length()
    if (desiredDistance < 1e-6) return
    this.safeDirection.multiplyScalar(1 / desiredDistance)
    const freeDistance = this.followObstacles.sweep(this.safePivot, this.safeGoal, radius, targetId)
    const blocked = freeDistance < desiredDistance - 0.001
    // Anticipate corners before the sightline closes. The bounded prediction
    // gives the spring time to retract while the player is still visible.
    let futureLimit = desiredDistance
    let corridorLimit = desiredDistance
    for (const horizon of this.safeOverview ? [] : FOLLOW_PREDICTION_SECONDS) {
      this.safeFuturePivot.copy(this.safePivot).addScaledVector(this.safeIntent, horizon)
      this.safeFutureGoal.copy(this.safeGoal).addScaledVector(this.safeIntent, horizon)
      const futureDistance = this.safeFuturePivot.distanceTo(this.safeFutureGoal)
      const futureFree = this.followObstacles.sweep(this.safeFuturePivot, this.safeFutureGoal, radius, targetId)
      if (futureFree < futureDistance - 0.001) futureLimit = Math.min(futureLimit, Math.max(2.7, futureFree - 0.035))
      if (!first && !this.safeOverview) {
        this.safeFutureGoal.copy(this.camera.position).addScaledVector(this.safeIntent, settings.lookAhead)
        const corridorDistance = this.safeFuturePivot.distanceTo(this.safeFutureGoal)
        const corridorFree = this.followObstacles.sweep(this.safeFuturePivot, this.safeFutureGoal, radius, targetId)
        if (corridorFree < corridorDistance - 0.001) corridorLimit = Math.min(corridorLimit, Math.max(2.7, corridorFree - 0.035))
      }
    }
    const available = Math.max(0, Math.min(
      blocked ? freeDistance - 0.035 : desiredDistance,
      futureLimit,
      corridorLimit,
    ))
    if (!Number.isFinite(this.safeLimit) || available < this.safeLimit) {
      this.safeLimit = available
      this.safeHold = settings.recoveryDelay
    } else {
      this.safeHold = Math.max(0, this.safeHold - step)
      if (this.safeHold === 0) {
        this.safeLimit += (available - this.safeLimit) * (1 - Math.exp(-step * 3))
      }
    }
    const distance = this.safeOverview ? desiredDistance : Math.min(desiredDistance, this.safeLimit)
    this.safeGoal.copy(this.safePivot).addScaledVector(this.safeDirection, distance)
    if (!this.safeOverview) this.chooseFollowAngle(targetId, radius, desiredDistance, distance)
    if (!this.safeOverview) {
      this.safeGoalOffsetTarget.copy(this.safeGoal).sub(this.safePivot)
      if (first) this.safeGoalOffset.copy(this.safeGoalOffsetTarget)
      else springVector(this.safeGoalOffset, this.safeGoalOffsetVelocity, this.safeGoalOffsetTarget, 12, step)
      this.safeGoal.copy(this.safePivot).add(this.safeGoalOffset)
      const smoothDistance = this.safeGoalOffset.length()
      const smoothFree = this.followObstacles.sweep(this.safePivot, this.safeGoal, radius, targetId)
      if (smoothDistance > 1e-6 && smoothFree < smoothDistance) {
        this.safeGoal.copy(this.safePivot).addScaledVector(this.safeGoalOffset, Math.max(0, smoothFree - 0.035) / smoothDistance)
      }
      const recovering = this.followRecovery.update(
        this.safePivot, first ? this.safeGoal : this.camera.position, desiredDistance, radius, targetId, first ? 0 : step,
        this.safeIntent, this.safeVelocity, this.safeGoal,
      )
      this.safeRecoveryBlend += ((recovering ? 1 : 0) - this.safeRecoveryBlend) * (1 - Math.exp(-step * 5))
      if (recovering) {
        this.safeGoal.copy(this.followRecovery.goal)
      }
    }
    if (first) {
      this.safePosition.copy(this.safeGoal)
    } else {
      this.safePosition.copy(this.safeCarriedPosition)
      springVector(this.safePosition, this.safeVelocity, this.safeGoal, settings.smoothing, step)
      this.safeTravel.copy(this.safePosition).sub(this.safeCarriedPosition).clampLength(0, 12 * step)
      this.safePosition.copy(this.safeCarriedPosition).add(this.safeTravel)
      this.safeVelocity.clampLength(0, 12)
      // Sweep the actual movement. Slide along a contacted surface so the
      // camera can round a corner without snapping through the wall.
      this.safeTravel.copy(this.safePosition).sub(this.camera.position)
      const travel = this.safeTravel.length()
      if (travel > 1e-6) {
        const allowed = this.followObstacles.sweep(this.camera.position, this.safePosition, radius, targetId)
        if (allowed < travel) {
          this.safeSlide.copy(this.followObstacles.contactNormal)
          this.safePosition.copy(this.camera.position).addScaledVector(this.safeTravel, Math.max(0, allowed - 0.02) / travel)
          this.safeSlideEnd.copy(this.safeTravel).multiplyScalar(1 - allowed / travel)
          const intoSurface = this.safeSlideEnd.dot(this.safeSlide)
          if (intoSurface < 0) this.safeSlideEnd.addScaledVector(this.safeSlide, -intoSurface)
          const slideLength = this.safeSlideEnd.length()
          if (slideLength > 1e-6) {
            this.safeSlideEnd.add(this.safePosition)
            const slideAllowed = this.followObstacles.sweep(this.safePosition, this.safeSlideEnd, radius, targetId)
            this.safePosition.lerp(this.safeSlideEnd, Math.min(1, Math.max(0, slideAllowed - 0.02) / slideLength))
          }
          const velocityIntoSurface = this.safeVelocity.dot(this.safeSlide)
          if (velocityIntoSurface < 0) this.safeVelocity.addScaledVector(this.safeSlide, -velocityIntoSurface)
        }
      }
      // Check the resulting sightline as well. A small correction can clear
      // an edge without snapping across the scene or crossing a collider.
      this.safeTravel.copy(this.safePosition).sub(this.safePivot)
      const sight = this.safeTravel.length()
      const sightFree = this.followObstacles.sweep(this.safePivot, this.safePosition, radius, targetId)
      if (!this.safeOverview && sight > 1e-6 && sightFree < sight - 0.001) {
        this.safeSlideEnd.copy(this.safePivot).addScaledVector(this.safeTravel, Math.max(0, sightFree - 0.035) / sight)
        const correctionTravel = this.camera.position.distanceTo(this.safeSlideEnd)
        if (correctionTravel <= 12 * step + 0.01 &&
          this.followObstacles.sweep(this.camera.position, this.safeSlideEnd, radius, targetId) >= correctionTravel - 0.001) {
          this.safePosition.copy(this.safeSlideEnd)
          if (step > 0) this.safeVelocity.copy(this.safePosition).sub(this.camera.position).multiplyScalar(1 / step).clampLength(0, 12)
        }
      }
    }
    this.camera.position.copy(this.safePosition)
    this.safeObstruction = blocked
    const sightDistance = this.safePivot.distanceTo(this.safePosition)
    this.safeVisibility = this.followObstacles.sweep(this.safePivot, this.safePosition, 0.035, targetId) >= sightDistance - 0.001
    // When the player is behind a corner, look along the traversable recovery
    // route until the sightline opens again.
    if (!this.safeVisibility && this.safeRecoveryBlend > 0.2) {
      this.safeLook.lerp(this.followRecovery.goal, 1 - Math.exp(-8 * step))
    }
    this.lookAtFollowTarget(this.safeLook)
    if (!this.safeOverview) {
      if (this.safeManualAdjustment) {
        this.safeManualIdle += step
        if (this.safeManualIdle > 0.2 && this.safePosition.distanceTo(this.safeGoal) < 0.05 &&
          this.safeGoalOffset.distanceTo(this.safeGoalOffsetTarget) < 0.05) this.safeManualAdjustment = false
      }
      if (this.safeVisibility && !this.safeManualAdjustment) {
        this.safeViewHeld = true
        this.safeWallContact = false
        this.safeHeldOffset.copy(this.camera.position).sub(pos)
        this.safeViewBlockedTime = 0
        this.followRecovery.reset()
        this.followRecovery.observe(this.safePivot, this.camera.position)
      }
    }
  }

  private tryJumpToAlignedView(pos: THREE.Vector3, offset: THREE.Vector3, radius: number, targetId: string, dt: number): boolean {
    if (this.safeViewHeld && !this.safeWallContact && this.safeHeldOffset.distanceTo(offset) < 0.05) {
      this.safeJumpClearTime = 0
      return false
    }
    this.safeFutureGoal.copy(pos).add(offset)
    const travel = this.camera.position.distanceTo(this.safeFutureGoal)
    const sight = this.safePivot.distanceTo(this.safeFutureGoal)
    const clearDestination = travel > 0.05 && sight > 1e-6 &&
      this.followObstacles.sweep(this.safePivot, this.safeFutureGoal, radius + 0.025, targetId) >= sight - 0.001
    const blockedTransit = clearDestination &&
      this.followObstacles.sweep(this.camera.position, this.safeFutureGoal, radius, targetId) < travel - 0.001
    this.safeJumpClearTime = blockedTransit ? this.safeJumpClearTime + dt : 0
    if (this.safeJumpClearTime < Math.max(0.6, this.adaptiveSettings.recoveryDelay)) return false

    this.camera.position.copy(this.safeFutureGoal)
    this.safePosition.copy(this.camera.position)
    this.safeHeldOffset.copy(offset)
    this.safeVelocity.set(0, 0, 0)
    this.safeGoalOffsetVelocity.set(0, 0, 0)
    this.safeWallContact = false
    this.safeViewHeld = true
    this.safeSeekingView = false
    this.safeAdjustmentStart = false
    this.safeViewBlockedTime = this.safeViewClearTime = this.safeJumpClearTime = 0
    this.safeAligning = false
    this.safeObstruction = false
    this.safeVisibility = true
    this.followRecovery.reset()
    this.followRecovery.observe(this.safePivot, this.camera.position)
    this.lookAtFollowTarget(this.safeLook)
    return true
  }

  private constrainHeldFollowPosition(pos: THREE.Vector3, radius: number, targetId: string, dt: number): void {
    this.safeFutureGoal.copy(pos).add(this.safeHeldOffset)
    if (this.safeWallContact) {
      // Follow translation immediately while easing rotation near a surface.
      this.safeCarriedPosition.copy(this.camera.position).add(this.safePlayerTranslation)
        .lerp(this.safeFutureGoal, 1 - Math.exp(-this.adaptiveSettings.smoothing * dt))
    } else {
      this.safeCarriedPosition.copy(this.safeFutureGoal)
    }
    this.safeTravel.copy(this.safeCarriedPosition).sub(this.camera.position)
    const travel = this.safeTravel.length()
    if (travel > 1e-6) {
      const allowed = this.followObstacles.sweep(this.camera.position, this.safeCarriedPosition, radius + 0.025, targetId)
      if (allowed < travel - 0.001) {
        this.safeWallContact = true
        this.safeSlide.copy(this.followObstacles.contactNormal)
        this.safeCarriedPosition.copy(this.camera.position).addScaledVector(this.safeTravel, Math.max(0, allowed - 0.002) / travel)
        this.safeSlideEnd.copy(this.safeTravel).multiplyScalar(1 - allowed / travel)
        const intoWall = this.safeSlideEnd.dot(this.safeSlide)
        if (intoWall < 0) this.safeSlideEnd.addScaledVector(this.safeSlide, -intoWall)
        const slideLength = this.safeSlideEnd.length()
        if (slideLength > 1e-6) {
          this.safeSlideEnd.add(this.safeCarriedPosition)
          const slideFree = this.followObstacles.sweep(this.safeCarriedPosition, this.safeSlideEnd, radius + 0.025, targetId)
          this.safeCarriedPosition.lerp(this.safeSlideEnd, Math.min(1, Math.max(0, slideFree - 0.002) / slideLength))
        }
        return
      }
    }
    if (this.safeWallContact && this.safeCarriedPosition.distanceTo(this.safeFutureGoal) < 0.025) {
      this.safeWallContact = false
    }
  }

  private findVisibleFollowPosition(radius: number, targetId: string): boolean {
    this.safeDirection.copy(this.safeCarriedPosition).sub(this.safePivot)
    const length = this.safeDirection.length()
    if (length < 0.5) return false
    let best = Infinity
    // Search a bounded batch each frame. A full search can require hundreds
    // of swept-volume queries, particularly expensive on detailed meshes.
    const scales = [1, 0.75, 0.5, 0.25]
    const lifts = [0, 0.35, -0.2]
    const count = scales.length * lifts.length * 24
    for (let tested = 0; tested < 12; tested++) {
      const index = this.safeViewSearchIndex
      this.safeViewSearchIndex = (index + 1) % count
      const scale = scales[Math.floor(index / (24 * lifts.length))]
      const lift = lifts[Math.floor(index / 24) % lifts.length]
      const angleIndex = index % 24
      const angle = Math.ceil(angleIndex / 2) * (angleIndex % 2 ? 1 : -1) * Math.PI / 12
      this.safeCandidateOffset.copy(this.safeDirection).applyAxisAngle(this.safeUp, angle)
      this.safeCandidateOffset.y += length * lift
      this.safeCandidateOffset.setLength(length * scale)
      this.safeCandidate.copy(this.safePivot).add(this.safeCandidateOffset)
      const sight = this.safeCandidateOffset.length()
      if (this.followObstacles.sweep(this.safePivot, this.safeCandidate, radius * 2, targetId) < sight - 0.001) continue
      const travel = this.camera.position.distanceTo(this.safeCandidate)
      if (this.followObstacles.sweep(this.camera.position, this.safeCandidate, radius, targetId) < travel - 0.001) continue
      const score = this.safeCarriedPosition.distanceToSquared(this.safeCandidate) + travel * 0.05
      if (score < best) {
        best = score
        this.safeAlternate.copy(this.safeCandidate)
      }
    }
    return Number.isFinite(best)
  }

  private updateAlignedFollowView(offset: THREE.Vector3, radius: number, targetId: string, dt: number, visible: boolean): void {
    this.safeFutureGoal.copy(this.safePivot).add(offset)
    this.safeFutureGoal.y -= 0.35
    const remaining = this.safeCarriedPosition.distanceTo(this.safeFutureGoal)
    if (!visible || remaining < 0.05) {
      this.safeViewClearTime = 0
      this.safeAligning = false
      return
    }
    const sight = this.safePivot.distanceTo(this.safeFutureGoal)
    const travel = this.camera.position.distanceTo(this.safeFutureGoal)
    this.safeCandidate.copy(this.safeCarriedPosition).lerp(this.safeFutureGoal, 0.5)
    const middleSight = this.safePivot.distanceTo(this.safeCandidate)
    const clear = this.followObstacles.sweep(this.safePivot, this.safeFutureGoal, radius * 2, targetId) >= sight - 0.001 &&
      this.followObstacles.sweep(this.camera.position, this.safeFutureGoal, radius, targetId) >= travel - 0.001 &&
      this.followObstacles.sweep(this.safePivot, this.safeCandidate, radius * 2, targetId) >= middleSight - 0.001
    if (!clear) {
      this.safeViewClearTime = 0
      this.safeAligning = false
      return
    }
    this.safeViewClearTime += dt
    if (this.safeViewClearTime >= Math.max(0.6, this.adaptiveSettings.recoveryDelay)) this.safeAligning = true
    if (!this.safeAligning) return
    this.safeCandidate.copy(this.safeCarriedPosition).lerp(this.safeFutureGoal, 1 - Math.exp(-this.adaptiveSettings.smoothing * dt))
    const nextTravel = this.camera.position.distanceTo(this.safeCandidate)
    const nextSight = this.safePivot.distanceTo(this.safeCandidate)
    if (this.followObstacles.sweep(this.camera.position, this.safeCandidate, radius, targetId) >= nextTravel - 0.001 &&
      this.followObstacles.sweep(this.safePivot, this.safeCandidate, 0.035, targetId) >= nextSight - 0.001) {
      this.safeCarriedPosition.copy(this.safeCandidate)
    } else {
      this.safeViewClearTime = 0
      this.safeAligning = false
    }
  }

  /** Pick a high corner once, then hold it until the player leaves its view. */
  private setOverviewAnchor(pos: THREE.Vector3, targetId: string, radius: number): void {
    this.safeOverviewOrigin.copy(pos)
    let best = -Infinity
    // Prefer the same world corner when it is open. Other corners help under cover.
    for (const [x, z] of [[12, 12], [-12, 12], [12, -12], [-12, -12]]) {
      this.safeOverviewCandidate.set(pos.x + x, pos.y + this.adaptiveSettings.overviewHeight, pos.z + z)
      const length = this.safePivot.distanceTo(this.safeOverviewCandidate)
      const free = this.followObstacles.sweep(this.safePivot, this.safeOverviewCandidate, radius, targetId)
      if (free > best) {
        best = free
        this.safeOverviewAnchor.copy(this.safePivot).lerp(this.safeOverviewCandidate, Math.max(0, free - (free < length ? 0.035 : 0)) / length)
      }
      if (free >= length - 0.001) break
    }
    this.safeOverviewAnchorValid = true
  }

  /** Prefer a nearby side or elevated view when the rear view gets too close. */
  private chooseFollowAngle(targetId: string, radius: number, desiredDistance: number, rearDistance: number): void {
    const threshold = Math.min(4.5, desiredDistance * 0.9)
    if (rearDistance > threshold + (this.safeAlternateIndex >= 0 ? 0.6 : 0)) {
      this.safeAlternateIndex = -1
      return
    }
    let bestScore = -Infinity
    let bestIndex = -1
    // Alternate views retain the requested orbit distance and use a modest
    // elevation where possible. Predicted clearance prevents edge flicker.
    let bestClearance = 0
    for (let i = 0; i < 10; i++) {
      const angle = FOLLOW_ALTERNATE_ANGLES[i % 5]
      this.safeCandidateOffset.copy(this.safeDirection)
      this.safeCandidateOffset.applyAxisAngle(this.safeUp, angle)
      if (i >= 5) this.safeCandidateOffset.y += desiredDistance * 0.6
      this.safeCandidateOffset.setLength(desiredDistance)
      this.safeCandidate.copy(this.safePivot).add(this.safeCandidateOffset)
      let clearance = this.followObstacles.sweep(this.safePivot, this.safeCandidate, radius, targetId)
      for (const horizon of [0.2, 0.45, 0.8]) {
        this.safeFuturePivot.copy(this.safePivot).addScaledVector(this.safeIntent, horizon)
        this.safeFutureGoal.copy(this.safeCandidate).addScaledVector(this.safeIntent, horizon)
        clearance = Math.min(clearance, this.followObstacles.sweep(this.safeFuturePivot, this.safeFutureGoal, radius, targetId))
      }
      if (clearance < 1.4) continue
      this.safeCandidate.copy(this.safePivot).addScaledVector(this.safeCandidateOffset, Math.max(0, clearance - 0.035) / desiredDistance)
      const travel = this.camera.position.distanceTo(this.safeCandidate)
      const reachable = this.followObstacles.sweep(this.camera.position, this.safeCandidate, radius, targetId)
      const score = clearance - Math.abs(angle) * 0.18 - travel * 0.12 -
        (travel - reachable) * 0.15 + (i === this.safeAlternateIndex ? 3 : 0)
      if (score > bestScore) {
        bestScore = score
        bestIndex = i
        bestClearance = clearance
        this.safeAlternate.copy(this.safeCandidate)
      }
    }
    if (bestIndex >= 0 && bestClearance > rearDistance + 0.35) {
      this.safeAlternateIndex = bestIndex
      this.safeGoal.copy(this.safeAlternate)
    } else {
      this.safeAlternateIndex = -1
    }
  }

  private updateSmoothedFollowTarget(entityPos: THREE.Vector3, dt: number): void {
    const targetId = this.config.target ?? null
    this.applyLagToVector(this.currentTarget, entityPos, this.config.cameraTargetLag ?? 0, dt)
    if (targetId === null || !this.getEntityTraversal(targetId)) {
      this.traversalTargetId = null
      return
    }
    if (this.traversalTargetId !== targetId || Math.abs(entityPos.y - this.traversalTargetY) > 2.5) {
      this.traversalTargetId = targetId
      this.traversalTargetY = entityPos.y
    }
    const alpha = 1 - Math.exp(-dt * 12)
    this.traversalTargetY += (this.currentTarget.y - this.traversalTargetY) * alpha
    this.currentTarget.y = this.traversalTargetY
  }

  private applySmoothedCameraPosition(desiredWorldPos: THREE.Vector3, dt: number): void {
    this.applyLagToVector(this.camera.position, desiredWorldPos, this.config.cameraPositionLag ?? 0, dt)
  }

  private placeOrbitFollowCamera(worldOffset: THREE.Vector3, dt: number): void {
    this.desiredCameraPosition.copy(this.currentTarget).add(worldOffset)
    this.applySmoothedCameraPosition(this.desiredCameraPosition, dt)
    this.lookAtFollowTarget(this.currentTarget)
  }

  /** Exponential lag smoothing; `lag` 0 snaps instantly. */
  private applyLagToVector(
    current: THREE.Vector3,
    target: THREE.Vector3,
    lag: number,
    dt: number,
  ): void {
    if (lag <= 0) {
      current.copy(target)
      return
    }
    const alpha = 1 - Math.exp(-(dt * CAMERA_LAG_RESPONSE_SCALE) / Math.max(lag, 1))
    current.lerp(target, alpha)
  }

  private readFollowTargetOffset(): boolean {
    const offset = this.config.followTargetOffset
    this.focusOffset.set(
      Number.isFinite(offset?.[0]) ? offset![0] : 0,
      Number.isFinite(offset?.[1]) ? offset![1] : 0,
      Number.isFinite(offset?.[2]) ? offset![2] : 0,
    )
    return this.focusOffset.lengthSq() > 0
  }

  /** Shift look-at vertically using {@link CameraConfig.targetVerticalAngle} (degrees). */
  private lookAtFollowTarget(worldTarget: THREE.Vector3): void {
    const deg = this.config.targetVerticalAngle ?? 0
    this.followLookAtScratch.copy(worldTarget)
    if (this.readFollowTargetOffset()) this.followLookAtScratch.add(this.focusOffset)
    if (Math.abs(deg) >= 1e-9) {
      const dist = this.camera.position.distanceTo(worldTarget)
      this.followLookAtScratch.y += dist * Math.tan(THREE.MathUtils.degToRad(deg))
    }
    this.forward.copy(this.followLookAtScratch).sub(this.camera.position)
    if (this.forward.lengthSq() < 1e-20) return
    const horizontal = Math.hypot(this.forward.x, this.forward.z)
    // Position smoothing can pass exactly above the target. Preserve heading at
    // that instant instead of obtaining an arbitrary right axis from up × forward.
    if (horizontal > 1e-10 * this.forward.length()) {
      this.followLookYaw = Math.atan2(-this.forward.x, -this.forward.z)
    }
    const pitch = Math.atan2(this.forward.y, horizontal)
    this.lookYawQuaternion.setFromAxisAngle(this.up, this.followLookYaw)
    this.lookPitchQuaternion.setFromAxisAngle(this.localRight, pitch)
    this.camera.up.set(0, 1, 0)
    this.camera.quaternion.copy(this.lookYawQuaternion).multiply(this.lookPitchQuaternion).normalize()
  }

  private updateFreeFly(dt: number): void {
    const { w, a, s, d, shift, alt, arrowLeft, arrowRight, arrowUp, arrowDown } = this.freeFlyKeys

    this.camera.getWorldDirection(this.forward)
    if (this.forward.lengthSq() < 1e-6) this.forward.set(0, 0, -1)
    this.forward.normalize()
    // Horizontal strafe axis: worldUp × forward (Y-up).
    this.right.crossVectors(this.freeFlyWorldUp, this.forward)
    if (this.right.lengthSq() < FREE_FLY_POLE_EPS_SQ) {
      this.right.set(1, 0, 0)
    } else {
      this.right.normalize()
    }

    const moveForwardBack = !alt && (w || s)
    const moveVertical = alt && (w || s)
    const moveStrafe = a || d
    const translationKeysActive = moveForwardBack || moveVertical || moveStrafe

    if (translationKeysActive) {
      this.freeFlyMoveBoost = Math.min(
        FREE_FLY_MOVE_BOOST_SAFETY_MAX,
        this.freeFlyMoveBoost + FREE_FLY_TRANSLATION_BOOST_ACCEL * dt,
      )
    } else {
      this.freeFlyMoveBoost = Math.max(
        FREE_FLY_MOVE_BOOST_START,
        this.freeFlyMoveBoost - FREE_FLY_TRANSLATION_BOOST_DECAY * dt,
      )
    }

    const anyArrow = arrowLeft || arrowRight || arrowUp || arrowDown
    if (anyArrow) {
      this.freeFlyLookRamp = Math.min(1, this.freeFlyLookRamp + FREE_FLY_LOOK_RAMP_UP * dt)
    } else {
      this.freeFlyLookRamp = Math.max(0, this.freeFlyLookRamp - FREE_FLY_LOOK_RAMP_DOWN * dt)
    }

    const speedScalar =
      FREE_FLY_MOVE_SPEED * this.freeFlyMoveBoost * (shift ? FREE_FLY_SPRINT_MULTIPLIER : 1)

    this.freeFlyIntent.set(0, 0, 0)
    if (alt) {
      if (w) this.freeFlyIntent.addScaledVector(this.freeFlyWorldUp, 1)
      if (s) this.freeFlyIntent.addScaledVector(this.freeFlyWorldUp, -1)
    } else {
      if (w) this.freeFlyIntent.addScaledVector(this.forward, 1)
      if (s) this.freeFlyIntent.addScaledVector(this.forward, -1)
    }
    if (a) this.freeFlyIntent.addScaledVector(this.right, 1)
    if (d) this.freeFlyIntent.addScaledVector(this.right, -1)

    if (this.freeFlyIntent.lengthSq() > 1e-12) {
      this.freeFlyIntent.normalize().multiplyScalar(speedScalar)
      this.freeFlyTargetMove.copy(this.freeFlyIntent)
    } else {
      this.freeFlyTargetMove.set(0, 0, 0)
    }

    const moveAlpha = 1 - Math.exp(-FREE_FLY_MOVE_SMOOTH * dt)
    this.freeFlyMoveVel.lerp(this.freeFlyTargetMove, moveAlpha)
    this.camera.position.addScaledVector(this.freeFlyMoveVel, dt)

    const targetYawMax = FREE_FLY_LOOK_YAW_MAX * this.freeFlyLookRamp
    const targetPitchMax = FREE_FLY_LOOK_PITCH_MAX * this.freeFlyLookRamp
    const targetYaw =
      ((arrowRight ? 1 : 0) - (arrowLeft ? 1 : 0)) * targetYawMax
    const targetPitch =
      ((arrowDown ? 1 : 0) - (arrowUp ? 1 : 0)) * targetPitchMax

    const lookAlpha = 1 - Math.exp(-FREE_FLY_LOOK_SMOOTH * dt)
    this.freeFlyYawRate += (targetYaw - this.freeFlyYawRate) * lookAlpha
    this.freeFlyPitchRate += (targetPitch - this.freeFlyPitchRate) * lookAlpha

    if (this.freeFlyYawRate !== 0 || this.freeFlyPitchRate !== 0) {
      this.camera.getWorldDirection(this.forward)
      if (this.forward.lengthSq() < 1e-12) this.forward.set(0, 0, -1)
      this.forward.normalize()

      this.right.crossVectors(this.freeFlyWorldUp, this.forward)
      if (this.right.lengthSq() < FREE_FLY_POLE_EPS_SQ) {
        this.right.copy(this.freeFlyStableRight)
        this.right.addScaledVector(this.forward, -this.forward.dot(this.right))
        if (this.right.lengthSq() < FREE_FLY_POLE_EPS_SQ) {
          this.right.set(1, 0, 0)
          this.right.addScaledVector(this.forward, -this.forward.dot(this.right))
        }
      }
      this.right.normalize()

      this.freeFlyOmega
        .copy(this.freeFlyWorldUp)
        .multiplyScalar(-this.freeFlyYawRate)
        .addScaledVector(this.right, -this.freeFlyPitchRate)
      this.freeFlyLookTangent.crossVectors(this.freeFlyOmega, this.forward).multiplyScalar(dt)
      this.forward.add(this.freeFlyLookTangent)
      if (this.forward.lengthSq() < 1e-18) {
        this.forward.set(0, 0, -1)
      } else {
        this.forward.normalize()
      }

      this.right.crossVectors(this.freeFlyWorldUp, this.forward)
      if (this.right.lengthSq() >= FREE_FLY_POLE_EPS_SQ) {
        this.right.normalize()
        this.freeFlyStableRight.copy(this.right)
      }

      this.currentOffset.copy(this.camera.position).add(this.forward)
      this.camera.lookAt(this.currentOffset)
    }

    this.camera.up.copy(this.freeFlyWorldUp)
  }

  /** Turntable orbit + dolly after free-fly: selection pivot if set, else camera target entity, else focus ahead. */
  private applyEditNavigationOrbitZoom(): void {
    const dx = this.editNavOrbitPixelDx
    const dy = this.editNavOrbitPixelDy
    const zoomDelta = this.editNavZoomDelta
    const zoomLog = this.editNavZoomLog
    this.editNavOrbitPixelDx = 0
    this.editNavOrbitPixelDy = 0
    this.editNavZoomDelta = 0
    this.editNavZoomLog = 0

    if (dx === 0 && dy === 0 && zoomDelta === 0 && zoomLog === 0) return

    const pivot = this.editNavPivotScratch
    if (this.editNavUseSelectionPivot) {
      pivot.copy(this.editNavSelectionPivot)
    } else {
      const targetId = this.config.target ?? ''
      const entityPivot = targetId ? this.getEntityPosition(targetId) : null
      if (entityPivot) {
        pivot.copy(entityPivot)
      } else {
        this.camera.getWorldDirection(this.forward)
        if (this.forward.lengthSq() < 1e-12) this.forward.set(0, 0, -1)
        this.forward.normalize()
        pivot.copy(this.camera.position).addScaledVector(this.forward, EDIT_NAV_FOCUS_FALLBACK_DISTANCE)
      }
    }

    const offset = this.editNavOffsetScratch
    offset.copy(this.camera.position).sub(pivot)
    let dist = offset.length()
    if (dist < 1e-4) {
      this.camera.getWorldDirection(this.forward)
      if (this.forward.lengthSq() < 1e-12) this.forward.set(0, 0, -1)
      this.forward.normalize()
      offset.copy(this.forward).multiplyScalar(-ORBIT_DISTANCE_MIN)
    }

    if (dx !== 0 || dy !== 0) {
      const yaw = -dx * ORBIT_SENSITIVITY
      offset.applyAxisAngle(this.freeFlyWorldUp, yaw)

      this.right.crossVectors(this.freeFlyWorldUp, offset)
      if (this.right.lengthSq() < FREE_FLY_POLE_EPS_SQ) {
        this.camera.getWorldDirection(this.forward)
        this.right.crossVectors(this.freeFlyWorldUp, this.forward)
        if (this.right.lengthSq() < FREE_FLY_POLE_EPS_SQ) {
          this.right.set(1, 0, 0)
        }
      }
      this.right.normalize()

      const pitch = -dy * ORBIT_SENSITIVITY
      offset.applyAxisAngle(this.right, pitch)

      const r = offset.length()
      if (r > 1e-8) {
        const cosPolar = THREE.MathUtils.clamp(offset.y / r, -1, 1)
        let polar = Math.acos(cosPolar)
        const polarMin = EDIT_NAV_POLAR_EPS
        const polarMax = Math.PI - EDIT_NAV_POLAR_EPS
        if (polar < polarMin || polar > polarMax) {
          polar = THREE.MathUtils.clamp(polar, polarMin, polarMax)
          const horizMag = Math.sin(polar) * r
          const theta = Math.atan2(offset.x, offset.z)
          offset.set(
            horizMag * Math.sin(theta),
            Math.cos(polar) * r,
            horizMag * Math.cos(theta),
          )
        }
      }
    }

    dist = offset.length()
    if (dist < 1e-6) return

    const newDist = Math.max(ORBIT_DISTANCE_MIN, dist * Math.exp(zoomLog) + zoomDelta)
    offset.normalize().multiplyScalar(newDist)
    this.camera.position.copy(pivot).add(offset)
    this.camera.lookAt(pivot)
    this.camera.up.copy(this.freeFlyWorldUp)
  }

  /** Session snapshot for avatar switching: config + orbit + live FOV. */
  captureAvatarFocusState(): AvatarFocusSnapshot {
    return this.orbit.capture()
  }

  /** Capture the actual lagged pivot, which can differ from the live entity position. */
  captureGameTesterSmoothedFollowTarget(): Vec3 | undefined {
    if (this.config.control !== 'follow' || !this.config.target) return undefined
    return this.currentTarget.toArray()
  }

  /** Seed the controller from an already applied Game Tester camera pose. */
  restoreGameTesterCameraFocus(state: AvatarFocusSnapshot | null, smoothedFollowTarget?: Vec3): void {
    // Restoring a saved view must not blend from a previous vehicle shot or
    // carry free-fly velocity into the first frame after the restore.
    this.vehicleShot = null
    this.vehicleShotRecent = 0
    this.cameraBlendTime = 0
    this.resetFreeFlySmoothing()
    this.freeFlyKeys = { ...DEFAULT_FREE_FLY_KEYS }
    this.editNavOrbitPixelDx = this.editNavOrbitPixelDy = 0
    this.editNavZoomDelta = this.editNavZoomLog = 0
    this.freeFlyFocusDistance = EDIT_NAV_FOCUS_FALLBACK_DISTANCE
    if (state) this.orbit.restore(state)

    if (smoothedFollowTarget) this.currentTarget.fromArray(smoothedFollowTarget)
    else {
      const target = this.config.target ? this.getEntityPosition(this.config.target) : null
      this.camera.getWorldPosition(this.currentTarget)
      if (target) this.currentTarget.copy(target)
    }
    this.camera.getWorldDirection(this.forward)
    const horizontal = Math.hypot(this.forward.x, this.forward.z)
    if (horizontal > 1e-10) {
      this.followLookYaw = Math.atan2(-this.forward.x, -this.forward.z)
      this.freeFlyStableRight.crossVectors(this.freeFlyWorldUp, this.forward).normalize()
    } else {
      // At the pole the forward vector has no heading. The camera's right
      // axis retains the saved yaw for the next follow or free-fly frame.
      this.camera.getWorldQuaternion(this.lookYawQuaternion)
      this.right.copy(this.localRight).applyQuaternion(this.lookYawQuaternion)
      this.followLookYaw = Math.atan2(-this.right.z, this.right.x)
      this.freeFlyStableRight.copy(this.right).negate().normalize()
    }
    this.cameraBlendPosition.copy(this.camera.position)
    this.cameraBlendRotation.copy(this.camera.quaternion)
  }

  /**
   * Restore camera for an avatar from session memory or preferred defaults.
   * Mutates `this.config` (typically the same object as `scene.userData.camera`).
   */
  applyAvatarFocusState(state: AvatarFocusSnapshot): void {
    if (this.vehicleShotRecent > 0) {
      this.cameraBlendPosition.copy(this.camera.position)
      this.cameraBlendRotation.copy(this.camera.quaternion)
      this.cameraBlendTime = .65
    }
    this.orbit.restore(state)

    this.applyPresetIfControl()
  }
}
