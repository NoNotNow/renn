import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import type { RennWorld } from '@/types/world'
import type { PipeNavPathSegment } from '@/types/pipeNav'
import { patchScopeScheduling, resolveScopeScheduling } from '@/utils/transformerScheduling'
import SchedulingForm, { stageSchedulingContext } from './SchedulingForm'

function changeField(key: string, value: string) {
  const field = screen.getByTestId(`param-field-${key}`)
  const input = field.querySelector('input') ?? field
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}

const childOfOuter: PipeNavPathSegment[] = [
  { kind: 'stack', index: 0 },
  { kind: 'member', pipeId: 'outer', memberIndex: 0 },
]

/** A nested pipe whose child row inherits `outer`'s cadence and has no override of its own yet. */
function descendantWorld(): RennWorld {
  return {
    version: '1',
    world: {},
    entities: [{ id: 'e', transformerPipeStack: [{ pipeId: 'outer' }] }],
    transformerPipes: {
      outer: { id: 'outer', name: 'Outer', stageIds: [], stages: [], scheduling: { tickEvery: 2 }, members: [{ kind: 'pipe', pipeId: 'inner' }] },
      inner: { id: 'inner', name: 'Inner', stageIds: [], stages: [], scheduling: { tickEveryFrame: 4 } },
    },
  }
}

describe('framework scheduling controls', () => {
  it('shows inherited values and creates only an override at this node', () => {
    const onChange = vi.fn()
    render(<SchedulingForm context={{ local: {}, inherited: { tickEveryFrame: 3 }, onChange }} recursive />)
    expect(screen.getByDisplayValue('3')).toBeInTheDocument()
    expect(screen.queryByTestId('param-reset-tickEveryFrame')).toBeNull()
    changeField('tickEveryFrame', '2')
    expect(onChange).toHaveBeenLastCalledWith({ tickEveryFrame: 2 })
  })

  it('resets one local value so the parent value can apply', () => {
    const onChange = vi.fn()
    render(<SchedulingForm context={{ local: { tickEveryFrame: 2, tickMaxDt: 0.1 }, inherited: { tickEveryFrame: 3 }, onChange }} />)
    fireEvent.click(screen.getByTestId('param-reset-tickEveryFrame'))
    expect(onChange).toHaveBeenLastCalledWith({ tickMaxDt: 0.1 })
  })

  it('shows a descendant override beside its inherited value and resets only that key', () => {
    const onChange = vi.fn()
    const world = descendantWorld()
    const entity = patchScopeScheduling(world.entities[0]!, childOfOuter, { tickEveryFrame: 8, tickMaxDt: 0.1 })
    const { local, inherited } = resolveScopeScheduling({ ...world, entities: [entity] }, entity, childOfOuter)
    expect(local).toEqual({ tickEveryFrame: 8, tickMaxDt: 0.1 })
    render(<SchedulingForm context={{ local, inherited, onChange }} recursive />)
    expect(screen.getByText(/A child can override a setting/)).toBeInTheDocument()
    expect(screen.getByDisplayValue('8')).toBeInTheDocument()
    expect(screen.getByDisplayValue('2')).toBeInTheDocument()
    expect(screen.queryByTestId('param-reset-tickEvery')).toBeNull()
    fireEvent.click(screen.getByTestId('param-reset-tickEveryFrame'))
    expect(onChange).toHaveBeenLastCalledWith({ tickMaxDt: 0.1 })
  })

  it('moves legacy settings out of code-defined params when edited at a standalone stage', () => {
    const onUpdate = vi.fn()
    const context = stageSchedulingContext({ type: 'custom', code: 'return {}', params: { tickEvery: 4, radius: 5 } }, onUpdate)
    render(<SchedulingForm context={context} />)
    changeField('tickEveryFrame', '2')
    expect(onUpdate).toHaveBeenLastCalledWith({ type: 'custom', code: 'return {}', params: { radius: 5 }, scheduling: { tickEvery: 4, tickEveryFrame: 2 } })
  })
})
