import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import SchedulingForm, { stageSchedulingContext } from './SchedulingForm'

function changeField(key: string, value: string) {
  const field = screen.getByTestId(`param-field-${key}`)
  const input = field.querySelector('input') ?? field
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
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

  it('moves legacy settings out of code-defined params when edited at a standalone stage', () => {
    const onUpdate = vi.fn()
    const context = stageSchedulingContext({ type: 'custom', code: 'return {}', params: { tickEvery: 4, radius: 5 } }, onUpdate)
    render(<SchedulingForm context={context} />)
    changeField('tickEveryFrame', '2')
    expect(onUpdate).toHaveBeenLastCalledWith({ type: 'custom', code: 'return {}', params: { radius: 5 }, scheduling: { tickEvery: 4, tickEveryFrame: 2 } })
  })
})
