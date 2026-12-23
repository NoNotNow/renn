/**
 * Explicit in-app pointer ownership registry for the scene canvas.
 *
 * The touch camera recognizer must ignore pointers that another surface started owning
 * during the same pointerdown (texture paint strokes). It cannot use
 * `hasPointerCapture()` for that: per the Pointer Events spec the browser gives every
 * TOUCH pointer implicit capture at pointerdown (so `hasPointerCapture` is always true
 * for touch and would reject every canvas finger), and three.js TransformControls
 * captures every pointerdown on the canvas while a gizmo is attached. Pointer ownership
 * is therefore declared explicitly by the owning code:
 *
 * - texture paint stroke: `claimPointer` next to its `setPointerCapture`, released on
 *   stroke end/cancel/dispose (transformGizmoController).
 * - gizmo handle dragging: not a claim — it gates the recognizer via the
 *   `gizmoDragging`-blocked callback (TransformControls `dragging-changed`).
 */

const claimed = new Set<number>()

export function claimPointer(pointerId: number): void {
  claimed.add(pointerId)
}

export function releasePointer(pointerId: number): void {
  claimed.delete(pointerId)
}

export function isPointerClaimed(pointerId: number): boolean {
  return claimed.has(pointerId)
}

/** Drop every claim (scene teardown). */
export function releaseAllPointerClaims(): void {
  claimed.clear()
}
