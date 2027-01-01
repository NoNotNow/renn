import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import CharacterVerticalMotionEditor from './CharacterVerticalMotionEditor'
import type { CharacterVerticalMotionSettings } from '@/physics/characterController'

function Harness({ initial, changed }: {
  initial?: CharacterVerticalMotionSettings
  changed: (value: CharacterVerticalMotionSettings | undefined) => void
}) {
  const [value, setValue] = useState(initial)
  return <CharacterVerticalMotionEditor id="test" value={value} onBeforeCommit={() => {}}
    onChange={update => { const next = update(value); setValue(next); changed(next) }} />
}

describe('character vertical motion settings', () => {
  it('enables traversal without replacing existing settings', () => {
    const changed = vi.fn()
    render(<Harness initial={{ jumpSpeed: 14, automaticClimb: true }} changed={changed} />)
    fireEvent.change(screen.getByLabelText('Traversal'), { target: { value: 'on' } })
    expect(changed).toHaveBeenLastCalledWith({ jumpSpeed: 14, automaticClimb: true, traversal: true })
  })

  it('keeps corner transfer and ledge proportions when editing other settings', () => {
    const changed = vi.fn()
    render(<Harness initial={{ traversal: true, cornerTransfer: true,
      ledgeGrab: { shoulderHeightRatio: 0.8, armLengthRatio: 0.3 } }} changed={changed} />)
    fireEvent.change(screen.getByLabelText('Automatic climb'), { target: { value: 'on' } })
    expect(changed).toHaveBeenLastCalledWith({
      traversal: true, cornerTransfer: true, automaticClimb: true,
      ledgeGrab: { shoulderHeightRatio: 0.8, armLengthRatio: 0.3 },
    })
  })

  it('applies edits to each selected character without copying the first character settings', () => {
    const changed = vi.fn()
    render(<CharacterVerticalMotionEditor id="test" value={{ traversal: false }}
      onBeforeCommit={() => {}} onChange={changed} />)
    fireEvent.change(screen.getByLabelText('Traversal'), { target: { value: 'on' } })
    const update = changed.mock.calls[0]![0]
    expect(update({ jumpSpeed: 10 })).toEqual({ jumpSpeed: 10, traversal: true })
    expect(update({ jumpSpeed: 15, cornerTransfer: true })).toEqual({
      jumpSpeed: 15, cornerTransfer: true, traversal: true,
    })
  })

  it('enables and disables vertical motion explicitly', () => {
    const changed = vi.fn()
    render(<Harness changed={changed} />)
    expect(screen.queryByLabelText('Traversal')).toBeNull()
    fireEvent.change(screen.getByLabelText('Vertical motion'), { target: { value: 'on' } })
    expect(changed).toHaveBeenLastCalledWith({})
    fireEvent.change(screen.getByLabelText('Vertical motion'), { target: { value: 'off' } })
    expect(changed).toHaveBeenLastCalledWith(undefined)
  })
})
