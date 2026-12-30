/**
 * Silent-recognition acceptance helpers for the touch camera e2e specs.
 *
 * Canvas pixel diffs alone are too weak as a gesture-pipeline proof: the example world's
 * AV car keeps moving, so pixels change even when the recognizer rejected every finger
 * (the round-3 implicit-capture bug shipped through two "green" e2e rounds because of
 * that). These helpers read the `[touch]` diagnostic lines the app prints
 * (src/input/touchDiagnostics.ts) and assert the recognizer landmarks directly:
 * a canvas pointerdown was accepted, a two-finger decision happened, frames of the
 * expected kind were emitted, and no pointer was skipped as claimed/captured.
 */
import { expect, type Page } from '@playwright/test'

/**
 * Starts collecting the page's `[touch]` console lines and returns the growing array.
 * Call before the gesture; the returned array keeps accumulating as events arrive.
 */
export function collectTouchDiag(page: Page): string[] {
  const lines: string[] = []
  page.on('console', (m) => {
    if (m.text().includes('[touch]')) lines.push(m.text())
  })
  return lines
}

/** Asserts the recognizer actually accepted the gesture (not just that pixels changed). */
export function expectGestureAccepted(diag: string[], kind: 'orbit' | 'pinch'): void {
  expect(
    diag.some((l) => l.includes('→ recognizer')),
    `no canvas touch pointerdown reached the recognizer; diag: ${diag.join(' | ')}`,
  ).toBe(true)
  expect(
    diag.some((l) => l.includes('decided orbit') || l.includes('decided pinch')),
    `no two-finger decision; diag: ${diag.join(' | ')}`,
  ).toBe(true)
  expect(
    diag.some((l) => kind === 'orbit' ? l.includes('sink orbit +=') : l.includes('emitting kind=pinch')),
    `no ${kind} frames emitted; diag: ${diag.join(' | ')}`,
  ).toBe(true)
  // `pointer-captured-elsewhere` is the round-3 bug string (gone with the fix);
  // `pointer-claimed` is today's explicit-registry skip — neither may touch a
  // plain canvas finger.
  expect(
    diag.some((l) => l.includes('pointer-captured-elsewhere') || l.includes('pointer-claimed')),
    `a touch pointer was wrongly skipped as claimed; diag: ${diag.join(' | ')}`,
  ).toBe(false)
}
