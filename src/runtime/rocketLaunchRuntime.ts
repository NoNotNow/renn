/**
 * Rocket launch gameplay layer: binds a launch vehicle to the support collider under it,
 * watches for the player's car touching that support, and drives one cinematic launch per
 * rocket — vehicle ascent, exhaust plume, local light, camera shake and the launch camera.
 *
 * While a launch is running the layer can take the camera away from the player for a few
 * seconds and track the vehicle into the sky; `endRender` always hands the game camera back
 * exactly as the controller left it, so the takeover never leaks into the next frame.
 *
 * Sites are discovered from world data, never hardcoded: an entity that draws a model whose
 * id reads like a vehicle is a launch vehicle, and the trigger is the nearest plain static
 * collider whose name matches {@link DEFAULT_ROCKET_SUPPORT_PATTERN}. A world without that
 * pairing simply has no rockets to launch.
 */

import * as THREE from 'three'
import type { Entity, Vec3 } from '@/types/world'
import { RocketPlume } from '@/runtime/fx/rocketPlume'
import {
  CINEMATIC_ENTRY_SECONDS,
  CINEMATIC_EXIT_SECONDS,
  CINEMATIC_HOLD_SECONDS,
  cinematicAzimuthFrom,
  sampleCinematicCamera,
} from '@/runtime/rocketLaunchCamera'
import {
  createRocketLaunchState,
  igniteRocket,
  rocketLaunchPose,
  rocketLaunchTrauma,
  resetRocketLaunch,
  shakeOffsetInto,
  stepRocketLaunch,
  type RocketLaunchState,
} from '@/runtime/rocketLaunchSim'

/** Static colliders named like this under a vehicle act as its launch trigger. */
export const DEFAULT_ROCKET_SUPPORT_PATTERN = /rocket support/i
/** Model or entity ids naming a launch vehicle (as opposed to its launch installation). */
export const DEFAULT_ROCKET_VEHICLE_PATTERN = /vehicle/i
/** Horizontal reach used to pair a support collider with the vehicle standing on it. */
const SITE_PAIRING_RADIUS_M = 8
/** A launch further than this from the game camera does not take the camera over. */
const CINEMATIC_MAX_DISTANCE_M = 420
/**
 * A drive key already held when the shot starts is the player arriving, not a request to end the
 * shot, so a cancel only counts as a fresh press after this grace period.
 */
const CINEMATIC_CANCEL_GRACE_S = 1

/** The registry calls the launch layer needs; the real `RenderItemRegistry` satisfies it. */
export interface RocketLaunchRegistryPort {
  getPosition(id: string): Vec3 | null
  setPositionXYZ(id: string, x: number, y: number, z: number): void
  /** Largest world-space edge of the entity, in metres. */
  getWorldSize(id: string): number
}

/** The physics reads the launch layer needs; `PhysicsWorld` satisfies it. */
export interface RocketLaunchPhysicsPort {
  getTouchingEntityIds(entityId: string): readonly string[]
}

export interface RocketLaunchAudioPort {
  /** Engine level for this frame, 0..1. */
  setLevel(level: number): void
  dispose(): void
}

export interface RocketLaunchSite {
  vehicleId: string
  supportId: string
}

/** Per-frame player intent the camera takeover reacts to. */
export interface RocketLaunchCameraInput {
  /** True while the player is asking to drive; the launch camera then hands control back. */
  cancelPressed: boolean
}

/** The plume surface the launch layer drives; the real effect is `RocketPlume`. */
export interface RocketPlumePort {
  update(dt: number, state: Parameters<RocketPlume['update']>[1]): void
  reset(): void
  dispose(): void
}

export interface RocketLaunchRuntimeDeps {
  scene: THREE.Scene
  getRegistry(): RocketLaunchRegistryPort | null
  getPhysics(): RocketLaunchPhysicsPort | null
  /** Id of the player-controlled body; a launch starts when it touches a support. */
  getPlayerId(): string | null
  getEntities(): readonly Entity[]
  audio?: RocketLaunchAudioPort | null
  supportPattern?: RegExp
  vehiclePattern?: RegExp
  /** Override used by tests; defaults to a real {@link RocketPlume} in the given scene. */
  createPlume?: (site: { vehicleId: string; scale: number }) => RocketPlumePort
}

export interface RocketLaunchRuntime {
  /** Advance every launch by `dt` seconds. Safe to call before the scene has loaded. */
  update(dt: number): void
  /** Replace the frame's camera pose while a launch camera is running; pair with `endRender`. */
  applyCamera(camera: THREE.PerspectiveCamera, input: RocketLaunchCameraInput): void
  /** Apply camera shake; always paired with {@link RocketLaunchRuntime.endRender}. */
  beginRender(camera: THREE.PerspectiveCamera): void
  /** Undo the shake and any camera takeover, restoring the controller's own pose. */
  endRender(camera: THREE.PerspectiveCamera): void
  /** Launch state snapshot, for diagnostics and tests. */
  getSiteStates(): readonly { vehicleId: string; phase: RocketLaunchState['phase'] }[]
  /** Active launch camera, or null when the player has the camera. */
  getCinematicState(): { vehicleId: string; time: number; weight: number; released: boolean } | null
  /** Hand the camera back early, easing out instead of cutting. */
  requestCinematicCancel(): void
  reset(): void
  dispose(): void
}

interface ResolvedSite extends RocketLaunchSite {
  /** Resting vehicle position, used as the base of the ascent. */
  rest: Vec3
  /** Vehicle height in metres, used to find the engine exit at the bottom of the model. */
  height: number
  state: RocketLaunchState
  plume: RocketPlumePort | null
}

interface CinematicShot {
  site: ResolvedSite
  /** `elapsed` at ignition. */
  startTime: number
  /** `elapsed` at which the camera is released. */
  releaseAt: number
  /** Compass direction the shot is taken from, fixed once so the view cannot chase itself. */
  azimuth: number
  /** False until the first frame picks the direction from where the player already looks. */
  azimuthFixed: boolean
  /** Ground point under the vehicle: the pad deck, not the engine exit. */
  pad: Vec3
  /** Camera pose when the shot began, frozen so the entry blend cannot follow the car. */
  entryPosition: THREE.Vector3
  entryQuaternion: THREE.Quaternion
  entryCaptured: boolean
  /** Whether the drive input was already down on the previous frame. */
  cancelHeld: boolean
}

/**
 * Pair every launch vehicle with the support collider it stands on. Vehicles without a
 * support are ignored, as are supports that are already claimed by a nearer vehicle.
 */
export function discoverRocketLaunchSites(
  entities: readonly Entity[],
  supportPattern: RegExp = DEFAULT_ROCKET_SUPPORT_PATTERN,
  vehiclePattern: RegExp = DEFAULT_ROCKET_VEHICLE_PATTERN,
): RocketLaunchSite[] {
  const vehicles = entities.filter(
    (entity) =>
      Boolean(entity.model) &&
      (vehiclePattern.test(entity.model ?? '') || vehiclePattern.test(entity.id)),
  )
  const supports = entities.filter(
    (entity) =>
      entity.colliderEnabled !== false &&
      (entity.bodyType ?? 'static') === 'static' &&
      Boolean(entity.name) &&
      supportPattern.test(entity.name ?? ''),
  )
  const claimed = new Set<string>()
  const sites: RocketLaunchSite[] = []
  for (const vehicle of vehicles) {
    const position = vehicle.position ?? [0, 0, 0]
    let best: Entity | null = null
    let bestDistance = SITE_PAIRING_RADIUS_M
    for (const support of supports) {
      if (claimed.has(support.id)) continue
      const supportPosition = support.position ?? [0, 0, 0]
      const distance = Math.hypot(
        supportPosition[0] - position[0],
        supportPosition[2] - position[2],
      )
      if (distance <= bestDistance) {
        best = support
        bestDistance = distance
      }
    }
    if (!best) continue
    claimed.add(best.id)
    sites.push({ vehicleId: vehicle.id, supportId: best.id })
  }
  return sites
}

function withinLaunchRadius(from: THREE.Vector3, to: Vec3, radius: number): boolean {
  return Math.hypot(from.x - to[0], from.y - to[1], from.z - to[2]) < radius
}

export function createRocketLaunchRuntime(deps: RocketLaunchRuntimeDeps): RocketLaunchRuntime {
  const supportPattern = deps.supportPattern ?? DEFAULT_ROCKET_SUPPORT_PATTERN
  const vehiclePattern = deps.vehiclePattern ?? DEFAULT_ROCKET_VEHICLE_PATTERN
  const sites: ResolvedSite[] = []
  let sitesResolved = false
  let disposed = false
  let elapsed = 0
  let shot: CinematicShot | null = null

  const shakeOffset: [number, number, number] = [0, 0, 0]
  const shakePosition = new THREE.Vector3()
  const shakeQuaternion = new THREE.Quaternion()
  let shakeSaved = false

  const gamePosition = new THREE.Vector3()
  const gameQuaternion = new THREE.Quaternion()
  let gamePoseSaved = false

  const cinematicPosition = new THREE.Vector3()
  const cinematicTarget = new THREE.Vector3()
  const cinematicQuaternion = new THREE.Quaternion()
  const lookMatrix = new THREE.Matrix4()
  const worldUp = new THREE.Vector3(0, 1, 0)

  const resolveSites = (registry: RocketLaunchRegistryPort): void => {
    sitesResolved = true
    for (const site of discoverRocketLaunchSites(
      deps.getEntities(),
      supportPattern,
      vehiclePattern,
    )) {
      const rest = registry.getPosition(site.vehicleId)
      if (!rest) continue
      sites.push({
        ...site,
        rest: [rest[0], rest[1], rest[2]],
        height: registry.getWorldSize(site.vehicleId),
        state: createRocketLaunchState(),
        plume: null,
      })
    }
  }

  const ensurePlume = (site: ResolvedSite): RocketPlumePort => {
    if (!site.plume) {
      const scale = Math.max(1, site.height)
      site.plume = deps.createPlume
        ? deps.createPlume({ vehicleId: site.vehicleId, scale })
        : new RocketPlume({ scene: deps.scene, scale })
    }
    return site.plume
  }

  const restoreCamera = (camera: THREE.PerspectiveCamera): void => {
    if (shakeSaved) {
      camera.position.copy(shakePosition)
      camera.quaternion.copy(shakeQuaternion)
      shakeSaved = false
    }
    if (gamePoseSaved) {
      camera.position.copy(gamePosition)
      camera.quaternion.copy(gameQuaternion)
      gamePoseSaved = false
    }
  }

  const releaseShot = (): void => {
    shot = null
  }

  return {
    update(dt: number): void {
      if (disposed) return
      const registry = deps.getRegistry()
      const physics = deps.getPhysics()
      if (!registry) return
      if (!sitesResolved) resolveSites(registry)
      const step = dt > 0 ? dt : 0
      elapsed += step
      // Release on the clock, not only when a camera is offered: a shot that has run its course
      // must stop reporting itself even on a frame that never renders.
      if (shot && elapsed - shot.startTime >= shot.releaseAt) releaseShot()
      const playerId = deps.getPlayerId()
      let audioLevel = 0

      for (const site of sites) {
        if (site.state.phase === 'idle' && physics && playerId) {
          const touching = physics.getTouchingEntityIds(site.supportId)
          if (touching.includes(playerId) && igniteRocket(site.state) && !shot) {
            shot = {
              site,
              startTime: elapsed,
              releaseAt: elapsed + CINEMATIC_HOLD_SECONDS,
              azimuth: 0,
              azimuthFixed: false,
              pad: [site.rest[0], site.rest[1] - site.height / 2, site.rest[2]],
              entryPosition: new THREE.Vector3(),
              entryQuaternion: new THREE.Quaternion(),
              entryCaptured: false,
              cancelHeld: false,
            }
          }
        }
        if (site.state.phase !== 'idle') {
          stepRocketLaunch(site.state, step)
          const pose = rocketLaunchPose(site.state)
          registry.setPositionXYZ(
            site.vehicleId,
            site.rest[0],
            site.rest[1] + pose.height,
            site.rest[2],
          )
          const plume = ensurePlume(site)
          // The engine exit sits at the bottom of the vehicle's own bounds; the model is
          // normalized about its centre, so half its height below the entity position.
          plume.update(step, {
            thrust: pose.thrust,
            origin: [site.rest[0], site.rest[1] + pose.height - site.height / 2, site.rest[2]],
            speed: pose.speed,
            flameLength: pose.flameLength,
            grounded: pose.grounded,
            glow: pose.glow,
          })
          if (pose.thrust > 0) audioLevel = Math.max(audioLevel, pose.thrust * 0.7)
        } else {
          site.plume?.update(step, {
            thrust: 0,
            origin: [site.rest[0], site.rest[1] - site.height / 2, site.rest[2]],
            speed: 0,
            flameLength: 0,
            grounded: true,
            glow: 0,
          })
        }
      }
      deps.audio?.setLevel(audioLevel)
    },

    applyCamera(camera: THREE.PerspectiveCamera, input: RocketLaunchCameraInput): void {
      if (disposed || !shot) return
      const time = elapsed - shot.startTime
      const distance = Math.hypot(
        camera.position.x - shot.pad[0],
        camera.position.y - shot.pad[1],
        camera.position.z - shot.pad[2],
      )
      if (distance > CINEMATIC_MAX_DISTANCE_M) {
        // Too far to be a launch the player is watching: hand the camera back with no ease.
        releaseShot()
        return
      }
      if (time >= shot.releaseAt) {
        releaseShot()
        return
      }
      if (!shot.entryCaptured) {
        shot.entryPosition.copy(camera.position)
        shot.entryQuaternion.copy(camera.quaternion)
        shot.entryCaptured = true
      }
      if (!shot.azimuthFixed) {
        shot.azimuth = cinematicAzimuthFrom(camera.position, shot.pad)
        shot.azimuthFixed = true
      }
      // Only a fresh press ends the shot: the key the player was already holding to reach the
      // rocket is not a request to cut away from it.
      const pressedNow = input.cancelPressed && !shot.cancelHeld
      shot.cancelHeld = input.cancelPressed
      if (pressedNow && time > CINEMATIC_CANCEL_GRACE_S) {
        shot.releaseAt = Math.min(shot.releaseAt, elapsed + CINEMATIC_EXIT_SECONDS)
      }

      const pose = rocketLaunchPose(shot.site.state)
      const frame = sampleCinematicCamera({
        time,
        pad: shot.pad,
        height: pose.height,
        vehicleHeight: shot.site.height,
        azimuth: shot.azimuth,
        holdSeconds: shot.releaseAt - shot.startTime,
      })
      if (frame.weight <= 0) return

      gamePosition.copy(camera.position)
      gameQuaternion.copy(camera.quaternion)
      gamePoseSaved = true

      cinematicPosition.set(frame.position[0], frame.position[1], frame.position[2])
      cinematicTarget.set(frame.target[0], frame.target[1], frame.target[2])
      lookMatrix.lookAt(cinematicPosition, cinematicTarget, worldUp)
      cinematicQuaternion.setFromRotationMatrix(lookMatrix)

      if (frame.weight >= 1) {
        camera.position.copy(cinematicPosition)
        camera.quaternion.copy(cinematicQuaternion)
        return
      }
      // While easing in, blend from the pose the shot started on: the camera must not inherit the
      // car's movement. While easing out, blend from the live pose so the hand-back has no snap.
      const entering = time < CINEMATIC_ENTRY_SECONDS
      camera.position.lerpVectors(
        entering ? shot.entryPosition : gamePosition,
        cinematicPosition,
        frame.weight,
      )
      camera.quaternion.slerpQuaternions(
        entering ? shot.entryQuaternion : gameQuaternion,
        cinematicQuaternion,
        frame.weight,
      )
    },

    beginRender(camera: THREE.PerspectiveCamera): void {
      if (disposed || shakeSaved) return
      let trauma = 0
      for (const site of sites) {
        if (site.state.phase === 'idle' || site.state.phase === 'spent') continue
        const pose = rocketLaunchPose(site.state)
        const engineY = site.rest[1] + pose.height - site.height / 2
        if (!withinLaunchRadius(camera.position, [site.rest[0], engineY, site.rest[2]], 90)) continue
        const distance = Math.hypot(
          camera.position.x - site.rest[0],
          camera.position.y - engineY,
          camera.position.z - site.rest[2],
        )
        trauma = Math.max(trauma, rocketLaunchTrauma(pose.thrust, distance))
      }
      if (trauma <= 0) return
      shakeOffsetInto(shakeOffset, trauma, elapsed)
      shakePosition.copy(camera.position)
      shakeQuaternion.copy(camera.quaternion)
      camera.position.x += shakeOffset[0]
      camera.position.y += shakeOffset[1]
      camera.position.z += shakeOffset[2]
      shakeSaved = true
    },

    endRender(camera: THREE.PerspectiveCamera): void {
      restoreCamera(camera)
    },

    getSiteStates(): readonly { vehicleId: string; phase: RocketLaunchState['phase'] }[] {
      return sites.map((site) => ({ vehicleId: site.vehicleId, phase: site.state.phase }))
    },

    getCinematicState(): { vehicleId: string; time: number; weight: number; released: boolean } | null {
      if (!shot) return null
      const time = elapsed - shot.startTime
      const pose = rocketLaunchPose(shot.site.state)
      const frame = sampleCinematicCamera({
        time,
        pad: shot.pad,
        height: pose.height,
        vehicleHeight: shot.site.height,
        azimuth: shot.azimuth,
        holdSeconds: shot.releaseAt - shot.startTime,
      })
      return {
        vehicleId: shot.site.vehicleId,
        time,
        weight: frame.weight,
        released: time >= shot.releaseAt,
      }
    },

    requestCinematicCancel(): void {
      if (!shot) return
      shot.releaseAt = Math.min(shot.releaseAt, elapsed + CINEMATIC_EXIT_SECONDS)
    },

    reset(): void {
      for (const site of sites) {
        resetRocketLaunch(site.state)
        site.plume?.reset()
        deps.getRegistry()?.setPositionXYZ(site.vehicleId, site.rest[0], site.rest[1], site.rest[2])
      }
      elapsed = 0
      releaseShot()
      deps.audio?.setLevel(0)
    },

    dispose(): void {
      if (disposed) return
      disposed = true
      for (const site of sites) {
        site.plume?.dispose()
        site.plume = null
      }
      sites.length = 0
      releaseShot()
      deps.audio?.dispose()
    },
  }
}
