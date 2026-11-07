/**
 * Device-parity repro for the mobile camera touch gestures (two-finger orbit / pinch zoom).
 *
 * Sends REAL multitouch input through CDP `Input.dispatchTouchEvent` (honors touch-action,
 * like a phone browser does — synthetic dispatched PointerEvents would bypass the gesture
 * cancellation this spec exists to catch) and asserts:
 * - touch pointer events stream (moves) and never pointercancel on the canvas,
 * - the recognizer genuinely accepted the gesture (`[touch]` diagnostic lines via
 *   helpers/touchDiag.ts — pixel diffs alone are too weak: the world's AV car keeps
 *   moving, so canvas pixels change even when every finger was rejected),
 * - the camera reacts (canvas pixels change).
 */
import { test, expect } from '@playwright/test'
import { collectTouchDiag, expectGestureAccepted } from './helpers/touchDiag'

const EXAMPLE = 'self_drive_av'

test.use({ hasTouch: true, viewport: { width: 800, height: 400 } })

async function canvasSnapshot(page: import('@playwright/test').Page): Promise<string> {
  return page.locator('canvas').first().screenshot()
}

test.beforeEach(async ({ page }) => {
  await page.goto(`/?example=${EXAMPLE}`)
  await page.locator('canvas').first().waitFor({ state: 'visible', timeout: 30_000 })
  // Let the first render frames pass so pixel diffs only measure camera motion.
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    const w = window as unknown as Record<string, { down: number; move: number; cancel: number; ts: number; tc: number }>
    w.__touchProbe = { down: 0, move: 0, cancel: 0, ts: 0, tc: 0 }
    document.addEventListener('pointerdown', (e) => {
      if ((e as PointerEvent).pointerType === 'touch') w.__touchProbe!.down++
    }, true)
    document.addEventListener('pointermove', (e) => {
      if ((e as PointerEvent).pointerType === 'touch') w.__touchProbe!.move++
    }, true)
    document.addEventListener('pointercancel', () => {
      w.__touchProbe!.cancel++
    }, true)
    document.addEventListener('touchstart', () => {
      w.__touchProbe.ts++
    }, true)
    document.addEventListener('touchend', () => {
      w.__touchProbe.tc++
    }, true)
  })
})

type Probe = { down: number; move: number; cancel: number }
async function probe(page: import('@playwright/test').Page): Promise<Probe> {
  const w = (await page.evaluate(() => {
    const rec = (window as unknown as { __touchProbe: Probe }).__touchProbe
    return { down: rec.down, move: rec.move, cancel: rec.cancel }
  })) as Probe
  return w
}

async function muliTouchDrag(
  cdp: import('@playwright/test').CDPSession,
  x0: number, y0: number, x1: number, y1: number, steps = 12,
): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: x0, y: y0, id: 0 },
      { x: x1, y: y1, id: 1 },
    ],
  })
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: x0, y: y0 - 60 * t, id: 0 },
        { x: x1 + 40 * t, y: y1 - 60 * t, id: 1 },
      ],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

// At 800x400 the open builder drawers overlay the canvas from both sides: only
// roughly x ∈ [300, 460] is unobstructed canvas (verified via elementFromPoint).
// Every finger and every move frame of the gestures below stays inside that window
// (the old coordinates, e.g. x=500/550, hit sidebar DOM and never reached the
// recognizer — the pixel diffs still "passed" because the example AV car keeps moving).

test('two-finger drag streams touch pointer moves, never pointercancels, orbits the camera', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  const diag = collectTouchDiag(page)
  const before = await canvasSnapshot(page)

  await muliTouchDrag(cdp, 300, 220, 420, 220)
  await page.waitForTimeout(400)

  const p = await probe(page)
  expect(p.cancel, 'iOS-style pointercancel: browser took over the gesture (touch-action)').toBe(0)
  expect(p.move, 'no touch pointermove streamed from the canvas').toBeGreaterThan(16)
  expectGestureAccepted(diag, 'orbit')

  const after = await canvasSnapshot(page)
  expect(after.equals(before), 'camera did not react to the two-finger drag').toBe(false)
})

test('pinch zoom reacts (canvas pixels change in both directions)', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  const diag = collectTouchDiag(page)
  const before = await canvasSnapshot(page)

  // Spread: 80 -> 180 px apart around a fixed midpoint, staying inside the canvas window.
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: 330, y: 220, id: 0 },
      { x: 410, y: 220, id: 1 },
    ],
  })
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: 330 - 5 * i, y: 220, id: 0 },
        { x: 410 + 5 * i, y: 220, id: 1 },
      ],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(400)

  expectGestureAccepted(diag, 'pinch')
  const close = await canvasSnapshot(page)
  expect(close.equals(before), 'spread pinch did not zoom').toBe(false)

  // Close again: back toward (not past) the initial zoom.
  const spread = await canvasSnapshot(page)
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: 320, y: 220, id: 0 },
      { x: 430, y: 220, id: 1 },
    ],
  })
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: 320 + 15 * i, y: 220, id: 0 },
        { x: 430 - 15 * i, y: 220, id: 1 },
      ],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(400)
  expect((await canvasSnapshot(page)).equals(spread), 'closing pinch did not zoom back').toBe(false)
})
