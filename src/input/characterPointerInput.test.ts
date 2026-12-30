// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest'
import { addCharacterLook, installCharacterPointerInput, type CharacterPointerState } from './characterPointerInput'

const cleanup: Array<() => void> = []
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose()
})

function setup() {
  const canvas = document.createElement('canvas')
  document.body.appendChild(canvas)
  let locked: Element | null = null
  let owner: string | null = 'character'
  let requests = 0
  const lockDescriptor = Object.getOwnPropertyDescriptor(document, 'pointerLockElement')
  const exitDescriptor = Object.getOwnPropertyDescriptor(document, 'exitPointerLock')
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => locked })
  const unlock = () => {
    locked = null
    document.dispatchEvent(new Event('pointerlockchange'))
  }
  Object.defineProperty(document, 'exitPointerLock', { configurable: true, value: unlock })
  canvas.requestPointerLock = () => {
    requests++
    locked = canvas
    document.dispatchEvent(new Event('pointerlockchange'))
    return Promise.resolve()
  }
  const state: CharacterPointerState = { deltaX: 0, deltaY: 0 }
  const dispose = installCharacterPointerInput(canvas, state, () => owner)
  cleanup.push(() => {
    dispose()
    canvas.remove()
    if (lockDescriptor) Object.defineProperty(document, 'pointerLockElement', lockDescriptor)
    else Reflect.deleteProperty(document, 'pointerLockElement')
    if (exitDescriptor) Object.defineProperty(document, 'exitPointerLock', exitDescriptor)
    else Reflect.deleteProperty(document, 'exitPointerLock')
  })
  const pointerDown = (pointerType: string) => {
    const event = new MouseEvent('pointerdown', { button: 0, bubbles: true })
    Object.defineProperty(event, 'pointerType', { value: pointerType })
    canvas.dispatchEvent(event)
  }
  const click = () => {
    pointerDown('mouse')
    canvas.dispatchEvent(new MouseEvent('click', { button: 0 }))
  }
  const touchClick = () => {
    pointerDown('touch')
    const event = new MouseEvent('click', { button: 0, bubbles: true })
    Object.defineProperty(event, 'pointerType', { value: 'touch' })
    canvas.dispatchEvent(event)
  }
  const move = (x: number, y: number) => {
    const event = new MouseEvent('mousemove')
    Object.defineProperties(event, { movementX: { value: x }, movementY: { value: y } })
    document.dispatchEvent(event)
  }
  return { state, click, touchClick, pointerDown, move, unlock, requests: () => requests, setOwner: (id: string | null) => { owner = id } }
}

describe('character pointer capture', () => {
  test('does not request pointer lock for a touch-generated canvas click', () => {
    const input = setup()
    input.touchClick()
    expect(input.requests()).toBe(0)
    expect(document.pointerLockElement).toBeNull()
  })
  test('still captures a real mouse after touch on a hybrid device', () => {
    const input = setup()
    input.touchClick()
    input.click()
    expect(input.requests()).toBe(1)
    expect(input.state.pointerLocked).toBe(true)
  })
  test('releases mouse capture when touch resumes on a hybrid device', () => {
    const input = setup()
    input.click()
    input.move(10, 5)
    input.pointerDown('touch')
    expect(document.pointerLockElement).toBeNull()
    expect(input.state).toMatchObject({ pointerLocked: false, lookYawDelta: 0, deltaY: 0 })
    expect(input.requests()).toBe(1)
  })
  test('ignores legacy compatibility clicks and canceled mouse gestures', () => {
    const input = setup()
    input.pointerDown('touch')
    document.querySelector('canvas')?.dispatchEvent(new MouseEvent('click', { button: 0 }))
    input.pointerDown('mouse')
    document.dispatchEvent(new Event('pointercancel'))
    document.querySelector('canvas')?.dispatchEvent(new MouseEvent('click', { button: 0 }))
    expect(input.requests()).toBe(0)
  })
  test('Escape releases capture and discards pending look input', () => {
    const input = setup()
    input.click()
    input.move(10, 5)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(document.pointerLockElement).toBeNull()
    expect(input.state.lookYawDelta).toBe(0)
    expect(input.state.deltaY).toBe(0)
  })
  test('captures only an eligible canvas click and sends horizontal yaw and vertical orbit separately', () => {
    const input = setup()
    input.setOwner(null)
    input.click()
    input.move(10, 5)
    expect(input.requests()).toBe(0)
    expect(input.state.lookYawDelta).toBeUndefined()
    input.setOwner('character')
    input.click()
    input.move(10, 5)
    input.move(-2, 3)
    expect(input.requests()).toBe(1)
    expect(input.state.pointerLocked).toBe(true)
    expect(input.state.lookYawDelta).toBeCloseTo(-0.024)
    expect(input.state.deltaX).toBe(0)
    expect(input.state.deltaY).toBe(8)
    input.unlock()
    input.move(20, 20)
    expect(input.state.pointerLocked).toBe(false)
    expect(input.state.lookYawDelta).toBe(0)
    expect(input.state.deltaY).toBe(0)
  })

  test('releases when the controlled character changes', () => {
    const input = setup()
    input.click()
    input.setOwner('other')
    input.move(10, 4)
    expect(document.pointerLockElement).toBeNull()
    expect(input.state.pointerLocked).toBe(false)
    expect(input.state.deltaY).toBe(0)
  })

  test('turns trackpad horizontal pixels into signed yaw', () => {
    const state: CharacterPointerState = { deltaX: 0, deltaY: 0 }
    addCharacterLook(state, -20)
    addCharacterLook(state, Number.NaN)
    expect(state.lookYawDelta).toBeCloseTo(0.06)
  })

  test('releases capture on window blur', () => {
    const input = setup()
    input.click()
    input.move(5, 6)
    window.dispatchEvent(new Event('blur'))
    expect(document.pointerLockElement).toBeNull()
    expect(input.state).toMatchObject({ pointerLocked: false, lookYawDelta: 0, deltaY: 0 })
  })
})
