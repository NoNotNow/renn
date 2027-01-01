import RAPIER from '@dimforge/rapier3d-compat'

/** Angles are in radians and distances are in world units. */
export interface CharacterControllerSettings {
  offset?: number
  maxStepHeight?: number
  minStepWidth?: number
  maxSlopeAngle?: number
  snapToGroundDistance?: number
  slide?: boolean
  collideWithDynamicBodies?: boolean
}

/** Optional vertical controls for upright characters. */
export interface CharacterVerticalMotionSettings {
  /** Enables precision jumps, sustained grabs, sitting and ladder traversal. */
  traversal?: boolean
  jumpSpeed?: number
  climbHeight?: number
  /** Step onto reachable ledges during movement; Up remains a jump. */
  automaticClimb?: boolean
  /** Maximum height for a hand-assisted mantle on Up. Disabled by default. */
  mantleHeight?: number
  /** Enable airborne ledge catches using the rig's standing-height proportions. */
  ledgeGrab?: { shoulderHeightRatio: number; armLengthRatio: number }
  /**
   * Keep the sustained hang going around an outside lip corner when a
   * perpendicular lip continues within `CORNER_HEIGHT_TOLERANCE` of the same
   * height. Requires `traversal`; without it the hang stops at the lip end.
   */
  cornerTransfer?: boolean
  crouchHeightRatio?: number
  crouchRate?: number
}

export interface CharacterMovementFilter {
  filterGroups?: number
  filterPredicate?: (collider: RAPIER.Collider) => boolean
}

export interface CharacterMovementResult {
  movement: { x: number; y: number; z: number }
  grounded: boolean
}

function positive(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback
}

/**
 * Resolves a requested translation against the world's colliders. The caller
 * supplies gravity in the requested translation and applies the result to the
 * kinematic body. A controller can be reused for sequential movement queries.
 */
export class CharacterController {
  private readonly controller: RAPIER.KinematicCharacterController
  private readonly collideWithDynamicBodies: boolean
  private readonly step: number
  private readonly minStepWidth: number

  constructor(private readonly world: RAPIER.World, settings: CharacterControllerSettings = {}) {
    this.collideWithDynamicBodies = settings.collideWithDynamicBodies ?? true
    this.minStepWidth = positive(settings.minStepWidth, 0.1)
    this.controller = world.createCharacterController(positive(settings.offset, 0.01))
    this.controller.setSlideEnabled(settings.slide ?? true)
    const slope = settings.maxSlopeAngle
    const maxSlope = slope !== undefined && Number.isFinite(slope)
      ? Math.max(0, Math.min(Math.PI / 2, slope)) : Math.PI / 4
    this.controller.setMaxSlopeClimbAngle(maxSlope)
    this.controller.setMinSlopeSlideAngle(maxSlope)
    const step = settings.maxStepHeight ?? 0.3
    this.step = Number.isFinite(step) ? step : 0
    if (Number.isFinite(step) && step > 0) {
      this.controller.enableAutostep(step, this.minStepWidth, this.collideWithDynamicBodies)
    } else {
      this.controller.disableAutostep()
    }
    const snap = settings.snapToGroundDistance ?? 0.2
    if (Number.isFinite(snap) && snap > 0) this.controller.enableSnapToGround(snap)
    else this.controller.disableSnapToGround()
  }

  /** Query an optional higher step without changing the shared controller's normal settings. */
  computeClimbMovement(collider: RAPIER.Collider, delta: RAPIER.Vector, height: number,
    filter: CharacterMovementFilter = {}): CharacterMovementResult {
    this.controller.enableAutostep(height, this.minStepWidth, this.collideWithDynamicBodies)
    try { return this.computeMovement(collider, delta, filter) }
    finally {
      if (this.step > 0) this.controller.enableAutostep(this.step, this.minStepWidth, this.collideWithDynamicBodies)
      else this.controller.disableAutostep()
    }
  }

  computeMovement(
    collider: RAPIER.Collider,
    desiredDelta: RAPIER.Vector,
    filter: CharacterMovementFilter = {},
  ): CharacterMovementResult {
    // Use Rapier's native filter for body types. Calling isDynamic() from
    // the query predicate re-enters the borrowed WASM rigid-body set.
    const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS |
      (this.collideWithDynamicBodies ? 0 : RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC)
    this.controller.computeColliderMovement(
      collider, desiredDelta, flags, filter.filterGroups, filter.filterPredicate,
    )
    const movement = this.controller.computedMovement()
    return { movement: { x: movement.x, y: movement.y, z: movement.z }, grounded: this.controller.computedGrounded() }
  }

  dispose(): void {
    this.world.removeCharacterController(this.controller)
  }
}
