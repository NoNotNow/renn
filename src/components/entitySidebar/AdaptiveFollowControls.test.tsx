import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { CameraConfig } from '@/types/world'
import AdaptiveFollowControls from './AdaptiveFollowControls'

function CameraEditor() {
  const [camera, setCamera] = useState<CameraConfig>({ mode: 'thirdPerson', control: 'follow', target: 'player' })
  return <>
    <AdaptiveFollowControls camera={camera} control="follow" mode="thirdPerson" onChange={patch => setCamera(prev => ({ ...prev, ...patch }))} />
    <output data-testid="saved-camera">{JSON.stringify(camera)}</output>
  </>
}

describe('adaptive camera settings', () => {
  it('saves the switch and tuning, collapses and resets tuning without disabling the camera', () => {
    render(<CameraEditor />)
    const toggle = screen.getByRole('switch', { name: 'Adaptive camera' })
    expect(toggle).not.toBeChecked()
    expect(screen.queryByLabelText('Camera responsiveness')).toBeNull()
    fireEvent.click(toggle)
    const disclosure = screen.getByRole('button', { name: /Adaptive camera settings/ })
    fireEvent.click(disclosure)
    expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    fireEvent.change(screen.getByLabelText('Camera responsiveness'), { target: { value: '14' } })
    fireEvent.change(screen.getByLabelText('Movement lookahead'), { target: { value: '0.2' } })
    const saved = () => JSON.parse(screen.getByTestId('saved-camera').textContent!)
    expect(saved()).toMatchObject({ safeFollow: true, adaptiveFollow: { smoothing: 14, lookAhead: 0.2 } })
    fireEvent.click(screen.getByRole('button', { name: 'Reset adaptive settings' }))
    expect(saved()).toMatchObject({ safeFollow: true, adaptiveFollow: { smoothing: 9, lookAhead: 0.12 } })
    fireEvent.click(disclosure)
    expect(screen.queryByLabelText('Camera responsiveness')).toBeNull()
    fireEvent.click(toggle)
    expect(saved().safeFollow).toBe(false)
  })
})
