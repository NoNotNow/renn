/**
 * InputTransformer: converts user input to semantic actions.
 *
 * This transformer runs first in the chain (priority 0) and fills
 * the input.actions map with values from keyboard/trackpad input.
 * It does not produce forces directly - downstream transformers
 * read the actions and generate forces.
 */

import { BaseTransformer } from '../transformer'
import type {
  TransformInput,
  TransformOutput,
  InputMapping,
} from '@/types/transformer'
import { clearActionRecord, EMPTY_TRANSFORM_OUTPUT } from '@/types/transformer'
import { applyInputMappingInto } from '@/input/inputMapping'
import { CHARACTER_PRESET } from '@/input/inputPresets'
import type { RawInput } from '@/types/transformer'

/**
 * InputTransformer converts raw user input to semantic actions.
 * 
 * It receives raw input externally (from InputManager) and fills
 * the TransformInput.actions map. This transformer does NOT
 * produce forces - it only populates actions for other transformers.
 */
export class InputTransformer extends BaseTransformer {
  readonly type = 'input'
  private mapping: InputMapping
  private rawInputGetter: () => RawInput | null
  /** When set and `current` is non-null, only that entity id receives mapped actions. */
  private readonly controlledEntityIdRef: { current: string | null } | null

  /**
   * @param priority Execution priority (default 0 - runs first)
   * @param mapping Input mapping configuration (defaults to CHARACTER_PRESET)
   * @param rawInputGetter Function that returns current raw input (called each frame)
   * @param controlledEntityIdRef Optional play avatar id; null `current` disables gating
   */
  constructor(
    priority: number = 0,
    mapping: InputMapping = CHARACTER_PRESET,
    rawInputGetter: () => RawInput | null = () => null,
    controlledEntityIdRef: { current: string | null } | null = null,
  ) {
    super(priority, true)
    this.mapping = mapping
    this.rawInputGetter = rawInputGetter
    this.controlledEntityIdRef = controlledEntityIdRef
  }

  /**
   * Update the input mapping.
   */
  setMapping(mapping: InputMapping): void {
    this.mapping = mapping
  }

  /**
   * Update the raw input getter function.
   */
  setRawInputGetter(getter: () => RawInput | null): void {
    this.rawInputGetter = getter
  }

  setParams(patch: Record<string, unknown>): void {
    if (patch.inputMapping) {
      this.mapping = patch.inputMapping as InputMapping
    }
  }

  /**
   * Transform: convert raw input to actions.
   * This transformer modifies the input.actions map and returns empty output.
   */
  transform(input: TransformInput, _dt: number): TransformOutput {
    const gate = this.controlledEntityIdRef
    if (gate !== null && gate.current !== null && input.entityId !== gate.current) {
      clearActionRecord(input.actions)
      input.analogActions = undefined
      return EMPTY_TRANSFORM_OUTPUT
    }

    // Get current raw input
    const rawInput = this.rawInputGetter()
    if (!rawInput) {
      clearActionRecord(input.actions)
      input.analogActions = undefined
      return EMPTY_TRANSFORM_OUTPUT
    }

    // `executeTransformers` cleared `input.actions` before the chain; write mapped keys only.
    if (rawInput.keyStrengths) input.analogActions ??= {}
    applyInputMappingInto(rawInput, this.mapping, input.actions, false, input.analogActions)

    // InputTransformer doesn't produce forces - it only fills actions
    return EMPTY_TRANSFORM_OUTPUT
  }
}
