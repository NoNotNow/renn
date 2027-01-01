import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { Vec3 } from '@/types/world'
import FollowTargetOffsetControls from './FollowTargetOffsetControls'

function Editor() {
  const [offset, setOffset] = useState<Vec3>([0, 0, 0])
  return <FollowTargetOffsetControls value={offset} onChange={setOffset} />
}

describe('follow target offset controls', () => {
  it('edits each axis and resets all axes', () => {
    render(<Editor />)
    fireEvent.change(screen.getByLabelText('Follow target offset X'), { target: { value: '-2' } })
    fireEvent.change(screen.getByLabelText('Follow target offset Y'), { target: { value: '1.5' } })
    fireEvent.change(screen.getByLabelText('Follow target offset Z'), { target: { value: '3' } })
    expect(screen.getByLabelText('Follow target offset X')).toHaveValue('-2')
    expect(screen.getByLabelText('Follow target offset Y')).toHaveValue('1.5')
    expect(screen.getByLabelText('Follow target offset Z')).toHaveValue('3')
    fireEvent.click(screen.getByRole('button', { name: 'Reset target offset' }))
    for (const axis of ['X', 'Y', 'Z']) expect(screen.getByLabelText(`Follow target offset ${axis}`)).toHaveValue('0')
  })
})
