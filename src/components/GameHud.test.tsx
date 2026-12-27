import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { GameHud } from '@/components/GameHud'

describe('steering wheel', () => {
  it('prevents the image context menu while keeping the strip touchable', () => {
    const { container } = render(<GameHud score={0} damage={0} speedMs={0} wheelAngle={0} />)
    const image = container.querySelector('img')
    expect(image).not.toBeNull()
    const strip = image?.parentElement?.parentElement
    expect(strip?.style.touchAction).toBe('none')
    expect(image?.style.pointerEvents).toBe('none')
    const contextMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    fireEvent(image!, contextMenu)
    expect(contextMenu.defaultPrevented).toBe(true)
  })
})
