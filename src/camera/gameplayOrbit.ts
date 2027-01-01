import * as THREE from 'three'
import type { AvatarFocusSnapshot, CameraConfig, CameraControl } from '@/types/world'
import {
  DEFAULT_FLUID_ORBIT_DIRECTION,
  DEFAULT_FLUID_ORBIT_HEIGHT,
  DEFAULT_FLUID_ORBIT_DISTANCE,
  DEFAULT_FLUID_ORBIT_SPEED_DEG,
} from '@/types/world'

export const ORBIT_SENSITIVITY = 0.003
/** Upright look stops one degree short of the poles, without accumulating overshoot. */
const UPRIGHT_PITCH_LIMIT = THREE.MathUtils.degToRad(89)
const ORBIT_DISTANCE_MAX = 150
const ORBIT_DISTANCE_FLOOR = 0.01
/** Pitch above entity forward (local −Z), radians (5°). */
const FIRST_PERSON_PITCH_UP_RAD = THREE.MathUtils.degToRad(5)

/** First person: signed camera dolly from the driver's seat along the car's forward axis (positive = farther behind the car, negative = toward the nose). */
export const FIRST_PERSON_DOLLY_SEAT = 0
export const FIRST_PERSON_DOLLY_MIN = -3
export const FIRST_PERSON_DOLLY_MAX = 20
/** Maps wheel/pinch distance delta to dolly change (units per unit delta). */
export const FIRST_PERSON_DOLLY_PER_DISTANCE_DELTA = 0.8
/** First-person zoom: dolly units per unit of ln(distance ratio) — a mouse notch (0.12) is ≈ 1.2 units of the −3…20 range. */
export const FIRST_PERSON_DOLLY_PER_LOG_ZOOM = 10

const UP = new THREE.Vector3(0, 1, 0)
const RIGHT = new THREE.Vector3(1, 0, 0)

/** Target orbit state and geometry, independent of camera placement and lag. */
export class GameplayOrbit {
  private yaw = 0
  private pitch = 0
  private distance: number
  private readonly lookYaw = new THREE.Quaternion()
  private readonly lookPitch = new THREE.Quaternion()

  constructor(private currentConfig: CameraConfig) {
    this.distance = GameplayOrbit.startingDistance(currentConfig)
    this.syncFluidDistance()
  }

  get config(): CameraConfig {
    return this.currentConfig
  }

  setConfig(config: CameraConfig): void {
    const prev = this.currentConfig
    this.currentConfig = config
    if (config.control !== prev.control || (config.mode === 'firstPerson' && prev.mode !== 'firstPerson')) {
      this.yaw = 0
      this.pitch = 0
      this.distance = GameplayOrbit.startingDistance(config)
    }
    this.syncFluidDistance()
  }

  private static startingDistance(config: CameraConfig): number {
    return config.mode === 'firstPerson' ? FIRST_PERSON_DOLLY_SEAT : (config.distance ?? 10)
  }

  private syncFluidDistance(): void {
    const c = this.config
    if (c.mode === 'fluid') {
      this.distance = c.fluidOrbitDistance ?? c.distance ?? DEFAULT_FLUID_ORBIT_DISTANCE
    }
  }

  drag(dx: number, dy: number): void {
    if (this.config.mode === 'fluid') return
    const yaw = this.yaw - dx * ORBIT_SENSITIVITY
    this.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw))
    this.pitch -= dy * ORBIT_SENSITIVITY
    this.clampPitch()
  }

  zoomByDistance(delta: number): void {
    if (this.config.mode === 'firstPerson') {
      this.dolly(delta * FIRST_PERSON_DOLLY_PER_DISTANCE_DELTA)
      return
    }
    this.distance = Math.min(ORBIT_DISTANCE_MAX, Math.max(this.distanceFloor(), this.distance + delta))
  }

  zoomByLog(logDelta: number): void {
    if (this.config.mode === 'firstPerson') {
      this.dolly(logDelta * FIRST_PERSON_DOLLY_PER_LOG_ZOOM)
      return
    }
    this.distance = THREE.MathUtils.clamp(
      this.distance === 0 && logDelta > 0 ? Math.expm1(logDelta) : this.distance * Math.exp(logDelta),
      this.distanceFloor(),
      ORBIT_DISTANCE_MAX,
    )
  }

  private dolly(delta: number): void {
    this.distance = THREE.MathUtils.clamp(this.distance + delta, FIRST_PERSON_DOLLY_MIN, FIRST_PERSON_DOLLY_MAX)
  }

  private distanceFloor(): number {
    return this.config.mode === 'thirdPerson' ? 0 : ORBIT_DISTANCE_FLOOR
  }

  private radius(): number {
    const mode = this.config.mode
    return this.distance * (mode === 'follow' ? 2 : mode === 'tracking' ? 6 : 1)
  }

  private height(): number {
    const c = this.config
    const height = c.height ?? 2
    if (c.mode !== 'thirdPerson') return height
    // Scale the full third-person offset so zoom can reach the target pivot.
    const startingDistance = c.distance ?? 10
    return height * this.distance / (startingDistance > 0 ? startingDistance : 10)
  }

  clampPitch(): void {
    // Fluid pitch clamping uses the configured regular height, independently of fluid placement height.
    const base = this.config.mode === 'firstPerson' ? FIRST_PERSON_PITCH_UP_RAD : Math.atan2(this.height(), this.radius())
    this.pitch = THREE.MathUtils.clamp(this.pitch, -UPRIGHT_PITCH_LIMIT - base, UPRIGHT_PITCH_LIMIT - base)
  }

  get firstPersonDolly(): number {
    return this.distance
  }

  firstPersonLook(entityRotation: THREE.Quaternion, out: THREE.Quaternion): void {
    // Pitch rotates about the yawed local right axis.
    this.lookYaw.setFromAxisAngle(UP, this.yaw)
    this.lookPitch.setFromAxisAngle(RIGHT, this.pitch + FIRST_PERSON_PITCH_UP_RAD)
    out.copy(entityRotation).multiply(this.lookYaw).multiply(this.lookPitch).normalize()
  }

  get isEntityRelative(): boolean {
    return this.config.mode === 'follow' || this.config.mode === 'thirdPerson'
  }

  /** Writes the target-relative orbit offset, advancing fluid yaw once per gameplay frame. */
  writeOffset(dt: number, out: THREE.Vector3): void {
    const c = this.config
    let height = this.height()
    switch (c.mode) {
      case 'fluid': {
        const speedDeg = c.fluidOrbitSpeed ?? DEFAULT_FLUID_ORBIT_SPEED_DEG
        const direction = c.fluidOrbitDirection ?? DEFAULT_FLUID_ORBIT_DIRECTION
        height = c.fluidOrbitHeight ?? c.height ?? DEFAULT_FLUID_ORBIT_HEIGHT
        this.yaw += THREE.MathUtils.degToRad(speedDeg) * direction * dt
        break
      }
      case 'follow':
      case 'thirdPerson':
      case 'tracking':
        break
      default:
        out.set(0, height, this.distance)
        return
    }
    const radius = this.radius()
    const totalRadius = Math.sqrt(radius * radius + height * height)
    const pitch = Math.atan2(height, radius) + this.pitch
    out.set(
      totalRadius * Math.sin(this.yaw) * Math.cos(pitch),
      totalRadius * Math.sin(pitch),
      totalRadius * Math.cos(this.yaw) * Math.cos(pitch),
    )
  }

  capture(): AvatarFocusSnapshot {
    const c = this.config
    return {
      control: (c.control ?? 'free') as CameraControl,
      mode: c.mode,
      target: c.target,
      distance: c.distance,
      height: c.height,
      orbitYaw: this.yaw,
      orbitPitch: this.pitch,
      orbitDistance: this.distance,
      targetVerticalAngle: c.targetVerticalAngle ?? 0,
      ...(c.followTargetOffset ? { followTargetOffset: [...c.followTargetOffset] } : {}),
    }
  }

  restore(state: AvatarFocusSnapshot): void {
    const c = this.config
    c.control = state.control
    c.mode = state.mode
    c.target = state.target
    c.distance = state.distance
    c.height = state.height
    c.targetVerticalAngle = state.targetVerticalAngle ?? 0
    c.followTargetOffset = state.followTargetOffset ? [...state.followTargetOffset] : undefined
    this.yaw = Number.isFinite(state.orbitYaw) ? Math.atan2(Math.sin(state.orbitYaw), Math.cos(state.orbitYaw)) : 0
    this.pitch = Number.isFinite(state.orbitPitch) ? state.orbitPitch : 0
    this.distance = state.orbitDistance
    this.clampPitch()
  }
}
