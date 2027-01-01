import * as THREE from 'three'
import type { FollowObstacles } from './safeFollow'

const BREADCRUMB_SPACING = 0.45
const PLAYER_HISTORY_LIMIT = 900
const CAMERA_HISTORY_LIMIT = 240
const RECOVERY_PREDICTION_SECONDS = [0.2, 0.45, 0.75] as const

/** Recover around a corner using positions that the player and camera have traversed. */
export class FollowRecovery {
  readonly goal = new THREE.Vector3()
  private readonly playerTrail: THREE.Vector3[] = []
  private readonly cameraTrail: THREE.Vector3[] = []
  private readonly futurePivot = new THREE.Vector3()
  private readonly futureCamera = new THREE.Vector3()
  private blockedTime = 0
  private predictionTime = 0
  private clearTime = 0
  private searchTime = 0
  private backIndex = -1
  private hasGoal = false
  private recovering = false
  private searching = false
  private playerSearchIndex = -1
  private readonly searchFallback = new THREE.Vector3()
  private hasFallback = false

  constructor(private readonly obstacles: FollowObstacles) {}

  reset(): void {
    this.playerTrail.length = this.cameraTrail.length = 0
    this.blockedTime = this.predictionTime = this.clearTime = this.searchTime = 0
    this.backIndex = -1
    this.hasGoal = this.recovering = false
    this.searching = this.hasFallback = false
    this.playerSearchIndex = -1
  }

  private record(trail: THREE.Vector3[], point: THREE.Vector3, limit: number): void {
    if (trail.length && trail[trail.length - 1].distanceToSquared(point) < BREADCRUMB_SPACING ** 2) return
    trail.push(point.clone())
    if (trail.length > limit) trail.shift()
  }

  /** Keep the traversed path while the current view remains usable. */
  observe(pivot: THREE.Vector3, camera: THREE.Vector3): void {
    this.record(this.playerTrail, pivot, PLAYER_HISTORY_LIMIT)
    if (!this.recovering) this.record(this.cameraTrail, camera, CAMERA_HISTORY_LIMIT)
  }

  /** Returns true while a swept recovery waypoint should replace the normal goal. */
  update(
    pivot: THREE.Vector3, camera: THREE.Vector3, desiredDistance: number,
    radius: number, targetId: string, dt: number,
    intent?: THREE.Vector3, velocity?: THREE.Vector3, normalGoal?: THREE.Vector3,
  ): boolean {
    this.observe(pivot, camera)
    const sight = camera.distanceTo(pivot)
    const visible = this.obstacles.sweep(pivot, camera, radius, targetId) >= sight - 0.001
    const separated = sight > desiredDistance + 4
    let predictedBlocked = false
    if (intent && velocity && dt > 0) {
      const normalTravel = normalGoal ? camera.distanceTo(normalGoal) : 0
      const normalPathBlocked = !normalGoal ||
        this.obstacles.sweep(camera, normalGoal, radius, targetId) < normalTravel - 0.001
      for (const horizon of RECOVERY_PREDICTION_SECONDS) {
        this.futurePivot.copy(pivot).addScaledVector(intent, horizon)
        this.futureCamera.copy(camera).addScaledVector(velocity, horizon)
        const distance = this.futurePivot.distanceTo(this.futureCamera)
        if (this.obstacles.sweep(this.futurePivot, this.futureCamera, radius, targetId) < distance - 0.001) {
          predictedBlocked = normalPathBlocked
          break
        }
      }
    }
    this.predictionTime = predictedBlocked ? this.predictionTime + dt : Math.max(0, this.predictionTime - dt * 2)
    if (!this.recovering) {
      this.blockedTime = !visible || separated ? this.blockedTime + dt : Math.max(0, this.blockedTime - dt * 2)
      const sustainedRisk = this.predictionTime >= (intent && intent.y < -0.5 ? 0.04 : 0.12)
      if (this.blockedTime < 0.3 && !sustainedRisk) return false
      this.recovering = true
      this.backIndex = this.cameraTrail.length - 2
      this.searchTime = 0
      this.hasGoal = false
    }

    this.clearTime = visible && !predictedBlocked && sight < desiredDistance + 1.5 ? this.clearTime + dt : 0
    if (this.clearTime > 0.35) {
      this.recovering = false
      this.blockedTime = this.clearTime = 0
      this.hasGoal = false
      this.searching = false
      return false
    }

    this.searchTime -= dt
    if (!this.searching && this.hasGoal && this.searchTime <= 0) {
      const remaining = camera.distanceTo(this.goal)
      if (remaining > 0.6 && this.obstacles.sweep(camera, this.goal, radius, targetId) >= remaining - 0.001) {
        this.searchTime = 0.2
        return true
      }
    }
    if (!this.searching && (this.searchTime <= 0 || (this.hasGoal && camera.distanceToSquared(this.goal) < 0.35 ** 2))) {
      this.hasGoal = false
      this.searching = true
      this.hasFallback = false
      this.playerSearchIndex = this.playerTrail.length - 1
    }
    if (this.searching) {
      // Spread long trail searches across frames when a wall blocks the view.
      let budget = 16
      // Prefer the newest reachable player pivot. A traversed pivot is often
      // reachable through a doorway even when the current player is occluded.
      while (this.playerSearchIndex >= 0 && budget > 0) {
        budget--
        const point = this.playerTrail[this.playerSearchIndex--]
        if (!point) continue
        const distanceSq = point.distanceToSquared(camera)
        if (distanceSq < 0.35 ** 2 || distanceSq > 35 ** 2) continue
        const distance = Math.sqrt(distanceSq)
        if (this.obstacles.sweep(camera, point, radius, targetId) < distance - 0.001) continue
        if (!this.hasFallback) {
          this.searchFallback.copy(point)
          this.hasFallback = true
        }
        // Prefer a pivot that will still be visible as the camera reaches it.
        // This lets the camera turn the corner before the player passes it.
        if (intent) {
          this.futurePivot.copy(pivot).addScaledVector(intent, Math.min(0.45, distance / 12))
          const futureSight = this.futurePivot.distanceTo(point)
          if (this.obstacles.sweep(this.futurePivot, point, radius, targetId) < futureSight - 0.001) continue
        }
        this.goal.copy(point)
        this.hasGoal = true
        this.searching = false
        this.searchTime = 0.2
        return true
      }
      if (this.playerSearchIndex >= 0) return false
      if (this.hasFallback) {
        // The camera or a moving obstacle may have moved during the search.
        const distance = camera.distanceTo(this.searchFallback)
        if (this.obstacles.sweep(camera, this.searchFallback, radius, targetId) >= distance - 0.001) {
          this.goal.copy(this.searchFallback)
          this.hasGoal = true
        }
      }
      // If the camera is on the wrong side of a corner, retrace its own
      // already swept path until a player pivot becomes reachable.
      if (!this.hasGoal) {
        while (this.backIndex >= 0 && budget > 0) {
          budget--
          const point = this.cameraTrail[this.backIndex--]
          const distance = point.distanceTo(camera)
          if (distance < 0.5 || this.obstacles.sweep(camera, point, radius, targetId) < distance - 0.001) continue
          this.goal.copy(point)
          this.hasGoal = true
          break
        }
        if (!this.hasGoal && this.backIndex >= 0) return false
      }
      this.searching = false
      this.searchTime = 0.2
    }
    return this.hasGoal
  }
}
