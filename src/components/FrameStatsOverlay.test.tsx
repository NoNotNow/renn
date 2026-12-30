import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { emptySceneFrameTiming } from '@/runtime/frameTiming'
import { FrameStatsOverlay } from './FrameStatsOverlay'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('shows a closable panel before the first timing sample arrives', () => {
  const onClose = vi.fn()
  render(<FrameStatsOverlay frameTimingRef={{ current: null }} onClose={onClose} />)
  expect(screen.getByRole('region', { name: 'Frame timing statistics' })).toBeTruthy()
  expect(screen.getByText('Waiting for frame timing…')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Frame stats schließen' }))
  expect(onClose).toHaveBeenCalledOnce()
})

it('starts every section collapsed and keeps toggles independent across timing updates', () => {
  let tick: FrameRequestCallback = () => {}
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { tick = callback; return 1 })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  let now = 200
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const timing = { current: emptySceneFrameTiming() }
  render(<FrameStatsOverlay frameTimingRef={timing} onClose={() => {}} />)
  act(() => tick(0))
  const titles = ['Frame timings', 'Culling', 'LOD', 'Batching', 'Passes', 'Renderer info']
  const sections = titles.map(title => screen.getByText(title).closest('details')!)
  expect(sections.every(section => !section.open)).toBe(true)
  fireEvent.click(screen.getByText('Culling'))
  fireEvent(sections[1], new Event('toggle'))
  now += 200
  timing.current = emptySceneFrameTiming()
  act(() => tick(0))
  expect(sections[1].open).toBe(true)
  expect(sections[0].open).toBe(false)
})
