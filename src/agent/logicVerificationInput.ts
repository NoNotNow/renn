import type { RawInput, RawKeyboardState } from '@/types/transformer'

const EMPTY_KEYS: RawKeyboardState = {
  w: false,
  a: false,
  s: false,
  d: false,
  space: false,
  shift: false,
  arrowUp: false,
  arrowDown: false,
  arrowLeft: false,
  arrowRight: false,
}

export function buildScriptedRawInput(keys: Partial<RawKeyboardState>): RawInput {
  return {
    keys: { ...EMPTY_KEYS, ...keys },
    wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
  }
}

export interface LogicVerificationStepContext {
  stepIndex: number
  simTime: number
  dt: number
}

export type LogicVerificationInputScript = (ctx: LogicVerificationStepContext) => RawInput

export interface LogicVerificationInputState {
  raw: RawInput
  restoredInput?: RawInput
}

/** Restore an independent copy of checkpoint input. */
export function restoreLogicVerificationInput(state: LogicVerificationInputState, input: RawInput): void {
  state.restoredInput = structuredClone(input)
  state.raw = state.restoredInput
}

/** Select input before transformers run. A script supersedes the restored input. */
export function selectLogicVerificationInput(
  state: LogicVerificationInputState,
  ctx: LogicVerificationStepContext,
  inputScript?: LogicVerificationInputScript,
): void {
  if (inputScript) state.restoredInput = undefined
  state.raw = inputScript ? inputScript(ctx) : state.restoredInput ?? buildScriptedRawInput({})
}

/** Wheel movement lasts one completed step; restored keys remain held. */
export function consumeRestoredLogicVerificationWheel(state: LogicVerificationInputState): void {
  if (state.restoredInput) {
    state.restoredInput = {
      ...state.restoredInput,
      wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
    }
  }
}
