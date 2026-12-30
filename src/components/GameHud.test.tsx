import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { GameHud } from '@/components/GameHud'

describe('steering wheel', () => {
  it('displays the wheel without intercepting scene input', () => {
    const { container } = render(<GameHud score={0} damage={0} speedMs={0} wheelAngle={0} />)
    const image = container.querySelector('img')
    expect(image).not.toBeNull()
    const strip = image?.parentElement?.parentElement
    expect(strip?.style.pointerEvents).toBe('none')
    expect(image?.style.pointerEvents).toBe('none')
  })
})
