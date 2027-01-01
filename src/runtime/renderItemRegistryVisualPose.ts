import * as THREE from 'three'
import type { CachedTransform } from '@/physics/rapierPhysics'

export type VisualPoseState = {
  previousPosition: THREE.Vector3
  currentPosition: THREE.Vector3
  visualPosition: THREE.Vector3
  previousRotation: THREE.Quaternion
  currentRotation: THREE.Quaternion
  visualRotation: THREE.Quaternion
  initialized: boolean
  previousStepOffset: number
  stepOffset: number
}

/** Per-entity visual pose buffers for physics→mesh sync and display interpolation. */
export class VisualPoseStateRegistry {
  private readonly states = new Map<string, VisualPoseState>()

  get(id: string): VisualPoseState | undefined {
    return this.states.get(id)
  }

  delete(id: string): void {
    this.states.delete(id)
  }

  clear(): void {
    this.states.clear()
  }

  syncFromCached(id: string, cached: CachedTransform): VisualPoseState {
    let state = this.states.get(id)
    if (!state) {
      state = {
        previousPosition: new THREE.Vector3(),
        currentPosition: new THREE.Vector3(),
        visualPosition: new THREE.Vector3(),
        previousRotation: new THREE.Quaternion(),
        currentRotation: new THREE.Quaternion(),
        visualRotation: new THREE.Quaternion(),
        initialized: false,
        previousStepOffset: 0,
        stepOffset: 0,
      }
      this.states.set(id, state)
    }
    if (state.initialized) {
      state.previousPosition.copy(state.currentPosition)
      state.previousRotation.copy(state.currentRotation)
    } else {
      state.previousPosition.set(cached.position.x, cached.position.y, cached.position.z)
      state.previousRotation.set(cached.rotation.x, cached.rotation.y, cached.rotation.z, cached.rotation.w)
      state.initialized = true
    }
    state.previousStepOffset = state.stepOffset
    state.stepOffset = 0
    state.currentPosition.set(cached.position.x, cached.position.y, cached.position.z)
    state.currentRotation.set(cached.rotation.x, cached.rotation.y, cached.rotation.z, cached.rotation.w)
    state.visualPosition.copy(state.currentPosition)
    state.visualRotation.copy(state.currentRotation)
    return state
  }
}

/** Spread an instant capsule step over a few display frames. Physics, gait
 * distance and support queries continue to use the resolved body pose. */
export function smoothExplorerStep(state: VisualPoseState, dt: number, grounded: boolean): void {
  const previous = state.previousPosition
  const current = state.currentPosition
  const distance = Math.hypot(current.x - previous.x, current.z - previous.z)
  const rise = current.y - previous.y
  if (!(dt > 0) || dt > 0.1 || distance > 1 || Math.abs(rise) > 0.9) {
    state.previousStepOffset = 0
    return
  }
  const step = grounded && distance >= 2.5 * dt && rise > 0.035 ? rise : 0
  const remaining = state.previousStepOffset + step
  if (remaining <= 0) return
  // At running speed the next tread can arrive in under 0.1 s. Limit lag
  // on consecutive steps, and release the offset even if movement stops.
  state.stepOffset = Math.min(0.55, Math.max(0, remaining - Math.max(3 * dt, distance * 0.85)))
}
