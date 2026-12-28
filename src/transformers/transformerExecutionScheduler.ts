import type { TransformInput, TransformOutput } from '@/types/transformer'
import { cloneJsonState } from '@/utils/cloneJsonState'

export type Cadence = { tickEvery?: unknown; tickEveryFrame?: unknown; tickMaxDt?: unknown }

type HeldResult = {
  top: Record<string, unknown>
  av: Record<string, unknown>
  actions?: { written: Record<string, number>; deleted: string[] }
  out: TransformOutput
}

export interface TransformerSchedulerState {
  tickN: number
  tickDt: number
  held: HeldResult | null
  phase: number
  lastFrame?: number
  mode: string
}

export function usesFrameScheduling(cadence: Cadence): boolean {
  const every = Math.floor(Number(cadence.tickEveryFrame))
  return Number.isFinite(every) && every >= 1
}

/** Owns per-instance timing and the contributions replayed between executions. */
export class TransformerExecutionScheduler {
  private tickN = 0
  private tickDt = 0
  private held: HeldResult | null = null
  private phase = -1
  private lastFrame: number | undefined
  private mode = ''

  captureRuntimeState(): TransformerSchedulerState | null {
    return cloneJsonState({ tickN: this.tickN, tickDt: this.tickDt, held: this.held,
      phase: this.phase, lastFrame: this.lastFrame, mode: this.mode })
  }

  restoreRuntimeState(state: TransformerSchedulerState): boolean {
    const copy = cloneJsonState(state)
    if (!copy || !Number.isFinite(copy.tickN) || !Number.isFinite(copy.tickDt) ||
      !Number.isFinite(copy.phase) || typeof copy.mode !== 'string' ||
      (copy.lastFrame !== undefined && !Number.isFinite(copy.lastFrame)) ||
      (copy.held !== null && (!copy.held || !copy.held.top || !copy.held.av || !copy.held.out))) return false
    this.tickN = copy.tickN
    this.tickDt = copy.tickDt
    this.held = copy.held
    this.phase = copy.phase
    this.lastFrame = copy.lastFrame
    this.mode = copy.mode
    return true
  }

  invalidate(): void {
    this.held = null
    this.tickDt = 0
    this.tickN = 0
    this.lastFrame = undefined
    this.mode = ''
  }

  run(
    cadence: Cadence,
    input: TransformInput,
    dt: number,
    entityId: string,
    transform: (input: TransformInput, dt: number) => TransformOutput,
    frameworkSchedule = false,
  ): TransformOutput {
    const frameEvery = Math.floor(Number(cadence.tickEveryFrame))
    const frameMode = Number.isFinite(frameEvery) && frameEvery >= 1 && Number.isFinite(input.frameIndex)
    const every = frameMode ? frameEvery : Math.floor(Number(cadence.tickEvery))
    const mode = frameMode ? `frame:${every}` : `tick:${every}`
    if (mode !== this.mode) {
      this.invalidate()
      this.mode = mode
    }
    if (!frameMode && (!Number.isFinite(every) || !(every > 1))) return transform(input, dt)

    if (this.phase < 0) {
      let hash = 2166136261
      for (let i = 0; i < entityId.length; i++) hash = Math.imul(hash ^ entityId.charCodeAt(i), 16777619)
      this.phase = (hash >>> 0) % 1024
    }
    this.tickDt += dt
    const n = this.tickN++
    const frame = input.frameIndex
    const maxDt = Number(cadence.tickMaxDt)
    const maxDtDue = frameMode && Number.isFinite(maxDt) && maxDt > 0 && frame !== this.lastFrame && this.tickDt >= maxDt
    // If a display frame had no physics step, catch up on crossing its phase.
    const due = ((frameMode || frameworkSchedule) && input.forceTransformerUpdate === true) || maxDtDue ? true : frameMode
      ? frame !== undefined && this.lastFrame !== undefined &&
        (frame < this.lastFrame || Math.floor((frame + this.phase) / every) > Math.floor((this.lastFrame + this.phase) / every))
      : (n + this.phase) % every === 0

    const inp = input as unknown as Record<string, unknown>
    const held = this.held
    if (held && !due) {
      Object.assign(inp, held.top)
      const av = inp.av as Record<string, unknown> | undefined
      if (av) Object.assign(av, held.av)
      else if ((frameMode || frameworkSchedule) && Object.keys(held.av).length) inp.av = { ...held.av }
      if (held.actions) {
        for (const key of held.actions.deleted) delete input.actions[key]
        Object.assign(input.actions, held.actions.written)
      }
      return held.out
    }

    const topBefore = { ...inp }
    const avBefore = { ...(inp.av as Record<string, unknown> | undefined) }
    const actionsBefore = frameworkSchedule ? { ...input.actions } : undefined
    const out = transform(input, this.tickDt)
    this.tickDt = 0
    this.lastFrame = frame

    const top: Record<string, unknown> = {}
    for (const key of Object.keys(inp)) {
      if (key !== 'av' && !(frameworkSchedule && key === 'actions') && inp[key] !== topBefore[key]) top[key] = inp[key]
    }
    const avHeld: Record<string, unknown> = {}
    const avAfter = inp.av as Record<string, unknown> | undefined
    if (avAfter) for (const key of Object.keys(avAfter)) {
      if (avAfter[key] !== avBefore[key] || !(key in avBefore)) avHeld[key] = avAfter[key]
    }
    let actions: HeldResult['actions']
    if (actionsBefore) {
      const written: Record<string, number> = {}
      for (const key of Object.keys(input.actions)) {
        if (input.actions[key] !== actionsBefore[key]) written[key] = input.actions[key]!
      }
      const deleted = Object.keys(actionsBefore).filter(key => !(key in input.actions))
      actions = { written, deleted }
    }
    const { impulse: _imp, ...rest } = out
    // The legacy custom tick cadence historically holds pose and early-exit.
    // New framework schedules only hold continuous results in either mode.
    if (frameMode || frameworkSchedule) {
      delete rest.addRotation
      delete rest.setPose
      delete rest.earlyExit
    }
    this.held = { top, av: avHeld, actions, out: rest }
    return out
  }
}
