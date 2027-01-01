/**
 * Transformer System Types
 *
 * Transformers define movement behaviour for entities. They are chained
 * in a pipeline: each transformer receives input (including accumulated
 * forces from previous transformers) and outputs forces/torques that are
 * ultimately applied to the physics system.
 *
 * Data flow:
 *   RawInput → InputMapping → TransformInput → TransformerChain → TransformOutput → Physics
 */

import type { Vec3, Rotation } from './world'
import type { ParamDef, ParamType } from './paramSchema'

export type { Vec3, Rotation }

// ---------------------------------------------------------------------------
// Raw Input (hardware layer)
// ---------------------------------------------------------------------------

/** Keys tracked from the keyboard. */
export interface RawKeyboardState {
  w: boolean
  a: boolean
  s: boolean
  d: boolean
  space: boolean
  shift: boolean
  arrowUp: boolean
  arrowDown: boolean
  arrowLeft: boolean
  arrowRight: boolean
}

/** Touch pad strengths for the corresponding virtual keys, from 0 to 1. */
export type KeyStrengths = Partial<Record<keyof RawKeyboardState, number>>

export interface MobileKeyboardState extends RawKeyboardState {
  strengths?: KeyStrengths
}

/** Accumulated wheel deltas from trackpad / mouse. */
export interface RawWheelState {
  deltaX: number
  deltaY: number
  /** Accumulated Ctrl+wheel (trackpad pinch) deltaY. */
  pinchDelta: number
  /** Accumulated deltaY from events classified as mouse wheel (zoom only). */
  mouseWheelDelta: number
}

/** Combined raw input snapshot captured each frame. */
export interface RawInput {
  keys: RawKeyboardState
  wheel: RawWheelState
  /** Virtual key strengths. Physical keys take precedence over these values. */
  keyStrengths?: KeyStrengths
  /** Captured character look yaw in radians per simulation second. */
  lookYaw?: number
  /** Held state from the HUD steering-wheel touch strip (drag steering / throttle). */
  touch?: RawDriveTouchState
}

/**
 * Touch drive axes from the HUD steering wheel, each −1…1 (offset from the finger's
 * touch-down point, clamped). Sign conventions follow car2:
 * `steer` positive = left (holding key `a`), `drive` positive = forward (`w`),
 * negative = backward (`s`). Zero when no finger is down.
 */
export interface RawDriveTouchState {
  steer: number
  drive: number
}

/**
 * True when any tracked key is down OR the touch drive axes are active. Used to wake
 * sleeping drive bodies before the transformer pass.
 */
export function hasTrackedKeyboardActivity(raw: RawInput | null | undefined): boolean {
  if (!raw) return false
  if (raw.keyStrengths && Object.values(raw.keyStrengths).some((value) => value > 0)) return true
  const t = raw.touch
  if (t && (t.steer !== 0 || t.drive !== 0)) return true
  const k = raw.keys
  return k.w || k.a || k.s || k.d || k.space || k.shift || k.arrowUp || k.arrowDown || k.arrowLeft || k.arrowRight
}

// ---------------------------------------------------------------------------
// Input Mapping (configurable per transformer)
// ---------------------------------------------------------------------------

/** Maps keyboard keys to semantic action names. */
export interface KeyboardMapping {
  w?: string
  a?: string
  s?: string
  d?: string
  space?: string
  shift?: string
  arrowUp?: string
  arrowDown?: string
  arrowLeft?: string
  arrowRight?: string
}

/** Maps wheel axes to semantic action names. */
export interface WheelMapping {
  horizontal?: string
  vertical?: string
}

/** Sensitivity multipliers for input sources. */
export interface InputSensitivity {
  keyboard?: number
  wheel?: number
}

/**
 * Full input mapping configuration.
 * Each InputTransformer carries one of these; defaults come from presets.
 */
export interface InputMapping {
  keyboard?: KeyboardMapping
  wheel?: WheelMapping
  sensitivity?: InputSensitivity
}

// ---------------------------------------------------------------------------
// Transform Input / Output (data flowing through the pipeline)
// ---------------------------------------------------------------------------

/** Environmental conditions available to transformers. */
export interface EnvironmentState {
  /** The entity uses Rapier wheel suspension for driving. */
  vehicleSuspension?: boolean
  wind?: Vec3
  isGrounded?: boolean
  groundNormal?: Vec3
  /** True when the entity's collider has at least one contact with another collider. */
  isTouchingObject?: boolean
  /**
   * True when at least one contact is lateral (contact normal mostly horizontal): a wall, another body, a low bar — not
   * the floor. `isTouchingObject` is also true when merely standing on the ground.
   */
  isTouchingSide?: boolean
  /**
   * World-space linear velocity of supporting surface at contacts (averaged across solver contacts).
   * Filled by the runtime when `isTouchingObject` is true; omit when airborne or unknown.
   */
  supportVelocity?: Vec3
}

/**
 * Movement intent: where to go and at what linear rate. Sources publish this; they do not
 * choose kinematic vs force-based motion — movement transformers interpret it.
 *
 * `speed` is linear only (m/s), average travel speed toward `pose.position`. Not angular;
 * not a duration. Rotation policy belongs to the movement transformer, not `target`.
 */
export interface TransformTarget {
  /** Goal pose (world space). */
  pose: { position: Vec3; rotation: Rotation }
  /** Linear speed in m/s along translation toward `pose.position`. */
  speed: number
  /** Optional curve name for future easing; v1 movers treat as linear motion at `speed`. */
  curve?: string
  /** Optional world-space linear velocity hint for future force-based movers. */
  velocity?: Vec3
  /** Optional display label (e.g. "A", "B") for waypoints. */
  label?: string
  /**
   * Goal contract: `false` when another goal follows this one (waypoint lists, wanderers), so followers such as the AV
   * stack keep cruising instead of braking and holding here. Absent / `true` = a single, final goal.
   */
  isFinal?: boolean
}

/**
 * Input passed into every transformer in the chain.
 * The first transformer receives the raw-mapped actions;
 * subsequent transformers also see accumulated forces from earlier stages.
 */
export interface TransformInput {
  /** Semantic actions with their current value (0–1 or -1–1). */
  actions: Record<string, number>
  /** Normalized pad strengths for actions currently supplied by touch. */
  analogActions?: Record<string, number>

  /** Current physical state of the entity. */
  position: Vec3
  rotation: Rotation
  /** Native world orientation [x, y, z, w]. Available for physics-backed entities. */
  quaternion?: [number, number, number, number]
  velocity: Vec3
  angularVelocity: Vec3

  /** Accumulated forces / torques from earlier transformers. */
  accumulatedForce: Vec3
  accumulatedTorque: Vec3

  /** Environmental conditions. */
  environment: EnvironmentState

  /** Frame delta time in seconds. */
  deltaTime: number

  /** Render frame index shared by all physics catch-up steps in that frame. */
  frameIndex?: number

  /** Run opted-in stages immediately for the currently controlled entity. */
  forceTransformerUpdate?: boolean

  /** Id of the owning entity. */
  entityId: string

  /** True while this entity is the active play avatar. */
  isControlled?: boolean

  /** Current play avatar, when one is selected. */
  controlledEntityId?: string | null

  /** Optional world-space visual aim published by a transformer for a named model pivot. */
  modelLookAt?: { nodeName: string; position: Vec3; yawOnly?: boolean; yawOffset?: number }

  /** Freeze the model's procedural joints for this update. */
  modelFrozen?: boolean

  /** Request a physical grab at a named model socket. Cleared each update.
   * reach is the maximum initial distance from the socket to the target body origin, in meters.
   * preserveContact keeps the actual contact offset instead of centering the body on the socket.
   * Without targetId, set nearest to grab the closest free dynamic body within reach of the socket.
   * allowKinematic temporarily makes an explicitly named kinematic target dynamic.
   * Its original body type and character motion are restored on release.
   */
  modelGrab?: { targetId?: string; socketName: string; reach: number; preserveContact?: boolean; minForwardDistance?: number; nearest?: boolean; allowKinematic?: boolean }
  /** Release an owned grab and give the target a world-space velocity. */
  modelThrow?: { targetId: string; velocity: Vec3 }
  /** World-space point for articulated arms to reach toward. */
  modelReach?: { position: Vec3; bend?: number }
  /** World-space fist contact and pose weight for rigs with a strike socket. */
  modelStrike?: { position: Vec3; weight: number }
  /** Sweep the visible fist during a manually driven punch. */
  modelPunch?: { nodeName: string; radius: number; active: boolean }
  /** Drive one named model joint away from its authored pose. Offsets are radians about the node's
   * local axes (`yaw` = +Y, `pitch` = +X) and ease toward zero when the request is dropped.
   * Cleared each update. */
  modelJoint?: { nodeName: string; yaw?: number; pitch?: number }
  /** Simultaneous local joint offsets. Entries override modelJoint for the same node. */
  modelJoints?: { nodeName: string; yaw?: number; pitch?: number }[]
  /** Entity currently held by this guard's socket, if any. */
  grabbedEntityId?: string

  /**
   * Optional movement intent from target sources (waypoints, AI, etc.).
   * Last writer wins if multiple transformers mutate it in one frame.
   */
  target?: TransformTarget

  /** Smoothed wall-clock cost (ms per frame, ~1 s average) of this entity's whole transformer chain; set by the runtime, 0 until measured. */
  chainMs?: number

  /**
   * Feedback from a later stage to the goal source of the SAME entity, one frame late. The runtime keeps one input object for all entities, so the map is keyed by entity id;
   * the writer sets `[entityId] = { giveUp: true, maxDistance? }` (the goal cannot be reached), the goal source (wanderer preset, `av-wander`) takes (reads and deletes) its own entry and picks another goal,
   * at most `maxDistance` m from the vehicle when given.
   */
  goalFeedback?: Record<string, { giveUp: boolean; maxDistance?: number }>
}

/**
 * Output produced by a single transformer.
 * Forces and torques are *additive* — the chain sums them up.
 */
export interface TransformOutput {
  /** One-step input for an opted-in character controller. */
  characterMotion?: { jump: boolean; crouch: boolean; sit?: boolean; ladderUp?: boolean; ladderDown?: boolean; standingJumpForward?: boolean; explorerAssist?: boolean; explorerDrive?: boolean }
  /** Vehicle controls, with positive throttle and steering meaning forward and left. */
  vehicleControl?: { throttle: number; steering: number; power: number; brakeForce?: number }
  /** Linear force to add (world-space). */
  force?: Vec3
  /** Instantaneous impulse to add (world-space). */
  impulse?: Vec3
  /** Torque to add (world-space). */
  torque?: Vec3

  /** Optional mesh color override [r,g,b] 0–1. Applied by the render loop for display feedback. `null` restores the original material color (stashed on first override). */
  color?: Vec3 | null

  /** If set, add this delta to current body rotation (Euler [x,y,z] rad). Default undefined so other transformers are unaffected. */
  addRotation?: Rotation | null

  /**
   * If set, set body pose for this frame (world space). Used by movers such as `kinematicMovement`.
   * Last-wins in the chain. Runtime zeros linear/angular velocity when applied.
   */
  setPose?: { position: Vec3; rotation: Rotation }

  /** Optional display label for the current target (e.g. "A"). Shown in trace summaries. */
  targetLabel?: string

  /** If true, stop the chain after this transformer. */
  earlyExit?: boolean
}

// ---------------------------------------------------------------------------
// Transformer interface
// ---------------------------------------------------------------------------

/**
 * A Transformer produces forces/torques for an entity each frame.
 * Implementations range from user-input handlers to AI behaviours.
 */
export interface Transformer {
  /** Unique type identifier (matches TransformerConfig.type). */
  readonly type: string

  /** Execution priority — lower values run first. Default 10. */
  readonly priority: number

  /** Index in `entity.transformers` when instantiated from config (Builder live trace UI). */
  configStackIndex?: number

  /** Entity this instance drives (set by `createTransformerChain` when an `entity` is passed). */
  runtimeEntityId?: string

  /** When false the transformer is skipped in the chain. */
  enabled: boolean

  /**
   * When true, the runtime wakes a sleeping dynamic body if keyboard activity is detected
   * ({@link hasTrackedKeyboardActivity}) so the transformer chain is not skipped.
   */
  wantsWakeOnAnyInput?: boolean

  /**
   * Produce forces / torques for one frame.
   * @param input  Current transform input including actions, physics state, environment.
   * @param dt     Frame delta time in seconds (also in input.deltaTime).
   */
  transform(input: TransformInput, dt: number): TransformOutput

  /** Present on `input` transformer: inject per-frame raw keyboard/wheel snapshot. */
  setRawInputGetter?(getter: () => RawInput | null): void

  /** Present on some presets: merge runtime param updates (e.g. from scripts). */
  setParams(patch: Record<string, unknown>): void

  /** Optional: check if this transformer needs to be recreated for the new config. */
  needsRebuild?(config: TransformerConfig): boolean
}

// ---------------------------------------------------------------------------
// World pose lookup (e.g. follow transformer)
// ---------------------------------------------------------------------------

/** World pose for an entity; returned by runtime-injected getters. */
export type EntityWorldPose = { position: Vec3; rotation: Rotation }

export type EntityWorldPoseGetter = (entityId: string) => EntityWorldPose | null

// ---------------------------------------------------------------------------
// JSON-serialisable configuration
// ---------------------------------------------------------------------------

/** Known preset transformer types. */
export type PresetTransformerType =
  | 'input'
  | 'car2'
  | 'person'
  | 'targetPoseInput'
  | 'kinematicMovement'
  | 'wanderer'
  | 'follow'
  /** User-authored transformer code (serialized on `TransformerConfig.code`). */
  | 'custom'

/** Transformer type string. */
export type TransformerType = PresetTransformerType | string

/**
 * Serialisable transformer configuration stored in world JSON.
 */
/** Framework cadence settings. An omitted property inherits its parent's value. */
export interface TransformerScheduling {
  /** Run every Nth physics step (1 = every step). */
  tickEvery?: number
  /** Run every Nth animation frame (0 = use physics-step cadence). */
  tickEveryFrame?: number
  /** Optional simulation-time deadline for frame scheduling (0 = disabled). */
  tickMaxDt?: number
}

export interface TransformerConfig {
  // NOTE: TransformerDef below extends this for the world-level registry.
  /** Preset name. */
  type: TransformerType

  /** Display name for `custom` transformers (Transformer code tab, uniqueness within entity). */
  name?: string

  /** Execution order (lower = earlier). Default: 10. */
  priority?: number

  /** Enable/disable. Default: true. */
  enabled?: boolean

  /** Input mapping override (only meaningful for type 'input'). */
  inputMapping?: InputMapping

  /** Framework execution cadence, independent of script parameters. */
  scheduling?: TransformerScheduling

  /** Transformer-specific parameters. */
  params?: Record<string, unknown>

  /**
   * JavaScript body for type `custom`. Compiled once per reload; receives `input`, `dt`, `params`, `state`.
   * Must return a `TransformOutput` object (possibly empty `{}`).
   */
  code?: string

  /**
   * Reference to shipped stage code (stored instead of `code` when the stage source byte-matches a shipped
   * library entry — see `stageCodeReference.ts`). Loaders accept both forms; when `code` is present it wins.
   */
  codeRef?: StageCodeRef

  /**
   * Set when this stage was copied from the global library. `hash` fingerprints the library version it was copied
   * from, so a later library fix can be applied here when the local code was not edited (see `globalOrigin.ts`).
   */
  origin?: GlobalOrigin
}

/**
 * Compact stage-source reference for saved worlds / libraries: points at the shipped global-library transformer
 * whose `code` is the stage source, plus a checksum so a changed library entry is detected on load
 * (see `src/globalPipeline/stageCodeReference.ts`).
 */
export interface StageCodeRef {
  /** Library transformer id whose `code` is the stage source (e.g. `global_av_ego`). */
  globalId: string
  /** Checksum of the referenced code at save time (`stageCodeChecksum`). */
  checksum: string
}

/** Link from a project stage / pipe back to the global library entry it was copied from. */
export interface GlobalOrigin {
  globalId: string
  /** Fingerprint of the library version the project copy is based on. */
  hash: string
}

/**
 * World-level transformer registry entry. Mirrors TransformerConfig with the same fields;
 * stored in `world.transformers: Record<string, TransformerDef>` (keyed by ID).
 * entity.transformers now holds string[] IDs referencing this registry.
 */
 
export type TransformerDef = TransformerConfig

// ---------------------------------------------------------------------------
// Transformer Pipes
// ---------------------------------------------------------------------------

/** Typed pipe input; the schema is shared with stage params (`@/types/paramSchema`). */
export type PipeParamType = ParamType
export type PipeParamDef = ParamDef

/**
 * One member inside a **manifold** (nested pipe): either a leaf stage or a child pipe.
 * @see TransformerPipe.members
 */
export type TransformerPipeMember =
  | { kind: 'stage'; stageId: string; enabled?: boolean; scheduling?: TransformerScheduling }
  | { kind: 'pipe'; pipeId: string; enabled?: boolean; scheduling?: TransformerScheduling }

/**
 * One pipe instance on an entity's **pipe stack** (ordered pipe bindings).
 * Params are per-entity even when the pipe definition is linked.
 */
export interface TransformerPipeBinding {
  pipeId: string
  /** Per-entity pipe instance params. */
  params?: Record<string, unknown>
  /** Framework cadence for this instance, inherited by its descendants. */
  scheduling?: TransformerScheduling
  /** Per-entity cadence overrides at descendant pipe/stage nodes. */
  scopeScheduling?: Record<string, TransformerScheduling>
  /** Per-entity overrides for nested pipe scopes (keyed by pipe nav scope path). */
  scopeParams?: Record<string, Record<string, unknown>>
  /** When `copy`, stages are entity-local clones; `pipeId` is provenance only. */
  mode?: 'linked' | 'copy'
  /** When false, pipe is omitted from runtime flatten. Default true. */
  enabled?: boolean
  /** Entity-local stage ids when `mode` is `copy`. */
  localStageIds?: string[]
}

/**
 * A named, reusable behavior recipe: ordered stages and/or nested pipes (**manifold**).
 * Can be linked to entities (shared registry IDs) or used as a template (copy).
 */
export interface TransformerPipe {
  id: string
  name: string
  /** Leaf stage registry IDs — legacy flat list; used when `members` is omitted. */
  stageIds: string[]
  /** Leaf stage snapshots — used when assigning in copy mode (template). */
  stages: TransformerConfig[]
  /**
   * Manifold member order: leaf stages and/or nested pipe ids.
   * When set, this is the authoring source of truth for structure resolution.
   */
  members?: TransformerPipeMember[]
  /** Framework cadence default inherited by descendants. */
  scheduling?: TransformerScheduling
  /** What this pipe exposes as tunable inputs (author-defined). `default` seeds binding.params on assign. */
  paramDefs?: PipeParamDef[]
  /** @deprecated Removed — use paramDefs[].default; migrated to binding.params on load. */
  defaultParams?: Record<string, unknown>
  /** @deprecated Unused — same-key merge only. */
  paramBindings?: Record<string, string>
  createdAt?: number
  /** Set when copied from the global library; see `GlobalOrigin`. */
  origin?: GlobalOrigin
}

// ---------------------------------------------------------------------------
// Null / empty helpers
// ---------------------------------------------------------------------------

export const ZERO_VEC3: Vec3 = [0, 0, 0]

export const EMPTY_TRANSFORM_OUTPUT: TransformOutput = Object.freeze({
  force: undefined,
  impulse: undefined,
  torque: undefined,
  earlyExit: false,
})

/** Remove all keys in place (reuse the same `actions` object across frames). */
export function clearActionRecord(actions: Record<string, number>): void {
  for (const k of Object.keys(actions)) {
    delete actions[k]
  }
}

export function createEmptyTransformInput(
  entityId: string,
  dt: number,
): TransformInput {
  return {
    actions: {},
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    velocity: [0, 0, 0],
    angularVelocity: [0, 0, 0],
    accumulatedForce: [0, 0, 0],
    accumulatedTorque: [0, 0, 0],
    environment: {},
    deltaTime: dt,
    entityId,
    target: undefined,
  }
}
